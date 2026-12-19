import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getGoogleAccessToken, googleAuthStatus, clearTokenCache, googleCredentials,
} from '../server/google-auth.js';

const ENDPOINT = 'https://mock.invalid/token';

function fakeFetch(handler) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? String(init.body) : '' });
    const out = await handler({ url, init, calls });
    return {
      ok: out.ok ?? true,
      status: out.status ?? 200,
      text: async () => (typeof out.text === 'string' ? out.text : JSON.stringify(out.json ?? {})),
    };
  };
  impl.calls = calls;
  return impl;
}

const creds = { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'csecret', BLOGGER_REFRESH_TOKEN: 'refresh-abc' };

test('exchanges the refresh token at the token endpoint and returns the access token', async () => {
  clearTokenCache();
  const fetchImpl = fakeFetch(() => ({ json: { access_token: 'access-1', expires_in: 3599 } }));
  const result = await getGoogleAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT });

  assert.equal(result.token, 'access-1');
  assert.equal(result.source, 'refresh');
  assert.equal(fetchImpl.calls.length, 1);
  const [call] = fetchImpl.calls;
  assert.equal(call.url, ENDPOINT);
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers['content-type'], 'application/x-www-form-urlencoded');
  const body = new URLSearchParams(call.body);
  assert.equal(body.get('grant_type'), 'refresh_token');
  assert.equal(body.get('refresh_token'), 'refresh-abc');
  assert.equal(body.get('client_id'), 'cid');
  assert.equal(body.get('client_secret'), 'csecret');
});

test('caches the access token until shortly before it expires', async () => {
  clearTokenCache();
  const fetchImpl = fakeFetch(() => ({ json: { access_token: 'access-1', expires_in: 3600 } }));
  const now = new Date('2026-12-18T10:00:00Z');

  await getGoogleAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, now });
  const cached = await getGoogleAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, now: new Date('2026-12-18T10:30:00Z') });
  assert.equal(fetchImpl.calls.length, 1, 'second call must hit the cache');
  assert.equal(cached.token, 'access-1');

  // 59 minutes in: inside the 60 second safety skew -> refresh again
  await getGoogleAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, now: new Date('2026-12-18T10:59:30Z') });
  assert.equal(fetchImpl.calls.length, 2);
});

test('forceRefresh ignores the cache', async () => {
  clearTokenCache();
  const fetchImpl = fakeFetch(({ calls }) => ({ json: { access_token: `access-${calls.length}`, expires_in: 3600 } }));
  await getGoogleAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT });
  const forced = await getGoogleAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT, forceRefresh: true });
  assert.equal(fetchImpl.calls.length, 2);
  assert.equal(forced.token, 'access-2');
});

test('a plain access token still works when no refresh credentials exist', async () => {
  clearTokenCache();
  const fetchImpl = fakeFetch(() => { throw new Error('must not be called'); });
  const result = await getGoogleAccessToken({ settings: { BLOGGER_ACCESS_TOKEN: 'static-1' }, fetchImpl, endpoint: ENDPOINT });
  assert.equal(result.token, 'static-1');
  assert.equal(result.source, 'static');
  assert.equal(fetchImpl.calls.length, 0);
});

test('without any credentials the error explains both routes', async () => {
  clearTokenCache();
  await assert.rejects(
    () => getGoogleAccessToken({ settings: { GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', BLOGGER_REFRESH_TOKEN: '', BLOGGER_ACCESS_TOKEN: '' }, fetchImpl: fakeFetch(() => ({})), endpoint: ENDPOINT }),
    (error) => {
      assert.equal(error.code, 'NO_GOOGLE_CREDENTIALS');
      assert.match(error.message, /auth:google/);
      assert.match(error.message, /BLOGGER_ACCESS_TOKEN/);
      return true;
    },
  );
});

test('an invalid_grant from Google surfaces as a clear error', async () => {
  clearTokenCache();
  const fetchImpl = fakeFetch(() => ({ ok: false, status: 400, json: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } }));
  await assert.rejects(
    () => getGoogleAccessToken({ settings: creds, fetchImpl, endpoint: ENDPOINT }),
    (error) => {
      assert.equal(error.code, 'INVALID_GRANT');
      assert.match(error.message, /expired or revoked/);
      return true;
    },
  );
});

test('a partial refresh configuration falls back to the static token', () => {
  const credsOnlyId = { GOOGLE_CLIENT_ID: 'cid', BLOGGER_REFRESH_TOKEN: 'r', BLOGGER_ACCESS_TOKEN: 'static-2' };
  assert.equal(googleCredentials(credsOnlyId).clientSecret, '');
  return getGoogleAccessToken({ settings: credsOnlyId, fetchImpl: fakeFetch(() => ({})), endpoint: ENDPOINT }).then((r) => {
    assert.equal(r.source, 'static');
  });
});

test('googleAuthStatus reports presence and cache state without leaking tokens', async () => {
  clearTokenCache();
  const status = googleAuthStatus({ ...creds, BLOGGER_ACCESS_TOKEN: 'static-3' });
  assert.equal(status.refresh_ready, true);
  assert.equal(status.static_token, true);
  assert.equal(status.mode, 'refresh');
  assert.equal(JSON.stringify(status).includes('refresh-abc'), false);
  assert.equal(JSON.stringify(status).includes('csecret'), false);
});
