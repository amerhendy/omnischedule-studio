import { requireText, requireExtra, resolveMode, warn, err } from './_shared.js';
import { mergeInternalLinks, normalizeInternalLinks, normalizeKeywords, wantsTitleSwap } from '../seo.js';

const API_BASE = 'https://www.googleapis.com/blogger/v3';
const PERMALINK_PATTERN = /^[\p{L}\p{N}_-]{1,100}$/u;

/**
 * Blogger posts go out as DRAFTS unless the row asks otherwise: the intended
 * flow is publish-as-draft, fill the manual SEO fields in Blogger's UI, then
 * publish for real. `is_draft: false` is the deliberate choice.
 */
export function bloggerIsDraft(post) {
  const flag = post?.extra?.is_draft;
  if (flag == null || flag === '') return true;
  return flag === true || flag === 'true';
}

/** Everything the Blogger API actually accepts, in one payload. */
function buildPayload(post) {
  const extra = post.extra ?? {};
  const { links } = normalizeInternalLinks(extra.internal_links);
  const labels = Array.isArray(extra.labels) ? extra.labels.map(String) : normalizeKeywords(extra.labels);
  const swap = wantsTitleSwap(post);
  return {
    // With the explicit workaround the first call carries the slug as the title,
    // so Blogger generates the wanted URL; the real title is patched right after.
    title: swap ? String(extra.permalink).trim() : (post.title ?? ''),
    real_title: post.title ?? '',
    content: mergeInternalLinks(post.text ?? '', links),
    labels,
    blog_id: extra.blog_id || undefined,
    isDraft: bloggerIsDraft(post),
    title_swap: swap,
    internal_links: links,
  };
}

/**
 * Blogger (Blogspot).
 *
 * Over the wire (API v3): title, content (HTML), labels, isDraft.
 * Manual by nature: seo_title, meta_description, permalink, keywords —
 * the API has no field for them (url is read-only), so they are validated and
 * rendered as a copy-ready block (core/seo.js) instead of being pretended.
 */
export default {
  id: 'blogger',
  label: 'بلوجر (Blogspot)',
  labelEn: 'Blogger',
  docs: 'https://developers.google.com/blogger/docs/3.0/reference/posts/insert',
  modes: ['api', 'draft_export'],
  defaultMode: 'api',
  limits: { text: 1000000, media: 0 },
  fields: [
    { key: 'blog_id', label: 'معرّف المدونة (blog_id)', required: 'api', type: 'text', example: '5263910527301506778', hint: 'يُكمَل من BLOGGER_BLOG_ID إن تُرك فارغًا' },
    { key: 'labels', label: 'التصنيفات (Labels)', type: 'list', itemType: 'text', example: 'تقنية' },
    { key: 'is_draft', label: 'حفظ كمسودة (الافتراضي نعم)', type: 'boolean', default: true, hint: 'أزل العلامة للنشر المباشر بلا مراجعة' },
    { key: 'seo_title', label: 'عنوان SEO مقترح (يدوي)', type: 'text', example: 'جدولة المنشورات عبر CSV: دليل عملي' },
    { key: 'meta_description', label: 'الوصف التعريفي Meta (يدوي)', type: 'textarea', example: 'دليل عملي لجدولة المنشورات عبر ملف CSV واحد…' },
    { key: 'permalink', label: 'الرابط المختصر المطلوب (يدوي)', type: 'text', example: 'schedule-posts-with-csv', hint: 'بلوجر يولّده من العنوان؛ انسخه من بلوك SEO' },
    { key: 'keywords_primary', label: 'كلمات مفتاحية أساسية', type: 'list', itemType: 'text', example: 'جدولة المنشورات' },
    { key: 'keywords_secondary', label: 'كلمات مفتاحية ثانوية', type: 'list', itemType: 'text', example: 'بلوجر' },
    { key: 'internal_links', label: 'روابط داخلية (تُدمج في المحتوى)', type: 'list', itemType: 'link', example: 'مقال سابق|https://blog.example.com/x.html' },
    { key: 'permalink_title_swap', label: 'حيلة الرابط: نشر بعنوان مؤقت ثم تعديله', type: 'boolean', default: false },
    { key: 'mode', label: 'نمط التنفيذ', type: 'select', enum: ['api', 'draft_export'] },
  ],

  validate(post) {
    const errors = [...requireText(post, 'title'), ...requireText(post)];
    const extra = post.extra ?? {};

    if (extra.labels != null && !Array.isArray(extra.labels) && typeof extra.labels !== 'string') {
      errors.push(err('extra_json.labels', 'invalid', 'labels يجب أن تكون مصفوفة JSON مثل ["تقنية"].'));
    }
    if (extra.keywords_primary != null && typeof extra.keywords_primary === 'object' && !Array.isArray(extra.keywords_primary)) {
      errors.push(err('extra_json.keywords_primary', 'invalid', 'keywords_primary نص أو مصفوفة.'));
    }
    if (extra.keywords_secondary != null && typeof extra.keywords_secondary === 'object' && !Array.isArray(extra.keywords_secondary)) {
      errors.push(err('extra_json.keywords_secondary', 'invalid', 'keywords_secondary نص أو مصفوفة.'));
    }

    // SEO title / meta description are manual, but still worth checking.
    const seoTitle = String(extra.seo_title ?? '').trim();
    if (seoTitle.length > 60) {
      errors.push(warn('extra_json.seo_title', 'seo_title_long', `عنوان SEO ${seoTitle.length} حرفًا؛ الأفضل ≤ 60 ليظهر كاملًا في نتائج البحث.`));
    }
    const meta = String(extra.meta_description ?? '').trim();
    if (meta && meta.length > 160) {
      errors.push(warn('extra_json.meta_description', 'meta_long', `الوصف التعريفي ${meta.length} حرفًا؛ الأفضل 120–160.`));
    } else if (meta && meta.length < 50) {
      errors.push(warn('extra_json.meta_description', 'meta_short', 'الوصف التعريفي قصير؛ الأفضل 120–160 حرفًا.'));
    }

    // Permalink: Blogger generates the URL from the title and refuses a custom one.
    const permalink = String(extra.permalink ?? '').trim();
    if (permalink && !PERMALINK_PATTERN.test(permalink)) {
      errors.push(err('extra_json.permalink', 'invalid_permalink', 'الرابط المختصر يقبل حروفًا/أرقامًا و - _ فقط (بلا مسافات أو /)، حتى 100 حرف.'));
    }
    if (permalink && !wantsTitleSwap(post)) {
      errors.push(warn('extra_json.permalink', 'permalink_manual', 'بلوجر لا يقبل رابطًا مخصصًا؛ سيظهر في بلوك SEO للنسخ اليدوي. فعّل permalink_title_swap لاستخدام حيلة العنوان.'));
    }
    const swapFlag = extra.permalink_title_swap === true || extra.permalink_title_swap === 'true';
    if (swapFlag && !permalink) {
      errors.push(err('extra_json.permalink', 'swap_needs_permalink', 'permalink_title_swap يحتاج permalink.'));
    }
    if (swapFlag && resolveMode(this, post) !== 'api') {
      errors.push(warn('extra_json.permalink_title_swap', 'swap_api_only', 'حيلة العنوان تعمل في نمط api فقط.'));
    }

    // Internal links are content: validate the shape so the merge is predictable.
    const { invalid } = normalizeInternalLinks(extra.internal_links);
    for (const item of invalid) {
      errors.push(err('extra_json.internal_links', 'invalid_link', `رابط داخلي غير صالح: ${JSON.stringify(item.value)} (${item.reason}).`));
    }
    const { links } = normalizeInternalLinks(extra.internal_links);
    for (const link of links) {
      if (!/^https?:\/\//i.test(link.url)) {
        errors.push(err('extra_json.internal_links', 'invalid_link_url', `الرابط الداخلي يجب أن يبدأ بـhttp(s): ${link.url}`));
      }
    }

    if (resolveMode(this, post) === 'api') {
      errors.push(...requireExtra(post, 'blog_id', { label: 'blog_id', pattern: /^\d{6,25}$/, hint: 'أرقام فقط' }));
      if (!bloggerIsDraft(post)) {
        errors.push(warn('extra_json.is_draft', 'publish_direct', 'is_draft=false: سيُنشر مباشرة بلا مراجعة. الافتراضي مسودة حتى تكمل حقول SEO يدويًا.'));
      }
    }
    if (post.media_ref) errors.push(warn('media_ref', 'media_manual', 'صور بلوجر تُرفع داخل المحرر؛ أضفها بعد النشر.'));
    return errors;
  },

  preparePayload(post) {
    return { mode: resolveMode(this, post), payload: buildPayload(post) };
  },

  executeMode(post, ctx = {}) {
    const { mode, payload } = this.preparePayload(post);
    if (mode === 'api') {
      // ctx.apiBase lets tests (and locked-down networks) point at a local mock.
      const base = String(ctx.apiBase ?? API_BASE).replace(/\/$/, '');
      return {
        mode, kind: 'api_request',
        request: {
          method: 'POST',
          url: `${base}/blogs/${payload.blog_id}/posts/?isDraft=${payload.isDraft ? 'true' : 'false'}`,
          headers: { 'content-type': 'application/json' },
          body: { title: payload.title, content: payload.content, labels: payload.labels },
        },
        two_step: payload.title_swap,
        notes: [
          payload.isDraft ? 'سيُحفظ كمسودة (is_draft=true): أكمل حقول SEO في بلوجر ثم انشر.' : 'سيُنشر مباشرة (is_draft=false).',
          payload.title_swap
            ? `حيلة الرابط مفعّلة: (1) نشر بعنوان مؤقت "${payload.title}" ليولّد بلوجر الرابط، (2) تعديل العنوان إلى "${payload.real_title}" فورًا. إن فشلت الخطوة الثانية يبقى المنشور حيًّا بالعنوان المؤقت ويُبلَّغ بالخطأ.`
            : 'يُرسل: العنوان، المحتوى (HTML)، التصنيفات، isDraft. والباقي يدوي عبر بلوك SEO.',
        ].join(' '),
      };
    }
    const html = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${escapeHtml(payload.real_title)}</title>
${payload.content && String(payload.content).trim().startsWith('<') ? '' : ''}</head>
<body>
<h1>${escapeHtml(payload.real_title)}</h1>
${payload.content}
</body></html>
`;
    return { mode, kind: 'draft', draft: { filename: `${post.post_id}.html`, mime: 'text/html; charset=utf-8', content: html } };
  },
};

/** Second call of the permalink workaround: patch the real title onto the live post. */
export function bloggerPatchRequest(post, { base = API_BASE, blogId, id }) {
  const payload = buildPayload(post);
  return {
    method: 'PUT',
    url: `${String(base).replace(/\/$/, '')}/blogs/${blogId}/posts/${id}`,
    headers: { 'content-type': 'application/json' },
    body: { id, title: payload.real_title, content: payload.content, labels: payload.labels },
  };
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
