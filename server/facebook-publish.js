/**
 * Facebook Page photo posts with the file itself.
 *
 * Graph API cannot take a file from disk as a URL, but the photos edge accepts
 * the bytes as multipart/form-data. A post with text and one picture is two calls:
 *
 *   1. POST /{page-id}/photos   (multipart: source=<bytes>, published=false)
 *      -> { id: "<PHOTO_ID>", post_id: "..." }   (nothing is posted yet)
 *   2. POST /{page-id}/feed     (attached_media[0]={"media_fbid":"<PHOTO_ID>"}, message)
 *      -> { id: "<PAGE_POST_ID>" }
 *
 * Unpublished photos stay on Meta's servers for about 24 hours, so both calls
 * happen back to back. If anything fails, nothing is published and the caller
 * marks the row failed: a requested picture is never dropped silently.
 *
 * Limits: the photos edge accepts up to 10 MB per photo.
 */
import { env } from './env.js';
import { mediaSourceFor, readMediaFile, mediaContentType } from './media.js';

export const FACEBOOK_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_GRAPH = 'https://graph.facebook.com/v21.0';

function graphBase(apiBase) {
  const base = String(apiBase || env('META_API_BASE', '') || DEFAULT_GRAPH).replace(/\/$/, '');
  return /\/v\d+(\.\d+)?$/.test(base) ? base : `${base}/v21.0`;
}

function pageIdFor(post, settings) {
  return String(post.extra?.page_id || settings.META_PAGE_ID || '').trim();
}

/**
 * @returns {Promise<{ok:boolean, status:number, post_id:string|null, photo_id:string|null,
 *                    body:any, media:object, error?:string}>}
 */
export async function publishFacebookPhotoPost({
  post,
  settings = {},
  token,
  apiBase = null,
  mediaDir = null,
  fetchImpl = globalThis.fetch,
}) {
  const base = graphBase(apiBase);
  const pageId = pageIdFor(post, settings);
  const source = mediaSourceFor(post, mediaDir);

  if (!pageId) {
    return { ok: false, status: 0, post_id: null, photo_id: null, body: null, media: source, error: 'لا يوجد page_id للصفحة (extra_json.page_id أو META_PAGE_ID).' };
  }
  if (!token) {
    return { ok: false, status: 0, post_id: null, photo_id: null, body: null, media: source, error: 'لا يوجد توكن صفحة (META_PAGE_TOKEN).' };
  }
  if (source.kind !== 'file') {
    return { ok: false, status: 0, post_id: null, photo_id: null, body: null, media: source, error: `مسار رفع الملف يحتاج صورة محلية، والصف يشير إلى: ${source.kind}.` };
  }

  let bytes;
  try {
    bytes = readMediaFile(source.path);
  } catch (error) {
    return { ok: false, status: 0, post_id: null, photo_id: null, body: null, media: source, error: `لم أستطع قراءة الملف ${source.path}: ${error.message}` };
  }
  if (bytes.byteLength > FACEBOOK_PHOTO_MAX_BYTES) {
    const mb = (bytes.byteLength / 1024 / 1024).toFixed(1);
    return {
      ok: false, status: 0, post_id: null, photo_id: null, body: null, media: source,
      error: `لم يُنشر: حجم الصورة ${mb} ميجابايت، وFacebook يقبل حتى 10 ميجابايت لكل صورة. صغّر الملف: ${source.path}`,
    };
  }

  // 1) upload the bytes as an unpublished photo
  const form = new FormData();
  form.append('published', 'false');
  form.append('source', new Blob([bytes], { type: mediaContentType(source.path) }), source.path.split(/[\\/]/).pop());
  let photoRes;
  try {
    photoRes = await fetchImpl(`${base}/${pageId}/photos`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
  } catch (error) {
    return { ok: false, status: 0, post_id: null, photo_id: null, body: null, media: source, error: `تعذر الوصول إلى Facebook: ${error.message}` };
  }
  const photoText = await photoRes.text();
  let photoBody = null;
  try { photoBody = photoText ? JSON.parse(photoText) : null; } catch { /* raw */ }
  if (!photoRes.ok || !photoBody?.id) {
    const reason = photoBody?.error?.message || photoText.slice(0, 200) || `HTTP ${photoRes.status}`;
    return {
      ok: false, status: photoRes.status, post_id: null, photo_id: null, body: photoBody, media: source,
      error: `لم يُنشر: فشل رفع الصورة إلى Facebook (HTTP ${photoRes.status}): ${reason}`,
    };
  }

  // 2) the Page post that carries the photo
  const body = new URLSearchParams();
  body.set('message', post.text ?? '');
  body.set('attached_media[0]', JSON.stringify({ media_fbid: photoBody.id }));
  let feedRes;
  try {
    feedRes = await fetchImpl(`${base}/${pageId}/feed`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch (error) {
    return { ok: false, status: 0, post_id: null, photo_id: photoBody.id, body: null, media: source, error: `رُفعت الصورة لكن تعذر إنشاء المنشور: ${error.message}` };
  }
  const feedText = await feedRes.text();
  let feedBody = null;
  try { feedBody = feedText ? JSON.parse(feedText) : null; } catch { /* raw */ }
  if (!feedRes.ok || !feedBody?.id) {
    const reason = feedBody?.error?.message || feedText.slice(0, 200) || `HTTP ${feedRes.status}`;
    return {
      ok: false, status: feedRes.status, post_id: null, photo_id: photoBody.id, body: feedBody, media: source,
      error: `رُفعت الصورة لكن فشل إنشاء المنشور (HTTP ${feedRes.status}): ${reason}`,
    };
  }

  return { ok: true, status: feedRes.status, post_id: feedBody.id, photo_id: photoBody.id, body: feedBody, media: source };
}
