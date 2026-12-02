/**
 * Contact / bug-report endpoint (app/api/report/route.js).
 * GitHub is faked by replacing globalThis.fetch.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { POST, OPTIONS } from '../app/api/report/route.js';

let ipCounter = 0;
function request(body, { ip = `10.0.0.${++ipCounter}`, raw } = {}) {
  return new Request('http://localhost/api/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
    body: raw ?? JSON.stringify(body),
  });
}

function fakeGitHub({ existing = 0, createStatus = 201 } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('/search/issues')) {
      return Response.json({ total_count: existing });
    }
    return new Response(createStatus < 300 ? '{}' : 'Bad credentials', { status: createStatus });
  };
  return calls;
}

const realFetch = globalThis.fetch;
test.beforeEach(() => { process.env.GITHUB_TOKEN = 'test-token'; });
test.afterEach(() => { globalThis.fetch = realFetch; delete process.env.GITHUB_TOKEN; });

test('contact form message creates a [Contact] issue', async () => {
  const calls = fakeGitHub();
  const res = await POST(request({ name: 'Ada', email: 'ada@example.com', message: 'Hello' }));

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(calls.length, 1, 'contact messages skip the duplicate search');
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.title, '[Contact] Message from Ada');
  assert.match(sent.body, /\*\*Message:\*\* Hello/);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-token');
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
});

test('extension bug report is titled with anime + version', async () => {
  const calls = fakeGitHub();
  await POST(request({ message: 'wrong badge', detected_anime: 'Naruto', extension_version: '2.8.2' }));

  const create = calls.find((c) => c.url.endsWith('/issues'));
  assert.equal(JSON.parse(create.init.body).title, '[Bug Report] Naruto — 2.8.2');
});

test('site report is deduplicated against open issues', async () => {
  const calls = fakeGitHub({ existing: 1 });
  const res = await POST(request({ message: '[SITE REPORT] broken', site_url: 'https://example.com/watch' }));

  assert.deepEqual(await res.json(), { ok: true, duplicate: true });
  assert.ok(!calls.some((c) => c.url.endsWith('/issues')), 'no new issue for a duplicate');
  assert.match(decodeURIComponent(calls[0].url), /\[Site Report\] Doesn't work on example\.com/);
});

test('missing message → 400', async () => {
  fakeGitHub();
  const res = await POST(request({ name: 'x', message: '   ' }));
  assert.equal(res.status, 400);
});

test('invalid JSON → 400', async () => {
  fakeGitHub();
  const res = await POST(request(null, { raw: '{not json' }));
  assert.equal(res.status, 400);
});

test('GITHUB_TOKEN not configured → 500 "Server misconfigured"', async () => {
  delete process.env.GITHUB_TOKEN;
  const res = await POST(request({ message: 'hi' }));
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'Server misconfigured' });
});

test('GitHub rejects the token → 502 (expired/revoked token)', async () => {
  fakeGitHub({ createStatus: 401 });
  const res = await POST(request({ message: 'hi' }));
  assert.equal(res.status, 502);
});

test('rate limit: 4th request from the same IP within 10 minutes → 429', async () => {
  fakeGitHub();
  const statuses = [];
  for (let i = 0; i < 4; i++) statuses.push((await POST(request({ message: `m${i}` }, { ip: '192.0.2.99' }))).status);
  assert.deepEqual(statuses, [200, 200, 200, 429]);
});

test('CORS preflight', async () => {
  const res = await OPTIONS();
  assert.equal(res.status, 200);
  assert.match(res.headers.get('access-control-allow-methods'), /POST/);
});
