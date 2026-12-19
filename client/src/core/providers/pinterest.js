import { checkTextLength, requireText, requireExtra, resolveMode, warn, err } from './_shared.js';

/** Pinterest API v5. A pin always needs an image and a board. */
export default {
  id: 'pinterest',
  label: 'بينترست',
  labelEn: 'Pinterest',
  docs: 'https://developers.pinterest.com/docs/api/v5/pins-create/',
  modes: ['api', 'draft_export'],
  defaultMode: 'api',
  limits: { text: 800, title: 100, media: 1 },
  fields: [
    { key: 'board_id', label: 'معرّف اللوحة (board_id)', required: 'api', type: 'text', example: '987654321012', hint: 'يُكمَل من PINTEREST_BOARD_ID إن تُرك فارغًا' },
    { key: 'media_url', label: 'رابط الصورة العام (للنشر عبر API)', type: 'text', example: 'https://example.com/image.jpg' },
    { key: 'link', label: 'رابط البن', type: 'text', example: 'https://example.com' },
    { key: 'alt_text', label: 'نص بديل للصورة', type: 'text' },
    { key: 'mode', label: 'نمط التنفيذ', type: 'select', enum: ['api', 'draft_export'] },
  ],

  validate(post) {
    const errors = [...requireText(post)];
    errors.push(...checkTextLength(post.text, 800));
    if (post.title) errors.push(...checkTextLength(post.title, 100, 'title'));
    if (!post.media_ref) errors.push(err('media_ref', 'image_required', 'بينترست يحتاج صورة (media_ref) في كل بن.'));
    if (resolveMode(this, post) === 'api') {
      errors.push(...requireExtra(post, 'board_id', { label: 'board_id', pattern: /^\d{4,25}$/, hint: 'أرقام فقط' }));
      if (post.media_ref && !/^https?:\/\//i.test(String(post.extra?.media_url ?? ''))) {
        errors.push(warn('media_ref', 'media_upload', 'الصورة المحلية تُرسل base64 إلى Pinterest (حتى 20 ميجابايت)؛ لو تعذر ذلك يفشل الصف بدل النشر بدونها. رابط media_url العام يبقى مدعومًا.'));
      }
    }
    return errors;
  },

  preparePayload(post) {
    const mode = resolveMode(this, post);
    return {
      mode,
      payload: {
        board_id: post.extra?.board_id || undefined,
        title: post.title || undefined,
        description: post.text ?? '',
        link: post.extra?.link || undefined,
        image_url: post.extra?.media_url || post.media_ref || undefined,
        alt_text: post.extra?.alt_text || undefined,
      },
    };
  },

  executeMode(post, ctx = {}) {
    const { mode, payload } = this.preparePayload(post);
    if (mode === 'api') {
      // ctx.apiBase lets tests (and locked-down networks) point at a local mock.
      const base = String(ctx.apiBase ?? 'https://api.pinterest.com/v5').replace(/\/$/, '');
      return {
        mode, kind: 'api_request',
        request: {
          method: 'POST',
          url: `${base}/pins`,
          headers: { 'content-type': 'application/json' },
          body: {
            board_id: payload.board_id,
            title: payload.title,
            description: payload.description,
            link: payload.link,
            alt_text: payload.alt_text,
            media_source: { source_type: 'image_url', url: payload.image_url },
          },
        },
        notes: 'يتطلب توكن Pinterest API v5 بصلاحية pins:write و boards:read.',
      };
    }
    return {
      mode, kind: 'draft',
      draft: {
        filename: `${post.post_id}.json`,
        mime: 'application/json; charset=utf-8',
        content: `${JSON.stringify({ platform: 'pinterest', post_id: post.post_id, scheduled_at: post.scheduled_at_iso, ...payload }, null, 2)}\n`,
      },
    };
  },
};
