import test from 'node:test';
import assert from 'node:assert/strict';
import { registry } from '../client/src/core/providers/index.js';
import { fieldsFor, normalizeField, initialValues, buildExtra, linkRowToValue } from '../client/src/core/fields.js';

const blogger = registry.get('blogger');

test('Blogger declares a named field for every SEO input (no raw JSON needed)', () => {
  const fields = fieldsFor(blogger);
  const byKey = Object.fromEntries(fields.map((f) => [f.key, f]));

  assert.equal(byKey.seo_title.type, 'text');
  assert.equal(byKey.meta_description.type, 'textarea');
  assert.equal(byKey.permalink.type, 'text');
  assert.equal(byKey.labels.type, 'list');
  assert.equal(byKey.keywords_primary.type, 'list');
  assert.equal(byKey.keywords_secondary.type, 'list');
  assert.equal(byKey.internal_links.type, 'list');
  assert.equal(byKey.internal_links.itemType, 'link');
  assert.equal(byKey.is_draft.type, 'boolean');
  assert.equal(byKey.is_draft.default, true, 'draft is the default');
  assert.equal(byKey.permalink_title_swap.type, 'boolean');
  assert.equal(byKey.blog_id.requiredForApi, true);
  assert.equal(byKey.mode.type, 'select');
  assert.deepEqual(byKey.mode.options, ['api', 'draft_export']);
});

test('other providers declare their own fields too', () => {
  const fb = Object.fromEntries(fieldsFor(registry.get('facebook')).map((f) => [f.key, f]));
  assert.equal(fb.page_id.requiredForApi, true);
  assert.equal(fb.media_url.type, 'text');
  assert.equal(fb.mode.type, 'select');

  const pin = Object.fromEntries(fieldsFor(registry.get('pinterest')).map((f) => [f.key, f]));
  assert.ok(pin.board_id && pin.media_url && pin.alt_text);

  const li = Object.fromEntries(fieldsFor(registry.get('linkedin')).map((f) => [f.key, f]));
  assert.equal(li.author_urn.type, 'text');
  assert.equal(li.visibility.type, 'select');
  assert.deepEqual(li.visibility.options, ['PUBLIC', 'CONNECTIONS']);

  const x = Object.fromEntries(fieldsFor(registry.get('x')).map((f) => [f.key, f]));
  assert.equal(x.long_form.type, 'boolean');
  assert.equal(x.long_form.default, false);

  const wa = Object.fromEntries(fieldsFor(registry.get('whatsapp')).map((f) => [f.key, f]));
  assert.equal(wa.phone.type, 'text');
});

test('initialValues starts with the draft flag on and everything else empty', () => {
  const values = initialValues(fieldsFor(blogger));
  assert.equal(values.is_draft, true);
  assert.equal(values.permalink_title_swap, false);
  assert.equal(values.seo_title, '');
  assert.deepEqual(values.labels, []);
});

test('buildExtra turns form values into the exact extra_json for a Blogger row', () => {
  const fields = fieldsFor(blogger);
  const values = {
    ...initialValues(fields),
    blog_id: '5263910527301506778',
    labels: [{ value: 'تقنية' }, { value: ' جدولة ' }, { value: '' }],
    is_draft: true,
    seo_title: '  جدولة المنشورات عبر CSV  ',
    meta_description: 'وصف تعريفي كامل.',
    permalink: 'schedule-posts-with-csv',
    keywords_primary: [{ value: 'جدولة' }, { value: 'CSV' }],
    keywords_secondary: [{ value: 'بلوجر' }],
    internal_links: [{ text: 'مقال سابق', url: 'https://blog.example.com/a.html' }, { text: '', url: '' }],
    permalink_title_swap: false,
    mode: 'api',
  };
  const extra = buildExtra(fields, values);

  assert.deepEqual(extra.labels, ['تقنية', 'جدولة']);
  assert.equal(extra.is_draft, true);
  assert.equal(extra.seo_title, 'جدولة المنشورات عبر CSV', 'trimmed');
  assert.equal(extra.meta_description, 'وصف تعريفي كامل.');
  assert.equal(extra.permalink, 'schedule-posts-with-csv');
  assert.deepEqual(extra.keywords_primary, ['جدولة', 'CSV']);
  assert.deepEqual(extra.keywords_secondary, ['بلوجر']);
  assert.deepEqual(extra.internal_links, ['مقال سابق|https://blog.example.com/a.html']);
  assert.equal(extra.permalink_title_swap, false);
  assert.equal(extra.mode, 'api');
});

test('empty fields are dropped so the CSV stays clean; booleans are always written', () => {
  const fields = fieldsFor(blogger);
  const extra = buildExtra(fields, { ...initialValues(fields), seo_title: '   ', labels: [], is_draft: false });
  assert.equal('seo_title' in extra, false);
  assert.equal('labels' in extra, false);
  assert.equal('internal_links' in extra, false);
  assert.equal(extra.is_draft, false, 'unchecking the box is a real value');
});

test('raw extra_json is a base that declared fields override', () => {
  const fields = fieldsFor(registry.get('facebook'));
  const extra = buildExtra(fields, { ...initialValues(fields), page_id: '999', mode: 'share_intent' }, { base: { page_id: '111', custom_flag: 'x' } });
  assert.equal(extra.page_id, '999');
  assert.equal(extra.custom_flag, 'x');
  assert.equal(extra.mode, 'share_intent');
});

test('link rows format as text|url and tolerate a bare url', () => {
  assert.equal(linkRowToValue({ text: 'أرشيف', url: 'https://x.test/a' }), 'أرشيف|https://x.test/a');
  assert.equal(linkRowToValue({ text: '', url: 'https://x.test/a' }), 'https://x.test/a|https://x.test/a');
  assert.equal(linkRowToValue({ text: 'بلا رابط', url: '' }), 'بلا رابط|');
  assert.equal(linkRowToValue({}), '');
});

test('normalizeField falls back to sensible defaults', () => {
  const field = normalizeField({ key: 'whatever', label: 'شيء' });
  assert.equal(field.type, 'text');
  assert.equal(field.itemType, 'text');
  assert.equal(field.required, false);
});
