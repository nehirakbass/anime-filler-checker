/**
 * fetch with a hard timeout.
 *
 * Without one, a slow or stalled upstream (Kitsu, Cinemeta, AnimeFillerList)
 * keeps the request open until the host kills the function, and Stremio
 * shows an endless loading spinner for the episode.
 */

const fetch = require("node-fetch");

const DEFAULT_TIMEOUT_MS = 5000;

function fetchWithTimeout(url, options = {}) {
  return fetch(url, { timeout: DEFAULT_TIMEOUT_MS, ...options });
}

module.exports = { fetchWithTimeout, DEFAULT_TIMEOUT_MS };
