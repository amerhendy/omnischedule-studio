/**
 * The permalink workaround: publish with the slug as the title, then patch the
 * real title in a second call. Verified against a local mock, never Google.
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
const ARTICLE = '<h2>مقال</h2>\n<p>نص عربي كامل.</p>';

const CSV = postsToCsv([
  {
    post_id: 'swap-ok', platform: 'blogger', scheduled_at_iso: '2026-12-22T09:00:00+02:00', notify_before_min: '10',
    title: 'العنوان الحقيقي', text: ARTICLE, media_ref: '',
    extra_json: JSON.stringify({
      blog_id: BLOG_ID, permalink: 'my-slug', permalink_title_swap: true, is_draft: false,
      labels: ['تقنية'], seo_title: 'عنوان SEO', meta_description: 'وصف',
      keywords_primary: ['جدولة'], internal_links: ['سابق|https://blog.example.com/a.html'],
    }),
    status: 'pending',
  },
  {
    post_id: 'plain', platform: 'blogger', scheduled_at_iso: '2026-12-22T10:00:00+02:00', notify_before_min: '10',
    title: 'عنوان عادي', text: '<p>عادي</p>', media_ref: '',
    extra_json: JSON.stringify({ blog_id: BLOG_ID, permalink: 'other-slug', is_draft: false }), status: 'pending',
  },
  {
    post_id: 'swap-fail', platform: 'blogger', scheduled_at_iso: '2026-12-22T11:00:00+02:00', notify_before_min: '10',
    title: 'عنوان سيفشل تعديله', text: '<p>سيفشل</p>', media_ref: '',
    extra_json: JSON.stringify({ blog_id: BLOG_ID, permalink: 'fail-slug', permalink_title_swap: true }), status: 'pending',
  },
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

test('Blogger permalink workaround (two calls) against a mock', async (t) => {
  const requests = [];
  let counter = 0;
  const mock = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0];
      requests.push({ method: req.method, path, url: req.url, headers: req.headers, body });
      res.setHeader('content-type', 'application/json');
      if (path === '/token') {
        res.end(JSON.stringify({ access_token: 'mock-access', expires_in: 3599 }));
        return;
      }
      if (req.method === 'POST' && /\/blogs\/\d+\/posts\/?$/.test(path)) {
        const payload = JSON.parse(body);
        const id = payload.title === 'fail-slug' ? 'bp-fail' : `bp-${++counter}`;
        res.end(JSON.stringify({ id, url: `https://blog.example.com/2026/12/${encodeURIComponent(payload.title)}.html`, title: payload.title }));
        return;
      }
      if (req.method === 'PUT' && /\/blogs\/\d+\/posts\/[^/]+$/.test(path)) {
        const id = path.split('/').pop();
        if (id === 'bp-fail') {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: { message: 'boom' } }));
          return;
        }
        res.end(JSON.stringify({ ...JSON.parse(body), id }));
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const mockPort = mock.address().port;
  t.after(() => mock.close());

  const dataDir = mkdtempSync(resolve(tmpdir(), 'omni-swap-'));
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(APP_PORT), HOST: '127.0.0.1', OMNI_STATE_DRIVER: 'json', OMNI_DATA_DIR: dataDir, NOTIFY_TICK_SECONDS: '3600',
      BLOGGER_ACCESS_TOKEN: '',
      GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'csecret', BLOGGER_REFRESH_TOKEN: 'refresh',
      GOOGLE_TOKEN_ENDPOINT: `http://127.0.0.1:${mockPort}/token`,
      BLOGGER_API_BASE: `http://127.0.0.1:${mockPort}/blogger/v3`,
      BLOGGER_BLOG_ID: BLOG_ID,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (c) => { stderr += c.toString(); });
  t.after(() => { child.kill('SIGTERM'); rmSync(dataDir, { recursive: true, force: true }); });

  await waitForServer().catch((error) => { throw new Error(`${error.message}\n${stderr}`); });

  const imported = await (await fetch(`${BASE}/api/posts/import`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv: CSV }),
  })).json();
  assert.equal(imported.ok, true, JSON.stringify(imported.errors ?? imported));
  assert.equal(imported.summary.added, 3);

  await t.test('publishes under the slug, then patches the real title', async () => {
    const before = requests.length;
    const res = await fetch(`${BASE}/api/posts/swap-ok/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.executed, true);
    assert.equal(body.two_step, true);
    assert.equal(body.outcome.ok, true);
    assert.equal(body.outcome.live_url, 'https://blog.example.com/2026/12/my-slug.html');
    assert.equal(body.post.status, 'published');
    assert.ok(body.post.history.at(-1).note.includes('my-slug'));

    const calls = requests.slice(before).filter((r) => r.path.includes('/blogs/'));
    assert.equal(calls.length, 2, 'exactly two Blogger calls');
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[1].method, 'PUT');
    assert.ok(calls[1].path.endsWith('/posts/bp-1'), calls[1].path);

    const firstBody = JSON.parse(calls[0].body);
    const patchBody = JSON.parse(calls[1].body);
    assert.equal(firstBody.title, 'my-slug', 'first call carries the slug as the title');
    assert.equal(patchBody.title, 'العنوان الحقيقي', 'second call restores the real title');
    assert.equal(patchBody.content, firstBody.content, 'content is identical in both calls');
    assert.ok(firstBody.content.includes('https://blog.example.com/a.html'), 'internal links are merged into the content');
    assert.deepEqual(patchBody.labels, ['تقنية']);
    assert.ok(calls[0].url.includes('isDraft=false'));
    assert.equal(calls[0].headers.authorization, 'Bearer mock-access');
    assert.equal(calls[1].headers.authorization, 'Bearer mock-access');
  });

  await t.test('without the flag it stays a single call with the real title', async () => {
    const before = requests.length;
    const res = await fetch(`${BASE}/api/posts/plain/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.two_step, undefined);
    const calls = requests.slice(before).filter((r) => r.path.includes('/blogs/'));
    assert.equal(calls.length, 1);
    assert.equal(JSON.parse(calls[0].body).title, 'عنوان عادي');
    assert.equal(body.post.status, 'published');
  });

  await t.test('a failed title patch is loud and marks the post failed', async () => {
    const res = await fetch(`${BASE}/api/posts/swap-fail/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 502, JSON.stringify(body));
    assert.equal(body.two_step, true);
    assert.equal(body.outcome.stage, 'patch');
    assert.equal(body.outcome.live_with_slug, true);
    assert.match(body.error, /العنوان المؤقت/);
    assert.match(body.error, /fail-slug/);
    assert.match(body.error, /blog\.example\.com/);
    assert.match(body.hint, /حيّ/);
    assert.equal(body.post.status, 'failed');
    assert.match(body.post.history.at(-1).note, /العنوان المؤقت/);
  });
});
