/**
 * End-to-end: only a refresh token is configured (no static access token).
 * The server must exchange it at the token endpoint, cache the result, and send
 * the fresh access token to the Blogger API. Google is never called: both
 * endpoints point at a local mock through GOOGLE_TOKEN_ENDPOINT / BLOGGER_API_BASE.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { postsToCsv } from '../client/src/core/schema.js';
import { freePort } from './helpers/free-port.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP_PORT = await freePort();
const BASE = `http://127.0.0.1:${APP_PORT}`;
const BLOG_ID = '5263910527301506778';

const ARTICLE = '<h2>جدولة المنشورات باحتراف</h2>\n<p>هذا نص عربي كامل مع <strong>وسوم HTML</strong> وعلامات تنصيص "مزدوجة" وفاصلة, داخل المتن.</p>\n<ul><li>نقطة أولى</li><li>نقطة ثانية</li></ul>';

const CSV = postsToCsv([
  { post_id: 'blog-live-1', platform: 'blogger', scheduled_at_iso: '2026-12-21T09:00:00+02:00', notify_before_min: '10', title: 'مقال تجريبي', text: ARTICLE, media_ref: '', extra_json: JSON.stringify({ blog_id: BLOG_ID, is_draft: false }), status: 'pending' },
  { post_id: 'blog-draft-1', platform: 'blogger', scheduled_at_iso: '2026-12-21T10:00:00+02:00', notify_before_min: '10', title: 'مسودة', text: '<p>مسودة</p>', media_ref: '', extra_json: JSON.stringify({ blog_id: BLOG_ID, is_draft: true }), status: 'pending' },
  // no blog_id in the row: it must come from BLOGGER_BLOG_ID in .env
  { post_id: 'blog-env-1', platform: 'blogger', scheduled_at_iso: '2026-12-21T11:00:00+02:00', notify_before_min: '10', title: 'بلا معرّف في الملف', text: '<p>يعتمد على .env</p>', media_ref: '', extra_json: '{}', status: 'pending' },
]);

async function waitForServer(timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return await res.json();
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('server did not start');
}

test('Blogger publishes with a refresh token only (mock Google)', async (t) => {
  const requests = [];
  const mock = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      requests.push({ url: req.url, method: req.method, headers: req.headers, body });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/token') {
        res.end(JSON.stringify({ access_token: 'mock-access-123', expires_in: 3599, token_type: 'Bearer' }));
        return;
      }
      if (req.url.startsWith('/blogger/v3/blogs/') && req.url.includes('/posts/')) {
        res.end(JSON.stringify({ id: 'blogpost-1', status: 'LIVE' }));
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const mockPort = mock.address().port;
  t.after(() => mock.close());

  const dataDir = mkdtempSync(resolve(tmpdir(), 'omni-blog-'));
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(APP_PORT),
      HOST: '127.0.0.1',
      OMNI_STATE_DRIVER: 'json',
      OMNI_DATA_DIR: dataDir,
      NOTIFY_TICK_SECONDS: '3600',
      // refresh flow only - no static access token
      BLOGGER_ACCESS_TOKEN: '',
      GOOGLE_CLIENT_ID: 'client-xyz.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'client-secret-xyz',
      BLOGGER_REFRESH_TOKEN: 'refresh-abc',
      GOOGLE_TOKEN_ENDPOINT: `http://127.0.0.1:${mockPort}/token`,
      BLOGGER_API_BASE: `http://127.0.0.1:${mockPort}/blogger/v3`,
      BLOGGER_BLOG_ID: BLOG_ID,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (c) => { stderr += c.toString(); });
  t.after(() => {
    child.kill('SIGTERM');
    rmSync(dataDir, { recursive: true, force: true });
  });

  await waitForServer().catch((error) => { throw new Error(`${error.message}\n${stderr}`); });

  const imported = await (await fetch(`${BASE}/api/posts/import`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv: CSV }),
  })).json();
  assert.equal(imported.ok, true, JSON.stringify(imported.errors ?? imported));
  assert.equal(imported.summary.added, 3);

  const status = await (await fetch(`${BASE}/api/auth/google`)).json();
  assert.equal(status.status.refresh_ready, true);
  assert.equal(status.status.mode, 'refresh');
  assert.equal(status.status.static_token, false);
  assert.equal(JSON.stringify(status).includes('refresh-abc'), false, 'the refresh token must never come back over the API');
  assert.equal(JSON.stringify(status).includes('client-secret-xyz'), false);

  await t.test('publishing a live post uses the exchanged access token', async () => {
    const res = await fetch(`${BASE}/api/posts/blog-live-1/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.executed, true);
    assert.equal(body.result.ok, true);
    assert.equal(body.post.status, 'published');

    const tokenCalls = requests.filter((r) => r.url === '/token');
    assert.equal(tokenCalls.length, 1);
    const form = new URLSearchParams(tokenCalls[0].body);
    assert.equal(form.get('grant_type'), 'refresh_token');
    assert.equal(form.get('refresh_token'), 'refresh-abc');
    assert.equal(form.get('client_id'), 'client-xyz.apps.googleusercontent.com');
    assert.equal(form.get('client_secret'), 'client-secret-xyz');

    const postCall = requests.find((r) => r.url.startsWith('/blogger/v3/blogs/'));
    assert.ok(postCall, 'the Blogger API must be called');
    assert.equal(postCall.headers.authorization, 'Bearer mock-access-123');
    assert.ok(postCall.url.includes(`/blogs/${BLOG_ID}/posts/`));
    assert.ok(postCall.url.includes('isDraft=false'), postCall.url);

    const sent = JSON.parse(postCall.body);
    assert.equal(sent.title, 'مقال تجريبي');
    assert.equal(sent.content, ARTICLE, 'HTML content must go as-is, byte for byte');
  });

  await t.test('the second publish reuses the cached access token', async () => {
    const res = await fetch(`${BASE}/api/posts/blog-draft-1/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.executed, true);
    assert.equal(requests.filter((r) => r.url === '/token').length, 1, 'token endpoint must not be hit again');
    const draftCall = requests.filter((r) => r.url.startsWith('/blogger/v3/blogs/')).at(-1);
    assert.ok(draftCall.url.includes('isDraft=true'), draftCall.url);
  });

  await t.test('a row without blog_id uses BLOGGER_BLOG_ID from .env', async () => {
    const res = await fetch(`${BASE}/api/posts/blog-env-1/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.executed, true);
    const call = requests.filter((r) => r.url.startsWith('/blogger/v3/blogs/')).at(-1);
    assert.ok(call.url.includes(`/blogs/${BLOG_ID}/posts/`), call.url);
    assert.equal(JSON.parse(call.body).content, '<p>يعتمد على .env</p>');
    // no is_draft in the row -> Blogger gets a draft by default
    assert.ok(call.url.includes('isDraft=true'), call.url);
  });

  await t.test('a forced refresh works on demand', async () => {
    const res = await fetch(`${BASE}/api/auth/google/refresh`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.ok, true);
    assert.equal(body.source, 'refresh');
    assert.equal(requests.filter((r) => r.url === '/token').length, 2);
  });
});
