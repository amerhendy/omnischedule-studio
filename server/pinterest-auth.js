/**
 * Pinterest OAuth for the v5 API.
 *
 * Same treatment as Google/Blogger: a refresh token is exchanged for a
 * short-lived access token and cached until shortly before it expires, while a
 * plain PINTEREST_ACCESS_TOKEN keeps working for a quick test.
 *
 * Pinterest specifics handled here:
 *  - the token endpoint takes HTTP Basic auth of client_id:client_secret
 *  - access tokens live ~30 days (expires_in 2592000)
 *  - refresh tokens rotate: every refresh may return a NEW refresh_token, so it
 *    is persisted to data/pinterest-auth.json (0600) and reused automatically.
 *    Without that, the second refresh would fail with invalid_grant.
 *  - apps created before 2025-09-25 need continuous_refresh=true to get
 *    indefinitely refreshable tokens (PINTEREST_CONTINUOUS_REFRESH=false opts out).
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { env } from './env.js';

const DEFAULT_TOKEN_ENDPOINT = 'https://api.pinterest.com/v5/oauth/token';
const DEFAULT_EXPIRY_SECONDS = 2592000; // 30 days
const EXPIRY_SKEW_MS = 5 * 60 * 1000;

/** cache: key -> { token, expiresAt } */
const cache = new Map();

export function pinterestTokenEndpoint(override) {
  return override || env('PINTEREST_TOKEN_ENDPOINT', DEFAULT_TOKEN_ENDPOINT);
}

export function pinterestCredentials(settings = {}) {
  const pick = (key) => String(settings[key] ?? env(key, '')).trim();
  return {
    clientId: pick('PINTEREST_CLIENT_ID'),
    clientSecret: pick('PINTEREST_CLIENT_SECRET'),
    refreshToken: pick('PINTEREST_REFRESH_TOKEN'),
    staticToken: pick('PINTEREST_ACCESS_TOKEN'),
  };
}

export function hasPinterestRefreshCredentials(settings = {}) {
  const { clientId, clientSecret } = pinterestCredentials(settings);
  return !!(clientId && clientSecret && effectiveRefreshToken(settings));
}

/** Rotated refresh tokens live next to the state so a restart keeps working. */
export function tokenStoreFile(override) {
  return override || env('PINTEREST_TOKEN_STORE', resolve(env('OMNI_DATA_DIR', './data'), 'pinterest-auth.json'));
}

export function readStoredRefreshToken(file = tokenStoreFile()) {
  try {
    if (!existsSync(file)) return null;
    const data = JSON.parse(readFileSync(file, 'utf8'));
    return data?.refresh_token ? String(data.refresh_token) : null;
  } catch {
    return null;
  }
}

function saveRotatedRefreshToken(file, refreshToken, { refreshExpiresIn = null, rotatedFrom = null } = {}) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const payload = {
      refresh_token: refreshToken,
      updated_at: new Date().toISOString(),
      refresh_token_expires_in: refreshExpiresIn,
      rotated_from: rotatedFrom ? `${rotatedFrom.slice(0, 6)}…` : null,
    };
    writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
    try { chmodSync(file, 0o600); } catch { /* best effort on odd filesystems */ }
    return true;
  } catch {
    return false;
  }
}

/** Stored (rotated) token wins over the one in .env. */
export function effectiveRefreshToken(settings = {}, { file = null } = {}) {
  return readStoredRefreshToken(file ?? tokenStoreFile()) || pinterestCredentials(settings).refreshToken;
}

function cacheKey({ clientId, refreshToken }) {
  return `${clientId}:${refreshToken}`;
}

export function clearTokenCache() {
  cache.clear();
}

/**
 * @returns {Promise<{token:string, source:'refresh'|'static', expires_at:string|null, expires_in:number|null,
 *                    rotated:boolean, refresh_expires_in:number|null}>}
 */
export async function getPinterestAccessToken({
  settings = {},
  fetchImpl = globalThis.fetch,
  now = new Date(),
  forceRefresh = false,
  endpoint = null,
  storeFile = null,
  rotateStore = true,
} = {}) {
  const creds = pinterestCredentials(settings);
  const nowMs = new Date(now).getTime();
  const refreshToken = effectiveRefreshToken(settings, { file: storeFile ?? tokenStoreFile() });

  if (creds.clientId && creds.clientSecret && refreshToken) {
    const key = cacheKey({ clientId: creds.clientId, refreshToken });
    const hit = cache.get(key);
    if (!forceRefresh && hit && hit.expiresAt - EXPIRY_SKEW_MS > nowMs) {
      return { token: hit.token, source: 'refresh', expires_at: new Date(hit.expiresAt).toISOString(), expires_in: Math.round((hit.expiresAt - nowMs) / 1000), rotated: false, refresh_expires_in: null };
    }

    const data = await exchange({
      clientId: creds.clientId,
      clientSecret: creds.clientSecret,
      refreshToken,
      fetchImpl,
      endpoint: pinterestTokenEndpoint(endpoint),
    });

    const expiresIn = Number(data.expires_in) > 0 ? Number(data.expires_in) : DEFAULT_EXPIRY_SECONDS;
    const expiresAt = nowMs + expiresIn * 1000;
    cache.set(cacheKey({ clientId: creds.clientId, refreshToken: data.refresh_token || refreshToken }), { token: data.access_token, expiresAt });

    let rotated = false;
    if (data.refresh_token && data.refresh_token !== refreshToken) {
      rotated = true;
      if (rotateStore) saveRotatedRefreshToken(storeFile ?? tokenStoreFile(), data.refresh_token, { refreshExpiresIn: data.refresh_token_expires_in, rotatedFrom: refreshToken });
    }

    return {
      token: data.access_token,
      source: 'refresh',
      expires_at: new Date(expiresAt).toISOString(),
      expires_in: expiresIn,
      rotated,
      refresh_expires_in: Number(data.refresh_token_expires_in) || null,
    };
  }

  if (creds.staticToken) {
    return { token: creds.staticToken, source: 'static', expires_at: null, expires_in: null, rotated: false, refresh_expires_in: null };
  }

  const error = new Error(
    'لا يوجد اعتماد صالح لبينترست. أضف PINTEREST_CLIENT_ID + PINTEREST_CLIENT_SECRET + PINTEREST_REFRESH_TOKEN في .env '
    + '(شغّل: npm run auth:pinterest)، أو ضع PINTEREST_ACCESS_TOKEN مؤقتًا للاختبار السريع.',
  );
  error.code = 'NO_PINTEREST_CREDENTIALS';
  throw error;
}

async function exchange({ clientId, clientSecret, refreshToken, fetchImpl, endpoint }) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch غير متاح في هذه البيئة');
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const params = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken });
  if (String(env('PINTEREST_CONTINUOUS_REFRESH', 'true')).toLowerCase() !== 'false') {
    params.set('continuous_refresh', 'true');
  }

  let res;
  try {
    res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });
  } catch (cause) {
    const error = new Error(`تعذر الوصول إلى خادم توكنات Pinterest: ${cause.message}`);
    error.code = 'PINTEREST_TOKEN_NETWORK';
    throw error;
  }

  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* keep raw text */ }

  if (!res.ok || !data?.access_token) {
    const reason = data?.error_description || data?.message || data?.error || (text ? text.slice(0, 200) : `HTTP ${res.status}`);
    const error = new Error(`تعذر تجديد توكن Pinterest: ${reason}`);
    error.code = data?.error === 'invalid_grant' ? 'INVALID_GRANT' : 'PINTEREST_TOKEN_ERROR';
    error.status = res.status;
    throw error;
  }
  return data;
}

/** Presence + cache state for the settings screen. Never returns a token. */
export function pinterestAuthStatus(settings = {}, { file = null } = {}) {
  const creds = pinterestCredentials(settings);
  const stored = readStoredRefreshToken(file ?? tokenStoreFile());
  const refreshToken = stored || creds.refreshToken;
  const hit = refreshToken ? cache.get(cacheKey({ clientId: creds.clientId, refreshToken })) : null;
  return {
    refresh_token: !!refreshToken,
    refresh_token_rotated_on_disk: !!stored,
    client_id: !!creds.clientId,
    client_secret: !!creds.clientSecret,
    static_token: !!creds.staticToken,
    refresh_ready: !!(refreshToken && creds.clientId && creds.clientSecret),
    cached_access_token: !!hit,
    cached_expires_at: hit ? new Date(hit.expiresAt).toISOString() : null,
    mode: (refreshToken && creds.clientId && creds.clientSecret) ? 'refresh' : (creds.staticToken ? 'static' : 'none'),
  };
}
