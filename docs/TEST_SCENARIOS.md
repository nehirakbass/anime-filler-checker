# Test Scenarios

Two layers:

- **Automated** — run on every push/PR by `.github/workflows/test.yml`. Upstreams (Kitsu, Cinemeta, AnimeFillerList, GitHub) are faked, so the suites run offline.
- **Manual** — anything that needs a real Stremio client, a real Vercel deployment or GitHub Pages. Run these before announcing a release.

```bash
cd stremio-addon && npm ci && npm test
```

```bash
cd website && npm test
```

---

## 1. Automated coverage

### Stremio addon — `stremio-addon/test/`

| ID | Scenario | Expected | File |
|---|---|---|---|
| A1 | Kitsu ID (`kitsu:11:136`, Naruto) | ⛔ FILLER from the bundle; only one network call, to `kitsu.app` (never `kitsu.io`) | addon.test.js |
| A2 | IMDb ID with seasons (`tt0988824:2:25`) | Mapped to absolute ep 57 via Cinemeta → ⛔ FILLER; no AnimeFillerList call | addon.test.js |
| A3 | Non-anime IMDb series (Game of Thrones) | `streams: []`, no AnimeFillerList call | addon.test.js |
| A4 | "Blue Lock" (bundle slug collision) | Never returns Black Clover Film data | addon.test.js |
| A5 | Bundle titles with HTML entities | `I Don't Want To Die`, not `I Don&#039;t…` | addon.test.js |
| A6 | Ongoing show ("SHY") | Live scrape parsed; every fetch carries a timeout | addon.test.js |
| A7 | Ongoing show, AnimeFillerList 403 | `null`, no exception | addon.test.js |
| R1 | Upstream never answers (stream) | Empty answer within the handler deadline | addon.test.js |
| R2 | Upstream never answers (subtitles) | Empty answer within the handler deadline | addon.test.js |
| R3 | Upstream network error | Empty answer, no crash | addon.test.js |
| C1 | Config `showFiller=false` | Filler hidden, canon still shown | addon.test.js |
| C2 | Config `shortDescription` | Description is only `✅ CANON` | addon.test.js |
| C3 | Config `hideNextTitle` | `Next canon: Episode N` | addon.test.js |
| S1 | Subtitles | `data:text/srt;base64,…` containing the verdict | addon.test.js |
| M1 | `MAINTENANCE_MODE` unset | Maintenance ON, "🚧 ADDON DISABLED" stream | addon.test.js |
| M2 | `MAINTENANCE_MODE` = `false` / `0` / `off` / `FALSE` | Maintenance OFF | addon.test.js |
| M3 | Manifest | Version = package.json; `idPrefixes`, `resources` as expected | addon.test.js |
| H1 | Vercel handler, maintenance ON | Static disabled stream, CORS + `s-maxage` headers, empty subtitles | http.test.js |
| H2 | Vercel handler, maintenance OFF | Manifest served, real stream, 404 for unknown path, OPTIONS 200 | http.test.js |
| H3 | Local server (`npm start`) without env | Maintenance OFF by default | http.test.js |
| B1 | Bundles in `stremio-addon/lib` vs `website/api/stremio/lib` | Byte-identical | bundles.test.js |
| B2 | `completedAnime.json` shape | >300 shows, episode numbers/types valid, counts match | bundles.test.js |
| B3 | `__nameLookup` entries | Point at existing slugs | bundles.test.js |
| B4 | `imdbIds.json` | `tt…` keys → known slugs | bundles.test.js |

### Website — `website/test/`

| ID | Scenario | Expected | File |
|---|---|---|---|
| W1 | Contact form message | `[Contact] Message from <name>` issue; no duplicate search | report.test.mjs |
| W2 | Extension bug report | `[Bug Report] <anime> — <version>` | report.test.mjs |
| W3 | Site report with an open duplicate | `{ ok: true, duplicate: true }`, no new issue | report.test.mjs |
| W4 | Empty message / invalid JSON | 400 | report.test.mjs |
| W5 | `GITHUB_TOKEN` missing | 500 `Server misconfigured` | report.test.mjs |
| W6 | GitHub rejects token (401) | 502 | report.test.mjs |
| W7 | 4 requests from one IP in 10 min | 200, 200, 200, 429 | report.test.mjs |
| W8 | CORS preflight | 200 with `POST` allowed | report.test.mjs |
| SC1 | Scraper: page title ≠ index title | Rejected (`Blue Lock` vs `Black Clover Film`) | scraper.test.mjs |
| SC2 | Scraper: same show with suffix/punctuation | Accepted | scraper.test.mjs |
| SC3 | Scraper: show index links | Dedupes, skips `latest-updates` and nested links, decodes `%C3%A9` | scraper.test.mjs |
| SC4 | Scraper: episode rows | Row classes → canon / filler / mixed / anime_canon | scraper.test.mjs |

---

## 2. Manual scenarios

Record results as ✅ / ❌ with date, platform and Stremio version.

### 2.1 Self-hosted addon on Vercel (reported bug: endless loading)

Setup: fork → Vercel import, Root Directory `stremio-addon`, env `MAINTENANCE_MODE=false`, deploy.

| ID | Steps | Expected |
|---|---|---|
| V1 | Open `https://<project>.vercel.app/manifest.json` | JSON with `"version": "1.2.3"` or newer |
| V2 | Install in Stremio → open **Naruto** from Cinemeta → click episode 136 | Within a few seconds a "⛔ FILLER" entry appears in the stream list; no endless spinner |
| V3 | Install **Anime Kitsu** catalog → open **Naruto Shippuden** → episode 57 | "⛔ FILLER" |
| V4 | Open an anime from **Anime Catalogs** | Note the ID shown in the URL (`kitsu:`, `mal:`, `anilist:`…). Only `tt` / `kitsu:` IDs are expected to get badges; record which catalogs fail |
| V5 | Open a non-anime series (e.g. Game of Thrones) | No filler entry; other addons' streams load normally |
| V6 | Open **Blue Lock** | No badge, or a correct Blue Lock badge — never "Black Clover" |
| V7 | Redeploy **without** `MAINTENANCE_MODE` | Every episode shows "🚧 ADDON DISABLED" |
| V8 | Addon config page: untick FILLER, reinstall → filler episode | No filler entry; canon episodes still labelled |
| V9 | Enable the "Filler Check" subtitle track on a filler episode | Badge text appears ~2s into playback |
| V10 | Vercel → Logs while clicking episodes | No unhandled errors; any `Deadline hit` lines name the ID |

### 2.2 Local self-host

| ID | Steps | Expected |
|---|---|---|
| L1 | `npm install && npm start` in `stremio-addon/` | Banner printed, port 7000 |
| L2 | Install `http://127.0.0.1:7000/manifest.json` → Naruto ep 136 | "⛔ FILLER" (no maintenance message, no env var needed) |
| L3 | Disconnect the internet → open a Kitsu-catalog episode not opened before | Empty answer within ~10s, Stremio stays responsive |

### 2.3 Website (after deploy)

| ID | Steps | Expected |
|---|---|---|
| WS1 | Home → Contact form → send a message | Toast "Message sent!"; a `[Contact]` issue appears on GitHub |
| WS2 | Send 4 messages quickly | 4th shows the error toast (rate limit) |
| WS3 | If WS1 fails: Vercel → Logs | `[report] GITHUB_TOKEN is not set` → add env var; `GitHub issue creation failed: 401` → renew token; `403/404` → token needs Issues: write on this repo |
| WS4 | Browser extension → report a bug | `[Bug Report] …` issue created |
| WS5 | `/blog/stremio-disabled` | Vercel steps mention the `MAINTENANCE_MODE=false` env var; "Stuck on loading" section present; "Updated December 2, 2026" |
| WS6 | Every link on the blog page | No 404 |

### 2.4 Weekly bundle job

| ID | Steps | Expected |
|---|---|---|
| J1 | Actions → **Update Stremio Bundles** → Run workflow | PR updates the bundles in both `website/api/stremio/lib` and `stremio-addon/lib` |
| J2 | Job log | `MISMATCH (page is "…") — skipped` lines list any slug collisions; count should be small and explainable |
| J3 | After J1: `completedAnime.json` | `blue-lock` key no longer holds Black Clover Film data |
| J4 | Tests on the bundle PR | Green. Note: PRs opened with the default `GITHUB_TOKEN` don't trigger other workflows — run **Tests** manually on that branch |

---

## 3. Planned: public addon re-enable (acceptance criteria)

Not built yet. These define "done" for the GitHub Pages / filtered-`idPrefixes` design.

| ID | Scenario | Expected |
|---|---|---|
| P1 | Manifest `idPrefixes` | Only anime IDs (`tt…:`, `kitsu:…:`); no bare `tt` |
| P2 | Open a non-anime series with the addon installed | Browser devtools / proxy shows **no request** to the addon host |
| P3 | Open an anime episode | Request goes to the addon host and returns the badge |
| P4 | Static file with `:` in its name on GitHub Pages (`/stream/series/tt0988824:1:57.json`) | Served with 200 and JSON content |
| P5 | CORS on GitHub Pages | `Access-Control-Allow-Origin: *` present (Stremio Web needs it) |
| P6 | New show added to the weekly bundle | Appears for an existing install after Stremio refreshes the manifest; record how long that takes |
| P7 | Vercel usage page for the website account | Addon traffic contributes **zero** edge requests |
| P8 | Kill switch | Replacing the manifest/streams with the disabled stub takes effect after one deploy |
