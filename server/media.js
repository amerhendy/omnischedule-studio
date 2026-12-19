/**
 * Local media resolution shared by every publish path.
 *
 * `media_ref` accepts two shapes:
 *   - a name inside the app's media folder (the default, and the one the ZIP
 *     export uses), or
 *   - an absolute path on the machine running the server (Windows drive paths
 *     included), so a CSV can point at pictures that live elsewhere.
 *
 * A row that asks for a picture is never published without it: `checkPublishMedia`
 * decides, before anything is sent, whether the picture can actually travel.
 * Providers that need a public URL cannot take a file from disk, and say so.
 */
import { existsSync, statSync, readFileSync } from 'node:fs';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';

/** Windows drive, UNC share, POSIX root, or a ~/ path. */
export function isAbsoluteMediaRef(ref) {
  const value = String(ref ?? '').trim();
  if (!value) return false;
  if (/^[A-Za-z]:[\\/]/.test(value)) return true;
  if (value.startsWith('\\\\')) return true;
  if (value.startsWith('~/')) return true;
  return isAbsolute(value);
}

export function isRemoteMediaRef(ref) {
  return /^https?:\/\//i.test(String(ref ?? '').trim());
}

function expandHome(value) {
  return value.startsWith('~/') ? resolve(homedir(), value.slice(2)) : value;
}

function inside(dir, candidate) {
  const rel = relative(resolve(dir), resolve(candidate));
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(`..${sep}`));
}

export function mediaExpectation(mediaDir) {
  return `media_ref يقبل اسم ملف داخل مجلد الوسائط (${mediaDir}) أو مسارًا مطلقًا على هذا الجهاز (مثل C:\\Users\\me\\pictures\\post.jpg أو /home/me/post.jpg).`;
}

/**
 * @returns {{ok:true, path:string, kind:'absolute'|'folder'}|{ok:false, looked:string[], message:string}}
 */
export function resolveLocalMedia(ref, mediaDir) {
  const value = String(ref ?? '').trim();
  if (!value) {
    return { ok: false, looked: [], message: `media_ref فارغ. ${mediaExpectation(mediaDir)}` };
  }
  if (isRemoteMediaRef(value)) {
    return { ok: false, looked: [], message: `«${value}» رابط، وليس ملفًا محليًا. ${mediaExpectation(mediaDir)}` };
  }

  const candidates = [];
  if (isAbsoluteMediaRef(value)) {
    candidates.push({ path: expandHome(value), kind: 'absolute' });
  } else {
    const direct = resolve(mediaDir, value);
    if (inside(mediaDir, direct)) candidates.push({ path: direct, kind: 'folder' });
    const flat = resolve(mediaDir, basename(value));
    if (flat !== direct) candidates.push({ path: flat, kind: 'folder' });
  }

  for (const candidate of candidates) {
    if (existsSync(candidate.path) && statSync(candidate.path).isFile()) {
      return { ok: true, path: candidate.path, kind: candidate.kind };
    }
  }

  const looked = candidates.map((c) => c.path);
  const where = looked.length ? looked.join(' أو ') : resolve(mediaDir, value);
  const shape = isAbsoluteMediaRef(value)
    ? `بحثت في المسار المطلق «${where}» ولم أجد ملفًا هناك.`
    : `بحثت عن «${where}» ولم أجده.`;
  return { ok: false, looked, message: `لم أجد الصورة. ${shape} ${mediaExpectation(mediaDir)}` };
}

/** Read the bytes of a local picture (used by the upload paths). */
export function readMediaFile(path) {
  return new Uint8Array(readFileSync(path));
}

/** Content type from the file extension, for the upload APIs. */
export function mediaContentType(name = '') {
  const ext = String(name).toLowerCase().split('.').pop();
  if (ext === 'png') return 'image/png';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'bmp') return 'image/bmp';
  if (ext === 'tif' || ext === 'tiff') return 'image/tiff';
  return 'image/jpeg';
}

/** The picture the row asks for, from either the shared column or a provider field. */
export function requestedMedia(post) {
  const ref = String(post?.media_ref ?? '').trim();
  const url = String(post?.extra?.image_url ?? post?.extra?.media_url ?? '').trim();
  return { ref, url };
}

/** The public image URL the row gives, if any (media_ref as URL or extra image_url/media_url). */
export function publicMediaUrl(post) {
  const { ref, url } = requestedMedia(post);
  if (isRemoteMediaRef(ref)) return ref.trim();
  if (isRemoteMediaRef(url)) return url;
  return '';
}

/** Which local/remote picture the row points at (local file first, then a public URL). */
export function mediaSourceFor(post, mediaDir) {
  const { ref, url } = requestedMedia(post);
  if (ref && !isRemoteMediaRef(ref)) {
    const local = resolveLocalMedia(ref, mediaDir);
    if (local.ok) return { ...local, kind: 'file' };
    return { kind: 'missing', ...local };
  }
  const remote = isRemoteMediaRef(ref) ? ref : (isRemoteMediaRef(url) ? url : '');
  if (remote) return { kind: 'url', url: remote };
  if (ref || url) return { kind: 'missing', looked: [], message: `media_ref أو رابط الصورة غير صالح. ${mediaExpectation(mediaDir)}` };
  return { kind: 'none' };
}

/**
 * Creation-time check: does the picture the row asks for exist (or is it a URL)?
 * Used when a row is added in the Bulk Builder or imported from CSV, so a broken
 * path is caught then and not after a failed publish.
 *
 * @returns {{ok:true, media:object}|{ok:false, error:string, hint:string, media:object}}
 */
export function checkRowMedia(post, { mediaDir }) {
  const source = mediaSourceFor(post, mediaDir);
  if (source.kind === 'none' || source.kind === 'file' || source.kind === 'url') return { ok: true, media: source };
  return {
    ok: false,
    media: source,
    error: `لم أضف الصف: الصورة المطلوبة غير موجودة. ${source.message}`,
    hint: 'صحّح media_ref (اسم ملف داخل مجلد الوسائط أو مسار مطلق) ثم أعد المحاولة.',
  };
}

/**
 * Decide, before publishing, whether the row's picture can go with it.
 * Providers whose API only takes a public image URL cannot send a file from disk.
 *
 * @returns {{ok:true, media:object}|{ok:false, error:string, hint:string}}
 */
export function checkPublishMedia(post, { platform, mediaDir, urlOnlyPlatforms = [] }) {
  const source = mediaSourceFor(post, mediaDir);
  if (source.kind === 'none') return { ok: true, media: source };

  if (source.kind === 'url') {
    return { ok: true, media: source };
  }

  if (source.kind === 'missing') {
    return {
      ok: false,
      media: source,
      error: `لم يُنشر: الصورة المطلوبة غير موجودة. ${source.message}`,
      hint: 'صحّح media_ref (أو أضف الصورة إلى مجلد media) ثم أعد المحاولة.',
    };
  }

  // A real file on disk.
  if (platform === 'linkedin') return { ok: true, media: source };

  // Providers that publish images by public URL can still use one from extra_json.
  const publicUrl = requestedMedia(post).url;
  if (urlOnlyPlatforms.includes(platform) && isRemoteMediaRef(publicUrl)) {
    return { ok: true, media: { kind: 'url', url: publicUrl } };
  }

  if (platform === 'x') {
    return {
      ok: false,
      media: source,
      error: `لم يُنشر: هذا التطبيق لا يرفع الوسائط إلى X (يحتاج endpoint منفصل). الملف موجود: ${source.path}.`,
      hint: 'أزل media_ref من الصف، أو استخدم نمط share_intent وأرفق الصورة يدويًا.',
    };
  }

  // LinkedIn, Facebook and Pinterest upload the file itself; nothing to block here.
  if (['linkedin', 'facebook', 'pinterest'].includes(platform)) return { ok: true, media: source };

  if (urlOnlyPlatforms.includes(platform)) {
    const label = platform === 'facebook' ? 'Facebook Graph' : 'Pinterest';
    return {
      ok: false,
      media: source,
      error: `لم يُنشر: ${label} ينشر الصور من رابط عام فقط، والملف الموجود محلي: ${source.path}.`,
      hint: 'ارفع الصورة إلى رابط عام وضع عنوانه في extra_json.media_url (أو media_ref كرابط)، ثم أعد المحاولة.',
    };
  }

  return { ok: true, media: source };
}
