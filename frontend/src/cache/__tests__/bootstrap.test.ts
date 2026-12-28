import { beforeEach, describe, expect, it, vi } from "vitest";
import { domainEvents } from "@/domain/events";
import { readScrollEntries, writeScrollEntries } from "@/scroll/list-scroll-validity";
import { metadataCache } from "../index";
import { installMetadataCacheHandlersForApp } from "../bootstrap";

describe("installMetadataCacheHandlersForApp", () => {
  beforeEach(() => {
    sessionStorage.clear();
    domainEvents.clear();
    metadataCache.clear();
  });

  it("installs metadata cache handlers exactly once", () => {
    installMetadataCacheHandlersForApp();
    installMetadataCacheHandlersForApp();
    metadataCache.set("publishers", "all", { publishers: ["Old"] });
    metadataCache.set("books", "catalog", { books: [{ id: 1, authors: [{ id: 2, name: "Old" }] }], hasMore: false }, {
      context: { kind: "book-list", key: "catalog", source: "catalog", sort: "addedDesc" },
    });
    let bookNotifications = 0;
    metadataCache.subscribe("books", () => {
      bookNotifications += 1;
    });

    domainEvents.publish("bookUpdated", {
      book: { id: 1, title: "Book" },
      changedFields: ["publisher"],
    });
    domainEvents.publish("authorRenamed", { authorId: 2, name: "New" });

    expect(metadataCache.get("publishers", "all")).toBeUndefined();
    expect(bookNotifications).toBe(2);
  });
});

describe("копии ответов сервера при запуске страницы", () => {
  const scroll = [{ url: "/", scrollTop: 100, version: 0 }];

  // Перезагрузка вкладки: модули загружаются заново, sessionStorage остаётся.
  async function openPage(version?: string) {
    vi.resetModules();
    document.head.innerHTML = version ? `<meta name="build-version" content="${version}">` : "";
    const bootstrap = await import("../bootstrap");
    bootstrap.installMetadataCacheHandlersForApp();
    return (await import("../index")).metadataCache;
  }

  function saveCopies(cache: typeof metadataCache) {
    cache.set("publishers", "all", { publishers: ["Old"] });
    writeScrollEntries(scroll);
  }

  it("страница другой версии стирает копии и места прокрутки, следующий её запуск — нет", async () => {
    saveCopies(await openPage("7"));

    const updated = await openPage("8");
    expect(updated.get("publishers", "all")).toBeUndefined();
    expect(readScrollEntries()).toEqual([]);

    saveCopies(updated);
    const reopened = await openPage("8");
    expect(reopened.get("publishers", "all")).toEqual({ publishers: ["Old"] });
    expect(readScrollEntries()).toEqual(scroll);
  });

  it("копии без отметки о версии стираются", async () => {
    saveCopies(metadataCache);

    expect((await openPage("8")).get("publishers", "all")).toBeUndefined();
    expect(readScrollEntries()).toEqual([]);
  });

  it("страница без номера (разработка) копии не трогает", async () => {
    saveCopies(await openPage("7"));

    expect((await openPage()).get("publishers", "all")).toEqual({ publishers: ["Old"] });
    expect(readScrollEntries()).toEqual(scroll);
  });
});
