/**
 * The only place in the project that performs a network write. Provider files
 * build a `request` descriptor; this module attaches the token from Settings and
 * sends it. Kept separate so `api` mode is auditable in one small file.
 */

/** Token field per platform, read from Settings (never hardcoded). */
export const AUTH_FIELDS = {
  facebook: 'META_PAGE_TOKEN',
  x: 'X_BEARER_TOKEN',
  linkedin: 'LINKEDIN_ACCESS_TOKEN',
  pinterest: 'PINTEREST_ACCESS_TOKEN',
  blogger: 'BLOGGER_ACCESS_TOKEN',
};

export function hasAuth(platform, settings = {}) {
  const key = AUTH_FIELDS[platform];
  return !!key && String(settings[key] ?? '').trim() !== '';
}

/** Attach credentials to a provider request descriptor. */
export function authorizeRequest(request, platform, settings = {}) {
  const key = AUTH_FIELDS[platform];
  const token = key ? String(settings[key] ?? '').trim() : '';
  if (!token) throw new Error(`لا يوجد توكن لـ ${platform}. أضف ${key ?? 'التوكن'} في الإعدادات أو استخدم نمط share_intent.`);
  const headers = { ...(request.headers ?? {}) };
  let url = request.url;
  if (platform === 'facebook') {
    const u = new URL(url);
    u.searchParams.set('access_token', token);
    url = u.toString();
  } else {
    headers.authorization = `Bearer ${token}`;
  }
  return { ...request, url, headers };
}

/**
 * Perform a prepared API request.
 * @returns {{ok:boolean, status:number, body:any, error?:string}}
 */
export async function performRequest(request, { platform, settings = {}, fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch غير متاح في هذه البيئة');
  const authorized = authorizeRequest(request, platform, settings);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(authorized.url, {
      method: authorized.method ?? 'POST',
      headers: { 'content-type': 'application/json', ...authorized.headers },
      body: authorized.body == null ? undefined : JSON.stringify(authorized.body),
      signal: controller?.signal,
    });
    const text = await res.text();
    let body = text;
    try { body = text ? JSON.parse(text) : null; } catch { /* keep raw text */ }
    return { ok: res.ok, status: res.status, body, error: res.ok ? undefined : (body?.error?.message ?? body?.message ?? text?.slice(0, 300)) };
  } catch (error) {
    return { ok: false, status: 0, body: null, error: error.name === 'AbortError' ? 'انتهت مهلة الطلب' : error.message };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
