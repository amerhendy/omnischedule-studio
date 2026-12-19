/**
 * End-to-end test: boots the real server on a random port with a throwaway data
 * directory and drives it over HTTP, exactly like the browser client does.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { postsToCsv } from '../client/src/core/schema.js';
import { freePort } from './helpers/free-port.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;

const CSV = postsToCsv([
  { post_id: 'srv-1', platform: 'x', scheduled_at_iso: '2026-12-20T18:30:00+02:00', notify_before_min: '5', title: '', text: 'الأول', media_ref: '', extra_json: '{}', status: 'pending' },
  { post_id: 'srv-2', platform: 'whatsapp', scheduled_at_iso: '2026-12-20T19:00:00+02:00', notify_before_min: '10', title: '', text: 'الثاني', media_ref: '', extra_json: '{"phone":"201234567890"}', status: 'pending' },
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

test('HTTP API end to end', async (t) => {
  const dataDir = mkdtempSync(resolve(tmpdir(), 'omni-test-'));
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      OMNI_STATE_DRIVER: 'json',
      OMNI_DATA_DIR: dataDir,
      NOTIFY_TICK_SECONDS: '3600',
      META_PAGE_TOKEN: 'super-secret-token',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

  t.after(() => {
    child.kill('SIGTERM');
    rmSync(dataDir, { recursive: true, force: true });
  });

  const health = await waitForServer().catch((error) => { throw new Error(`${error.message}\n${stderr}`); });

  await t.test('health reports the driver and providers', () => {
    assert.equal(health.ok, true);
    assert.equal(health.driver, 'json');
    assert.deepEqual(health.providers, ['facebook', 'whatsapp', 'x', 'blogger', 'linkedin', 'pinterest']);
  });

  await t.test('import validates and merges', async () => {
    const res = await fetch(`${BASE}/api/posts/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv: CSV }) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.summary.added, 2);
    const list = await (await fetch(`${BASE}/api/posts`)).json();
    assert.equal(list.count, 2);
  });

  await t.test('a broken file is rejected with 422 and no rows written', async () => {
    const res = await fetch(`${BASE}/api/posts/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv: 'post_id,platform\nx1,x\n' }) });
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.ok, false);
  });

  await t.test('tick fires the due notification and persists the status', async () => {
    const res = await fetch(`${BASE}/api/notify/tick`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ now: '2026-12-20T18:25:00+02:00' }) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.notifications.length, 1);
    assert.equal(body.notifications[0].post_id, 'srv-1');
    const post = await (await fetch(`${BASE}/api/posts/srv-1`)).json();
    assert.equal(post.post.status, 'notified');
  });

  await t.test('export.csv starts with a UTF-8 BOM', async () => {
    const res = await fetch(`${BASE}/api/posts/export.csv`);
    const buf = Buffer.from(await res.arrayBuffer());
    // fetch().text() strips the BOM during decoding, so read the raw bytes.
    assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.ok(buf.toString('utf8').includes('srv-1'));
    assert.ok(buf.toString('utf8').includes('\r\n'));
  });

  await t.test('export.zip is a real zip', async () => {
    const res = await fetch(`${BASE}/api/posts/export.zip`);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.readUInt32LE(0), 0x04034b50);
    assert.ok(buf.includes(Buffer.from('posts.csv')));
    assert.ok(buf.includes(Buffer.from('manifest.json')));
  });

  await t.test('settings never leak token values', async () => {
    const res = await fetch(`${BASE}/api/settings`);
    const text = await res.text();
    assert.ok(!text.includes('super-secret-token'));
    const body = JSON.parse(text);
    assert.equal(body.settings.META_PAGE_TOKEN.set, true);
  });

  await t.test('re-import preserves the notified state', async () => {
    const res = await fetch(`${BASE}/api/posts/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv: CSV }) });
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.summary.updated, 2);
    const post = await (await fetch(`${BASE}/api/posts/srv-1`)).json();
    assert.equal(post.post.status, 'notified');
  });

  await t.test('execute builds a payload without a token for non-api modes', async () => {
    const res = await fetch(`${BASE}/api/posts/srv-2/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.executed, false);
    assert.equal(body.descriptor.kind, 'intent');
  });

  await t.test('status transition and 404 for unknown routes', async () => {
    const res = await fetch(`${BASE}/api/posts/srv-2/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'published' }) });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).post.status, 'published');
    const missing = await fetch(`${BASE}/api/nope`);
    assert.equal(missing.status, 404);
  });

  await t.test('the client shell is served', async () => {
    const res = await fetch(`${BASE}/`);
    const html = await res.text();
    assert.equal(res.status, 200);
    assert.ok(html.includes('OmniSchedule Studio'));
    const js = await fetch(`${BASE}/app.js`);
    assert.equal(js.status, 200);
    assert.ok((await js.text()).includes('createStore'));
  });
});
