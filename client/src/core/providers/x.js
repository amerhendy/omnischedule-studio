import { checkTextLength, requireText, textDraft, resolveMode, warn } from './_shared.js';

const SHORT_LIMIT = 280;
const LONG_LIMIT = 25000;

/** X (Twitter). api -> POST /2/tweets with an app/user token; otherwise intent link. */
export default {
  id: 'x',
  label: 'إكس (تويتر)',
  labelEn: 'X (Twitter)',
  docs: 'https://docs.x.com/x-api/posts/create-post',
  modes: ['api', 'share_intent', 'draft_export'],
  defaultMode: 'api',
  limits: { text: SHORT_LIMIT, media: 4 },
  fields: [
    { key: 'long_form', label: 'حساب مدفوع (حد 25000 حرف)', type: 'boolean', default: false },
    { key: 'url', label: 'رابط يُضاف في نهاية المنشور', type: 'text', example: 'https://example.com' },
    { key: 'mode', label: 'نمط التنفيذ', type: 'select', enum: ['api', 'share_intent', 'draft_export'] },
  ],

  validate(post) {
    const errors = [...requireText(post)];
    const limit = post.extra?.long_form ? LONG_LIMIT : SHORT_LIMIT;
    errors.push(...checkTextLength(post.text, limit));
    if (post.media_ref) errors.push(warn('media_ref', 'media_manual', 'رفع الوسائط على X غير مدعوم في هذا التطبيق؛ الصف الذي فيه media_ref سيفشل بدل النشر بدون الصورة — أزل media_ref أو استخدم share_intent.'));
    return errors;
  },

  preparePayload(post) {
    const mode = resolveMode(this, post);
    const url = post.extra?.url ? String(post.extra.url) : '';
    let text = post.text ?? '';
    if (url && !text.includes(url)) text = `${text}${text ? '\n' : ''}${url}`;
    return { mode, payload: { text } };
  },

  executeMode(post) {
    const { mode, payload } = this.preparePayload(post);
    if (mode === 'api') {
      return {
        mode, kind: 'api_request',
        request: { method: 'POST', url: 'https://api.x.com/2/tweets', headers: { 'content-type': 'application/json' }, body: { text: payload.text } },
        notes: 'يتطلب توكن OAuth 2.0 بصلاحية tweet.write و tweet.read.',
      };
    }
    if (mode === 'share_intent') {
      return {
        mode, kind: 'intent',
        intentUrl: `https://x.com/intent/post?text=${encodeURIComponent(payload.text)}`,
        clipboardText: payload.text,
        notes: 'يفتح محرر X بالنص جاهزًا؛ اضغط نشر.',
      };
    }
    return { mode, kind: 'draft', draft: textDraft(post) };
  },
};
