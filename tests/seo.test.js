import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeKeywords, normalizeInternalLinks, mergeInternalLinks,
  bloggerSeoBlock, seoBlockMarkdown, wantsTitleSwap, slugTitle,
} from '../client/src/core/seo.js';

const post = (over = {}) => ({
  post_id: 'b1', platform: 'blogger', title: 'عنوان المقال', text: '<p>محتوى</p>',
  extra: {}, ...over,
});

test('keywords accept arrays and comma/،-separated strings', () => {
  assert.deepEqual(normalizeKeywords(['أ', ' ب ', '']), ['أ', 'ب']);
  assert.deepEqual(normalizeKeywords('أ, ب، ج; د'), ['أ', 'ب', 'ج', 'د']);
  assert.deepEqual(normalizeKeywords(null), []);
});

test('internal links accept objects, "text|url" and bare urls', () => {
  const { links, invalid } = normalizeInternalLinks([
    { text: 'مقال سابق', url: 'https://blog.example.com/a.html' },
    'أرشيف|https://blog.example.com/archive.html',
    'https://blog.example.com/bare.html',
    { text: 'بلا رابط' },
  ]);
  assert.equal(links.length, 3);
  assert.equal(links[1].text, 'أرشيف');
  assert.equal(links[2].url, 'https://blog.example.com/bare.html');
  assert.equal(invalid.length, 1);
});

test('internal links are appended deterministically, and never touch content otherwise', () => {
  const html = '<p>نص</p>';
  assert.equal(mergeInternalLinks(html, []), html);
  assert.equal(mergeInternalLinks(html, null), html);
  const merged = mergeInternalLinks(html, [
    { text: 'أ', url: 'https://x.test/1' },
    { text: 'ب', url: 'https://x.test/2' },
  ]);
  assert.equal(merged, '<p>نص</p>\n<p><a href="https://x.test/1">أ</a></p>\n<p><a href="https://x.test/2">ب</a></p>');
  assert.equal(mergeInternalLinks(html, [{ text: 'أ', url: 'https://x.test/1' }, { text: 'ب', url: 'https://x.test/2' }]),
    mergeInternalLinks(html, [{ text: 'أ', url: 'https://x.test/1' }, { text: 'ب', url: 'https://x.test/2' }]));
});

test('link text is HTML-escaped', () => {
  const merged = mergeInternalLinks('<p>x</p>', [{ text: 'a<b>&"c"', url: 'https://x.test/1' }]);
  assert.ok(merged.includes('a&lt;b&gt;&amp;&quot;c&quot;'));
});

test('the SEO block carries every field and marks what the API takes', () => {
  const block = bloggerSeoBlock(post({
    extra: {
      seo_title: 'عنوان SEO', meta_description: 'وصف تعريفي', permalink: 'my-slug',
      keywords_primary: ['جدولة'], keywords_secondary: ['بلوجر'], labels: ['أدوات'],
      internal_links: ['سابق|https://blog.example.com/a.html'],
    },
  }));
  assert.equal(block.title, 'عنوان المقال');
  assert.equal(block.seo_title, 'عنوان SEO');
  assert.equal(block.meta_description, 'وصف تعريفي');
  assert.equal(block.permalink, 'my-slug');
  assert.deepEqual(block.keywords_primary, ['جدولة']);
  assert.deepEqual(block.labels, ['أدوات']);
  assert.deepEqual(block.sent_over_api, ['title', 'content', 'labels', 'isDraft']);
  assert.ok(block.manual_fields.includes('permalink'));
  assert.ok(block.text.includes('العنوان (Title): عنوان المقال'));
  assert.ok(block.text.includes('عنوان SEO المقترح'));
  assert.ok(block.text.includes('my-slug'));
  assert.ok(block.text.includes('سابق → https://blog.example.com/a.html'));
});

test('missing fields print as a dash so the block keeps its shape', () => {
  const block = bloggerSeoBlock(post());
  assert.equal(block.seo_title, '—');
  assert.equal(block.meta_description, '—');
  assert.equal(block.permalink, '—');
  assert.deepEqual(block.keywords_primary, []);
});

test('wantsTitleSwap needs a permalink and the flag; slugTitle returns the slug', () => {
  assert.equal(wantsTitleSwap(post({ extra: { permalink: 'x' } })), false);
  assert.equal(wantsTitleSwap(post({ extra: { permalink: 'x', permalink_title_swap: true } })), true);
  assert.equal(wantsTitleSwap(post({ extra: { permalink: 'x', permalink_title_swap: 'true' } })), true);
  assert.equal(wantsTitleSwap(post({ extra: { permalink_title_swap: true } })), false);
  assert.equal(slugTitle(post({ extra: { permalink: ' my-slug ' } })), 'my-slug');
});

test('the markdown export lists blogger posts only', () => {
  const md = seoBlockMarkdown([
    post({ post_id: 'b1', extra: { seo_title: 'S1' } }),
    post({ post_id: 'b2', platform: 'x', title: 'منشور إكس' }),
  ], { generatedAt: new Date('2026-12-18T10:00:00Z') });
  assert.ok(md.includes('# بلوك SEO لبلوجر'));
  assert.ok(md.includes('## b1'));
  assert.ok(!md.includes('## b2'));
  assert.ok(md.includes('عدد المنشورات: 1'));
  assert.ok(md.includes('| عنوان SEO المقترح | S1 |'));
});

test('the markdown export says so when there is nothing to export', () => {
  const md = seoBlockMarkdown([post({ platform: 'x' })]);
  assert.ok(md.includes('لا توجد منشورات بلوجر'));
});
