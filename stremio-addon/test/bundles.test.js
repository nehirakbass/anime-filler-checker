/**
 * Data bundles — the self-hostable addon must ship the same weekly data as
 * the website copy, and the data must be shaped the way the addon expects.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ADDON_LIB = path.join(__dirname, "..", "lib");
const SITE_LIB = path.join(__dirname, "..", "..", "website", "api", "stremio", "lib");
const FILES = ["completedAnime.json", "showList.json", "imdbIds.json"];
const TYPES = new Set(["canon", "filler", "mixed", "anime_canon", "unknown"]);

for (const file of FILES) {
  test(`${file} is identical in stremio-addon/lib and website/api/stremio/lib`, () => {
    const a = fs.readFileSync(path.join(ADDON_LIB, file));
    const b = fs.readFileSync(path.join(SITE_LIB, file));
    assert.ok(a.equals(b), `${file} is out of sync — rerun website/scripts/scrape-all-shows.js`);
  });
}

test("completedAnime.json: every show has numbered episodes with a known type", () => {
  const data = require(path.join(ADDON_LIB, "completedAnime.json"));
  const shows = Object.entries(data).filter(([k]) => !k.startsWith("__"));
  assert.ok(shows.length > 300, `only ${shows.length} shows`);

  for (const [slug, show] of shows) {
    assert.ok(show.title, `${slug}: missing title`);
    assert.equal(show.totalEpisodes, show.episodes.length, `${slug}: totalEpisodes mismatch`);
    for (const ep of show.episodes) {
      assert.ok(Number.isInteger(ep.number) && ep.number > 0, `${slug}: bad episode number`);
      assert.ok(TYPES.has(ep.type), `${slug} ep ${ep.number}: unknown type ${ep.type}`);
    }
  }
});

test("Name lookups point at existing slugs", () => {
  const completed = require(path.join(ADDON_LIB, "completedAnime.json"));
  for (const slug of Object.values(completed.__nameLookup)) {
    assert.ok(completed[slug], `__nameLookup -> missing slug ${slug}`);
  }
  const showList = require(path.join(ADDON_LIB, "showList.json"));
  const known = new Set(showList.shows.map((s) => s.slug));
  for (const slug of Object.values(showList.__nameLookup)) {
    assert.ok(known.has(slug), `showList __nameLookup -> missing slug ${slug}`);
  }
});

test("imdbIds.json maps tt-IDs to known slugs", () => {
  const ids = require(path.join(ADDON_LIB, "imdbIds.json"));
  const showList = require(path.join(ADDON_LIB, "showList.json"));
  const known = new Set(showList.shows.map((s) => s.slug));
  for (const [id, slug] of Object.entries(ids)) {
    assert.match(id, /^tt\d+$/);
    assert.ok(known.has(slug), `${id} -> unknown slug ${slug}`);
  }
});
