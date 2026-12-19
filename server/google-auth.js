/**
 * Google OAuth for Blogger.
 *
 * Google access tokens die after ~1 hour, so a raw BLOGGER_ACCESS_TOKEN in .env
 * works once and then fails. When a refresh token + client id + secret are
 * configured, this module exchanges them at the token endpoint and caches the
 * short-lived access token until shortly before it expires.
 *
 * Resolution order:
 *   1. refresh token + client id + secret  -> exchange (cached)
 *   2. static BLOGGER_ACCESS_TOKEN          -> quick test / already-fresh token
 *   3. nothing                              -> a clear, actionable error
 *
 * The token endpoint can be overridden with GOOGLE_TOKEN_ENDPOINT so tests (and
 * locked-down networks) never have to call Google.
 */
import { env } from './env.js';

export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/blogger';
const DEFAULT_ENDPOINT = 'https://oauth2.googleapis.com/token';
const DEFAULT_EXPIRY_SECONDS = 3599;
const EXPIRY_SKEW_MS = 60 * 1000; // refresh a minute early

/** cache: key -> { token, expiresAt } */
const cache = new Map();

export function tokenEndpoint(override) {
  return override || env('GOOGLE_TOKEN_ENDPOINT', DEFAULT_ENDPOINT);
}

export function googleCredentials(settings = {}) {
  const pick = (key) => String(settings[key] ?? env(key, '')).trim();
  return {
    clientId: pick('GOOGLE_CLIENT_ID'),
    clientSecret: pick('GOOGLE_CLIENT_SECRET'),
    refreshToken: pick('BLOGGER_REFRESH_TOKEN'),
    staticToken: pick('BLOGGER_ACCESS_TOKEN'),
  };
}

export function hasRefreshCredentials(settings = {}) {
  const { clientId, clientSecret, refreshToken } = googleCredentials(settings);
  return !!(clientId && clientSecret && refreshToken);
}

function cacheKey({ clientId, refreshToken }) {
  return `${clientId}:${refreshToken}`;
}

export function clearTokenCache() {
  cache.clear();
}

/**
 * Get a usable access token for the Blogger API.
 * @returns {Promise<{token:string, source:'refresh'|'static', expires_at:string|null, expires_in:number|null}>}
 */
export async function getGoogleAccessToken({
  settings = {},
  fetchImpl = globalThis.fetch,
  now = new Date(),
  forceRefresh = false,
  endpoint = null,
} = {}) {
  const creds = googleCredentials(settings);
  const nowMs = new Date(now).getTime();

  if (creds.clientId && creds.clientSecret && creds.refreshToken) {
    const key = cacheKey(creds);
    const hit = cache.get(key);
    if (!forceRefresh && hit && hit.expiresAt - EXPIRY_SKEW_MS > nowMs) {
      return { token: hit.token, source: 'refresh', expires_at: new Date(hit.expiresAt).toISOString(), expires_in: Math.round((hit.expiresAt - nowMs) / 1000) };
    }
    const data = await exchangeRefreshToken({ ...creds, fetchImpl, endpoint: tokenEndpoint(endpoint) });
    const expiresIn = Number(data.expires_in) > 0 ? Number(data.expires_in) : DEFAULT_EXPIRY_SECONDS;
    const expiresAt = nowMs + expiresIn * 1000;
    cache.set(key, { token: data.access_token, expiresAt });
    return { token: data.access_token, source: 'refresh', expires_at: new Date(expiresAt).toISOString(), expires_in: expiresIn };
  }

  if (creds.staticToken) {
    return { token: creds.staticToken, source: 'static', expires_at: null, expires_in: null };
  }

  const error = new Error(
    'لا يوجد اعتماد صالح لبلوجر. أضف BLOGGER_REFRESH_TOKEN + GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET في .env '
    + '(شغّل: npm run auth:google)، أو ضع BLOGGER_ACCESS_TOKEN مؤقتًا للاختبار السريع.',
  );
  error.code = 'NO_GOOGLE_CREDENTIALS';
  throw error;
}

async function exchangeRefreshToken({ clientId, clientSecret, refreshToken, fetchImpl, endpoint }) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch غير متاح في هذه البيئة');
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  let res;
  try {
    res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch (cause) {
    const error = new Error(`تعذر الوصول إلى خادم توكنات Google: ${cause.message}`);
    error.code = 'GOOGLE_TOKEN_NETWORK';
    throw error;
  }

  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* keep raw text */ }

  if (!res.ok || !data?.access_token) {
    const reason = data?.error_description || data?.error || (text ? text.slice(0, 200) : `HTTP ${res.status}`);
    const error = new Error(`تعذر تجديد توكن Google: ${reason}`);
    error.code = data?.error === 'invalid_grant' ? 'INVALID_GRANT' : 'GOOGLE_TOKEN_ERROR';
    error.status = res.status;
    throw error;
  }
  return data;
}

/** Presence + cache state for the settings screen. Never returns a token. */
export function googleAuthStatus(settings = {}) {
  const creds = googleCredentials(settings);
  const hit = cache.get(cacheKey(creds));
  return {
    refresh_token: !!creds.refreshToken,
    client_id: !!creds.clientId,
    client_secret: !!creds.clientSecret,
    static_token: !!creds.staticToken,
    refresh_ready: !!(creds.refreshToken && creds.clientId && creds.clientSecret),
    cached_access_token: !!hit,
    cached_expires_at: hit ? new Date(hit.expiresAt).toISOString() : null,
    mode: (creds.refreshToken && creds.clientId && creds.clientSecret) ? 'refresh' : (creds.staticToken ? 'static' : 'none'),
  };
}
