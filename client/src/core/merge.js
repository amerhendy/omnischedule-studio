/**
 * Import merge rules - the "never lose state" guarantee.
 *
 *  - A post_id that already exists keeps its execution state (status, timestamps,
 *    history, snooze, attempt count). The CSV only refreshes its content.
 *  - Terminal records (published / failed / skipped) are frozen: content included.
 *  - A post that exists in the store but is missing from the new file is kept and
 *    flagged `orphaned: true`; it is never deleted by an import.
 *  - A post_id that is new in the file is added with the status from the CSV.
 */
import { TERMINAL_STATUSES, postToRecord } from './schema.js';

export const CONTENT_FIELDS = ['platform', 'scheduled_at_iso', 'notify_before_min', 'title', 'text', 'media_ref', 'extra_json', 'extra'];

export function emptyState() {
  return { version: 1, posts: {}, updated_at: new Date(0).toISOString() };
}

export function makeRecord(post, { now = new Date(), source = 'import' } = {}) {
  const at = new Date(now).toISOString();
  return {
    ...postToRecord(post),
    extra: post.extra ?? {},
    status: post.status ?? 'pending',
    orphaned: false,
    snooze_until: null,
    snooze_count: 0,
    attempt_count: 0,
    notified_at: null,
    published_at: null,
    created_at: at,
    updated_at: at,
    last_seen_at: at,
    history: [{ at, type: 'created', note: `أُضيف من ${source}`, source }],
  };
}

/**
 * @param {object[]} existingPosts records already in the store
 * @param {object[]} incomingPosts normalized posts from the CSV
 * @returns {{records:object[], summary:object}}
 */
export function mergeImport(existingPosts, incomingPosts, { now = new Date(), source = 'import' } = {}) {
  const at = new Date(now).toISOString();
  const byId = new Map(existingPosts.map((p) => [p.post_id, p]));
  const incomingIds = new Set(incomingPosts.map((p) => p.post_id));
  const summary = { added: 0, updated: 0, preserved: 0, orphaned: 0, total: incomingPosts.length, created_at: at };

  for (const post of incomingPosts) {
    const existing = byId.get(post.post_id);
    if (!existing) {
      byId.set(post.post_id, makeRecord(post, { now, source }));
      summary.added += 1;
      continue;
    }

    if (TERMINAL_STATUSES.has(existing.status)) {
      byId.set(post.post_id, {
        ...existing,
        orphaned: false,
        last_seen_at: at,
        history: [...(existing.history ?? []), { at, type: 'import:kept_terminal', note: 'السجل منتهٍ؛ حُفظت الحالة والمحتوى كما هما', source }].slice(-100),
      });
      summary.preserved += 1;
      continue;
    }

    const content = {};
    for (const field of CONTENT_FIELDS) content[field] = post[field];

    // A CSV row that still says "pending" must not undo a notification already sent.
    let status = post.status ?? existing.status;
    if (status === 'pending' && existing.status === 'notified') status = 'notified';

    byId.set(post.post_id, {
      ...existing,
      ...content,
      status,
      orphaned: false,
      last_seen_at: at,
      updated_at: at,
      history: [...(existing.history ?? []), { at, type: 'import:updated', note: `حُدّث المحتوى من ${source}`, source }].slice(-100),
    });
    summary.updated += 1;
  }

  for (const [id, record] of byId) {
    if (!incomingIds.has(id) && !record.orphaned) {
      byId.set(id, { ...record, orphaned: true });
      summary.orphaned += 1;
    }
  }

  return { records: [...byId.values()], summary };
}
