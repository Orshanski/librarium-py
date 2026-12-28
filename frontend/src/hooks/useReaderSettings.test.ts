// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../test/msw/server";
import { DEFAULT_SETTINGS, FONT_OPTIONS } from "../constants/reader-defaults";
import { _resetDB, getSettings, markSettingsSynced, saveSettings } from "../utils/offline-storage";
import { useReaderSettings } from "./useReaderSettings";

const deviceName = "desktop";

/** Тела запросов на запись настроек в порядке прихода. */
let sent: unknown[] = [];
let sentKeepalive: boolean[] = [];

beforeEach(async () => {
  await _resetDB();
  sent = [];
  sentKeepalive = [];
  server.use(
    http.get("/api/reader/settings", () => HttpResponse.json({ settings: {} })),
    http.put("/api/reader/settings", async ({ request }) => {
      sentKeepalive.push(request.keepalive);
      sent.push(await request.json());
      return HttpResponse.json({ ok: true });
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

function setOnline(value: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
}

function mountSettings() {
  return renderHook(() => useReaderSettings({ deviceName }));
}

type Mounted = ReturnType<typeof mountSettings>;

function changeFontSize({ result }: Mounted, fontSize: number) {
  act(() => { result.current.handleSettingsChange({ ...result.current.settings, fontSize }); });
}

/** То, что делает загрузчик при открытии книги: прочитать записанное на устройстве и свериться с сервером. */
async function openBook({ result }: Mounted) {
  const local = await getSettings(deviceName);
  await act(async () => {
    result.current.applyLocalSettings(local);
    await result.current.syncSettingsWithServer(local);
  });
}

describe("useReaderSettings — fresh device (no local settings)", () => {
  it("seeds state from server when no local settings exist", async () => {
    server.use(
      http.get("/api/reader/settings", () => HttpResponse.json({ settings: { fontSize: 18, theme: "dark" } })),
    );
    const mounted = mountSettings();
    await openBook(mounted);

    expect(mounted.result.current.settings).toMatchObject({ fontSize: 18, theme: "dark" });
    expect(await getSettings(deviceName)).toMatchObject({ settings: { fontSize: 18, theme: "dark" }, synced: true });
    expect(sent).toEqual([]);
  });
});

describe("useReaderSettings — unsynced local settings", () => {
  it.each([
    ["на сервере прежние", { fontSize: 16 }],
    ["на сервере пусто", {}],
  ])("открытие книги отправляет их: %s", async (_, onServer) => {
    server.use(http.get("/api/reader/settings", () => HttpResponse.json({ settings: onServer })));
    await saveSettings(deviceName, { fontSize: 20, theme: "dark" });
    const mounted = mountSettings();
    await openBook(mounted);

    expect(mounted.result.current.settings).toMatchObject({ fontSize: 20, theme: "dark" });
    await waitFor(async () => expect((await getSettings(deviceName))?.synced).toBe(true));
    expect(sent).toEqual([{ settings: { fontSize: 20, theme: "dark" } }]);
  });
});

// Зелёный и до правки; ловит отправку без проверки, отправлена ли уже запись.
it("открытие книги не отправляет то, что уже на сервере", async () => {
  await saveSettings(deviceName, { fontSize: 20 });
  await markSettingsSynced(deviceName, { fontSize: 20 });
  await openBook(mountSettings());
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(sent).toEqual([]);
});

describe("useReaderSettings — шрифт из сохранённой записи", () => {
  const georgia = FONT_OPTIONS.find((f) => f.label === "Georgia")!.value;
  const palatino = FONT_OPTIONS.find((f) => f.label === "Palatino")!.value;

  // Строки с Palatino зелёные и до правки; ловят замену, которая затирает выбранный руками шрифт.
  it.each([
    ["Georgia, serif", georgia],
    [palatino, palatino],
  ])("на устройстве «%s» — в настройках «%s»", async (stored, shown) => {
    await saveSettings(deviceName, { fontFamily: stored, fontSize: 20 });
    const mounted = mountSettings();
    await openBook(mounted);
    expect(mounted.result.current.settings).toMatchObject({ fontFamily: shown, fontSize: 20 });
  });

  it.each([
    ["Georgia, serif", georgia],
    [palatino, palatino],
  ])("на сервере «%s» — в настройках «%s»", async (stored, shown) => {
    server.use(
      http.get("/api/reader/settings", () => HttpResponse.json({ settings: { fontFamily: stored, fontSize: 20 } })),
    );
    const mounted = mountSettings();
    await openBook(mounted);
    expect(mounted.result.current.settings).toMatchObject({ fontFamily: shown, fontSize: 20 });
  });
});

// Зелёный и до правки; ловит настройки, собранные из записи без стандартных значений.
it("чего нет в записи, берётся стандартным: зоны нажатия книги и PDF", async () => {
  await saveSettings(deviceName, { fontSize: 20 });
  const mounted = mountSettings();
  await openBook(mounted);
  expect(mounted.result.current.settings).toEqual({ ...DEFAULT_SETTINGS, fontSize: 20 });
});

describe("useReaderSettings — изменение не пропадает", () => {
  const changed = { ...DEFAULT_SETTINGS, fontSize: 22 };

  it("книгу закрыли сразу после изменения — оно на устройстве и на сервере", async () => {
    const mounted = mountSettings();
    changeFontSize(mounted, 22);
    mounted.unmount();

    await waitFor(async () => {
      expect(await getSettings(deviceName)).toMatchObject({ settings: changed, synced: true });
    });
    expect(sent).toEqual([{ settings: changed }]);
    expect(sentKeepalive).toEqual([true]);
  });

  it("нет сети — остаётся на устройстве и уходит при следующем открытии", async () => {
    setOnline(false);
    const mounted = mountSettings();
    changeFontSize(mounted, 22);
    mounted.unmount();
    await waitFor(async () => {
      expect(await getSettings(deviceName)).toMatchObject({ settings: changed, synced: false });
    });
    expect(sent).toEqual([]);

    setOnline(true);
    await openBook(mountSettings());
    await waitFor(() => expect(sent).toEqual([{ settings: changed }]));
  });

  /** Сервер молчит на первую отправку, пока не позвать `answer`. */
  function holdFirstPush() {
    let answer: (status: number) => void = () => {};
    const answered = new Promise<number>((resolve) => { answer = resolve; });
    server.use(
      http.put("/api/reader/settings", async ({ request }) => {
        sent.push(await request.json());
        const status = sent.length === 1 ? await answered : 200;
        return status === 200 ? HttpResponse.json({ ok: true }) : new HttpResponse(null, { status });
      }),
    );
    return (status: number) => answer(status);
  }

  async function changeWhileFirstPushHangs(mounted: Mounted) {
    changeFontSize(mounted, 22);
    await waitFor(() => expect(sent).toHaveLength(1));
    for (const fontSize of [23, 24, 25, 26]) changeFontSize(mounted, fontSize);
    await waitFor(async () => expect((await getSettings(deviceName))?.settings.fontSize).toBe(26));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(sent).toHaveLength(1);
  }

  it("изменения, пока первое в пути, — уходят после него одним запросом и не считаются отправленными раньше времени", async () => {
    const answerFirst = holdFirstPush();
    await changeWhileFirstPushHangs(mountSettings());

    answerFirst(200);
    await waitFor(async () => {
      expect(await getSettings(deviceName)).toMatchObject({ settings: { fontSize: 26 }, synced: true });
    });
    expect(sent).toEqual([{ settings: changed }, { settings: { ...changed, fontSize: 26 } }]);
  });

  it("первая отправка не удалась — сделанные за это время изменения не повторяют её, уходят со следующим", async () => {
    const answerFirst = holdFirstPush();
    const mounted = mountSettings();
    await changeWhileFirstPushHangs(mounted);

    answerFirst(500);
    await waitFor(() => expect(console.warn).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(sent).toHaveLength(1);
    expect((await getSettings(deviceName))?.synced).toBe(false);

    changeFontSize(mounted, 27);
    await waitFor(async () => expect((await getSettings(deviceName))?.synced).toBe(true));
    expect(sent).toEqual([{ settings: changed }, { settings: { ...changed, fontSize: 27 } }]);
  });

  it("прежняя отправка висит — другая книга открывается, не дожидаясь её", async () => {
    const answerFirst = holdFirstPush();
    const first = mountSettings();
    changeFontSize(first, 22);
    await waitFor(() => expect(sent).toHaveLength(1));
    first.unmount();

    const second = mountSettings();
    const opened = openBook(second).then(() => "открылась");
    const waited = new Promise((resolve) => setTimeout(resolve, 200, "ждёт"));
    const outcome = await Promise.race([opened, waited]);
    answerFirst(200);
    await opened;
    expect(outcome).toBe("открылась");
    expect(second.result.current.settings.fontSize).toBe(22);
    await waitFor(async () => expect((await getSettings(deviceName))?.synced).toBe(true));
  });

  it("сервер отказал — запись остаётся неотправленной, следующее изменение уходит", async () => {
    server.use(http.put("/api/reader/settings", () => new HttpResponse(null, { status: 500 }), { once: true }));
    const mounted = mountSettings();
    changeFontSize(mounted, 22);
    await waitFor(() => expect(console.warn).toHaveBeenCalled());
    expect(await getSettings(deviceName)).toMatchObject({ settings: changed, synced: false });

    changeFontSize(mounted, 24);
    await waitFor(async () => expect((await getSettings(deviceName))?.synced).toBe(true));
    expect(sent).toEqual([{ settings: { ...changed, fontSize: 24 } }]);
  });
});
