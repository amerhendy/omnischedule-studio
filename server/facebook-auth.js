/**
 * Facebook Page tokens: exchange a short-lived user token for a long-lived one,
 * list the Pages it manages, and read what a token actually is.
 *
 * The trap this exists for: the Graph API Explorer hands out a user token that
 * dies within an hour or two, and a Page token derived from it dies with it.
 * A token exchanged with grant_type=fb_exchange_token lives ~60 days, and a Page
 * token taken from /me/accounts afterwards does not expire on its own.
 *
 * Nothing here prints or returns a token except the caller that writes .env.
 */
import { env } from './env.js';

const DEFAULT_GRAPH = 'https://graph.facebook.com/v21.0';
export const EXPIRING_SOON_DAYS = 7;
export const REQUIRED_SCOPES = ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement'];

function graphRoot(apiBase) {
  const base = String(apiBase || env('META_API_BASE', '') || DEFAULT_GRAPH).replace(/\/$/, '');
  return /\/v\d+(\.\d+)?$/.test(base) ? base : `${base}/v21.0`;
}

const pick = (settings, key) => String(settings[key] ?? env(key, '') ?? '').trim();

export function facebookCredentials(settings = {}) {
  return {
    appId: pick(settings, 'FACEBOOK_APP_ID'),
    appSecret: pick(settings, 'FACEBOOK_APP_SECRET'),
    userToken: pick(settings, 'META_USER_TOKEN'),
    userTokenExpiresAt: pick(settings, 'META_TOKEN_EXPIRES_AT'),
    pageToken: pick(settings, 'META_PAGE_TOKEN'),
    pageId: pick(settings, 'META_PAGE_ID'),
    pageTokenExpiresAt: pick(settings, 'META_PAGE_TOKEN_EXPIRES_AT'),
  };
}

function expiryInfo(iso, now = new Date()) {
  if (!iso) return { expires_at: null, days_left: null, expiring_soon: false, expired: false, known: false };
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return { expires_at: null, days_left: null, expiring_soon: false, expired: false, known: false };
  const ms = at.getTime() - now.getTime();
  const days = Math.ceil(ms / 86400000);
  return { expires_at: at.toISOString(), days_left: days, expiring_soon: ms <= EXPIRING_SOON_DAYS * 86400000, expired: ms <= 0, known: true };
}

/** What the settings screen shows: presence and expiry, never a token. */
export function facebookAuthStatus(settings = {}, { now = new Date() } = {}) {
  const creds = facebookCredentials(settings);
  const page = expiryInfo(creds.pageTokenExpiresAt, now);
  return {
    mode: creds.pageToken ? 'page' : 'none',
    page_token_set: !!creds.pageToken,
    page_id: creds.pageId || null,
    user_token_set: !!creds.userToken,
    app_set: !!(creds.appId && creds.appSecret),
    expires_at: page.expires_at,
    days_left: page.days_left,
    expiring_soon: page.expiring_soon,
    expired: page.expired,
    no_expiry: !!creds.pageToken && !page.known,
    needs_reauth: !!creds.pageToken && page.expired,
  };
}

async function getJson(url, fetchImpl) {
  const res = await fetchImpl(url);
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* raw */ }
  return { res, text, body };
}

/**
 * Short-lived user token -> long-lived user token (~60 days).
 * GET /oauth/access_token?grant_type=fb_exchange_token&client_id=…&client_secret=…&fb_exchange_token=…
 */
export async function exchangeForLongLivedUserToken({ token, appId, appSecret, apiBase = null, fetchImpl = globalThis.fetch }) {
  if (!token) return { ok: false, error: 'لا يوجد توكن مستخدم لتبادله.' };
  if (!appId || !appSecret) return { ok: false, error: 'FACEBOOK_APP_ID و FACEBOOK_APP_SECRET مطلوبان للتبادل.' };
  const base = graphRoot(apiBase);
  const url = `${base}/oauth/access_token?${new URLSearchParams({
    grant_type: 'fb_exchange_token',
    client_id: appId,
    client_secret: appSecret,
    fb_exchange_token: token,
  })}`;

  let out;
  try { out = await getJson(url, fetchImpl); } catch (error) {
    return { ok: false, error: `تعذر الوصول إلى Facebook: ${error.message}` };
  }
  const { res, body, text } = out;
  if (!res.ok || !body?.access_token) {
    const reason = body?.error?.message || text.slice(0, 200) || `HTTP ${res.status}`;
    return { ok: false, status: res.status, error: `فشل التبادل (HTTP ${res.status}): ${reason}` };
  }
  const expiresIn = Number(body.expires_in) || 5184000;
  return {
    ok: true,
    token: body.access_token,
    expires_in: expiresIn,
    expires_at: new Date(Date.now() + expiresIn * 1000).toISOString(),
    token_type: body.token_type ?? 'bearer',
  };
}

/** GET /me/accounts — the Pages this user manages, with their Page tokens. */
export async function listPages({ userToken, apiBase = null, fetchImpl = globalThis.fetch }) {
  if (!userToken) return { ok: false, error: 'لا يوجد توكن مستخدم لقراءة الصفحات.' };
  const base = graphRoot(apiBase);
  const url = `${base}/me/accounts?${new URLSearchParams({ fields: 'id,name,access_token,tasks', limit: '100', access_token: userToken })}`;

  let out;
  try { out = await getJson(url, fetchImpl); } catch (error) {
    return { ok: false, error: `تعذر الوصول إلى Facebook: ${error.message}` };
  }
  const { res, body, text } = out;
  if (!res.ok || !Array.isArray(body?.data)) {
    const reason = body?.error?.message || text.slice(0, 200) || `HTTP ${res.status}`;
    return { ok: false, status: res.status, error: `فشل قراءة الصفحات (HTTP ${res.status}): ${reason}` };
  }
  return {
    ok: true,
    pages: body.data.map((page) => ({
      id: String(page.id),
      name: page.name ?? '',
      access_token: page.access_token ?? '',
      tasks: Array.isArray(page.tasks) ? page.tasks : [],
    })),
  };
}

/**
 * GET /debug_token — what is this token really? Needs an app access token
 * (`app_id|app_secret`). expires_at 0 means the token does not expire.
 */
export async function debugToken({ token, appId, appSecret, apiBase = null, fetchImpl = globalThis.fetch }) {
  if (!token) return { ok: false, error: 'لا يوجد توكن لفحصه.' };
  if (!appId || !appSecret) return { ok: false, error: 'FACEBOOK_APP_ID و FACEBOOK_APP_SECRET مطلوبان لفحص التوكن.' };
  const base = graphRoot(apiBase);
  const url = `${base}/debug_token?${new URLSearchParams({ input_token: token, access_token: `${appId}|${appSecret}` })}`;

  let out;
  try { out = await getJson(url, fetchImpl); } catch (error) {
    return { ok: false, error: `تعذر الوصول إلى Facebook: ${error.message}` };
  }
  const { res, body, text } = out;
  if (!res.ok || !body?.data) {
    const reason = body?.error?.message || text.slice(0, 200) || `HTTP ${res.status}`;
    return { ok: false, status: res.status, error: `فشل فحص التوكن (HTTP ${res.status}): ${reason}` };
  }
  const data = body.data;
  const expiresAt = Number(data.expires_at) > 0 ? new Date(Number(data.expires_at) * 1000).toISOString() : null;
  return {
    ok: true,
    type: data.type ?? 'unknown',
    app_id: data.app_id ? String(data.app_id) : null,
    is_valid: data.is_valid !== false,
    scopes: Array.isArray(data.scopes) ? data.scopes : [],
    expires_at: expiresAt,
    no_expiry: expiresAt === null,
    issued_at: Number(data.issued_at) > 0 ? new Date(Number(data.issued_at) * 1000).toISOString() : null,
    data_access_expires_at: Number(data.data_access_expires_at) > 0 ? new Date(Number(data.data_access_expires_at) * 1000).toISOString() : null,
    missing_scopes: REQUIRED_SCOPES.filter((scope) => !(Array.isArray(data.scopes) ? data.scopes : []).includes(scope)),
  };
}
