import test from 'node:test';
import assert from 'node:assert/strict';
import { registry } from '../client/src/core/providers/index.js';
import { MemoryStore } from '../client/src/core/store-memory.js';
import { postsToCsv, validateCsvDocument } from '../client/src/core/schema.js';

const now = new Date('2026-12-18T12:00:00+02:00');
const csv = () => postsToCsv([
  { post_id: 'p1', platform: 'x', scheduled_at_iso: '2026-12-20T18:30:00+02:00', notify_before_min: '5', title: '', text: 'الأول', media_ref: '', extra_json: '{}', status: 'pending' },
  { post_id: 'p2', platform: 'whatsapp', scheduled_at_iso: '2026-12-20T19:00:00+02:00', notify_before_min: '10', title: '', text: 'الثاني', media_ref: '', extra_json: '{"phone":"201234567890"}', status: 'pending' },
]);

async function freshStore() {
  const store = new MemoryStore({ registry });
  await store.init();
  return store;
}

test('import then export round-trips every row', async () => {
  const store = await freshStore();
  const result = await store.importCsvText(csv(), { now });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.summary.added, 2);
  const exported = await store.exportCsv();
  const revalidated = validateCsvDocument(exported, { registry, now });
  assert.equal(revalidated.ok, true);
  assert.equal(revalidated.posts.length, 2);
});

test('an invalid file is rejected without writing anything', async () => {
  const store = await freshStore();
  const result = await store.importCsvText('post_id,platform\np1,x\n', { now });
  assert.equal(result.ok, false);
  assert.equal(result.stage, 'validation');
  assert.equal((await store.list()).length, 0);
});

test('status transitions are persisted with history', async () => {
  const store = await freshStore();
  await store.importCsvText(csv(), { now });
  const published = await store.setStatus('p1', 'published', { now, note: 'يدوي' });
  assert.equal(published.status, 'published');
  assert.ok(published.published_at);
  const reloaded = await store.get('p1');
  assert.equal(reloaded.status, 'published');
  assert.ok(reloaded.history.some((h) => h.type === 'status:published'));
});

test('tick notifies only what is due and moves it to notified', async () => {
  const store = await freshStore();
  await store.importCsvText(csv(), { now });
  const early = await store.tick({ now: new Date('2026-12-20T18:00:00+02:00') });
  assert.equal(early.notifications.length, 0);
  const due = await store.tick({ now: new Date('2026-12-20T18:25:00+02:00') });
  assert.equal(due.notifications.length, 1);
  assert.equal(due.notifications[0].post_id, 'p1');
  assert.equal((await store.get('p1')).status, 'notified');
  assert.equal((await store.get('p1')).attempt_count, 1);
  const again = await store.tick({ now: new Date('2026-12-20T18:26:00+02:00') });
  assert.equal(again.notifications.length, 0, 'must not notify twice');
});

test('snooze delays the notification and revival restores it', async () => {
  const store = await freshStore();
  await store.importCsvText(csv(), { now });
  const snoozed = await store.snooze('p1', 30, { now: new Date('2026-12-20T18:24:00+02:00') });
  assert.equal(snoozed.status, 'snoozed');
  const during = await store.tick({ now: new Date('2026-12-20T18:26:00+02:00') });
  assert.equal(during.notifications.length, 0);
  const after = await store.tick({ now: new Date('2026-12-20T18:55:00+02:00') });
  // p1 revives and fires; p2 (19:00 with a 10 minute lead) is due at 18:50 too.
  assert.equal(after.notifications.length, 2);
  assert.ok(after.notifications.some((n) => n.post_id === 'p1'));
  assert.equal((await store.get('p1')).status, 'notified');
});

test('a terminal post cannot be snoozed and a duplicate addPost is refused', async () => {
  const store = await freshStore();
  await store.importCsvText(csv(), { now });
  await store.setStatus('p1', 'published', { now });
  await assert.rejects(() => store.snooze('p1', 10, { now }), /منتهٍ/);
  await assert.rejects(() => store.addPost({ post_id: 'p1', platform: 'x', scheduled_at_iso: '2026-12-21T10:00:00+02:00', text: 'x', extra: {} }, { now }), /موجود/);
});

test('re-importing an older file never erases newer state', async () => {
  const store = await freshStore();
  await store.importCsvText(csv(), { now });
  await store.setStatus('p1', 'published', { now });
  const second = await store.importCsvText(csv(), { now: new Date('2026-12-18T13:00:00+02:00') });
  assert.equal(second.ok, true);
  assert.equal((await store.get('p1')).status, 'published');
  assert.equal(second.summary.preserved, 1);
});

test('a store with platformDefaults accepts a blogger row without blog_id', async () => {
  const store = new MemoryStore({ registry, platformDefaults: { blogger: { blog_id: '5263910527301506778' } } });
  await store.init();
  const text = postsToCsv([{ post_id: 'b1', platform: 'blogger', scheduled_at_iso: '2026-12-20T18:30:00+02:00', notify_before_min: '5', title: 'عنوان', text: '<p>نص</p>', media_ref: '', extra_json: '{}', status: 'pending' }]);
  const result = await store.importCsvText(text, { now });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const stored = await store.get('b1');
  assert.equal(stored.extra.blog_id, '5263910527301506778');
});

test('list filters by platform, status and free text', async () => {
  const store = await freshStore();
  await store.importCsvText(csv(), { now });
  assert.equal((await store.list({ platform: 'x' })).length, 1);
  assert.equal((await store.list({ status: 'pending' })).length, 2);
  assert.equal((await store.list({ q: 'الثاني' })).length, 1);
});
