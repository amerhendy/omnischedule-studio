/**
 * Pinterest Pins with a local picture.
 *
 * The Create Pin endpoint takes the image either as a public URL or as base64:
 *
 *   POST https://api.pinterest.com/v5/pins
 *   { board_id, title, description, alt_text, link,
 *     media_source: { source_type: "image_base64", content_type: "image/png", data: "<base64>" } }
 *
 * Pinterest accepts image files up to 20 MB; a bigger file is refused here with
 * the size and the limit named, and nothing is sent. The public-URL path stays
 * with the generic request builder for rows that point at a URL.
 */
import { env } from './env.js';
import { mediaSourceFor, readMediaFile, mediaContentType } from './media.js';

export const PINTEREST_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_API = 'https://api.pinterest.com/v5';

function apiRoot(apiBase) {
  return String(apiBase || env('PINTEREST_API_BASE', '') || DEFAULT_API).replace(/\/$/, '');
}

/**
 * @returns {Promise<{ok:boolean, status:number, pin_id:string|null, body:any, media:object, error?:string}>}
 */
export async function publishPinterestPin({
  post,
  settings = {},
  token,
  apiBase = null,
  mediaDir = null,
  fetchImpl = globalThis.fetch,
}) {
  const base = apiRoot(apiBase);
  const boardId = String(post.extra?.board_id || settings.PINTEREST_BOARD_ID || '').trim();
  const source = mediaSourceFor(post, mediaDir);

  if (!boardId) {
    return { ok: false, status: 0, pin_id: null, body: null, media: source, error: 'لا يوجد board_id للوحة (extra_json.board_id أو PINTEREST_BOARD_ID).' };
  }
  if (!token) {
    return { ok: false, status: 0, pin_id: null, body: null, media: source, error: 'لا يوجد توكن Pinterest.' };
  }
  if (source.kind !== 'file') {
    return { ok: false, status: 0, pin_id: null, body: null, media: source, error: `مسار الرفع المباشر يحتاج صورة محلية، والصف يشير إلى: ${source.kind}.` };
  }

  let bytes;
  try {
    bytes = readMediaFile(source.path);
  } catch (error) {
    return { ok: false, status: 0, pin_id: null, body: null, media: source, error: `لم أستطع قراءة الملف ${source.path}: ${error.message}` };
  }
  if (bytes.byteLength > PINTEREST_IMAGE_MAX_BYTES) {
    const mb = (bytes.byteLength / 1024 / 1024).toFixed(1);
    return {
      ok: false, status: 0, pin_id: null, body: null, media: source,
      error: `لم يُنشر: حجم الصورة ${mb} ميجابايت، وPinterest يقبل حتى 20 ميجابايت. صغّر الملف: ${source.path}`,
    };
  }

  const payload = {
    board_id: boardId,
    title: post.title || undefined,
    description: post.text || undefined,
    alt_text: post.extra?.alt_text || undefined,
    link: post.extra?.link || undefined,
    media_source: {
      source_type: 'image_base64',
      content_type: mediaContentType(source.path),
      data: Buffer.from(bytes).toString('base64'),
    },
  };
  for (const key of Object.keys(payload)) if (payload[key] === undefined) delete payload[key];

  let res;
  try {
    res = await fetchImpl(`${base}/pins`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    return { ok: false, status: 0, pin_id: null, body: null, media: source, error: `تعذر الوصول إلى Pinterest: ${error.message}` };
  }

  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* raw */ }
  if (!res.ok || !parsed?.id) {
    const reason = parsed?.message || parsed?.error?.message || text.slice(0, 200) || `HTTP ${res.status}`;
    let error = `فشل النشر على Pinterest (HTTP ${res.status}): ${reason}`;
    if (res.status === 401) error += ' — أعد التفويض: npm run auth:pinterest.';
    if (res.status === 403) error += ' — تحقق من نطاق pins:write ومن حساب Business (403 PINNER_DATA_ACCESS_DENIED).';
    return { ok: false, status: res.status, pin_id: null, body: parsed, media: source, error };
  }

  return { ok: true, status: res.status, pin_id: parsed.id, body: parsed, media: source };
}
