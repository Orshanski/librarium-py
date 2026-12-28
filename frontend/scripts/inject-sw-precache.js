#!/usr/bin/env node
/**
 * Post-build script: injects the list of built assets into sw.js for pre-caching
 * and the build version (package.json, buildVersion) into sw.js, index.html and version.txt.
 */
import { readFileSync, writeFileSync, readdirSync } from "fs";
import { join } from "path";

const DIST = join(import.meta.dirname, "../dist");
const SW_PATH = join(DIST, "sw.js");
const INDEX_PATH = join(DIST, "index.html");

const { buildVersion } = JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf-8"));
if (!Number.isInteger(buildVersion)) {
  throw new Error(`package.json: buildVersion must be an integer, got ${JSON.stringify(buildVersion)}`);
}

function replaceOrFail(text, place, replacement) {
  if (!text.includes(place)) throw new Error(`Build output has no ${place}`);
  return text.replace(place, () => replacement);
}

// Collect all files to pre-cache
const assets = [];

// Root files
for (const f of ["index.html", "manifest.json", "favicon.png"]) {
  assets.push(`/${f}`);
}
assets.push("/");

// JS/CSS chunks
for (const f of readdirSync(join(DIST, "assets"))) {
  if (f.endsWith(".js") || f.endsWith(".css")) {
    assets.push(`/assets/${f}`);
  }
}

// pdfjs files (skip directories and source maps)
try {
  for (const f of readdirSync(join(DIST, "pdfjs"), { withFileTypes: true })) {
    if (f.isFile() && !f.name.endsWith(".map")) {
      assets.push(`/pdfjs/${f.name}`);
    }
  }
} catch {}

const cacheName = `librarium-v${buildVersion}`;

let sw = readFileSync(SW_PATH, "utf-8");
sw = replaceOrFail(sw, '"__PRECACHE_ASSETS__"', JSON.stringify(assets));
sw = replaceOrFail(sw, '"__CACHE_VERSION__"', JSON.stringify(cacheName));

const html = replaceOrFail(
  readFileSync(INDEX_PATH, "utf-8"),
  "<head>",
  `<head><meta name="build-version" content="${buildVersion}">`,
);

writeFileSync(SW_PATH, sw);
writeFileSync(INDEX_PATH, html);
writeFileSync(join(DIST, "version.txt"), String(buildVersion));

console.log(`SW precache: ${assets.length} assets, cache=${cacheName}`);
