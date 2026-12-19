import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import {
  getPinterestAccessToken, pinterestAuthStatus, clearTokenCache, pinterestCredentials,
  effectiveRefreshToken, readStoredRefreshToken,
} from '../server/pinterest-auth.js';

const ENDPOINT = 'https://mock.invalid/oauth/token';
const creds = { PINTEREST_CLIENT_ID: 'cid', PINTEREST_CLIENT_SECRET: 'csecret', PINTEREST_REFRESH_TOKEN: 'pinr-initial' };
const tempStore = () => resolve(mkdtempSync(resolve(tmpdir(), 'pin-auth-')), 'pinterest-auth.json');

function fakeFetch(handler) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? String(init.body) : '' });
    const out = await handler({ url, init, calls });
    return { ok: out.ok ?? true, status: out.status ?? 200, text: async () => (typeof out.text === 'string' ? out.text : JSON.stringify(out.json ?? {})) };
  };
  impl.calls = calls;
  return impl;
}

test('refreshes with HTTP Basic auth at the v5 token endpoint', async () => {
  clearTokenCache();
  const fetchImpl = fakeFetch(() => ({ json: { access_token: 'pina-1', expires_in: 2592000, refresh_token: 'pinr-1', refresh_token_expires_in: 5184000 } }));
  const result = await getPinterestAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, storeFile: tempStore(), rotateStore: false });

  assert.equal(result.token, 'pina-1');
  assert.equal(result.source, 'refresh');
  assert.equal(result.expires_in, 2592000);

  const [call] = fetchImpl.calls;
  assert.equal(call.url, ENDPOINT);
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers['content-type'], 'application/x-www-form-urlencoded');
  assert.equal(call.init.headers.authorization, `Basic ${Buffer.from('cid:csecret').toString('base64')}`);
  const body = new URLSearchParams(call.body);
  assert.equal(body.get('grant_type'), 'refresh_token');
  assert.equal(body.get('refresh_token'), 'pinr-initial');
  assert.equal(body.get('continuous_refresh'), 'true');
});

test('caches until shortly before the 30 day expiry', async () => {
  clearTokenCache();
  const fetchImpl = fakeFetch(() => ({ json: { access_token: 'pina-1', expires_in: 2592000 } }));
  const now = new Date('2026-12-18T10:00:00Z');
  await getPinterestAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, now, storeFile: tempStore() });
  const cached = await getPinterestAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, now: new Date('2027-01-10T10:00:00Z'), storeFile: tempStore() });
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(cached.token, 'pina-1');

  // two minutes before expiry -> inside the 5 minute safety skew
  await getPinterestAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, now: new Date('2027-01-17T09:58:00Z'), storeFile: tempStore() });
  assert.equal(fetchImpl.calls.length, 2, 'refreshes just before expiry');
});

test('a rotated refresh token is persisted and reused on the next refresh', async () => {
  clearTokenCache();
  const storeFile = tempStore();
  const fetchImpl = fakeFetch(({ calls }) => ({
    json: { access_token: `pina-${calls.length}`, expires_in: 2592000, refresh_token: 'pinr-rotated', refresh_token_expires_in: 5184000 },
  }));

  const first = await getPinterestAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, storeFile });
  assert.equal(first.rotated, true);
  assert.equal(readStoredRefreshToken(storeFile), 'pinr-rotated');
  assert.equal(statSync(storeFile).mode & 0o777, 0o600, 'the token file is private');
  assert.equal(effectiveRefreshToken(creds, { file: storeFile }), 'pinr-rotated');

  clearTokenCache();
  await getPinterestAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, storeFile });
  const second = new URLSearchParams(fetchImpl.calls[1].body);
  assert.equal(second.get('refresh_token'), 'pinr-rotated', 'the stored token wins over .env');
  assert.equal(JSON.parse(readFileSync(storeFile, 'utf8')).refresh_token, 'pinr-rotated');
});

test('a static access token still works when no refresh credentials exist', async () => {
  clearTokenCache();
  const fetchImpl = fakeFetch(() => { throw new Error('must not be called'); });
  const result = await getPinterestAccessToken({ settings: { PINTEREST_ACCESS_TOKEN: 'pina-static' }, fetchImpl, endpoint: ENDPOINT, storeFile: tempStore() });
  assert.equal(result.token, 'pina-static');
  assert.equal(result.source, 'static');
  assert.equal(fetchImpl.calls.length, 0);
});

test('no credentials gives an actionable error', async () => {
  clearTokenCache();
  await assert.rejects(
    () => getPinterestAccessToken({ settings: { PINTEREST_CLIENT_ID: '', PINTEREST_CLIENT_SECRET: '', PINTEREST_REFRESH_TOKEN: '', PINTEREST_ACCESS_TOKEN: '' }, fetchImpl: fakeFetch(() => ({})), endpoint: ENDPOINT, storeFile: tempStore() }),
    (error) => {
      assert.equal(error.code, 'NO_PINTEREST_CREDENTIALS');
      assert.match(error.message, /auth:pinterest/);
      return true;
    },
  );
});

test('invalid_grant from Pinterest surfaces clearly', async () => {
  clearTokenCache();
  const fetchImpl = fakeFetch(() => ({ ok: false, status: 401, json: { error: 'invalid_grant', error_description: 'The refresh token is invalid or expired' } }));
  await assert.rejects(
    () => getPinterestAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, storeFile: tempStore() }),
    (error) => {
      assert.equal(error.code, 'INVALID_GRANT');
      assert.match(error.message, /invalid or expired/);
      return true;
    },
  );
});

test('continuous_refresh can be turned off for old apps', async () => {
  clearTokenCache();
  const previous = process.env.PINTEREST_CONTINUOUS_REFRESH;
  process.env.PINTEREST_CONTINUOUS_REFRESH = 'false';
  try {
    const fetchImpl = fakeFetch(() => ({ json: { access_token: 'pina-x', expires_in: 100 } }));
    await getPinterestAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, storeFile: tempStore() });
    const body = new URLSearchParams(fetchImpl.calls[0].body);
    assert.equal(body.get('continuous_refresh'), null);
  } finally {
    if (previous === undefined) delete process.env.PINTEREST_CONTINUOUS_REFRESH;
    else process.env.PINTEREST_CONTINUOUS_REFRESH = previous;
  }
});

test('status reports presence and rotation without leaking secrets', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'pin-status-'));
  const storeFile = resolve(dir, 'pinterest-auth.json');
  writeFileSync(storeFile, JSON.stringify({ refresh_token: 'pinr-ondisk' }));
  const status = pinterestAuthStatus({ ...creds, PINTEREST_ACCESS_TOKEN: 'pina-static' }, { file: storeFile });
  assert.equal(status.refresh_ready, true);
  assert.equal(status.refresh_token_rotated_on_disk, true);
  assert.equal(status.static_token, true);
  assert.equal(status.mode, 'refresh');
  const text = JSON.stringify(status);
  assert.equal(text.includes('pinr-ondisk'), false);
  assert.equal(text.includes('csecret'), false);
  rmSync(dir, { recursive: true, force: true });
});

test('credentials come from settings, then env', () => {
  const fromSettings = pinterestCredentials({ PINTEREST_CLIENT_ID: 'a', PINTEREST_CLIENT_SECRET: 'b' });
  assert.equal(fromSettings.clientId, 'a');
  assert.equal(fromSettings.clientSecret, 'b');
});
