import test from 'node:test';
import assert from 'node:assert/strict';
import { registry } from '../client/src/core/providers/index.js';
import { validateCsvDocument, postsToCsv, postToRecord, COLUMNS } from '../client/src/core/schema.js';

const NOW = new Date('2026-12-18T12:00:00+02:00');
const FUTURE = '2026-12-20T18:30:00+02:00';

const row = (over = {}) => ({
  post_id: 'p1',
  platform: 'x',
  scheduled_at_iso: FUTURE,
  notify_before_min: '5',
  title: '',
  text: 'منشور تجريبي',
  media_ref: '',
  extra_json: '{}',
  status: 'pending',
  ...over,
});

function buildCsv(rows, header = COLUMNS) {
  const lines = [header.join(',')];
  for (const r of rows) lines.push(header.map((c) => `"${String(r[c] ?? '').replace(/"/g, '""')}"`).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

const check = (rows, { header = COLUMNS, ...opts } = {}) => validateCsvDocument(buildCsv(rows, header), { registry, now: NOW, ...opts });

test('a clean document validates', () => {
  const result = check([row(), row({ post_id: 'p2', platform: 'facebook', extra_json: '{"page_id":"1029384756"}' })]);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.posts.length, 2);
  assert.equal(result.posts[0].notify_before_min, 5);
});

test('missing required columns are reported', () => {
  const result = check([row()], { header: ['post_id', 'platform', 'text'] });
  assert.equal(result.ok, false);
  assert.ok(result.missingColumns.includes('scheduled_at_iso'));
});

test('duplicate post_id inside one file is an error', () => {
  const result = check([row(), row()]);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.code === 'duplicate_in_file'));
});

test('a date in the past is rejected for pending posts but allowed for published history', () => {
  const past = '2020-01-01T10:00:00+02:00';
  assert.equal(check([row({ scheduled_at_iso: past })]).ok, false);
  assert.equal(check([row({ scheduled_at_iso: past, status: 'published' })]).ok, true);
});

test('ISO without an offset is rejected', () => {
  const result = check([row({ scheduled_at_iso: '2026-12-20T18:30:00' })]);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.code === 'invalid_iso'));
});

test('impossible calendar dates are rejected', () => {
  const result = check([row({ scheduled_at_iso: '2026-02-31T10:00:00+02:00' })]);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.code === 'invalid_iso'));
});

test('unknown platform and invalid status are rejected', () => {
  const result = check([row({ platform: 'myspace' }), row({ post_id: 'p2', status: 'maybe' })]);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.code === 'unknown_platform'));
  assert.ok(result.errors.some((e) => e.code === 'invalid_status'));
});

test('invalid extra_json is rejected', () => {
  const result = check([row({ extra_json: '{oops' })]);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.code === 'invalid_json'));
});

test('platform rules: X length, Pinterest image and board, Facebook page_id, Blogger title', () => {
  assert.equal(check([row({ text: 'a'.repeat(281) })]).ok, false);
  assert.equal(check([row({ platform: 'x', text: 'a'.repeat(281), extra_json: '{"long_form":true}' })]).ok, true);
  const pin = check([row({ platform: 'pinterest', extra_json: '{"board_id":"123456"}' })]);
  assert.ok(pin.errors.some((e) => e.code === 'image_required'));
  const fb = check([row({ platform: 'facebook', extra_json: '{}' })]);
  assert.ok(fb.errors.some((e) => e.code === 'required' && e.field === 'extra_json.page_id'));
  const blog = check([row({ platform: 'blogger', title: '', extra_json: '{"blog_id":"123456789012"}' })]);
  assert.ok(blog.errors.some((e) => e.field === 'title'));
});

test('a blank notify_before_min falls back to the default', () => {
  const result = check([row({ notify_before_min: '' })]);
  assert.equal(result.posts[0].notify_before_min, 5);
});

test('platformDefaults fill missing ids from .env and explicit values win', () => {
  const defaults = { blogger: { blog_id: '5263910527301506778' } };
  const missing = validateCsvDocument(buildCsv([row({ platform: 'blogger', title: 'عنوان', extra_json: '{}' })]), { registry, now: NOW, platformDefaults: defaults });
  assert.equal(missing.ok, true, JSON.stringify(missing.errors));
  assert.equal(missing.posts[0].extra.blog_id, '5263910527301506778');

  const explicit = validateCsvDocument(buildCsv([row({ platform: 'blogger', title: 'عنوان', extra_json: '{"blog_id":"999999999"}' })]), { registry, now: NOW, platformDefaults: defaults });
  assert.equal(explicit.posts[0].extra.blog_id, '999999999');
});

test('postToRecord produces every contract column', () => {
  const record = postToRecord({ ...row(), extra: {}, notify_before_min: 7 });
  assert.deepEqual(Object.keys(record), COLUMNS);
  assert.equal(record.notify_before_min, '7');
});
