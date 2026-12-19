/**
 * Pinterest Pins with a local picture, against a mock v5 API.
 * Proves the base64 media_source body (decoding back to the file bytes), the
 * absolute-path case, the 20 MB refusal, and that a picture that vanished after
 * import blocks the publish with zero calls.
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
const BOARD = '987654321012';

const MEDIA = mkdtempSync(resolve(tmpdir(), 'omni-pin-media-'));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 55, 66, 77, 88]);
writeFileSync(resolve(MEDIA, 'pin-photo.png'), PNG);
const ABSOLUTE = resolve(mkdtempSync(resolve(tmpdir(), 'omni-pin-abs-')), 'outside.png');
writeFileSync(ABSOLUTE, PNG);
const VANISHING = resolve(MEDIA, 'vanish.png');
writeFileSync(VANISHING, PNG);
writeFileSync(resolve(MEDIA, 'huge.jpg'), Buffer.alloc(21 * 1024 * 1024, 9));

const CSV = postsToCsv([
  { post_id: 'pin-file', platform: 'pinterest', scheduled_at_iso: '2026-12-24T09:00:00+02:00', notify_before_min: '10', title: 'لوحة بصورة محلية', text: 'وصف البن', media_ref: 'pin-photo.png', extra_json: JSON.stringify({ board_id: BOARD, alt_text: 'صورة تجريبية' }), status: 'pending' },
  { post_id: 'pin-abs', platform: 'pinterest', scheduled_at_iso: '2026-12-24T10:00:00+02:00', notify_before_min: '10', title: 'مسار مطلق', text: 'وصف ثانٍ', media_ref: ABSOLUTE, extra_json: JSON.stringify({ board_id: BOARD }), status: 'pending' },
  { post_id: 'pin-vanish', platform: 'pinterest', scheduled_at_iso: '2026-12-24T11:00:00+02:00', notify_before_min: '10', title: 'ستُحذف', text: 'وصف', media_ref: 'vanish.png', extra_json: JSON.stringify({ board_id: BOARD }), status: 'pending' },
  { post_id: 'pin-huge', platform: 'pinterest', scheduled_at_iso: '2026-12-24T12:00:00+02:00', notify_before_min: '10', title: 'كبيرة', text: 'وصف', media_ref: 'huge.jpg', extra_json: JSON.stringify({ board_id: BOARD }), status: 'pending' },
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

test('Pinterest sends a local picture as base64 in media_source', async (t) => {
  const requests = [];
  const mock = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      requests.push({ url: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/v5/pins') { res.end(JSON.stringify({ id: 'pin-1' })); return; }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const mockPort = mock.address().port;
  t.after(() => mock.close());

  const dataDir = mkdtempSync(resolve(tmpdir(), 'omni-pin-'));
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(APP_PORT), HOST: '127.0.0.1', OMNI_STATE_DRIVER: 'json',
      OMNI_DATA_DIR: dataDir, MEDIA_DIR: MEDIA, NOTIFY_TICK_SECONDS: '3600',
      PINTEREST_API_BASE: `http://127.0.0.1:${mockPort}/v5`,
      PINTEREST_ACCESS_TOKEN: 'pin-token-abc',
      PINTEREST_BOARD_ID: BOARD,
      PINTEREST_CLIENT_ID: '', PINTEREST_CLIENT_SECRET: '', PINTEREST_REFRESH_TOKEN: '',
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

  await t.test('the pin body carries the file as image_base64', async () => {
    const res = await fetch(`${BASE}/api/posts/pin-file/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.post.status, 'published');
    assert.equal(body.outcome.pin_id, 'pin-1');

    const call = requests.find((r) => r.url === '/v5/pins');
    assert.ok(call, 'the pins endpoint must be called');
    assert.equal(call.method, 'POST');
    assert.equal(call.headers.authorization, 'Bearer pin-token-abc');
    assert.equal(call.headers['content-type'], 'application/json');

    const sent = JSON.parse(call.body);
    assert.equal(sent.board_id, BOARD);
    assert.equal(sent.title, 'لوحة بصورة محلية');
    assert.equal(sent.description, 'وصف البن');
    assert.equal(sent.alt_text, 'صورة تجريبية');
    assert.equal(sent.media_source.source_type, 'image_base64');
    assert.equal(sent.media_source.content_type, 'image/png');
    assert.deepEqual(Buffer.from(sent.media_source.data, 'base64'), PNG, 'the decoded bytes must match the file');
    assert.match(body.post.history.at(-1).note, /base64/);
  });

  await t.test('an absolute path works the same way', async () => {
    const res = await fetch(`${BASE}/api/posts/pin-abs/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    const sent = JSON.parse(requests.filter((r) => r.url === '/v5/pins').at(-1).body);
    assert.deepEqual(Buffer.from(sent.media_source.data, 'base64'), PNG);
  });

  await t.test('a file that vanished after import blocks the publish', async () => {
    rmSync(VANISHING, { force: true });
    const before = requests.length;
    const res = await fetch(`${BASE}/api/posts/pin-vanish/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 422, JSON.stringify(body));
    assert.equal(body.blocked, 'media');
    assert.match(body.error, /vanish\.png/);
    assert.equal(requests.length, before, 'nothing may reach Pinterest');
  });

  await t.test('a picture over 20 MB is refused before anything is sent', async () => {
    const before = requests.length;
    const res = await fetch(`${BASE}/api/posts/pin-huge/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 502, JSON.stringify(body));
    assert.equal(body.post.status, 'failed');
    assert.match(body.error, /20/);
    assert.match(body.error, /huge\.jpg/);
    assert.equal(requests.length, before, 'nothing may reach Pinterest');
  });
});
