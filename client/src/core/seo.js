/**
 * Blogger SEO helpers.
 *
 * The Blogger API v3 only accepts: title, content (HTML), labels and the
 * draft/publish flag. It has no field for a custom permalink, a meta
 * description or a separate SEO title, and `url` is read-only. So:
 *
 *   over the wire : title · content · labels · isDraft   (one POST)
 *   manual        : seo_title · meta_description · permalink · keywords
 *
 * Everything manual still lives in the CSV, gets validated, and comes out as a
 * copy-ready block for Blogger's own UI (see bloggerSeoBlock / seoBlockMarkdown).
 *
 * `permalink_title_swap` is the one explicit workaround: publish with the slug
 * as the title so Blogger generates the wanted URL, then patch the real title in
 * a second call. Off unless the row asks for it (server/blogger-publish.js).
 */

/** Normalize a keywords field: array, or a string split on commas / Arabic commas. */
export function normalizeKeywords(value) {
  if (value == null || value === '') return [];
  const list = Array.isArray(value) ? value : String(value).split(/[,،;]/);
  return list.map((k) => String(k).trim()).filter(Boolean);
}

/**
 * Normalize internal links from several tolerated shapes:
 *   [{ text, url }] · ["text|url"] · ["text -> url"] · ["https://…"] · "a|b\nc|d"
 * @returns {{links: Array<{text:string,url:string}>, invalid: Array<{value:any, reason:string}>}}
 */
export function normalizeInternalLinks(value) {
  const links = [];
  const invalid = [];
  if (value == null || value === '') return { links, invalid };

  const raw = Array.isArray(value)
    ? value
    : String(value).split(/\r?\n|;|،/);

  for (const item of raw) {
    if (item == null || item === '') continue;
    if (typeof item === 'object') {
      const url = String(item.url ?? item.href ?? '').trim();
      const text = String(item.text ?? item.label ?? url).trim();
      if (!url) { invalid.push({ value: item, reason: 'رابط فارغ' }); continue; }
      links.push({ text, url });
      continue;
    }
    const s = String(item).trim();
    if (!s) continue;
    const split = s.split(/\s*(?:\||->|=>|—)\s*/);
    if (split.length >= 2) {
      links.push({ text: split[0].trim(), url: split.slice(1).join('|').trim() });
    } else {
      links.push({ text: s, url: s });
    }
  }
  return { links, invalid };
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Append internal links to the HTML content, deterministically, in array order.
 * No links -> the content is returned untouched (byte for byte).
 */
export function mergeInternalLinks(content, links) {
  const html = String(content ?? '');
  if (!Array.isArray(links) || links.length === 0) return html;
  const block = links
    .filter((link) => link && link.url)
    .map((link) => `<p><a href="${escapeHtml(link.url)}">${escapeHtml(link.text || link.url)}</a></p>`)
    .join('\n');
  if (!block) return html;
  return `${html}\n${block}`;
}

/** Does this row ask for the slug-as-title workaround? */
export function wantsTitleSwap(post) {
  const flag = post?.extra?.permalink_title_swap;
  const permalink = String(post?.extra?.permalink ?? '').trim();
  return !!permalink && (flag === true || flag === 'true');
}

/** The title used for the first (slug) call. */
export function slugTitle(post) {
  return String(post?.extra?.permalink ?? '').trim();
}

/**
 * Everything a person has to paste by hand in Blogger, as one copy-ready block.
 * Missing fields print as "—" so the block always has the same shape.
 */
export function bloggerSeoBlock(post) {
  const extra = post?.extra ?? {};
  const labels = Array.isArray(extra.labels) ? extra.labels.map(String) : normalizeKeywords(extra.labels);
  const primary = normalizeKeywords(extra.keywords_primary ?? extra.keywords);
  const secondary = normalizeKeywords(extra.keywords_secondary);
  const { links } = normalizeInternalLinks(extra.internal_links);
  const dash = (v) => (v == null || String(v).trim() === '' ? '—' : String(v).trim());

  const block = {
    post_id: post?.post_id ?? '',
    title: dash(post?.title),
    seo_title: dash(extra.seo_title),
    meta_description: dash(extra.meta_description),
    permalink: dash(extra.permalink),
    keywords_primary: primary,
    keywords_secondary: secondary,
    labels,
    internal_links: links,
    title_swap: wantsTitleSwap(post),
    sent_over_api: ['title', 'content', 'labels', 'isDraft'],
    manual_fields: ['seo_title', 'meta_description', 'permalink', 'keywords_primary', 'keywords_secondary'],
  };

  block.text = [
    `── ${block.post_id} ──`,
    `العنوان (Title): ${block.title}`,
    `عنوان SEO المقترح (لا يوجد حقل له في الـAPI — ضعه في أول سطر من المحتوى أو في عنوان الصفحة): ${block.seo_title}`,
    `الوصف التعريفي (Meta description — إعدادات البحث في بلوجر): ${block.meta_description}`,
    `الرابط المختصر المطلوب: ${block.permalink}${block.permalink === '—' ? '' : '  (بلوجر يولّده من العنوان؛ لا يُقبل رابط مخصص)'}`,
    `الكلمات المفتاحية الأساسية: ${primary.length ? primary.join(', ') : '—'}`,
    `الكلمات المفتاحية الثانوية: ${secondary.length ? secondary.join(', ') : '—'}`,
    `التصنيفات (Labels): ${labels.length ? labels.join(', ') : '—'}`,
    `روابط داخلية: ${links.length ? links.map((l) => `${l.text} → ${l.url}`).join(' | ') : '—'} (تُدمج في المحتوى تلقائيًا عند النشر)`,
    block.title_swap
      ? 'ملاحظة: هذا الصف يطلب حيلة الرابط: سيُنشر بعنوان مؤقت = الرابط المختصر ثم يُعدَّل العنوان فورًا.'
      : '',
  ].filter(Boolean).join('\n');

  return block;
}

/** Markdown export for a set of posts (CLI + the "تنزيل بلوك SEO" button). */
export function seoBlockMarkdown(posts, { generatedAt = new Date() } = {}) {
  const blogger = posts.filter((p) => p.platform === 'blogger');
  const header = [
    '# بلوك SEO لبلوجر',
    '',
    `> أُنشئ: ${new Date(generatedAt).toISOString()} · عدد المنشورات: ${blogger.length}`,
    '> يُرسل عبر API: العنوان، المحتوى، التصنيفات، حالة المسودة. والباقي يُلصق يدويًا في بلوجر.',
    '',
  ].join('\n');
  if (!blogger.length) return `${header}\nلا توجد منشورات بلوجر.\n`;
  const body = blogger.map((post) => {
    const block = bloggerSeoBlock(post);
    return [
      `## ${block.post_id}`,
      '',
      '| الحقل | القيمة |',
      '|---|---|',
      `| العنوان (Title) | ${md(block.title)} |`,
      `| عنوان SEO المقترح | ${md(block.seo_title)} |`,
      `| الوصف التعريفي | ${md(block.meta_description)} |`,
      `| الرابط المختصر المطلوب | ${md(block.permalink)} |`,
      `| كلمات أساسية | ${md(block.keywords_primary.join(', ') || '—')} |`,
      `| كلمات ثانوية | ${md(block.keywords_secondary.join(', ') || '—')} |`,
      `| التصنيفات (Labels) | ${md(block.labels.join(', ') || '—')} |`,
      `| روابط داخلية | ${md(block.internal_links.map((l) => `${l.text} → ${l.url}`).join(' | ') || '—')} |`,
      '',
      '```text',
      block.text,
      '```',
      '',
    ].join('\n');
  }).join('\n');
  return `${header}\n${body}`;
}

function md(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}
