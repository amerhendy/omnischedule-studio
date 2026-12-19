/**
 * Facebook auth: short-lived user token -> long-lived user token -> Page token,
 * plus /debug_token. Graph is mocked; nothing reaches Facebook.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  exchangeForLongLivedUserToken, listPages, debugToken, facebookAuthStatus, EXPIRING_SOON_DAYS,
} from '../server/facebook-auth.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'http://mock.invalid/v21.0';
const APP = { appId: 'app-123', appSecret: 'secret-456' };

function fakeFetch(handler) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    const body = await handler(url, calls.length);
    return { ok: body.status ? body.status < 400 : true, status: body.status ?? 200, text: async () => JSON.stringify(body.json ?? {}) };
  };
  impl.calls = calls;
  return impl;
}

test('a short-lived token is exchanged for a long-lived one', async () => {
  const fetchImpl = fakeFetch(() => ({ json: { access_token: 'LONG-LIVED', expires_in: 5183944, token_type: 'bearer' } }));
  const result = await exchangeForLongLivedUserToken({ token: 'SHORT', ...APP, apiBase: BASE, fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(result.token, 'LONG-LIVED');

  const url = new URL(fetchImpl.calls[0]);
  assert.equal(url.pathname, '/v21.0/oauth/access_token');
  assert.equal(url.searchParams.get('grant_type'), 'fb_exchange_token');
  assert.equal(url.searchParams.get('client_id'), 'app-123');
  assert.equal(url.searchParams.get('client_secret'), 'secret-456');
  assert.equal(url.searchParams.get('fb_exchange_token'), 'SHORT');
  assert.ok(result.expires_in > 5000000);
  assert.ok(Date.parse(result.expires_at) > Date.now());
});

test('a failed exchange reports the Graph error', async () => {
  const fetchImpl = fakeFetch(() => ({ status: 400, json: { error: { message: 'Invalid OAuth access token.' } } }));
  const result = await exchangeForLongLivedUserToken({ token: 'DEAD', ...APP, apiBase: BASE, fetchImpl });
  assert.equal(result.ok, false);
  assert.match(result.error, /Invalid OAuth access token/);
});

test('the page list comes back with ids and page tokens', async () => {
  const fetchImpl = fakeFetch(() => ({ json: { data: [
    { id: '111', name: 'صفحة أولى', access_token: 'PAGE-1', tasks: ['CREATE_CONTENT'] },
    { id: '222', name: 'Second Page', access_token: 'PAGE-2', tasks: [] },
  ] } }));
  const result = await listPages({ userToken: 'LONG-LIVED', apiBase: BASE, fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(result.pages.length, 2);
  assert.equal(result.pages[0].id, '111');
  assert.equal(result.pages[0].access_token, 'PAGE-1');
  const url = new URL(fetchImpl.calls[0]);
  assert.equal(url.pathname, '/v21.0/me/accounts');
  assert.equal(url.searchParams.get('fields'), 'id,name,access_token,tasks');
  assert.equal(url.searchParams.get('access_token'), 'LONG-LIVED');
});

test('debug_token reports type, scopes and a permanent token', async () => {
  const fetchImpl = fakeFetch(() => ({ json: { data: {
    type: 'PAGE', app_id: 'app-123', is_valid: true,
    scopes: ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement'],
    expires_at: 0, issued_at: 1700000000, data_access_expires_at: 0,
  } } }));
  const result = await debugToken({ token: 'PAGE-1', ...APP, apiBase: BASE, fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(result.type, 'PAGE');
  assert.equal(result.no_expiry, true);
  assert.equal(result.expires_at, null);
  assert.deepEqual(result.missing_scopes, []);
  const url = new URL(fetchImpl.calls[0]);
  assert.equal(url.pathname, '/v21.0/debug_token');
  assert.equal(url.searchParams.get('input_token'), 'PAGE-1');
  assert.equal(url.searchParams.get('access_token'), 'app-123|secret-456');
});

test('debug_token flags missing scopes and a real expiry', async () => {
  const expiresAt = Math.floor(Date.now() / 1000) + 86400;
  const fetchImpl = fakeFetch(() => ({ json: { data: { type: 'USER', scopes: ['pages_show_list'], expires_at: expiresAt, issued_at: 1700000000 } } }));
  const result = await debugToken({ token: 'USER', ...APP, apiBase: BASE, fetchImpl });
  assert.equal(result.no_expiry, false);
  assert.equal(result.expires_at, new Date(expiresAt * 1000).toISOString());
  assert.deepEqual(result.missing_scopes, ['pages_manage_posts', 'pages_read_engagement']);
});

test('the status reports a permanent page token as such', () => {
  const status = facebookAuthStatus({ META_PAGE_TOKEN: 'PAGE-1', META_PAGE_ID: '111' });
  assert.equal(status.mode, 'page');
  assert.equal(status.page_token_set, true);
  assert.equal(status.no_expiry, true);
  assert.equal(status.expiring_soon, false);
  assert.equal(status.expired, false);
  assert.equal(status.needs_reauth, false);
});

test('the status warns inside the 7-day window and after expiry', () => {
  const soon = new Date(Date.now() + 5 * 86400000).toISOString();
  const near = facebookAuthStatus({ META_PAGE_TOKEN: 'PAGE-1', META_PAGE_TOKEN_EXPIRES_AT: soon });
  assert.equal(near.no_expiry, false);
  assert.equal(near.expiring_soon, true);
  assert.equal(near.expired, false);
  assert.ok(near.days_left <= EXPIRING_SOON_DAYS && near.days_left >= 4, String(near.days_left));

  const past = new Date(Date.now() - 86400000).toISOString();
  const dead = facebookAuthStatus({ META_PAGE_TOKEN: 'PAGE-1', META_PAGE_TOKEN_EXPIRES_AT: past });
  assert.equal(dead.expired, true);
  assert.equal(dead.needs_reauth, true);

  const none = facebookAuthStatus({});
  assert.equal(none.mode, 'none');
  assert.equal(JSON.stringify(near).includes('PAGE-1'), false, 'the status never returns a token');
});

test('npm run auth:facebook writes .env.facebook and reports the page', async (t) => {
  const requests = [];
  const mock = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push({ path: url.pathname, query: url.searchParams });
    res.setHeader('content-type', 'application/json');
    if (url.pathname.endsWith('/oauth/access_token')) {
      res.end(JSON.stringify({ access_token: 'LONG-USER-TOKEN', expires_in: 5183944 }));
      return;
    }
    if (url.pathname.endsWith('/me/accounts')) {
      res.end(JSON.stringify({ data: [
        { id: '111', name: 'صفحة أولى', access_token: 'PAGE-TOKEN-1', tasks: ['CREATE_CONTENT'] },
        { id: '222', name: 'Second Page', access_token: 'PAGE-TOKEN-2', tasks: [] },
      ] }));
      return;
    }
    if (url.pathname.endsWith('/debug_token')) {
      const input = url.searchParams.get('input_token');
      const expires = input === 'PAGE-TOKEN-2' ? Math.floor(Date.now() / 1000) + 6 * 86400 : 0;
      res.end(JSON.stringify({ data: { type: 'PAGE', scopes: ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement'], expires_at: expires, issued_at: 1700000000 } }));
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const mockPort = mock.address().port;
  t.after(() => mock.close());

  const envFile = resolve(ROOT, '.env.facebook');
  rmSync(envFile, { force: true });
  t.after(() => rmSync(envFile, { force: true }));

  const child = spawn(process.execPath, ['scripts/facebook-auth.js', '--token', 'SHORT-USER-TOKEN', '--page', '1', '--yes'], {
    cwd: ROOT,
    env: {
      ...process.env,
      FACEBOOK_APP_ID: 'app-123',
      FACEBOOK_APP_SECRET: 'secret-456',
      META_API_BASE: `http://127.0.0.1:${mockPort}/v21.0`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (c) => { stdout += c.toString(); });
  child.stderr.on('data', (c) => { stderr += c.toString(); });
  const code = await new Promise((r) => child.on('close', r));
  assert.equal(code, 0, `${stdout}\n${stderr}`);

  const exchange = requests.find((r) => r.path.endsWith('/oauth/access_token'));
  assert.ok(exchange, 'the exchange must be called');
  assert.equal(exchange.query.get('grant_type'), 'fb_exchange_token');
  assert.equal(exchange.query.get('fb_exchange_token'), 'SHORT-USER-TOKEN');

  const accounts = requests.find((r) => r.path.endsWith('/me/accounts'));
  assert.equal(accounts.query.get('access_token'), 'LONG-USER-TOKEN', 'the long-lived user token lists the pages');

  const debug = requests.filter((r) => r.path.endsWith('/debug_token'));
  assert.equal(debug.length, 1);
  assert.equal(debug[0].query.get('input_token'), 'PAGE-TOKEN-1');

  assert.equal(existsSync(envFile), true, 'the env file must be written');
  assert.equal(statSync(envFile).mode & 0o777, 0o600, 'the env file must be 600');
  const written = readFileSync(envFile, 'utf8');
  assert.match(written, /FACEBOOK_APP_ID=app-123/);
  assert.match(written, /META_USER_TOKEN=LONG-USER-TOKEN/);
  assert.match(written, /META_PAGE_ID=111/);
  assert.match(written, /META_PAGE_TOKEN=PAGE-TOKEN-1/);
  assert.match(written, /# توكن الصفحة لا ينتهي/);
  assert.match(stdout, /صفحة أولى/);
  assert.match(stdout, /لا ينتهي/);
});

test('--debug explains the token instead of writing anything', async (t) => {
  const mock = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url.includes('/debug_token')) {
      res.end(JSON.stringify({ data: {
        type: 'USER', app_id: 'app-123', is_valid: true,
        scopes: ['pages_show_list', 'pages_read_engagement'],
        expires_at: Math.floor(Date.now() / 1000) + 3600, issued_at: 1700000000,
      } }));
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const mockPort = mock.address().port;
  t.after(() => mock.close());

  const envFile = resolve(ROOT, '.env.facebook');
  rmSync(envFile, { force: true });
  const child = spawn(process.execPath, ['scripts/facebook-auth.js', '--debug', '--token', 'USER-TOKEN', '--yes'], {
    cwd: ROOT,
    env: {
      ...process.env,
      FACEBOOK_APP_ID: 'app-123',
      FACEBOOK_APP_SECRET: 'secret-456',
      META_API_BASE: `http://127.0.0.1:${mockPort}/v21.0`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  child.stdout.on('data', (c) => { stdout += c.toString(); });
  const code = await new Promise((r) => child.on('close', r));
  assert.equal(code, 0, stdout);
  assert.match(stdout, /USER/);
  assert.match(stdout, /pages_manage_posts/, 'the missing scope must be named');
  assert.equal(existsSync(envFile), false, '--debug must not write .env.facebook');
});
