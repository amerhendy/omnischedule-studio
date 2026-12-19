import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeImport, makeRecord } from '../client/src/core/merge.js';

const now = new Date('2026-12-18T12:00:00+02:00');
const post = (over = {}) => ({
  post_id: 'p1', platform: 'x', scheduled_at_iso: '2026-12-20T18:30:00+02:00',
  notify_before_min: 5, title: '', text: 'النص الأصلي', media_ref: '', extra_json: '{}', extra: {}, status: 'pending', ...over,
});

test('a new post is added with a history entry', () => {
  const { records, summary } = mergeImport([], [post()], { now });
  assert.equal(summary.added, 1);
  assert.equal(records[0].status, 'pending');
  assert.equal(records[0].history.length, 1);
  assert.equal(records[0].history[0].type, 'created');
});

test('a published post keeps its state and content on re-import', () => {
  const existing = { ...makeRecord(post(), { now }), status: 'published', published_at: '2026-12-19T10:00:00.000Z' };
  const { records, summary } = mergeImport([existing], [post({ text: 'نص جديد' })], { now });
  assert.equal(summary.preserved, 1);
  assert.equal(records[0].status, 'published');
  assert.equal(records[0].text, 'النص الأصلي');
  assert.equal(records[0].published_at, '2026-12-19T10:00:00.000Z');
});

test('a pending post is refreshed but a sent notification is not undone', () => {
  const existing = { ...makeRecord(post(), { now }), status: 'notified', notified_at: '2026-12-20T16:25:00.000Z' };
  const { records, summary } = mergeImport([existing], [post({ text: 'نص محدث', status: 'pending' })], { now });
  assert.equal(summary.updated, 1);
  assert.equal(records[0].text, 'نص محدث');
  assert.equal(records[0].status, 'notified');
});

test('posts missing from the new file are kept and flagged, never deleted', () => {
  const existing = makeRecord(post({ post_id: 'old-1' }), { now });
  const { records, summary } = mergeImport([existing], [post({ post_id: 'new-1' })], { now });
  assert.equal(records.length, 2);
  assert.equal(summary.orphaned, 1);
  const kept = records.find((r) => r.post_id === 'old-1');
  assert.equal(kept.orphaned, true);
  assert.equal(kept.status, 'pending');
});

test('history is appended, not replaced', () => {
  let record = makeRecord(post(), { now });
  record = mergeImport([record], [post({ text: 'v2' })], { now }).records[0];
  record = mergeImport([record], [post({ text: 'v3' })], { now }).records[0];
  assert.ok(record.history.length >= 3);
  assert.equal(record.text, 'v3');
});
