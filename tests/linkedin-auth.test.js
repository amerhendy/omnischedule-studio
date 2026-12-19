import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import {
  getLinkedInAccessToken, linkedinAuthStatus, clearTokenCache, linkedinCredentials,
  resolveAuthorUrn, readStoredRefreshToken, EXPIRING_SOON_DAYS,
} from '../server/linkedin-auth.js';

const ENDPOINT = 'https://mock.invalid/oauth/v2/accessToken';
const tempStore = () => resolve(mkdtempSync(resolve(tmpdir(), 'li-auth-')), 'linkedin-auth.json');
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString();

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

test('a valid static token is used as-is', async () => {
  clearTokenCache();
  const result = await getLinkedInAccessToken({ settings: { LINKEDIN_ACCESS_TOKEN: 'tok', LINKEDIN_TOKEN_EXPIRES_AT: inDays(40) }, fetchImpl: fakeFetch(() => { throw new Error('no network'); }), storeFile: tempStore() });
  assert.equal(result.token, 'tok');
  assert.equal(result.source, 'static');
  assert.equal(result.expiring_soon, false);
  assert.ok(result.days_left >= 39 && result.days_left <= 40, String(result.days_left));
});

test('an expired static token fails with a re-authorise message, not a silent 401', async () => {
  clearTokenCache();
  await assert.rejects(
    () => getLinkedInAccessToken({ settings: { LINKEDIN_ACCESS_TOKEN: 'tok', LINKEDIN_TOKEN_EXPIRES_AT: inDays(-1) }, fetchImpl: fakeFetch(() => ({})), storeFile: tempStore() }),
    (error) => {
      assert.equal(error.code, 'LINKEDIN_TOKEN_EXPIRED');
      assert.match(error.message, /auth:linkedin/);
      return true;
    },
  );
});

test('status flags a token that expires within the warning window', () => {
  const status = linkedinAuthStatus({ LINKEDIN_ACCESS_TOKEN: 'tok', LINKEDIN_TOKEN_EXPIRES_AT: inDays(EXPIRING_SOON_DAYS - 1) }, { file: tempStore() });
  assert.equal(status.expiring_soon, true);
  assert.equal(status.expired, false);
  assert.ok(status.days_left <= EXPIRING_SOON_DAYS && status.days_left >= EXPIRING_SOON_DAYS - 2, String(status.days_left));
  assert.equal(status.mode, 'static');

  const later = linkedinAuthStatus({ LINKEDIN_ACCESS_TOKEN: 'tok', LINKEDIN_TOKEN_EXPIRES_AT: inDays(EXPIRING_SOON_DAYS + 5) }, { file: tempStore() });
  assert.equal(later.expiring_soon, false);

  const expired = linkedinAuthStatus({ LINKEDIN_ACCESS_TOKEN: 'tok', LINKEDIN_TOKEN_EXPIRES_AT: inDays(-2) }, { file: tempStore() });
  assert.equal(expired.expired, true);
  assert.equal(expired.needs_reauth, true);
});

test('a refresh token (when LinkedIn grants one) is exchanged and cached', async () => {
  clearTokenCache();
  const creds = { LINKEDIN_CLIENT_ID: 'cid', LINKEDIN_CLIENT_SECRET: 'csecret', LINKEDIN_REFRESH_TOKEN: 'li-refresh' };
  const fetchImpl = fakeFetch(() => ({ json: { access_token: 'li-access', expires_in: 5184000 } }));
  const result = await getLinkedInAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, storeFile: tempStore() });

  assert.equal(result.token, 'li-access');
  assert.equal(result.source, 'refresh');
  assert.equal(fetchImpl.calls.length, 1);
  const form = new URLSearchParams(fetchImpl.calls[0].body);
  assert.equal(form.get('grant_type'), 'refresh_token');
  assert.equal(form.get('refresh_token'), 'li-refresh');
  assert.equal(form.get('client_id'), 'cid');
  assert.equal(form.get('client_secret'), 'csecret');

  const cached = await getLinkedInAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, storeFile: tempStore() });
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(cached.token, 'li-access');
});

test('a rotated refresh token is persisted for the next run', async () => {
  clearTokenCache();
  const storeFile = tempStore();
  const creds = { LINKEDIN_CLIENT_ID: 'cid', LINKEDIN_CLIENT_SECRET: 'csecret', LINKEDIN_REFRESH_TOKEN: 'li-old' };
  const fetchImpl = fakeFetch(() => ({ json: { access_token: 'li-access', expires_in: 5184000, refresh_token: 'li-new', refresh_token_expires_in: 31536000 } }));
  const result = await getLinkedInAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, storeFile });
  assert.equal(result.rotated, true);
  assert.equal(readStoredRefreshToken(storeFile), 'li-new');
  assert.equal(JSON.parse(readFileSync(storeFile, 'utf8')).refresh_token, 'li-new');
  rmSync(resolve(storeFile, '..'), { recursive: true, force: true });
});

test('no credentials gives an actionable error', async () => {
  clearTokenCache();
  await assert.rejects(
    () => getLinkedInAccessToken({ settings: { LINKEDIN_ACCESS_TOKEN: '', LINKEDIN_CLIENT_ID: '', LINKEDIN_CLIENT_SECRET: '', LINKEDIN_REFRESH_TOKEN: '' }, fetchImpl: fakeFetch(() => ({})), storeFile: tempStore() }),
    (error) => {
      assert.equal(error.code, 'NO_LINKEDIN_CREDENTIALS');
      assert.match(error.message, /auth:linkedin/);
      return true;
    },
  );
});

test('the author urn comes from the row, then .env, and must be valid', () => {
  assert.equal(resolveAuthorUrn({ extra: { author_urn: 'urn:li:organization:5515715' } }, {}), 'urn:li:organization:5515715');
  assert.equal(resolveAuthorUrn({ extra: {} }, { LINKEDIN_AUTHOR_URN: 'urn:li:person:abc123' }), 'urn:li:person:abc123');
  assert.equal(resolveAuthorUrn({ extra: { author_urn: 'not-a-urn' } }, { LINKEDIN_AUTHOR_URN: 'urn:li:person:abc123' }), null);
  assert.equal(resolveAuthorUrn({ extra: {} }, {}), null);
});

test('credentials read settings before env', () => {
  const creds = linkedinCredentials({ LINKEDIN_CLIENT_ID: 'a', LINKEDIN_ACCESS_TOKEN: 'b' });
  assert.equal(creds.clientId, 'a');
  assert.equal(creds.accessToken, 'b');
});
