/**
 * End-to-end: Pinterest publishes with only a refresh token configured (public-URL pins).
 * The token endpoint and the API are local mocks; Pinterest is never called.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { postsToCsv } from '../client/src/core/schema.js';
import { freePort } from './helpers/free-port.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP_PORT = await freePort();
const BASE = `http://127.0.0.1:${APP_PORT}`;
const BOARD = '987654321012';

const CSV = postsToCsv([
  {
    post_id: 'pin-1', platform: 'pinterest', scheduled_at_iso: '2026-12-23T09:00:00+02:00', notify_before_min: '10',
    title: 'أفكار تنظيم المكتب', text: 'مجموعة أفكار سريعة.', media_ref: 'sample.png',
    extra_json: JSON.stringify({ board_id: BOARD, media_url: 'https://example.com/sample.png', link: 'https://example.com/post', alt_text: 'مكتب مرتب' }),
    status: 'pending',
  },
  {
    post_id: 'pin-2', platform: 'pinterest', scheduled_at_iso: '2026-12-23T10:00:00+02:00', notify_before_min: '10',
    title: 'بن ثانٍ', text: 'وصف ثانٍ.', media_ref: 'sample.png',
    extra_json: JSON.stringify({ board_id: BOARD, media_url: 'https://example.com/sample2.png' }),
    status: 'pending',
  },
]);

async function waitForServer(timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try { const res = await fetch(`${BASE}/api/health`); if (res.ok) return await res.json(); } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('server did not start');
}

test('Pinterest publishes with a refresh token only (mock endpoints)', async (t) => {
  const requests = [];
  const mock = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0];
      requests.push({ method: req.method, path, headers: req.headers, body });
      res.setHeader('content-type', 'application/json');
      if (path === '/token') {
        res.end(JSON.stringify({ access_token: 'pina-mock', expires_in: 2592000, refresh_token: 'pinr-rotated', refresh_token_expires_in: 5184000 }));
        return;
      }
      if (req.method === 'POST' && path === '/v5/pins') {
        res.end(JSON.stringify({ id: 'pin-1', link: 'https://www.pinterest.com/pin/pin-1/' }));
        return;
      }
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
      PORT: String(APP_PORT), HOST: '127.0.0.1', OMNI_STATE_DRIVER: 'json', OMNI_DATA_DIR: dataDir, NOTIFY_TICK_SECONDS: '3600',
      PINTEREST_ACCESS_TOKEN: '',
      PINTEREST_CLIENT_ID: 'cid',
      PINTEREST_CLIENT_SECRET: 'csecret',
      PINTEREST_REFRESH_TOKEN: 'pinr-initial',
      PINTEREST_TOKEN_ENDPOINT: `http://127.0.0.1:${mockPort}/token`,
      PINTEREST_API_BASE: `http://127.0.0.1:${mockPort}/v5`,
      PINTEREST_BOARD_ID: BOARD,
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
  assert.equal(imported.summary.added, 2);

  const status = await (await fetch(`${BASE}/api/auth/pinterest`)).json();
  assert.equal(status.status.refresh_ready, true);
  assert.equal(status.status.mode, 'refresh');
  assert.equal(status.status.static_token, false);
  const statusText = JSON.stringify(status);
  assert.equal(statusText.includes('pinr-initial'), false, 'the refresh token never comes back over the API');
  assert.equal(statusText.includes('csecret'), false);

  await t.test('publishing a pin exchanges the refresh token and posts the pin', async () => {
    const res = await fetch(`${BASE}/api/posts/pin-1/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.executed, true);
    assert.equal(body.result.ok, true);
    assert.equal(body.post.status, 'published');

    const tokenCall = requests.find((r) => r.path === '/token');
    assert.ok(tokenCall, 'the token endpoint must be called');
    assert.equal(tokenCall.headers.authorization, `Basic ${Buffer.from('cid:csecret').toString('base64')}`);
    const form = new URLSearchParams(tokenCall.body);
    assert.equal(form.get('grant_type'), 'refresh_token');
    assert.equal(form.get('refresh_token'), 'pinr-initial');

    const pinCall = requests.find((r) => r.path === '/v5/pins');
    assert.ok(pinCall, 'the pins endpoint must be called');
    assert.equal(pinCall.headers.authorization, 'Bearer pina-mock');
    const sent = JSON.parse(pinCall.body);
    assert.equal(sent.board_id, BOARD);
    assert.equal(sent.title, 'أفكار تنظيم المكتب');
    assert.equal(sent.description, 'مجموعة أفكار سريعة.');
    assert.equal(sent.link, 'https://example.com/post');
    assert.deepEqual(sent.media_source, { source_type: 'image_url', url: 'https://example.com/sample.png' });
  });

  await t.test('the rotated refresh token is stored on disk', () => {
    const file = resolve(dataDir, 'pinterest-auth.json');
    assert.equal(existsSync(file), true);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).refresh_token, 'pinr-rotated');
  });

  await t.test('a second pin reuses the cached access token', async () => {
    const res = await fetch(`${BASE}/api/posts/pin-2/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.executed, true);
    assert.equal(requests.filter((r) => r.path === '/token').length, 1, 'the token endpoint is hit once');
    assert.equal(requests.filter((r) => r.path === '/v5/pins').length, 2);
  });

  await t.test('a forced refresh uses the rotated token and reports it', async () => {
    const res = await fetch(`${BASE}/api/auth/pinterest/refresh`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.ok, true);
    assert.equal(body.source, 'refresh');
    const last = requests.filter((r) => r.path === '/token').at(-1);
    assert.equal(new URLSearchParams(last.body).get('refresh_token'), 'pinr-rotated');
  });
});
