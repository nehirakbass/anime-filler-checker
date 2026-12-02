/**
 * Test helpers: load the addon with a fake `node-fetch` and chosen env vars.
 *
 * Every upstream (Kitsu, Cinemeta, AnimeFillerList) goes through node-fetch,
 * so swapping that one module lets the tests run offline and deterministic.
 */

const path = require("path");

const ROOT = path.join(__dirname, "..");
const NODE_FETCH = require.resolve("node-fetch", { paths: [ROOT] });

function clearAddonModules() {
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(path.join(ROOT, "lib")) || key.startsWith(path.join(ROOT, "api")) || key === NODE_FETCH) {
      delete require.cache[key];
    }
  }
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function htmlResponse(html, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => html, json: async () => ({}) };
}

/** Cinemeta-style meta with `seasons` = [episodeCountS1, episodeCountS2, ...] */
function cinemetaMeta(name, seasons = []) {
  const videos = [];
  seasons.forEach((count, s) => {
    for (let e = 1; e <= count; e++) videos.push({ season: s + 1, episode: e });
  });
  return { meta: { name, videos } };
}

/**
 * Default fake upstream. `routes` maps a URL substring to a response factory
 * (or a plain object, served as JSON). Unmatched URLs answer 404.
 */
function makeFetch(routes = {}) {
  const calls = [];
  const fakeFetch = async (url, options = {}) => {
    calls.push({ url, options });
    for (const [needle, handler] of Object.entries(routes)) {
      if (url.includes(needle)) {
        return typeof handler === "function" ? handler(url, options) : jsonResponse(handler);
      }
    }
    return jsonResponse({}, 404);
  };
  fakeFetch.calls = calls;
  return fakeFetch;
}

/**
 * Load a fresh copy of the addon.
 * @param {object} opts
 * @param {Function} [opts.fetch] fake fetch (defaults to one that 404s everything)
 * @param {object} [opts.env] env vars to set while loading (undefined = delete)
 * @param {string} [opts.module] which module to return: "addon" | "fillerData" | "handler"
 */
function loadAddon({ fetch = makeFetch(), env = {}, module = "addon" } = {}) {
  clearAddonModules();
  const saved = {};
  for (const [k, v] of Object.entries(env)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  require.cache[NODE_FETCH] = { id: NODE_FETCH, filename: NODE_FETCH, loaded: true, exports: fetch };
  try {
    if (module === "fillerData") return require(path.join(ROOT, "lib/fillerData"));
    if (module === "handler") return require(path.join(ROOT, "api/[...path].js"));
    return require(path.join(ROOT, "lib/addon"));
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/** Load the addon with maintenance off and return its Stremio interface. */
function loadInterface(opts = {}) {
  const builder = loadAddon({ ...opts, env: { MAINTENANCE_MODE: "false", ...(opts.env || {}) } });
  return builder.getInterface();
}

module.exports = {
  ROOT,
  jsonResponse,
  htmlResponse,
  cinemetaMeta,
  makeFetch,
  loadAddon,
  loadInterface,
};
