import { checkTextLength, requireText, textDraft, resolveMode, err, warn } from './_shared.js';

const TEXT_LIMIT = 4096;

/**
 * WhatsApp provider - no official posting API for personal numbers, so this is
 * share-intent only: wa.me links open the app (or WhatsApp Web) with the text
 * prefilled, and the human presses send. That is exactly the Human-in-the-Loop
 * contract the project is built around.
 */
export default {
  id: 'whatsapp',
  label: 'واتساب',
  labelEn: 'WhatsApp',
  docs: 'https://faq.whatsapp.com/5913398998672934',
  modes: ['share_intent', 'clipboard_open', 'draft_export'],
  defaultMode: 'share_intent',
  limits: { text: TEXT_LIMIT, media: 1 },
  fields: [
    { key: 'phone', label: 'رقم المستلم بصيغة دولية', type: 'text', example: '201234567890', hint: 'بدون + أو مسافات؛ اتركه فارغًا لاختيار المحادثة يدويًا' },
    { key: 'mode', label: 'نمط التنفيذ', type: 'select', enum: ['share_intent', 'clipboard_open', 'draft_export'] },
  ],

  validate(post) {
    const errors = [...requireText(post)];
    errors.push(...checkTextLength(post.text, TEXT_LIMIT));
    const phone = String(post.extra?.phone ?? '').replace(/[^\d]/g, '');
    if (phone && (phone.length < 8 || phone.length > 15)) {
      errors.push(err('extra_json.phone', 'invalid', 'رقم واتساب يجب أن يكون بين 8 و15 رقمًا بصيغة دولية بدون +.'));
    }
    if (!phone) errors.push(warn('extra_json.phone', 'no_recipient', 'بدون رقم سيُفتح واتساب على قائمة المحادثات لاختيار المستلم.'));
    if (post.media_ref) errors.push(warn('media_ref', 'media_manual', 'الوسائط في واتساب تُرفق يدويًا داخل التطبيق.'));
    return errors;
  },

  preparePayload(post) {
    const mode = resolveMode(this, post);
    const phone = String(post.extra?.phone ?? '').replace(/[^\d]/g, '');
    return { mode, payload: { text: post.text ?? '', phone: phone || undefined } };
  },

  executeMode(post) {
    const { mode, payload } = this.preparePayload(post);
    if (mode === 'clipboard_open') {
      return {
        mode, kind: 'clipboard', clipboardText: payload.text,
        intentUrl: payload.phone ? `https://wa.me/${payload.phone}` : 'https://web.whatsapp.com/',
        notes: 'النص يُنسخ للحافظة ويُفتح واتساب؛ الصقه وأرسل.',
      };
    }
    if (mode === 'draft_export') return { mode, kind: 'draft', draft: textDraft(post) };
    const base = payload.phone ? `https://wa.me/${payload.phone}` : 'https://wa.me/';
    return {
      mode: 'share_intent', kind: 'intent',
      intentUrl: `${base}?text=${encodeURIComponent(payload.text)}`,
      clipboardText: payload.text,
      notes: 'يفتح واتساب (أو واتساب ويب) مع النص جاهزًا؛ الإرسال يدوي.',
    };
  },
};
