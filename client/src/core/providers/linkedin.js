import { checkTextLength, requireText, textDraft, resolveMode, warn, err } from './_shared.js';

const TEXT_LIMIT = 3000;
const API_BASE = 'https://api.linkedin.com';
export const LINKEDIN_VERSION_DEFAULT = '202611';

/**
 * The exact body the LinkedIn Posts API accepts. Shared with the server
 * (server/linkedin-publish.js) so the preview and the real call cannot drift.
 */
export function linkedinPostBody(post, { author, imageUrn = null } = {}) {
  const body = {
    author,
    commentary: post.text ?? '',
    visibility: post.extra?.visibility || 'PUBLIC',
    distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
    lifecycleState: 'PUBLISHED',
    isReshareDisabledByAuthor: false,
  };
  if (imageUrn) {
    body.content = { media: { id: imageUrn } };
    const alt = String(post.extra?.alt_text ?? '').trim();
    if (alt) body.content.media.altText = alt;
  }
  return body;
}

/**
 * LinkedIn (member or organization). The Posts API replaces the deprecated
 * ugcPosts/assets flow: POST /rest/posts with a LinkedIn-Version header.
 *
 * Images need three calls (Images initializeUpload -> PUT bytes -> post with
 * content.media.id); the server does that, and falls back to text-only with a
 * warning if the image path fails. The preview here shows the post call only.
 */
export default {
  id: 'linkedin',
  label: 'لينكدإن',
  labelEn: 'LinkedIn',
  docs: 'https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api',
  modes: ['api', 'share_intent', 'draft_export'],
  defaultMode: 'api',
  limits: { text: TEXT_LIMIT, media: 1 },
  fields: [
    { key: 'author_urn', label: 'معرّف المؤلف (شخص أو مؤسسة)', required: 'api', type: 'text', example: 'urn:li:person:abc123', hint: 'urn:li:person:… أو urn:li:organization:… (يُكمَل من LINKEDIN_AUTHOR_URN)' },
    { key: 'visibility', label: 'الظهور', type: 'select', enum: ['PUBLIC', 'CONNECTIONS'], default: 'PUBLIC' },
    { key: 'image_url', label: 'رابط الصورة (بديل عن media_ref)', type: 'text', example: 'https://example.com/image.jpg' },
    { key: 'alt_text', label: 'نص بديل للصورة', type: 'text' },
    { key: 'mode', label: 'نمط التنفيذ', type: 'select', enum: ['api', 'share_intent', 'draft_export'] },
  ],

  validate(post) {
    const errors = [...requireText(post)];
    errors.push(...checkTextLength(post.text, TEXT_LIMIT));
    const urn = String(post.extra?.author_urn ?? '').trim();
    if (urn && !/^urn:li:(person|organization):[\w-]+$/.test(urn)) {
      errors.push(err('extra_json.author_urn', 'invalid', 'author_urn بصيغة urn:li:person:… أو urn:li:organization:….'));
    }
    if (resolveMode(this, post) === 'api' && !urn) {
      errors.push(warn('extra_json.author_urn', 'author_from_env', 'سيُستخدم LINKEDIN_AUTHOR_URN من .env. تأكد أنه مضبوط.'));
    }
    if (post.extra?.visibility && !['PUBLIC', 'CONNECTIONS'].includes(post.extra.visibility)) {
      errors.push(err('extra_json.visibility', 'invalid', 'visibility إما PUBLIC أو CONNECTIONS.'));
    }
    if (post.media_ref) errors.push(warn('media_ref', 'media_upload', 'الصورة تُرفع عبر Images API أولًا (3 نداءات). إن لم تُوجد أو فشل رفعها لا يُنشر المنشور (يفشل الصف برسالة تسمّي الملف والمسار).'));
    return errors;
  },

  preparePayload(post) {
    const mode = resolveMode(this, post);
    return {
      mode,
      payload: {
        author: post.extra?.author_urn || undefined,
        commentary: post.text ?? '',
        visibility: post.extra?.visibility || 'PUBLIC',
        alt_text: post.extra?.alt_text || undefined,
      },
    };
  },

  executeMode(post, ctx = {}) {
    const { mode, payload } = this.preparePayload(post);
    if (mode === 'api') {
      const base = String(ctx.apiBase ?? API_BASE).replace(/\/$/, '');
      const version = ctx.version || LINKEDIN_VERSION_DEFAULT;
      return {
        mode, kind: 'api_request',
        request: {
          method: 'POST',
          url: `${base}/rest/posts`,
          headers: {
            'content-type': 'application/json',
            'LinkedIn-Version': version,
            'X-Restli-Protocol-Version': '2.0.0',
          },
          body: linkedinPostBody(post, { author: payload.author, imageUrn: post.media_ref ? 'urn:li:image:<uploaded>' : null }),
        },
        notes: post.media_ref
          ? 'الصورة تُرفع عبر Images API (initializeUpload ثم PUT ثم ربطها بالمنشور). إن تعذر إيجاد الملف أو رفعه يفشل الصف ولا يُنشر نص فقط.'
          : 'يُرسل: author، commentary، visibility، distribution، lifecycleState=PUBLISHED. يتطلب نطاق w_member_social وتوكنًا صالحًا (~60 يومًا).',
      };
    }
    if (mode === 'share_intent') {
      return {
        mode, kind: 'intent',
        intentUrl: `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(payload.commentary)}`,
        clipboardText: payload.commentary,
        notes: 'يفتح لينكدإن على نافذة المشاركة؛ إن لم يُعبأ النص فالصقه من الحافظة.',
      };
    }
    return { mode, kind: 'draft', draft: textDraft(post) };
  },
};
