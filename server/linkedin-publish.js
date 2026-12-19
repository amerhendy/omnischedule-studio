/**
 * LinkedIn publishing: POST /rest/posts, with the Images API in front when the
 * row has a picture.
 *
 * The old ugcPosts + assets flow is deprecated; this uses:
 *   1. POST /rest/images?action=initializeUpload  -> { uploadUrl, image }
 *   2. PUT  <uploadUrl>                            (raw bytes)
 *   3. POST /rest/posts with content.media.id = image urn
 *
 * A row that asks for a picture is never published without it: if the file is
 * missing or any upload step fails, the call returns ok:false and the caller
 * marks the row failed, so nothing goes out that the user did not ask for.
 *
 * Every call carries LinkedIn-Version (YYYYMM) and X-Restli-Protocol-Version.
 */
import { readFileSync } from 'node:fs';
import { env } from './env.js';
import { mediaSourceFor } from './media.js';
import { resolveAuthorUrn } from './linkedin-auth.js';
import { linkedinPostBody } from '../client/src/core/providers/linkedin.js';

const DEFAULT_BASE = 'https://api.linkedin.com';

export function linkedinVersion(override) {
  return override || env('LINKEDIN_VERSION', '202611');
}

export function linkedinHeaders(token, { version, extra = {} } = {}) {
  return {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    'linkedin-version': linkedinVersion(version),
    'x-restli-protocol-version': '2.0.0',
    ...extra,
  };
}

function contentTypeFor(name = '') {
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'png') return 'image/png';
  if (ext === 'gif') return 'image/gif';
  return 'image/jpeg';
}

/** Read the picture from the media folder (or an absolute path), or download extra.image_url. */
async function loadImage(post, { mediaDir, fetchImpl }) {
  const source = mediaSourceFor(post, mediaDir);
  if (source.kind === 'file') {
    return { bytes: new Uint8Array(readFileSync(source.path)), contentType: contentTypeFor(source.path), source: source.path };
  }
  if (source.kind === 'url') {
    const res = await fetchImpl(source.url);
    if (!res.ok) throw new Error(`تعذر تنزيل الصورة من ${source.url} (HTTP ${res.status})`);
    const buffer = await res.arrayBuffer();
    return { bytes: new Uint8Array(buffer), contentType: res.headers?.get?.('content-type') || contentTypeFor(source.url), source: source.url };
  }
  if (source.kind === 'missing') throw new Error(source.message);
  return null;
}

/**
 * @returns {Promise<{ok:boolean, status:number, post_urn:string|null, body:any, error?:string,
 *                    image:{requested:boolean, used:boolean, urn:string|null, skipped_reason:string|null},
 *                    warnings:string[]}>}
 */
export async function publishLinkedInPost({
  post,
  settings = {},
  token,
  apiBase = null,
  mediaDir = null,
  fetchImpl = globalThis.fetch,
  version = null,
}) {
  const base = String(apiBase || env('LINKEDIN_API_BASE', '') || DEFAULT_BASE).replace(/\/$/, '');
  const author = resolveAuthorUrn(post, settings);
  const warnings = [];
  const image = { requested: !!(post.media_ref || post.extra?.image_url), used: false, urn: null, skipped_reason: null };

  if (!author) {
    return {
      ok: false, status: 0, post_urn: null, body: null, image, warnings,
      error: 'لا يوجد author URN صالح. ضع urn:li:person:… أو urn:li:organization:… في extra_json.author_urn أو LINKEDIN_AUTHOR_URN.',
    };
  }
  if (!token) {
    return { ok: false, status: 0, post_urn: null, body: null, image, warnings, error: 'لا يوجد توكن LinkedIn.' };
  }

  if (image.requested) {
    try {
      const loaded = await loadImage(post, { mediaDir, fetchImpl });
      if (!loaded) throw new Error('لم أجد الصورة: media_ref غير موجود في مجلد الوسائط ولا يوجد extra_json.image_url.');

      const initRes = await fetchImpl(`${base}/rest/images?action=initializeUpload`, {
        method: 'POST',
        headers: linkedinHeaders(token, { version }),
        body: JSON.stringify({ initializeUploadRequest: { owner: author } }),
      });
      const initText = await initRes.text();
      let initBody = null;
      try { initBody = initText ? JSON.parse(initText) : null; } catch { /* raw */ }
      if (!initRes.ok || !initBody?.value?.uploadUrl || !initBody?.value?.image) {
        throw new Error(`initializeUpload فشل (HTTP ${initRes.status}) ${initBody?.message ?? initText.slice(0, 160)}`.trim());
      }

      const uploadRes = await fetchImpl(initBody.value.uploadUrl, {
        method: 'PUT',
        // The upload URL is pre-signed: no bearer token here.
        headers: { 'content-type': loaded.contentType },
        body: loaded.bytes,
      });
      if (!uploadRes.ok) throw new Error(`رفع الصورة فشل (HTTP ${uploadRes.status})`);

      image.used = true;
      image.urn = initBody.value.image;
      image.source = loaded.source;
    } catch (error) {
      image.skipped_reason = error.message;
      return {
        ok: false, status: 0, post_urn: null, body: null, image, warnings,
        error: `لم يُنشر: الصورة مطلوبة لهذا الصف لكن تعذر إرفاقها. ${error.message}`,
      };
    }
  }

  const body = linkedinPostBody(post, { author, imageUrn: image.used ? image.urn : null });
  let res;
  try {
    res = await fetchImpl(`${base}/rest/posts`, {
      method: 'POST',
      headers: linkedinHeaders(token, { version }),
      body: JSON.stringify(body),
    });
  } catch (error) {
    return { ok: false, status: 0, post_urn: null, body: null, image, warnings, error: `تعذر الوصول إلى LinkedIn: ${error.message}` };
  }

  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* raw */ }
  const postUrn = res.headers?.get?.('x-restli-id') ?? null;

  if (!res.ok) {
    const reason = parsed?.message || parsed?.error || text.slice(0, 200) || `HTTP ${res.status}`;
    let error = `فشل النشر على LinkedIn (HTTP ${res.status}): ${reason}`;
    if (res.status === 426) error += ' — نسخة LinkedIn-Version غير مدعومة؛ جرّب LINKEDIN_VERSION=202601 أو أحدث.';
    if (res.status === 401) error += ' — التوكن منتهٍ أو غير صالح؛ أعد التفويض: npm run auth:linkedin.';
    if (res.status === 403) error += ' — تحقق من نطاق w_member_social ومن أن التطبيق يملك المنتج "Share on LinkedIn".';
    return { ok: false, status: res.status, post_urn: postUrn, body: parsed, image, warnings, error };
  }

  return { ok: true, status: res.status, post_urn: postUrn, body: parsed, image, warnings };
}
