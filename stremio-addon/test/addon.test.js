/**
 * Stremio addon — stream & subtitle handlers, end to end through the SDK
 * interface, with every upstream faked.
 *
 * Run: npm test   (inside stremio-addon/)
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  htmlResponse,
  cinemetaMeta,
  makeFetch,
  loadAddon,
  loadInterface,
} = require("./helpers");

const kitsu = (title) => ({ data: { attributes: { canonicalTitle: title } } });
const isAfl = (c) => c.url.includes("animefillerlist.com");

/* ── Data lookup ─────────────────────────────────── */

test("Kitsu ID: resolves name via kitsu.app and answers from the bundle", async () => {
  const fetch = makeFetch({ "kitsu.app/api/edge/anime/11": kitsu("Naruto") });
  const iface = loadInterface({ fetch });

  const { streams } = await iface.get("stream", "series", "kitsu:11:136", {});

  assert.equal(streams.length, 1);
  assert.equal(streams[0].name, "⛔ FILLER");
  assert.match(streams[0].description, /Next canon:/);
  assert.equal(fetch.calls.length, 1, "only the Kitsu name lookup should hit the network");
  assert.ok(!fetch.calls.some((c) => c.url.includes("kitsu.io")), "old kitsu.io domain must not be used");
});

test("IMDb ID: maps season/episode to the absolute episode via Cinemeta", async () => {
  // Shippuden on Cinemeta: S1 = 32 eps, so S2E25 is absolute episode 57 (filler)
  const fetch = makeFetch({ "v3-cinemeta.strem.io": cinemetaMeta("Naruto Shippuden", [32, 30]) });
  const iface = loadInterface({ fetch });

  const s2e25 = await iface.get("stream", "series", "tt0988824:2:25", {});
  const s1e1 = await iface.get("stream", "series", "tt0988824:1:1", {});

  assert.equal(s2e25.streams[0].name, "⛔ FILLER");
  assert.equal(s1e1.streams[0].name, "⚠️ MIXED");
  assert.ok(!fetch.calls.some(isAfl), "completed shows must not scrape AnimeFillerList");
});

test("Non-anime IMDb series: empty answer, no AnimeFillerList traffic", async () => {
  const fetch = makeFetch({ "v3-cinemeta.strem.io": cinemetaMeta("Game of Thrones", [10]) });
  const iface = loadInterface({ fetch });

  const { streams } = await iface.get("stream", "series", "tt0944947:1:1", {});

  assert.deepEqual(streams, []);
  assert.ok(!fetch.calls.some(isAfl));
});

test("Bundle slug collision: 'Blue Lock' never gets another show's data", async () => {
  // completedAnime["blue-lock"] currently holds "Black Clover Film" (scraper bug)
  const fillerData = loadAddon({ module: "fillerData" });
  const data = await fillerData.fetchFillerData("Blue Lock");

  assert.ok(!data || !/black clover/i.test(data.showTitle), `got ${data && data.showTitle}`);
});

test("Bundle titles: HTML entities are decoded", async () => {
  const fillerData = loadAddon({ module: "fillerData" });
  const data = await fillerData.fetchFillerData("86 EIGHTY-SIX");

  assert.equal(data.episodes[3].title, "I Don't Want To Die");
});

// "SHY" is in showList.json (ongoing) but not in completedAnime.json
test("Ongoing show: live-scrapes its AnimeFillerList page with a timeout", async () => {
  const page = `
    <h1>SHY Filler List</h1>
    <table>
      <tr class="manga_canon"><td>1</td><td>Ep One</td><td>Manga Canon</td></tr>
      <tr class="filler"><td>2</td><td>Ep Two</td><td>Filler</td></tr>
    </table>`;
  const fetch = makeFetch({ "animefillerlist.com/shows/shy": () => htmlResponse(page) });
  const fillerData = loadAddon({ fetch, module: "fillerData" });

  const data = await fillerData.fetchFillerData("SHY");

  assert.equal(data.totalEpisodes, 2);
  assert.equal(data.episodes[2].type, "filler");
  assert.ok(fetch.calls.every((c) => c.options.timeout > 0), "every fetch needs a timeout");
});

test("Ongoing show: AnimeFillerList error → null, no throw", async () => {
  const fetch = makeFetch({ "animefillerlist.com": () => htmlResponse("blocked", 403) });
  const fillerData = loadAddon({ fetch, module: "fillerData" });

  assert.equal(await fillerData.fetchFillerData("SHY"), null);
});

/* ── Resilience (the "endless loading" bug) ──────── */

test("Hanging upstream: handler answers empty before the deadline", async () => {
  const fetch = makeFetch({ "kitsu.app": () => new Promise(() => {}) });
  const iface = loadInterface({ fetch, env: { AFC_HANDLER_DEADLINE_MS: "300" } });

  const started = Date.now();
  const result = await iface.get("stream", "series", "kitsu:1:1", {});

  assert.deepEqual(result, { streams: [] });
  assert.ok(Date.now() - started < 2000, "must not wait for the upstream");
});

test("Hanging upstream: subtitles handler also answers empty", async () => {
  const fetch = makeFetch({ "kitsu.app": () => new Promise(() => {}) });
  const iface = loadInterface({ fetch, env: { AFC_HANDLER_DEADLINE_MS: "300" } });

  assert.deepEqual(await iface.get("subtitles", "series", "kitsu:1:1", {}), { subtitles: [] });
});

test("Network error upstream: empty answer, no crash", async () => {
  const fetch = makeFetch({ "kitsu.app": () => Promise.reject(new Error("ECONNRESET")) });
  const iface = loadInterface({ fetch });

  assert.deepEqual(await iface.get("stream", "series", "kitsu:2:1", {}), { streams: [] });
});

/* ── User config ─────────────────────────────────── */

test("Config showFiller=false hides filler but keeps canon", async () => {
  const fetch = makeFetch({ "kitsu.app": kitsu("Naruto") });
  const iface = loadInterface({ fetch });
  const config = { showFiller: false, showCanon: true };

  assert.deepEqual((await iface.get("stream", "series", "kitsu:11:136", {}, config)).streams, []);
  assert.equal((await iface.get("stream", "series", "kitsu:11:135", {}, config)).streams[0].name, "✅ CANON");
});

test("Config shortDescription shows only the verdict", async () => {
  const fetch = makeFetch({ "kitsu.app": kitsu("Naruto") });
  const iface = loadInterface({ fetch });

  const { streams } = await iface.get("stream", "series", "kitsu:11:135", {}, { shortDescription: true });

  assert.equal(streams[0].description, "✅ CANON");
});

test("Config hideNextTitle shows the next canon as an episode number", async () => {
  const fetch = makeFetch({ "kitsu.app": kitsu("Naruto") });
  const iface = loadInterface({ fetch });

  const { streams } = await iface.get("stream", "series", "kitsu:11:136", {}, { hideNextTitle: true });

  assert.match(streams[0].description, /Next canon: Episode \d+$/);
});

/* ── Subtitles ───────────────────────────────────── */

test("Subtitles: returns an SRT data URL carrying the verdict", async () => {
  const fetch = makeFetch({ "kitsu.app": kitsu("Naruto") });
  const iface = loadInterface({ fetch });

  const { subtitles } = await iface.get("subtitles", "series", "kitsu:11:136", {});

  assert.equal(subtitles.length, 1);
  assert.match(subtitles[0].url, /^data:text\/srt;base64,/);
  const srt = Buffer.from(subtitles[0].url.split(",")[1], "base64").toString("utf8");
  assert.match(srt, /FILLER/);
});

/* ── Maintenance mode ────────────────────────────── */

test("Maintenance mode is ON when MAINTENANCE_MODE is unset", async () => {
  const builder = loadAddon({ env: { MAINTENANCE_MODE: undefined } });
  const { streams } = await builder.getInterface().get("stream", "series", "kitsu:11:1", {});

  assert.equal(builder.MAINTENANCE_MODE, true);
  assert.match(streams[0].name, /ADDON DISABLED/);
});

for (const value of ["false", "0", "off", "FALSE"]) {
  test(`Maintenance mode is OFF with MAINTENANCE_MODE=${value}`, () => {
    assert.equal(loadAddon({ env: { MAINTENANCE_MODE: value } }).MAINTENANCE_MODE, false);
  });
}

/* ── Manifest ────────────────────────────────────── */

test("Manifest: version matches package.json and declares the expected ID prefixes", () => {
  const { manifest } = loadInterface();
  const pkg = require("../package.json");

  assert.equal(manifest.version, pkg.version);
  assert.deepEqual(manifest.idPrefixes, ["tt", "kitsu:"]);
  assert.deepEqual(manifest.resources, ["subtitles", "stream"]);
});
