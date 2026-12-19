/**
 * LinkedIn OAuth for the REST Posts API.
 *
 * Self-serve "Share on LinkedIn" tokens last ~60 days and LinkedIn does NOT
 * guarantee a refresh token for that product. So the honest model is:
 *   - always know when the token expires and surface it (UI + /api/auth/linkedin)
 *   - use a refresh token if one was granted (and persist rotations)
 *   - otherwise fail with "re-authorise" instead of a silent 401 mid-schedule
 *
 * Env:
 *   LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET
 *   LINKEDIN_ACCESS_TOKEN, LINKEDIN_TOKEN_EXPIRES_AT (ISO)
 *   LINKEDIN_REFRESH_TOKEN (optional), LINKEDIN_AUTHOR_URN
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { env } from './env.js';

const DEFAULT_TOKEN_ENDPOINT = 'https://www.linkedin.com/oauth/v2/accessToken';
const EXPIRY_SKEW_MS = 5 * 60 * 1000;
export const EXPIRING_SOON_DAYS = 7;

const cache = new Map();

export function linkedinTokenEndpoint(override) {
  return override || env('LINKEDIN_TOKEN_ENDPOINT', DEFAULT_TOKEN_ENDPOINT);
}

export function linkedinCredentials(settings = {}) {
  const pick = (key) => String(settings[key] ?? env(key, '')).trim();
  return {
    clientId: pick('LINKEDIN_CLIENT_ID'),
    clientSecret: pick('LINKEDIN_CLIENT_SECRET'),
    accessToken: pick('LINKEDIN_ACCESS_TOKEN'),
    expiresAt: pick('LINKEDIN_TOKEN_EXPIRES_AT'),
    refreshToken: pick('LINKEDIN_REFRESH_TOKEN'),
    authorUrn: pick('LINKEDIN_AUTHOR_URN'),
  };
}

export function tokenStoreFile(override) {
  return override || env('LINKEDIN_TOKEN_STORE', resolve(env('OMNI_DATA_DIR', './data'), 'linkedin-auth.json'));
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

function saveRotatedRefreshToken(file, refreshToken, { rotatedFrom = null, refreshExpiresIn = null } = {}) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ refresh_token: refreshToken, updated_at: new Date().toISOString(), rotated_from: rotatedFrom ? `${rotatedFrom.slice(0, 6)}…` : null, refresh_token_expires_in: refreshExpiresIn }, null, 2)}\n`, { mode: 0o600 });
    try { chmodSync(file, 0o600); } catch { /* best effort */ }
    return true;
  } catch {
    return false;
  }
}

export function effectiveRefreshToken(settings = {}, { file = null } = {}) {
  return readStoredRefreshToken(file ?? tokenStoreFile()) || linkedinCredentials(settings).refreshToken;
}

function cacheKey({ clientId, refreshToken }) {
  return `${clientId}:${refreshToken}`;
}

export function clearTokenCache() {
  cache.clear();
}

function parseExpiry(value) {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Status for the settings screen and the expiry banner. Never returns a token.
 */
export function linkedinAuthStatus(settings = {}, { now = new Date(), file = null } = {}) {
  const creds = linkedinCredentials(settings);
  const refreshToken = effectiveRefreshToken(settings, { file: file ?? tokenStoreFile() });
  const expiresMs = parseExpiry(creds.expiresAt);
  const nowMs = new Date(now).getTime();
  const daysLeft = expiresMs == null ? null : Math.floor((expiresMs - nowMs) / 86400000);
  const expired = expiresMs != null && expiresMs <= nowMs;
  const hit = refreshToken ? cache.get(cacheKey({ clientId: creds.clientId, refreshToken })) : null;

  return {
    token_set: !!creds.accessToken,
    expires_at: creds.expiresAt || null,
    days_left: daysLeft,
    expiring_soon: !expired && daysLeft != null && daysLeft <= EXPIRING_SOON_DAYS,
    expired,
    refresh_token: !!refreshToken,
    refresh_ready: !!(refreshToken && creds.clientId && creds.clientSecret),
    author_urn: creds.authorUrn || null,
    cached_access_token: !!hit,
    cached_expires_at: hit ? new Date(hit.expiresAt).toISOString() : null,
    mode: (refreshToken && creds.clientId && creds.clientSecret) ? 'refresh' : (creds.accessToken ? 'static' : 'none'),
    needs_reauth: expired && !(refreshToken && creds.clientId && creds.clientSecret),
  };
}

/**
 * @returns {Promise<{token:string, source:'refresh'|'static', expires_at:string|null, expires_in:number|null,
 *                    rotated:boolean, expiring_soon:boolean, days_left:number|null}>}
 */
export async function getLinkedInAccessToken({
  settings = {},
  now = new Date(),
  fetchImpl = globalThis.fetch,
  forceRefresh = false,
  endpoint = null,
  storeFile = null,
  rotateStore = true,
} = {}) {
  const creds = linkedinCredentials(settings);
  const nowMs = new Date(now).getTime();
  const refreshToken = effectiveRefreshToken(settings, { file: storeFile ?? tokenStoreFile() });

  if (creds.clientId && creds.clientSecret && refreshToken) {
    const key = cacheKey({ clientId: creds.clientId, refreshToken });
    const hit = cache.get(key);
    if (!forceRefresh && hit && hit.expiresAt - EXPIRY_SKEW_MS > nowMs) {
      return { token: hit.token, source: 'refresh', expires_at: new Date(hit.expiresAt).toISOString(), expires_in: Math.round((hit.expiresAt - nowMs) / 1000), rotated: false, expiring_soon: false, days_left: Math.floor((hit.expiresAt - nowMs) / 86400000) };
    }
    const data = await exchangeRefresh({
      clientId: creds.clientId,
      clientSecret: creds.clientSecret,
      refreshToken,
      fetchImpl,
      endpoint: linkedinTokenEndpoint(endpoint),
    });
    const expiresIn = Number(data.expires_in) > 0 ? Number(data.expires_in) : 5184000;
    const expiresAt = nowMs + expiresIn * 1000;
    cache.set(cacheKey({ clientId: creds.clientId, refreshToken: data.refresh_token || refreshToken }), { token: data.access_token, expiresAt });
    let rotated = false;
    if (data.refresh_token && data.refresh_token !== refreshToken) {
      rotated = true;
      if (rotateStore) saveRotatedRefreshToken(storeFile ?? tokenStoreFile(), data.refresh_token, { rotatedFrom: refreshToken, refreshExpiresIn: data.refresh_token_expires_in });
    }
    return {
      token: data.access_token,
      source: 'refresh',
      expires_at: new Date(expiresAt).toISOString(),
      expires_in: expiresIn,
      rotated,
      expiring_soon: false,
      days_left: Math.floor((expiresAt - nowMs) / 86400000),
    };
  }

  if (creds.accessToken) {
    const expiresMs = parseExpiry(creds.expiresAt);
    if (expiresMs != null && expiresMs <= nowMs) {
      const error = new Error('توكن لينكدإن منتهي. أعد التفويض: npm run auth:linkedin (توكنات لينكدإن تعيش ~60 يومًا ولا يُضمن لها refresh token).');
      error.code = 'LINKEDIN_TOKEN_EXPIRED';
      throw error;
    }
    const daysLeft = expiresMs == null ? null : Math.floor((expiresMs - nowMs) / 86400000);
    return {
      token: creds.accessToken,
      source: 'static',
      expires_at: creds.expiresAt || null,
      expires_in: expiresMs == null ? null : Math.round((expiresMs - nowMs) / 1000),
      rotated: false,
      expiring_soon: daysLeft != null && daysLeft <= EXPIRING_SOON_DAYS,
      days_left: daysLeft,
    };
  }

  const error = new Error(
    'لا يوجد اعتماد صالح لـ لينكدإن. شغّل npm run auth:linkedin مرة واحدة (نطاق w_member_social) وانسخ الأسطر إلى .env.',
  );
  error.code = 'NO_LINKEDIN_CREDENTIALS';
  throw error;
}

async function exchangeRefresh({ clientId, clientSecret, refreshToken, fetchImpl, endpoint }) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch غير متاح في هذه البيئة');
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
  });

  let res;
  try {
    res = await fetchImpl(endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
  } catch (cause) {
    const error = new Error(`تعذر الوصول إلى خادم توكنات LinkedIn: ${cause.message}`);
    error.code = 'LINKEDIN_TOKEN_NETWORK';
    throw error;
  }

  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* raw */ }

  if (!res.ok || !data?.access_token) {
    const reason = data?.error_description || data?.error || (text ? text.slice(0, 200) : `HTTP ${res.status}`);
    const error = new Error(`تعذر تجديد توكن LinkedIn: ${reason}. أعد التفويض: npm run auth:linkedin`);
    error.code = data?.error === 'invalid_grant' ? 'INVALID_GRANT' : 'LINKEDIN_TOKEN_ERROR';
    error.status = res.status;
    throw error;
  }
  return data;
}

/** Author URN for a post: the row's own author_urn wins, then .env. */
export function resolveAuthorUrn(post, settings = {}) {
  const fromPost = String(post?.extra?.author_urn ?? '').trim();
  const fromEnv = linkedinCredentials(settings).authorUrn;
  const urn = fromPost || fromEnv;
  if (!urn) return null;
  return /^urn:li:(person|organization):[\w-]+$/.test(urn) ? urn : null;
}
