import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const FRONTEND = join(import.meta.dirname, "..");
const PAGE = readFileSync(join(FRONTEND, "index.html"), "utf-8");
const SW = readFileSync(join(FRONTEND, "public/sw.js"), "utf-8");

let site;

const built = (name) => readFileSync(join(site, "dist", name), "utf-8");

// Скрипт считает пути от своего места, поэтому его копия работает с временной папкой, а не с настоящей сборкой.
function runScript({ buildVersion, page = PAGE, sw = SW }) {
  writeFileSync(join(site, "package.json"), JSON.stringify({ type: "module", buildVersion }));
  writeFileSync(join(site, "dist/index.html"), page);
  writeFileSync(join(site, "dist/sw.js"), sw);
  return spawnSync(process.execPath, [join(site, "scripts/inject-sw-precache.js")], { encoding: "utf-8" });
}

async function installServiceWorker(source) {
  const listeners = {};
  const stored = {};
  vm.runInNewContext(source, {
    self: { addEventListener: (type, handler) => { listeners[type] = handler; }, skipWaiting() {} },
    caches: { open: async (name) => ({ addAll: async (requests) => { stored[name] = Array.from(requests); } }) },
    Request: class { constructor(url, init) { this.url = url; this.cache = init?.cache; } },
  });
  await new Promise((resolve, reject) => {
    listeners.install({ waitUntil: (work) => work.then(resolve, reject) });
  });
  return stored;
}

beforeEach(() => {
  site = mkdtempSync(join(tmpdir(), "librarium-build-"));
  mkdirSync(join(site, "scripts"));
  mkdirSync(join(site, "dist/assets"), { recursive: true });
  mkdirSync(join(site, "dist/pdfjs"));
  copyFileSync(join(FRONTEND, "scripts/inject-sw-precache.js"), join(site, "scripts/inject-sw-precache.js"));
  writeFileSync(join(site, "dist/assets/app-abc.js"), "");
  writeFileSync(join(site, "dist/pdfjs/pdf.mjs"), "");
});

afterEach(() => rmSync(site, { recursive: true }));

describe("inject-sw-precache", () => {
  it("вписывает номер из package.json в страницу и version.txt", () => {
    expect(runScript({ buildVersion: 7 }).status).toBe(0);

    expect(built("index.html")).toBe(PAGE.replace("<head>", '<head><meta name="build-version" content="7">'));
    expect(built("version.txt")).toBe("7");
  });

  it("при установке sw.js список сохраняется в хранилище с номером, мимо сохранённого браузером", async () => {
    expect(runScript({ buildVersion: 7 }).status).toBe(0);

    const stored = await installServiceWorker(built("sw.js"));

    expect(Object.keys(stored)).toEqual(["librarium-v7"]);
    expect(stored["librarium-v7"].map(({ url, cache }) => [url, cache])).toEqual(
      ["/index.html", "/manifest.json", "/favicon.png", "/", "/assets/app-abc.js", "/pdfjs/pdf.mjs"]
        .map((url) => [url, "no-cache"]),
    );
  });

  it.each([
    ["номера нет", { buildVersion: undefined }],
    ["номер строкой", { buildVersion: "7" }],
    ["номер дробный", { buildVersion: 1.5 }],
    ["в странице нет <head>", { buildVersion: 7, page: "<html></html>" }],
    ["в sw.js нет места для списка", { buildVersion: 7, sw: SW.replace('"__PRECACHE_ASSETS__"', "[]") }],
    ["в sw.js нет места для имени хранилища", { buildVersion: 7, sw: SW.replace('"__CACHE_VERSION__"', '"v"') }],
  ])("останавливает сборку: %s", (_, input) => {
    expect(runScript(input).status).not.toBe(0);
    expect(existsSync(join(site, "dist/version.txt"))).toBe(false);
  });
});
