import test from 'node:test';
import assert from 'node:assert/strict';
import { computeNotifyAt, planTick, snooze, transition, statusCounts } from '../client/src/core/scheduler.js';

const base = {
  post_id: 'p1', platform: 'x', scheduled_at_iso: '2026-12-20T18:30:00+02:00',
  notify_before_min: 5, text: 'hi', status: 'pending',
};

test('notify time is scheduled_at minus the lead time', () => {
  assert.equal(computeNotifyAt(base).toISOString(), new Date('2026-12-20T16:25:00Z').toISOString());
});

test('no notification before the lead time, exactly one at it', () => {
  const early = planTick([base], { now: new Date('2026-12-20T18:24:00+02:00') });
  assert.equal(early.notifications.length, 0);
  const onTime = planTick([base], { now: new Date('2026-12-20T18:25:00+02:00') });
  assert.equal(onTime.notifications.length, 1);
  assert.equal(onTime.notifications[0].minutes_until_scheduled, 5);
  assert.equal(onTime.notifications[0].late, false);
});

test('a pending post whose time already passed is reported late, not dropped', () => {
  const plan = planTick([base], { now: new Date('2026-12-20T18:40:00+02:00') });
  assert.equal(plan.notifications.length, 1);
  assert.equal(plan.notifications[0].late, true);
});

test('terminal posts never notify', () => {
  for (const status of ['published', 'skipped', 'failed']) {
    const plan = planTick([{ ...base, status }], { now: new Date('2026-12-20T18:25:00+02:00') });
    assert.equal(plan.notifications.length, 0, status);
  }
});

test('snooze moves the post to snoozed and revival puts it back to pending', () => {
  const snoozed = snooze(base, 10, { now: new Date('2026-12-20T18:20:00+02:00') });
  assert.equal(snoozed.status, 'snoozed');
  assert.equal(snoozed.snooze_until, '2026-12-20T16:30:00.000Z');
  const stillWaiting = planTick([snoozed], { now: new Date('2026-12-20T18:25:00+02:00') });
  assert.equal(stillWaiting.revived.length, 0);
  const revived = planTick([snoozed], { now: new Date('2026-12-20T18:31:00+02:00') });
  assert.equal(revived.revived.length, 1);
  const effective = revived.effective.find((p) => p.post_id === 'p1');
  assert.equal(effective.status, 'pending');
});

test('overdue is reported after the grace window without mutating the post', () => {
  const plan = planTick([{ ...base, status: 'notified' }], { now: new Date('2026-12-20T19:00:00+02:00'), graceMinutes: 10 });
  assert.equal(plan.overdue.length, 1);
  assert.equal(plan.overdue[0].minutes_late, 30);
  assert.equal(plan.effective[0].status, 'notified');
});

test('upcoming is sorted soonest first and capped', () => {
  const posts = Array.from({ length: 8 }, (_, i) => ({ ...base, post_id: `p${i}`, scheduled_at_iso: new Date(Date.parse('2026-12-20T18:30:00+02:00') + i * 600000).toISOString() }));
  const plan = planTick(posts, { now: new Date('2026-12-20T12:00:00+02:00') });
  assert.equal(plan.upcoming.length, 5);
  assert.equal(plan.upcoming[0].post_id, 'p0');
});

test('transition stamps timestamps and history', () => {
  const published = transition(base, 'published', { now: new Date('2026-12-20T18:31:00+02:00'), note: 'done' });
  assert.equal(published.status, 'published');
  assert.equal(published.published_at, '2026-12-20T16:31:00.000Z');
  assert.equal(published.history.at(-1).note, 'done');
});

test('statusCounts counts every status', () => {
  const counts = statusCounts([base, { ...base, post_id: 'p2', status: 'published' }, { ...base, post_id: 'p3', status: 'published' }]);
  assert.equal(counts.total, 3);
  assert.equal(counts.published, 2);
  assert.equal(counts.pending, 1);
});
