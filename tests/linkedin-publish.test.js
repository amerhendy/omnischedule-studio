/**
 * End-to-end LinkedIn publishing against a local mock: refresh exchange,
 * POST /rest/posts body shape, the version headers, person vs organization
 * author, the Images register/PUT/reference path, absolute media paths, and the
 * rule that a row asking for a picture is never published without it.
 * api.linkedin.com is never called.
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
const PERSON = 'urn:li:person:abc123XYZ';
const ORG = 'urn:li:organization:5515715';

// The app's media folder for this run: one picture inside it, plus a second
// picture that lives elsewhere on disk and is referenced by absolute path.
const MEDIA = mkdtempSync(resolve(tmpdir(), 'omni-li-media-'));
writeFileSync(resolve(MEDIA, 'sample.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]));
const ABSOLUTE = resolve(mkdtempSync(resolve(tmpdir(), 'omni-li-abs-')), 'outside.png');
writeFileSync(ABSOLUTE, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7]));
// Present when the CSV is imported, deleted before the row is published: the
// last-line-of-defence case where the disk changed after the row was added.
const VANISHING = resolve(MEDIA, 'vanishing.png');
writeFileSync(VANISHING, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4, 5, 6]));

const CSV = postsToCsv([
  { post_id: 'li-org', platform: 'linkedin', scheduled_at_iso: '2026-12-22T09:00:00+02:00', notify_before_min: '10', title: 'منشور الشركة', text: 'نص عربي مع "علامات" وسطر جديد.\nسطر ثانٍ.', media_ref: '', extra_json: JSON.stringify({ author_urn: ORG, visibility: 'PUBLIC' }), status: 'pending' },
  { post_id: 'li-person', platform: 'linkedin', scheduled_at_iso: '2026-12-22T10:00:00+02:00', notify_before_min: '10', title: 'منشور بصورة', text: 'صورة من مجلد الوسائط', media_ref: 'sample.png', extra_json: JSON.stringify({ visibility: 'CONNECTIONS' }), status: 'pending' },
  { post_id: 'li-abs', platform: 'linkedin', scheduled_at_iso: '2026-12-22T10:30:00+02:00', notify_before_min: '10', title: 'صورة بمسار مطلق', text: 'ملف خارج مجلد الوسائط', media_ref: ABSOLUTE, extra_json: '{}', status: 'pending' },
  { post_id: 'li-vanish', platform: 'linkedin', scheduled_at_iso: '2026-12-22T11:00:00+02:00', notify_before_min: '10', title: 'صورة اختفت', text: 'يجب ألا يُنشر إطلاقًا', media_ref: 'vanishing.png', extra_json: JSON.stringify({ author_urn: PERSON }), status: 'pending' },
  { post_id: 'li-426', platform: 'linkedin', scheduled_at_iso: '2026-12-22T15:00:00+02:00', notify_before_min: '10', title: '', text: 'صف لاختبار نسخة API', media_ref: '', extra_json: '{}', status: 'pending' },
  // Rejected at import time: the file never existed.
  { post_id: 'li-missing-import', platform: 'linkedin', scheduled_at_iso: '2026-12-22T11:30:00+02:00', notify_before_min: '10', title: 'صورة غير موجودة', text: 'يجب رفض هذا الصف عند الاستيراد', media_ref: 'nope-never-existed.png', extra_json: '{}', status: 'pending' },
  { post_id: 'x-local', platform: 'x', scheduled_at_iso: '2026-12-22T14:00:00+02:00', notify_before_min: '10', title: '', text: 'إكس لا يرفع وسائط هنا', media_ref: 'sample.png', extra_json: '{}', status: 'pending' },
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

test('LinkedIn publishes through the REST posts API (mock)', async (t) => {
  const requests = [];
  let imageCalls = 0;
  const mock = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      requests.push({ url: req.url, method: req.method, headers: req.headers, body: raw.toString('utf8'), bytes: raw.length });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/token') {
        res.end(JSON.stringify({ access_token: 'li-mock-access', expires_in: 5184000 }));
        return;
      }
      if (req.url.startsWith('/rest/images') && req.url.includes('action=initializeUpload')) {
        imageCalls += 1;
        res.end(JSON.stringify({ value: { uploadUrl: `http://127.0.0.1:${mock.address().port}/upload/${imageCalls}`, image: `urn:li:image:C4D22AQ${imageCalls}`, uploadUrlExpiresAt: Date.now() + 3600000 } }));
        return;
      }
      if (req.url.startsWith('/upload/')) { res.statusCode = 201; res.end(''); return; }
      if (req.url === '/rest/posts') {
        res.statusCode = 201;
        res.setHeader('x-restli-id', 'urn:li:share:7123456789012345678');
        res.end('');
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const mockPort = mock.address().port;
  t.after(() => mock.close());

  const dataDir = mkdtempSync(resolve(tmpdir(), 'omni-li-'));
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(APP_PORT),
      HOST: '127.0.0.1',
      OMNI_STATE_DRIVER: 'json',
      OMNI_DATA_DIR: dataDir,
      MEDIA_DIR: MEDIA,
      NOTIFY_TICK_SECONDS: '3600',
      LINKEDIN_ACCESS_TOKEN: '',
      LINKEDIN_CLIENT_ID: 'li-client',
      LINKEDIN_CLIENT_SECRET: 'li-secret',
      LINKEDIN_REFRESH_TOKEN: 'li-refresh-token',
      LINKEDIN_TOKEN_ENDPOINT: `http://127.0.0.1:${mockPort}/token`,
      LINKEDIN_API_BASE: `http://127.0.0.1:${mockPort}`,
      LINKEDIN_AUTHOR_URN: PERSON,
      LINKEDIN_VERSION: '202612',
      BLOGGER_API_BASE: '',
      PINTEREST_API_BASE: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (c) => { stderr += c.toString(); });
  t.after(() => {
    child.kill('SIGTERM');
    rmSync(dataDir, { recursive: true, force: true });
  });

  const health = await waitForServer(APP_PORT).catch((error) => { throw new Error(`${error.message}\n${stderr}`); });
  assert.equal(health.ok, true);

  const imported = await (await fetch(`${BASE}/api/posts/import`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv: CSV }),
  })).json();
  assert.equal(imported.ok, true, JSON.stringify(imported.errors ?? imported));
  assert.equal(imported.summary.added, 6);
  // The row whose picture never existed is refused at import, with its path named.
  assert.equal(imported.summary.rejected_media_count, 1, JSON.stringify(imported.summary));
  const rejected = imported.summary.rejected_media[0];
  assert.equal(rejected.post_id, 'li-missing-import');
  assert.equal(rejected.media_ref, 'nope-never-existed.png');
  assert.match(rejected.error, /nope-never-existed\.png/);
  assert.ok(rejected.error.includes(MEDIA), rejected.error);
  const stored = await (await fetch(`${BASE}/api/posts`)).json();
  assert.equal(stored.posts.some((p) => p.post_id === 'li-missing-import'), false, 'the rejected row must not be stored');

  const authStatus = await (await fetch(`${BASE}/api/auth/linkedin`)).json();
  assert.equal(authStatus.status.mode, 'refresh');
  assert.equal(authStatus.status.author_urn, PERSON);
  assert.equal(JSON.stringify(authStatus).includes('li-refresh-token'), false);
  assert.equal(JSON.stringify(authStatus).includes('li-secret'), false);

  await t.test('an organization row posts text only, with the required headers', async () => {
    const res = await fetch(`${BASE}/api/posts/li-org/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.executed, true);
    assert.equal(body.outcome.ok, true);
    assert.equal(body.post.status, 'published');
    assert.equal(body.outcome.post_urn, 'urn:li:share:7123456789012345678');
    assert.equal(body.outcome.image.requested, false);

    const tokenCall = requests.find((r) => r.url === '/token');
    assert.ok(tokenCall, 'the refresh token must be exchanged');
    const form = new URLSearchParams(tokenCall.body);
    assert.equal(form.get('grant_type'), 'refresh_token');
    assert.equal(form.get('refresh_token'), 'li-refresh-token');
    assert.equal(form.get('client_id'), 'li-client');
    assert.equal(form.get('client_secret'), 'li-secret');

    const post = requests.filter((r) => r.url === '/rest/posts').at(-1);
    assert.equal(post.method, 'POST');
    assert.equal(post.headers.authorization, 'Bearer li-mock-access');
    assert.equal(post.headers['linkedin-version'], '202612');
    assert.equal(post.headers['x-restli-protocol-version'], '2.0.0');
    assert.equal(post.headers['content-type'], 'application/json');

    const sent = JSON.parse(post.body);
    assert.deepEqual(Object.keys(sent).sort(), ['author', 'commentary', 'distribution', 'isReshareDisabledByAuthor', 'lifecycleState', 'visibility']);
    assert.equal(sent.author, ORG);
    assert.equal(sent.visibility, 'PUBLIC');
    assert.equal(sent.lifecycleState, 'PUBLISHED');
    assert.equal(sent.isReshareDisabledByAuthor, false);
    assert.equal(sent.distribution.feedDistribution, 'MAIN_FEED');
    assert.deepEqual(sent.distribution.targetEntities, []);
    assert.deepEqual(sent.distribution.thirdPartyDistributionChannels, []);
    assert.match(sent.commentary, /علامات/);
    assert.equal('content' in sent, false, 'a text-only post must not carry a content object');
  });

  await t.test('a person row with a picture registers, uploads, then references it', async () => {
    const before = requests.length;
    const res = await fetch(`${BASE}/api/posts/li-person/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.post.status, 'published');
    assert.equal(body.outcome.image.used, true);
    assert.equal(body.outcome.image.urn, 'urn:li:image:C4D22AQ1');

    const seq = requests.slice(before).filter((r) => r.url !== '/token');
    assert.equal(seq.length, 3, JSON.stringify(seq.map((r) => `${r.method} ${r.url}`)));
    assert.ok(seq[0].url.startsWith('/rest/images?action=initializeUpload'));
    assert.equal(seq[0].method, 'POST');
    assert.equal(seq[0].headers['linkedin-version'], '202612');
    assert.deepEqual(JSON.parse(seq[0].body), { initializeUploadRequest: { owner: PERSON } });

    assert.equal(seq[1].method, 'PUT');
    assert.ok(seq[1].url.startsWith('/upload/'));
    assert.equal(seq[1].bytes > 0, true, 'the picture bytes must be sent');
    assert.equal(seq[1].headers['content-type'], 'image/png');
    assert.equal(seq[1].headers.authorization, undefined, 'the upload URL is pre-signed and must not get the bearer token');

    const post = seq[2];
    assert.equal(post.url, '/rest/posts');
    const sent = JSON.parse(post.body);
    assert.equal(sent.author, PERSON, 'the author urn comes from LINKEDIN_AUTHOR_URN when the row leaves it blank');
    assert.equal(sent.visibility, 'CONNECTIONS');
    assert.deepEqual(sent.content, { media: { id: 'urn:li:image:C4D22AQ1' } });
  });

  await t.test('media_ref may be an absolute path on disk', async () => {
    const before = requests.length;
    const res = await fetch(`${BASE}/api/posts/li-abs/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.post.status, 'published');
    assert.equal(body.outcome.image.used, true);

    const seq = requests.slice(before).filter((r) => r.url !== '/token');
    assert.equal(seq.length, 3);
    const put = seq.find((r) => r.method === 'PUT');
    assert.ok(put && put.bytes > 0, 'the bytes of the absolute-path file must be uploaded');
  });

  await t.test('a row whose picture disappeared after import is not published at all', async () => {
    rmSync(VANISHING, { force: true });
    const before = requests.filter((r) => r.url === '/rest/posts').length;
    const res = await fetch(`${BASE}/api/posts/li-vanish/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 422, JSON.stringify(body));
    assert.equal(body.blocked, 'media');
    assert.equal(body.executed, false);
    assert.match(body.error, /vanishing\.png/);
    assert.ok(body.error.includes(MEDIA), 'the error must name the media folder it looked in');
    assert.match(body.error, /مسارًا مطلقًا/);
    assert.match(body.post.status, /failed/);
    assert.match(body.post.history.at(-1).note, /vanishing\.png/);
    assert.equal(requests.filter((r) => r.url === '/rest/posts').length, before, 'nothing may be posted');
  });

  await t.test('X still refuses a local picture instead of dropping it', async () => {
    const res = await fetch(`${BASE}/api/posts/x-local/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 422, JSON.stringify(body));
    assert.equal(body.blocked, 'media');
    assert.equal(body.post.status, 'failed');
    assert.match(body.error, /X/);
  });

  await t.test('retrying a row that already published does not post again', async () => {
    const before = requests.filter((r) => r.url === '/rest/posts').length;
    const res = await fetch(`${BASE}/api/posts/li-org/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 409, JSON.stringify(body));
    assert.equal(body.blocked, 'already_published');
    assert.equal(body.executed, false);
    assert.equal(requests.filter((r) => r.url === '/rest/posts').length, before, 'the destination that already succeeded must not be called again');
  });

  await t.test('a 426 version rejection is explained, not swallowed', async () => {
    // The mock answers the next post with 426.
    const original = mock.listeners('request')[0];
    mock.removeAllListeners('request');
    mock.on('request', (req, res) => {
      if (req.url === '/rest/posts') {
        res.statusCode = 426;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ message: 'Unsupported version' }));
        return;
      }
      original(req, res);
    });
    const res = await fetch(`${BASE}/api/posts/li-426/execute`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 502, JSON.stringify(body));
    assert.equal(body.post.status, 'failed');
    assert.match(body.error, /LINKEDIN_VERSION/);
  });
});

test('the settings endpoint warns when the token is within 7 days of expiry', async (t) => {
  const port = await freePort();
  const dataDir = mkdtempSync(resolve(tmpdir(), 'omni-li-exp-'));
  const soon = new Date(Date.now() + 5 * 86400000).toISOString();
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      OMNI_STATE_DRIVER: 'json',
      OMNI_DATA_DIR: dataDir,
      NOTIFY_TICK_SECONDS: '3600',
      LINKEDIN_ACCESS_TOKEN: 'li-static-token',
      LINKEDIN_TOKEN_EXPIRES_AT: soon,
      LINKEDIN_AUTHOR_URN: PERSON,
      LINKEDIN_CLIENT_ID: '',
      LINKEDIN_CLIENT_SECRET: '',
      LINKEDIN_REFRESH_TOKEN: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (c) => { stderr += c.toString(); });
  t.after(() => { child.kill('SIGTERM'); rmSync(dataDir, { recursive: true, force: true }); });

  await waitForServer(port).catch((error) => { throw new Error(`${error.message}\n${stderr}`); });
  const body = await (await fetch(`http://127.0.0.1:${port}/api/auth/linkedin`)).json();
  assert.equal(body.status.mode, 'static');
  assert.equal(body.status.expiring_soon, true);
  assert.equal(body.status.expired, false);
  assert.ok(body.status.days_left <= 7 && body.status.days_left >= 4, String(body.status.days_left));
  assert.equal(JSON.stringify(body).includes('li-static-token'), false);
});

test('a missing required attachment produces zero publish calls', async () => {
  const calls = [];
  const fakeFetch = async (url, init = {}) => {
    calls.push({ url, init });
    return { ok: true, status: 201, headers: { get: () => null }, text: async () => '' };
  };
  const { publishLinkedInPost } = await import('../server/linkedin-publish.js');
  const result = await publishLinkedInPost({
    post: { post_id: 'x1', platform: 'linkedin', text: 'نص', media_ref: 'ghost.png', extra: {} },
    settings: { LINKEDIN_AUTHOR_URN: 'urn:li:person:abc' },
    token: 'tok',
    apiBase: 'https://api.invalid',
    mediaDir: MEDIA,
    fetchImpl: fakeFetch,
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /ghost\.png/);
  assert.equal(calls.length, 0, 'nothing may be sent to LinkedIn');
});
