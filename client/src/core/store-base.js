/**
 * Storage-agnostic store. Every backend (memory, IndexedDB, JSON file, SQLite,
 * HTTP API) only has to implement readAll()/writeAll(); the import merge,
 * status transitions and notification ticking live here once.
 */
import { validateCsvDocument, postsToCsv, STATUSES, TERMINAL_STATUSES, applyPlatformDefaults } from './schema.js';
import { mergeImport, makeRecord } from './merge.js';
import { planTick, transition, snooze as snoozePost, statusCounts, computeNotifyAt } from './scheduler.js';

/**
 * Split rows whose picture cannot be found (or is not a URL) away from the rest.
 * `mediaCheck(post)` returns null when the row is fine, or {error, hint} when not.
 */
function splitByMedia(posts, mediaCheck) {
  if (typeof mediaCheck !== 'function') return { accepted: posts, rejected: [] };
  const accepted = [];
  const rejected = [];
  for (const post of posts) {
    const verdict = mediaCheck(post);
    if (!verdict) { accepted.push(post); continue; }
    rejected.push({
      post_id: post.post_id,
      platform: post.platform,
      media_ref: post.media_ref ?? '',
      error: verdict.error ?? 'الصورة المطلوبة غير موجودة.',
      hint: verdict.hint ?? null,
    });
  }
  return { accepted, rejected };
}

export class BaseStore {
  /** @param {{registry:object, driver?:string}} options */
  constructor({ registry, driver = 'base', platformDefaults = {} } = {}) {
    if (!registry) throw new Error('BaseStore needs a provider registry');
    this.registry = registry;
    this.driver = driver;
    this.platformDefaults = platformDefaults ?? {};
    this.ready = false;
  }

  async init() { this.ready = true; return this; }

  /* ---- backend surface ------------------------------------------------ */
  async readAll() { throw new Error('readAll() not implemented'); }
  async writeAll() { throw new Error('writeAll() not implemented'); }
  async close() {}

  /* ---- queries -------------------------------------------------------- */
  async list({ platform = null, status = null, q = null, from = null, to = null, includeOrphaned = true } = {}) {
    const records = await this.readAll();
    const needle = q ? String(q).trim().toLowerCase() : null;
    return records
      .filter((r) => (includeOrphaned ? true : !r.orphaned))
      .filter((r) => (platform ? r.platform === platform : true))
      .filter((r) => (status ? r.status === status : true))
      .filter((r) => {
        if (!from && !to) return true;
        const t = new Date(r.scheduled_at_iso).getTime();
        if (Number.isNaN(t)) return true;
        if (from && t < new Date(from).getTime()) return false;
        if (to && t > new Date(to).getTime()) return false;
        return true;
      })
      .filter((r) => (needle ? `${r.post_id} ${r.title} ${r.text} ${r.platform}`.toLowerCase().includes(needle) : true))
      .sort((a, b) => new Date(a.scheduled_at_iso) - new Date(b.scheduled_at_iso));
  }

  async get(postId) {
    const records = await this.readAll();
    return records.find((r) => r.post_id === postId) ?? null;
  }

  async stats() {
    const records = await this.readAll();
    return { ...statusCounts(records), byPlatform: countBy(records, 'platform'), orphaned: records.filter((r) => r.orphaned).length, driver: this.driver };
  }

  /* ---- import / export ------------------------------------------------ */
  /** Validate then merge a CSV text. Never deletes existing records. */
  async importCsvText(text, { now = new Date(), source = 'csv-import', dryRun = false, mediaCheck = null } = {}) {
    const validation = validateCsvDocument(text, { registry: this.registry, now, platformDefaults: this.platformDefaults });
    if (!validation.ok) {
      return { ok: false, stage: 'validation', issues: validation.issues, errors: validation.errors, warnings: validation.warnings, stats: validation.stats, summary: null };
    }
    const { accepted, rejected } = splitByMedia(validation.posts, mediaCheck);
    if (dryRun) {
      return {
        ok: true, stage: 'validated', issues: validation.issues, errors: [], warnings: validation.warnings,
        stats: validation.stats, summary: rejected.length ? { rejected_media: rejected, rejected_media_count: rejected.length } : null,
        posts: accepted, rejected_media: rejected,
      };
    }
    return this.importPosts(accepted, { now, source, issues: validation.issues, warnings: validation.warnings, stats: validation.stats, rejected });
  }

  async importPosts(posts, { now = new Date(), source = 'import', issues = [], warnings = [], stats = null, mediaCheck = null, rejected = null, dryRun = false } = {}) {
    let accepted = posts;
    let rejectedRows = rejected ?? [];
    if (mediaCheck) {
      const split = splitByMedia(posts, mediaCheck);
      accepted = split.accepted;
      rejectedRows = [...rejectedRows, ...split.rejected];
    }
    if (dryRun) {
      return {
        ok: true, stage: 'validated', posts: accepted, issues, errors: [], warnings, stats,
        summary: rejectedRows.length ? { rejected_media: rejectedRows, rejected_media_count: rejectedRows.length } : null,
        rejected_media: rejectedRows,
      };
    }
    const existing = await this.readAll();
    const normalized = accepted.map((post) => applyPlatformDefaults(post, this.platformDefaults));
    const { records, summary } = mergeImport(existing, normalized, { now, source });
    await this.writeAll(records);
    const fullSummary = rejectedRows.length
      ? { ...summary, rejected_media: rejectedRows, rejected_media_count: rejectedRows.length }
      : summary;
    return { ok: true, stage: 'merged', issues, errors: [], warnings, stats, summary: fullSummary, rejected_media: rejectedRows };
  }

  async exportCsv({ status = null, platform = null } = {}) {
    const records = await this.list({ status, platform });
    return postsToCsv(records);
  }

  /* ---- state transitions ---------------------------------------------- */
  async setStatus(postId, status, { now = new Date(), note = '', source = 'app' } = {}) {
    if (!STATUSES.includes(status)) throw new Error(`Unknown status: ${status}`);
    const records = await this.readAll();
    const idx = records.findIndex((r) => r.post_id === postId);
    if (idx === -1) throw new Error(`Unknown post_id: ${postId}`);
    const updated = transition(records[idx], status, { now, note, source });
    if (status === 'failed' && note) updated.last_error = note;
    if (status === 'published') updated.published_at = new Date(now).toISOString();
    records[idx] = updated;
    await this.writeAll(records);
    return updated;
  }

  async snooze(postId, minutes, { now = new Date(), note = '' } = {}) {
    const records = await this.readAll();
    const idx = records.findIndex((r) => r.post_id === postId);
    if (idx === -1) throw new Error(`Unknown post_id: ${postId}`);
    if (TERMINAL_STATUSES.has(records[idx].status)) throw new Error('لا يمكن تأجيل منشور منتهٍ');
    records[idx] = snoozePost(records[idx], minutes, { now, note });
    await this.writeAll(records);
    return records[idx];
  }

  /**
   * Advance the notification state machine.
   * pending + lead time reached -> notified (returned in `notifications`).
   * snoozed + snooze expired     -> pending (returned in `revived`).
   */
  async tick({ now = new Date(), graceMinutes = 60, source = 'tick' } = {}) {
    const records = await this.readAll();
    const plan = planTick(records, { now, graceMinutes });
    const byId = new Map(records.map((r) => [r.post_id, r]));
    const at = new Date(now).toISOString();

    for (const item of plan.revived) {
      const rec = byId.get(item.post_id);
      byId.set(item.post_id, {
        ...transition({ ...rec, status: 'pending' }, 'pending', { now, note: 'انتهى التأجيل', source }),
        snooze_until: null,
      });
    }
    for (const item of plan.notifications) {
      const rec = byId.get(item.post_id);
      if (!rec) continue;
      byId.set(item.post_id, {
        ...transition(rec, 'notified', { now, note: `تنبيه قبل ${rec.notify_before_min} دقيقة`, source }),
        attempt_count: (rec.attempt_count ?? 0) + 1,
        notified_at: at,
      });
    }

    const next = [...byId.values()];
    if (JSON.stringify(next) !== JSON.stringify(records)) await this.writeAll(next);
    return { ...plan, notifications: plan.notifications, applied_at: at };
  }

  /** Notification plan for an arbitrary moment, without writing anything (simulator). */
  async preview({ now = new Date(), graceMinutes = 60 } = {}) {
    const records = await this.readAll();
    return planTick(records, { now, graceMinutes });
  }

  /** For each non-terminal post: when is its notification due? */
  async scheduleTable({ now = new Date() } = {}) {
    const records = await this.readAll();
    return records
      .filter((r) => !TERMINAL_STATUSES.has(r.status))
      .map((r) => ({
        post_id: r.post_id,
        platform: r.platform,
        status: r.status,
        notify_at: computeNotifyAt(r).toISOString(),
        scheduled_at_iso: r.scheduled_at_iso,
        minutes_until_notify: Math.round((computeNotifyAt(r).getTime() - new Date(now).getTime()) / 60000),
      }))
      .sort((a, b) => new Date(a.notify_at) - new Date(b.notify_at));
  }

  async addPost(record, { now = new Date(), source = 'manual' } = {}) {
    const records = await this.readAll();
    if (records.some((r) => r.post_id === record.post_id)) throw new Error(`post_id موجود بالفعل: ${record.post_id}`);
    records.push(makeRecord(record, { now, source }));
    await this.writeAll(records);
    return records[records.length - 1];
  }

  async remove(postId) {
    const records = await this.readAll();
    const next = records.filter((r) => r.post_id !== postId);
    if (next.length === records.length) throw new Error(`Unknown post_id: ${postId}`);
    await this.writeAll(next);
    return { deleted: postId };
  }
}

function countBy(list, key) {
  return list.reduce((acc, item) => { const k = item[key] ?? 'unknown'; acc[k] = (acc[k] ?? 0) + 1; return acc; }, {});
}
