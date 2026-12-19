/**
 * Facebook Page photo posts with a local file, against a mock Graph API.
 * Proves the multipart upload (bytes + published=false), the follow-up feed call
 * that attaches the photo, the absolute-path case, the 10 MB refusal, and that a
 * file that vanished after import blocks the publish with zero calls.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { postsToCsv } from '../client/src/core/schema.js';
import { freePort } from './helpers/free-port.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP_PORT = await freePort();
const BASE = `http://127.0.0.1:${APP_PORT}`;
const PAGE = '1029384756';

const MEDIA = mkdtempSync(resolve(tmpdir(), 'omni-fb-media-'));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 11, 22, 33, 44]);
writeFileSync(resolve(MEDIA, 'page-photo.png'), PNG);
const ABSOLUTE = resolve(mkdtempSync(resolve(tmpdir(), 'omni-fb-abs-')), 'outside.png');
writeFileSync(ABSOLUTE, PNG);
const VANISHING = resolve(MEDIA, 'vanish.png');
writeFileSync(VANISHING, PNG);
// 11 MB: over the photos edge limit.
writeFileSync(resolve(MEDIA, 'huge.jpg'), Buffer.alloc(11 * 1024 * 1024, 7));

const CSV = postsToCsv([
  { post_id: 'fb-file', platform: 'facebook', scheduled_at_iso: '2026-12-23T09:00:00+02:00', notify_before_min: '10', title: '', text: 'منشور بصورة من مجلد الوسائط', media_ref: 'page-photo.png', extra_json: JSON.stringify({ page_id: PAGE }), status: 'pending' },
  { post_id: 'fb-abs', platform: 'facebook', scheduled_at_iso: '2026-12-23T10:00:00+02:00', notify_before_min: '10', title: '', text: 'صورة بمسار مطلق', media_ref: ABSOLUTE, extra_json: JSON.stringify({ page_id: PAGE }), status: 'pending' },
  { post_id: 'fb-vanish', platform: 'facebook', scheduled_at_iso: '2026-12-23T11:00:00+02:00', notify_before_min: '10', title: '', text: 'صورة ستُحذف', media_ref: 'vanish.png', extra_json: JSON.stringify({ page_id: PAGE }), status: 'pending' },
  { post_id: 'fb-huge', platform: 'facebook', scheduled_at_iso: '2026-12-23T12:00:00+02:00', notify_before_min: '10', title: '', text: 'صورة كبيرة', media_ref: 'huge.jpg', extra_json: JSON.stringify({ page_id: PAGE }), status: 'pending' },
]);

async function waitForServer(port, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return await res.json();
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('server did not start');
}

test('Facebook uploads a local picture as multipart bytes, then posts it', async (t) => {
  const requests = [];
  const mock = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      requests.push({ url: req.url, method: req.method, headers: req.headers, body: raw.toString('latin1'), bytes: raw });
      res.setHeader('content-type', 'application/json');
      if (req.url.endsWith(`/${PAGE}/photos`)) { res.end(JSON.stringify({ id: 'photo-1', post_id: 'unused' })); return; }
      if (req.url.endsWith(`/${PAGE}/feed`)) { res.end(JSON.stringify({ id: 'page-post-1' })); return; }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const mockPort = mock.address().port;
  t.after(() => mock.close());

  const dataDir = mkdtempSync(resolve(tmpdir(), 'omni-fb-'));
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(APP_PORT), HOST: '127.0.0.1', OMNI_STATE_DRIVER: 'json',
      OMNI_DATA_DIR: dataDir, MEDIA_DIR: MEDIA, NOTIFY_TICK_SECONDS: '3600',
      META_API_BASE: `http://127.0.0.1:${mockPort}/v21.0`, META_PAGE_TOKEN: 'page-token-abc', META_PAGE_ID: PAGE,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (c) => { stderr += c.toString(); });
  t.after(() => { child.kill('SIGTERM'); rmSync(dataDir, { recursive: true, force: true }); });

  await waitForServer(APP_PORT).catch((error) => { throw new Error(`${error.message}\n${stderr}`); });

  const imported = await (await fetch(`${BASE}/api/posts/import`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv: CSV }),
  })).json();
  assert.equal(imported.ok, true, JSON.stringify(imported.errors ?? imported));
  assert.equal(imported.summary.added, 4);

  await t.test('the photo goes up as multipart with published=false', async () => {
    const res = await fetch(`${BASE}/api/posts/fb-file/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.post.status, 'published');
    assert.equal(body.outcome.post_id, 'page-post-1');
    assert.equal(body.outcome.photo_id, 'photo-1');

    const upload = requests.find((r) => r.url.endsWith(`/${PAGE}/photos`));
    assert.ok(upload, 'the photos edge must be called');
    assert.equal(upload.method, 'POST');
    assert.equal(upload.headers.authorization, 'Bearer page-token-abc');
    assert.match(upload.headers['content-type'], /^multipart\/form-data; boundary=/);
    assert.match(upload.body, /name="source"/);
    assert.match(upload.body, /filename="page-photo\.png"/);
    assert.match(upload.body, /Content-Type: image\/png/);
    assert.match(upload.body, /name="published"[\s\S]*?false/);
    assert.ok(upload.bytes.includes(PNG), 'the picture bytes must be in the multipart body');

    const feed = requests.find((r) => r.url.endsWith(`/${PAGE}/feed`));
    assert.ok(feed, 'the feed edge must be called');
    assert.equal(feed.headers['content-type'], 'application/x-www-form-urlencoded');
    const form = new URLSearchParams(feed.body);
    assert.equal(form.get('message'), 'منشور بصورة من مجلد الوسائط');
    assert.deepEqual(JSON.parse(form.get('attached_media[0]')), { media_fbid: 'photo-1' });
    assert.match(body.post.history.at(-1).note, /صورة مرفوعة/);
  });

  await t.test('an absolute path uploads too', async () => {
    const res = await fetch(`${BASE}/api/posts/fb-abs/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.post.status, 'published');
    const upload = requests.filter((r) => r.url.endsWith(`/${PAGE}/photos`)).at(-1);
    assert.match(upload.body, /filename="outside\.png"/);
  });

  await t.test('a file that vanished after import blocks the publish', async () => {
    rmSync(VANISHING, { force: true });
    const before = requests.length;
    const res = await fetch(`${BASE}/api/posts/fb-vanish/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 422, JSON.stringify(body));
    assert.equal(body.blocked, 'media');
    assert.match(body.error, /vanish\.png/);
    assert.equal(requests.length, before, 'nothing may reach Facebook');
  });

  await t.test('a picture over 10 MB is refused before anything is sent', async () => {
    const before = requests.length;
    const res = await fetch(`${BASE}/api/posts/fb-huge/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 502, JSON.stringify(body));
    assert.equal(body.post.status, 'failed');
    assert.match(body.error, /10/);
    assert.match(body.error, /huge\.jpg/);
    assert.equal(requests.length, before, 'nothing may reach Facebook');
  });
});
