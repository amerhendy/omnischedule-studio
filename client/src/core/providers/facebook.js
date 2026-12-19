import { checkTextLength, requireText, requireExtra, textDraft, resolveMode, warn, err } from './_shared.js';

const GRAPH = 'https://graph.facebook.com/v21.0';
const TEXT_LIMIT = 63206;

/**
 * Facebook Page provider.
 * api          -> Graph API /{page_id}/feed (text/link) or /{page_id}/photos (image by public URL)
 * share_intent -> opens the Facebook composer (text is copied to the clipboard because
 *                 Facebook's sharer only accepts a URL, not prefilled text)
 * draft_export -> writes a .txt draft file
 */
export default {
  id: 'facebook',
  label: 'فيسبوك (صفحة)',
  labelEn: 'Facebook Page',
  docs: 'https://developers.facebook.com/docs/pages-api/posts',
  modes: ['api', 'share_intent', 'draft_export'],
  defaultMode: 'api',
  limits: { text: TEXT_LIMIT, media: 10 },
  fields: [
    { key: 'page_id', label: 'معرّف الصفحة (page_id)', required: 'api', type: 'text', example: '1029384756', hint: 'أرقام فقط؛ يُكمَل من META_PAGE_ID إن تُرك فارغًا' },
    { key: 'media_url', label: 'رابط الصورة العام (للنشر عبر API)', type: 'text', example: 'https://example.com/image.jpg', hint: 'Graph API يقرأ الصورة من رابط عام' },
    { key: 'link', label: 'رابط مرفق', type: 'text', example: 'https://example.com' },
    { key: 'mode', label: 'نمط التنفيذ', type: 'select', enum: ['api', 'share_intent', 'draft_export'] },
  ],

  validate(post) {
    const errors = [...requireText(post)];
    errors.push(...checkTextLength(post.text, TEXT_LIMIT));
    if (!post.text && !post.media_ref && !post.extra?.link) {
      errors.push(err('text', 'empty_post', 'منشور فيسبوك يحتاج نصًا أو صورة أو رابطًا.'));
    }
    if (resolveMode(this, post) === 'api') {
      errors.push(...requireExtra(post, 'page_id', { label: 'page_id', pattern: /^\d{6,32}$/, hint: 'أرقام فقط' }));
      if (post.media_ref && !/^https?:\/\//i.test(String(post.extra?.media_url ?? ''))) {
        errors.push(warn('media_ref', 'media_upload', 'الصورة المحلية تُرفع إلى الصفحة (multipart) ثم تُربط بالمنشور؛ لو تعذر رفعها يفشل الصف بدل النشر بدونها. رابط media_url العام يبقى مدعومًا.'));
      }
    }
    return errors;
  },

  preparePayload(post) {
    const mode = resolveMode(this, post);
    const payload = {
      message: post.text ?? '',
      link: post.extra?.link || undefined,
      page_id: post.extra?.page_id || undefined,
      image_url: post.extra?.media_url || undefined,
    };
    return { mode, payload };
  },

  executeMode(post) {
    const { mode, payload } = this.preparePayload(post);
    if (mode === 'api') {
      const hasImage = !!payload.image_url;
      return {
        mode, kind: 'api_request',
        request: hasImage
          ? { method: 'POST', url: `${GRAPH}/${payload.page_id}/photos`, headers: { 'content-type': 'application/json' }, body: { url: payload.image_url, caption: payload.message } }
          : { method: 'POST', url: `${GRAPH}/${payload.page_id}/feed`, headers: { 'content-type': 'application/json' }, body: { message: payload.message, link: payload.link } },
        notes: 'يتطلب توكن صفحة (META_PAGE_TOKEN) وصلاحية pages_manage_posts. الصورة المحلية تُرفع multipart ثم تُربط بالمنشور.',
      };
    }
    if (mode === 'share_intent') {
      const url = payload.link ? `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(payload.link)}` : 'https://www.facebook.com/';
      return {
        mode, kind: 'intent', intentUrl: url, clipboardText: payload.message,
        notes: 'فيسبوك لا يقبل نصًا مُعبأ مسبقًا في نافذة المشاركة؛ النص يُنسخ للحافظة والصقه في المنشور.',
      };
    }
    return { mode, kind: 'draft', draft: textDraft(post) };
  },
};
