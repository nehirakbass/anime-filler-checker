/**
 * Anime Filler Checker — Filler data fetching & parsing
 *
 * 3-tier lookup:
 *   1. completedAnime.json — Full episode data for finished anime (no network)
 *   2. showList.json       — Whitelist of every AnimeFillerList show
 *   3. AnimeFillerList.com — Live scrape only for ongoing shows in the whitelist
 *
 * Bundles are regenerated weekly by website/scripts/scrape-all-shows.js.
 */

const { fetchWithTimeout: fetch } = require("./http");
const { kvGet, kvSet } = require("./kvCache");

let completedAnime, showList;
try {
  completedAnime = require("./completedAnime.json");
} catch {
  completedAnime = {};
}
try {
  showList = require("./showList.json");
} catch {
  showList = { shows: [], __nameLookup: {} };
}

const CACHE_TTL     = 1000 * 60 * 60 * 24 * 14; // 14 days (ms, for in-memory)
const MAL_CACHE_TTL = 1000 * 60 * 60 * 24 * 5;  // 5 days
const FILLER_KV_TTL = 60 * 60 * 24 * 14;         // 14 days (seconds, for KV)
const MAL_KV_TTL    = 60 * 60 * 24 * 5;          // 5 days

// In-memory caches
const fillerCache = new Map();
const malCache = new Map();

// Cache stats (shared bucket with addon.js — just log here)
function logCacheEvent(type, label) {
  if (type === "miss") console.log(`[CACHE MISS] filler:${label}`);
  else if (process.env.AFC_CACHE_DEBUG === "1")
    console.log(`[CACHE HIT]  filler:${label}`);
}

/* ═══════════════════════════════════════════════════
 *  SLUG BUILDER
 * ═══════════════════════════════════════════════════ */
function buildSlug(animeName) {
  return animeName
    .toLowerCase()
    .replace(/['']/g, "")
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/* ═══════════════════════════════════════════════════
 *  FETCH + PARSE (regex only)
 * ═══════════════════════════════════════════════════ */
function normalizeName(name) {
  return name
    .toLowerCase()
    .replace(/\s*\([\s\S]*?\)\s*/g, "")
    .replace(/\s*(filler list|episode list|filler guide)\s*$/i, "")
    .replace(/[^a-z0-9]/g, "");
}

/** Find a slug in a bundle's __nameLookup (exact, then fuzzy). */
function lookupBundle(bundle, animeName) {
  if (!bundle || !bundle.__nameLookup) return null;
  const norm = normalizeName(animeName);
  if (bundle.__nameLookup[norm]) return bundle.__nameLookup[norm];

  let bestSlug = null;
  let bestScore = 0;
  for (const [key, slug] of Object.entries(bundle.__nameLookup)) {
    const score = similarity(norm, key);
    if (score > bestScore) {
      bestScore = score;
      bestSlug = slug;
    }
  }
  return bestScore >= 0.55 ? bestSlug : null;
}

function bundleToRuntime(entry) {
  const episodes = {};
  for (const ep of entry.episodes) {
    episodes[ep.number] = {
      number: ep.number,
      title: decodeHtmlEntities(ep.title || ""),
      type: ep.type,
    };
  }
  return {
    showTitle: entry.title,
    episodes,
    totalEpisodes: entry.totalEpisodes,
    source: "bundle",
  };
}

async function scrapeShow(slug) {
  try {
    const url = `https://www.animefillerlist.com/shows/${encodeURIComponent(slug)}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = parseWithRegex(await res.text(), url);
    return data && data.totalEpisodes > 0 ? data : null;
  } catch {
    return null;
  }
}

async function fetchFillerData(animeName) {
  const slug = buildSlug(animeName);
  const kvKey = `afc:filler:${slug}`;

  // 0. In-memory cache
  const memCached = fillerCache.get(slug);
  if (memCached && Date.now() - memCached.ts < CACHE_TTL) {
    logCacheEvent("hit", slug);
    return memCached.data;
  }

  // 0.5. KV (persistent across cold starts, if configured)
  const kvCached = await kvGet(kvKey);
  if (kvCached === "__null__") {
    fillerCache.set(slug, { data: null, ts: Date.now() });
    return null;
  }
  if (kvCached) {
    logCacheEvent("hit", `kv:${slug}`);
    fillerCache.set(slug, { data: kvCached, ts: Date.now() });
    return kvCached;
  }

  logCacheEvent("miss", slug);

  const remember = async (data) => {
    fillerCache.set(slug, { data, ts: Date.now() });
    await kvSet(kvKey, data ?? "__null__", data ? FILLER_KV_TTL : 60 * 60 * 6);
    return data;
  };

  // 1. Completed-anime bundle — no network at all
  // A direct slug hit only counts if the stored title is the same show —
  // some bundle entries sit under another show's slug (see scraper).
  const direct = completedAnime[slug];
  const directOk =
    direct && similarity(normalizeName(direct.title), normalizeName(animeName)) >= 0.5;
  const completedSlug = directOk ? slug : lookupBundle(completedAnime, animeName);
  if (completedSlug && completedAnime[completedSlug]) {
    return remember(bundleToRuntime(completedAnime[completedSlug]));
  }

  // 2. Whitelist — if the show isn't on AnimeFillerList, stop here
  const showSlug = lookupBundle(showList, animeName);
  if (!showSlug) return remember(null);

  // 3. Live scrape for ongoing shows
  let data = await scrapeShow(showSlug);
  if (!data && showSlug !== slug) data = await scrapeShow(slug);
  return remember(data);
}

/**
 * Decode common HTML entities back to real characters.
 */
function decodeHtmlEntities(str) {
  return str
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/**
 * Parse AnimeFillerList show page using regex.
 */
function parseWithRegex(html, url) {
  const episodes = {};

  const titleMatch = html.match(/<h1[^>]*>\s*([\s\S]*?)\s*<\/h1>/i);
  const showTitle = titleMatch
    ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, "").trim())
    : "Unknown";

  const rowRegex =
    /<tr[^>]*class\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;

  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const rowClass = rowMatch[1].toLowerCase();
    const rowContent = rowMatch[2];

    const tdRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    const cells = [];
    let tdMatch;
    while ((tdMatch = tdRegex.exec(rowContent)) !== null) {
      cells.push(decodeHtmlEntities(tdMatch[1].replace(/<[^>]+>/g, "").trim()));
    }

    if (cells.length < 2) continue;
    const num = parseInt(cells[0], 10);
    if (isNaN(num)) continue;

    const title = cells[1] || "";
    const typeText = (cells[2] || "").toLowerCase();

    let type = "unknown";
    if (
      rowClass.includes("manga_canon") ||
      rowClass.includes("manga-canon")
    ) {
      type = "canon";
    } else if (
      rowClass.includes("mixed_canon") ||
      rowClass.includes("mixed-canon") ||
      rowClass.includes("mixed")
    ) {
      type = "mixed";
    } else if (rowClass.includes("filler")) {
      type = "filler";
    } else if (
      rowClass.includes("anime_canon") ||
      rowClass.includes("anime-canon")
    ) {
      type = "anime_canon";
    } else if (typeText.includes("manga canon")) {
      type = "canon";
    } else if (typeText.includes("mixed")) {
      type = "mixed";
    } else if (typeText.includes("filler")) {
      type = "filler";
    } else if (typeText.includes("anime canon")) {
      type = "anime_canon";
    } else if (typeText.includes("canon")) {
      type = "canon";
    }

    episodes[num] = { number: num, title, type };
  }

  return {
    showTitle,
    episodes,
    url,
    totalEpisodes: Object.keys(episodes).length,
  };
}

/* ═══════════════════════════════════════════════════
 *  STRING SIMILARITY (Dice coefficient)
 * ═══════════════════════════════════════════════════ */
function similarity(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigrams = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const bi = a.substring(i, i + 2);
    bigrams.set(bi, (bigrams.get(bi) || 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bi = b.substring(i, i + 2);
    const count = bigrams.get(bi) || 0;
    if (count > 0) {
      bigrams.set(bi, count - 1);
      hits++;
    }
  }
  return (2 * hits) / (a.length + b.length - 2);
}

/* ═══════════════════════════════════════════════════
 *  JIKAN (MAL) API
 * ═══════════════════════════════════════════════════ */
async function fetchMALData(animeName) {
  const cleanName = animeName
    .replace(/\s*(Filler List|Episode List|Filler Guide)\s*$/i, "")
    .trim();
  const cacheKey = cleanName.toLowerCase().replace(/[^a-z0-9]/g, "");
  const kvKey = `afc:mal:${cacheKey}`;

  // 1. In-memory
  const memCached = malCache.get(cacheKey);
  if (memCached && Date.now() - memCached.ts < MAL_CACHE_TTL) return memCached.data;

  // 2. KV
  const kvCached = await kvGet(kvKey);
  if (kvCached) {
    malCache.set(cacheKey, { data: kvCached, ts: Date.now() });
    return kvCached;
  }

  // 3. Jikan API
  try {
    const url = `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(cleanName)}&type=tv&limit=1`;
    const res = await fetch(url);
    if (!res.ok) return null;

    const json = await res.json();
    const anime = json.data?.[0];
    if (!anime) return null;

    const result = {
      mal_id: anime.mal_id,
      score: anime.score,
      members: anime.members,
      status: anime.status,
      episodes: anime.episodes,
      image: anime.images?.jpg?.large_image_url || null,
      mal_url: anime.url,
      synopsis: anime.synopsis,
      genres: (anime.genres || []).map((g) => g.name),
    };

    malCache.set(cacheKey, { data: result, ts: Date.now() });
    await kvSet(kvKey, result, MAL_KV_TTL);
    return result;
  } catch {
    return null;
  }
}

/* ═══════════════════════════════════════════════════
 *  Filler statistics for a show
 * ═══════════════════════════════════════════════════ */
function getFillerStats(episodes) {
  const stats = { canon: 0, filler: 0, mixed: 0, anime_canon: 0, unknown: 0 };
  for (const ep of Object.values(episodes)) {
    stats[ep.type] = (stats[ep.type] || 0) + 1;
  }
  const total = Object.keys(episodes).length;
  stats.total = total;
  stats.fillerPercent = total > 0 ? Math.round((stats.filler / total) * 100) : 0;
  return stats;
}

module.exports = {
  buildSlug,
  fetchFillerData,
  fetchMALData,
  getFillerStats,
  similarity,
};
