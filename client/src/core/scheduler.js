/**
 * Notification scheduler. Pure functions only: given posts and "now", say what
 * should happen. The store applies the result, the notifier shows it.
 *
 * Lifecycle: pending -> notified -> published | failed | skipped, with snoozed
 * as a reversible branch of notified/pending.
 */
import { TERMINAL_STATUSES } from './schema.js';

export const DEFAULT_GRACE_MINUTES = 60;

/** When the local notification for this post is due. */
export function computeNotifyAt(post) {
  const at = new Date(post.scheduled_at_iso);
  const lead = Number(post.notify_before_min ?? 5);
  return new Date(at.getTime() - Math.max(0, lead) * 60000);
}

export function isTerminal(post) {
  return TERMINAL_STATUSES.has(post.status);
}

/**
 * Plan one tick.
 * @returns {{notifications:Array, revived:Array, overdue:Array, upcoming:Array, now:string}}
 *   notifications: posts whose lead time arrived (status pending -> notified)
 *   revived:       snoozed posts whose snooze expired (-> pending, then notified if due)
 *   overdue:       still-unpublished posts past scheduled_at + grace (no mutation)
 *   upcoming:      next 5 pending/notified posts, soonest first
 */
export function planTick(posts, { now = new Date(), graceMinutes = DEFAULT_GRACE_MINUTES } = {}) {
  const nowMs = new Date(now).getTime();
  const revived = [];
  const notifications = [];
  const overdue = [];
  const upcoming = [];

  const effective = [];
  for (const post of posts) {
    let current = post;
    if (post.status === 'snoozed' && post.snooze_until && new Date(post.snooze_until).getTime() <= nowMs) {
      current = { ...post, status: 'pending', snooze_until: null };
      revived.push({ post_id: post.post_id, at: new Date(nowMs).toISOString() });
    }
    effective.push(current);
  }

  for (const post of effective) {
    if (isTerminal(post)) continue;
    const scheduledMs = new Date(post.scheduled_at_iso).getTime();
    const notifyAt = computeNotifyAt(post);
    const notifyMs = notifyAt.getTime();

    if (post.status === 'pending' && notifyMs <= nowMs) {
      notifications.push({
        post_id: post.post_id,
        platform: post.platform,
        title: post.title || firstLine(post.text),
        scheduled_at_iso: post.scheduled_at_iso,
        notify_at: notifyAt.toISOString(),
        minutes_until_scheduled: Math.round((scheduledMs - nowMs) / 60000),
        lead_minutes: post.notify_before_min,
        late: scheduledMs < nowMs,
      });
    }

    if (scheduledMs + graceMinutes * 60000 < nowMs) {
      overdue.push({
        post_id: post.post_id,
        status: post.status,
        scheduled_at_iso: post.scheduled_at_iso,
        minutes_late: Math.round((nowMs - scheduledMs) / 60000),
      });
    }

    if (notifyMs > nowMs) {
      upcoming.push({ post_id: post.post_id, notify_at: notifyAt.toISOString(), scheduled_at_iso: post.scheduled_at_iso });
    }
  }

  upcoming.sort((a, b) => new Date(a.notify_at) - new Date(b.notify_at));
  return {
    now: new Date(nowMs).toISOString(),
    notifications,
    revived,
    overdue,
    upcoming: upcoming.slice(0, 5),
    effective,
  };
}

/** Mutate-in-place-free status transition, with a history entry. */
export function transition(post, status, { now = new Date(), note = '', source = 'app' } = {}) {
  const at = new Date(now).toISOString();
  const next = { ...post, status, updated_at: at };
  if (status === 'notified') next.notified_at = next.notified_at ?? at;
  if (status === 'published') next.published_at = at;
  if (status !== 'snoozed') next.snooze_until = null;
  next.history = [...(post.history ?? []), { at, type: `status:${status}`, note, source }].slice(-100);
  return next;
}

/** Snooze: keep the post, push its next notification `minutes` into the future. */
export function snooze(post, minutes, { now = new Date(), note = '' } = {}) {
  const mins = Math.max(1, Number(minutes) || 1);
  const at = new Date(now).toISOString();
  const until = new Date(new Date(now).getTime() + mins * 60000).toISOString();
  return {
    ...post,
    status: 'snoozed',
    snooze_until: until,
    snooze_count: (post.snooze_count ?? 0) + 1,
    updated_at: at,
    history: [...(post.history ?? []), { at, type: 'snoozed', note: note || `تأجيل ${mins} دقيقة`, source: 'app', until }].slice(-100),
  };
}

export function statusCounts(posts) {
  const counts = { pending: 0, notified: 0, published: 0, snoozed: 0, skipped: 0, failed: 0, total: posts.length };
  for (const p of posts) counts[p.status] = (counts[p.status] ?? 0) + 1;
  return counts;
}

function firstLine(text) {
  return String(text ?? '').split(/\r?\n/)[0].slice(0, 90);
}
