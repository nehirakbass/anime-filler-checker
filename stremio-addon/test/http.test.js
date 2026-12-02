/**
 * HTTP layer — the Vercel function (api/[...path].js) and the local server
 * (index.js), exercised over real sockets.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");
const { loadAddon, makeFetch } = require("./helpers");

async function serve(handler) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

test("Vercel handler, maintenance ON: static disabled stream + CDN cache headers", async () => {
  const handler = loadAddon({ module: "handler", env: { MAINTENANCE_MODE: undefined } });
  const srv = await serve(handler);
  try {
    const res = await fetch(`${srv.base}/stream/series/tt0988824:1:1.json`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    assert.match(res.headers.get("cache-control"), /s-maxage=3600/);
    assert.match(body.streams[0].name, /ADDON DISABLED/);

    const subs = await (await fetch(`${srv.base}/subtitles/series/tt0988824:1:1.json`)).json();
    assert.deepEqual(subs, { subtitles: [] });
  } finally {
    await srv.close();
  }
});

test("Vercel handler, maintenance OFF: routes to the addon and serves the manifest", async () => {
  const fetchStub = makeFetch({ "kitsu.app": { data: { attributes: { canonicalTitle: "Naruto" } } } });
  const handler = loadAddon({ module: "handler", fetch: fetchStub, env: { MAINTENANCE_MODE: "false" } });
  const srv = await serve(handler);
  try {
    const manifest = await (await fetch(`${srv.base}/manifest.json`)).json();
    assert.equal(manifest.id, "community.animefiller");

    const { streams } = await (await fetch(`${srv.base}/stream/series/kitsu:11:136.json`)).json();
    assert.equal(streams[0].name, "⛔ FILLER");

    const notFound = await fetch(`${srv.base}/nope`);
    assert.equal(notFound.status, 404);

    const preflight = await fetch(`${srv.base}/manifest.json`, { method: "OPTIONS" });
    assert.equal(preflight.status, 200);
  } finally {
    await srv.close();
  }
});

test("Local server (npm start): maintenance is OFF by default", async () => {
  const port = 17000 + Math.floor(Math.random() * 1000);
  const env = { ...process.env, PORT: String(port) };
  delete env.MAINTENANCE_MODE;
  const child = spawn(process.execPath, [path.join(__dirname, "..", "index.js")], { env, stdio: "ignore" });
  try {
    let manifest;
    for (let i = 0; i < 50 && !manifest; i++) {
      try {
        manifest = await (await fetch(`http://127.0.0.1:${port}/manifest.json`)).json();
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    assert.ok(manifest, "local server did not start");

    // No network in CI is fine: we only care that it is not the maintenance stub
    const body = await (await fetch(`http://127.0.0.1:${port}/stream/series/kitsu:11:136.json`)).json();
    assert.ok(!JSON.stringify(body).includes("ADDON DISABLED"));
  } finally {
    child.kill();
  }
});
