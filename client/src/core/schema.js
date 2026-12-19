/**
 * The unified CSV contract.
 *
 * Columns (order is fixed, extra columns are allowed but ignored with a warning):
 *   post_id, platform, scheduled_at_iso, notify_before_min, title, text, media_ref, extra_json, status
 *
 * Everything in this file is pure: it takes text or plain objects and returns
 * plain objects. That keeps validation identical in Node, the browser, the
 * Android WebView and the test suite.
 */
import { parseCsv, rowsToObjects, objectsToCsv, stripBom } from './csv.js';
import { parseIsoWithOffset, parseJsonObject, clampInt, isPlainObject } from './util.js';

export const COLUMNS = [
  'post_id',
  'platform',
  'scheduled_at_iso',
  'notify_before_min',
  'title',
  'text',
  'media_ref',
  'extra_json',
  'status',
];

export const REQUIRED_COLUMNS = ['post_id', 'platform', 'scheduled_at_iso', 'text'];

export const STATUSES = ['pending', 'notified', 'published', 'snoozed', 'skipped', 'failed'];
export const TERMINAL_STATUSES = new Set(['published', 'skipped', 'failed']);
export const STATUS_LABELS = {
  pending: 'قيد الانتظار',
  notified: 'تم التنبيه',
  published: 'تم النشر',
  snoozed: 'مؤجل',
  skipped: 'متجاوز',
  failed: 'فشل',
};

export const POST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
export const DEFAULT_NOTIFY_BEFORE_MIN = 5;
export const MAX_NOTIFY_BEFORE_MIN = 10080; // 7 days

const issue = (row, postId, field, code, message, level = 'error') => ({ row, post_id: postId ?? '', field, code, message, level });

/**
 * Turn one CSV row object into a normalized post.
 * Never throws: malformed pieces come back on the post with `_issues`.
 */
export function postFromRecord(record, { defaultNotifyBeforeMin = DEFAULT_NOTIFY_BEFORE_MIN } = {}) {
  const extraParsed = parseJsonObject(record.extra_json);
  const notifyRaw = String(record.notify_before_min ?? '').trim();
  const post = {
    post_id: String(record.post_id ?? '').trim(),
    platform: String(record.platform ?? '').trim().toLowerCase(),
    scheduled_at_iso: String(record.scheduled_at_iso ?? '').trim(),
    notify_before_min: notifyRaw === ''
      ? defaultNotifyBeforeMin
      : clampInt(notifyRaw, 0, MAX_NOTIFY_BEFORE_MIN, Number.NaN),
    title: String(record.title ?? ''),
    text: String(record.text ?? ''),
    media_ref: String(record.media_ref ?? '').trim(),
    extra_json: extraParsed.ok ? JSON.stringify(extraParsed.value) : String(record.extra_json ?? ''),
    extra: extraParsed.ok ? extraParsed.value : {},
    status: String(record.status ?? '').trim().toLowerCase() || 'pending',
    _issues: [],
    _row: record.__row ?? null,
  };
  if (!extraParsed.ok) {
    post._issues.push(issue(post._row, post.post_id, 'extra_json', 'invalid_json', extraParsed.error));
  }
  if (Number.isNaN(post.notify_before_min)) {
    post.notify_before_min = defaultNotifyBeforeMin;
    post._issues.push(issue(post._row, post.post_id, 'notify_before_min', 'invalid_number', 'notify_before_min يجب أن يكون عددًا صحيحًا من 0 إلى 10080؛ تم استخدام القيمة الافتراضية.'));
  }
  return post;
}

/**
 * Fill platform fields that live in the server's .env (page_id, board_id,
 * blog_id, author_urn) when a row leaves them out. Explicit row values always
 * win. Keeps the CSV short when one account is used for everything.
 */
export function applyPlatformDefaults(post, platformDefaults = {}) {
  const defaults = platformDefaults?.[post.platform];
  if (!defaults) return post;
  const extra = { ...(post.extra ?? {}) };
  let changed = false;
  for (const [key, value] of Object.entries(defaults)) {
    if (value == null || value === '') continue;
    if (extra[key] == null || extra[key] === '') { extra[key] = value; changed = true; }
  }
  if (!changed) return post;
  return { ...post, extra, extra_json: JSON.stringify(extra) };
}

/** Validate a single normalized post against the contract + its provider. */
export function validatePost(post, { registry, now = new Date(), mediaExists = null } = {}) {
  const issues = [...(post._issues ?? [])];
  const id = post.post_id;

  if (!id) {
    issues.push(issue(post._row, id, 'post_id', 'required', 'post_id مطلوب.'));
  } else if (!POST_ID_PATTERN.test(id)) {
    issues.push(issue(post._row, id, 'post_id', 'invalid', 'post_id يقبل حروفًا وأرقامًا و . _ : - فقط (حتى 64 حرفًا).'));
  }

  if (!post.platform) {
    issues.push(issue(post._row, id, 'platform', 'required', 'platform مطلوب.'));
  } else if (registry && !registry.has(post.platform)) {
    issues.push(issue(post._row, id, 'platform', 'unknown_platform', `منصة غير معروفة: "${post.platform}". المتاح: ${registry.ids().join(', ')}.`));
  }

  const parsed = parseIsoWithOffset(post.scheduled_at_iso);
  if (!post.scheduled_at_iso) {
    issues.push(issue(post._row, id, 'scheduled_at_iso', 'required', 'scheduled_at_iso مطلوب.'));
  } else if (!parsed) {
    issues.push(issue(post._row, id, 'scheduled_at_iso', 'invalid_iso', 'التاريخ يجب أن يكون ISO-8601 مع Offset أو Z، مثل 2026-12-20T18:30:00+02:00.'));
  } else if (!TERMINAL_STATUSES.has(post.status) && parsed.date.getTime() <= new Date(now).getTime()) {
    issues.push(issue(post._row, id, 'scheduled_at_iso', 'not_future', 'الموعد في الماضي؛ المنشورات غير المنتهية يجب أن تكون في المستقبل.'));
  }

  if (!STATUSES.includes(post.status)) {
    issues.push(issue(post._row, id, 'status', 'invalid_status', `status يجب أن يكون أحد: ${STATUSES.join(', ')}.`));
  }

  if (post.media_ref && typeof mediaExists === 'function' && !mediaExists(post.media_ref)) {
    issues.push(issue(post._row, id, 'media_ref', 'media_missing', `ملف الوسائط غير موجود: ${post.media_ref}.`, 'warning'));
  }

  const provider = registry?.get(post.platform);
  if (provider) {
    let providerIssues = [];
    try {
      providerIssues = provider.validate(post, { now, mediaExists }) ?? [];
    } catch (error) {
      providerIssues = [issue(post._row, id, 'platform', 'provider_error', `خطأ داخل مزود ${post.platform}: ${error.message}`)];
    }
    for (const pi of providerIssues) {
      issues.push(issue(post._row, id, pi.field, pi.code, pi.message, pi.level === 'warning' ? 'warning' : 'error'));
    }
  }

  return issues;
}

/**
 * Validate a whole CSV document (text or already-parsed rows).
 * @returns {{ok:boolean, posts:object[], issues:object[], errors:object[], warnings:object[], header:string[], missingColumns:string[], unknownColumns:string[]}}
 */
export function validateCsvDocument(input, { registry, now = new Date(), defaultNotifyBeforeMin = DEFAULT_NOTIFY_BEFORE_MIN, mediaExists = null, platformDefaults = {} } = {}) {
  const rows = typeof input === 'string' ? parseCsv(stripBom(input)) : input;
  const { header, records } = rowsToObjects(rows);
  const issues = [];

  if (header.length === 0) {
    return { ok: false, posts: [], issues: [issue(0, '', 'file', 'empty', 'الملف فارغ أو بدون صف عناوين.')], errors: [issue(0, '', 'file', 'empty', 'الملف فارغ أو بدون صف عناوين.')], warnings: [], header, missingColumns: REQUIRED_COLUMNS, unknownColumns: [], stats: { rows: 0 } };
  }

  const missingColumns = REQUIRED_COLUMNS.filter((c) => !header.includes(c));
  for (const col of missingColumns) {
    issues.push(issue(0, '', col, 'missing_column', `العمود المطلوب "${col}" غير موجود في صف العناوين.`));
  }
  const unknownColumns = header.filter((c) => !COLUMNS.includes(c));
  for (const col of unknownColumns) {
    issues.push(issue(0, '', col, 'unknown_column', `عمود غير معروف "${col}" سيُهمل.`, 'warning'));
  }

  const posts = [];
  const seen = new Map();
  for (const record of records) {
    const post = applyPlatformDefaults(postFromRecord(record, { defaultNotifyBeforeMin }), platformDefaults);
    if (post.post_id) {
      if (seen.has(post.post_id)) {
        issues.push(issue(post._row, post.post_id, 'post_id', 'duplicate_in_file', `post_id مكرر في الملف (أول ظهور في السطر ${seen.get(post.post_id)}).`));
      } else {
        seen.set(post.post_id, post._row);
      }
    }
    issues.push(...validatePost(post, { registry, now, mediaExists }));
    posts.push(post);
  }

  if (posts.length === 0) {
    issues.push(issue(0, '', 'file', 'no_rows', 'لا توجد صفوف منشورات في الملف.'));
  }

  const errors = issues.filter((i) => i.level !== 'warning');
  const warnings = issues.filter((i) => i.level === 'warning');
  return {
    ok: errors.length === 0,
    posts,
    issues,
    errors,
    warnings,
    header,
    missingColumns,
    unknownColumns,
    stats: {
      rows: posts.length,
      errors: errors.length,
      warnings: warnings.length,
      byPlatform: posts.reduce((acc, p) => { acc[p.platform] = (acc[p.platform] ?? 0) + 1; return acc; }, {}),
    },
  };
}

/** Normalized post -> CSV row object (exact column order, stable strings). */
export function postToRecord(post) {
  return {
    post_id: post.post_id,
    platform: post.platform,
    scheduled_at_iso: post.scheduled_at_iso,
    notify_before_min: String(post.notify_before_min ?? DEFAULT_NOTIFY_BEFORE_MIN),
    title: post.title ?? '',
    text: post.text ?? '',
    media_ref: post.media_ref ?? '',
    extra_json: isPlainObject(post.extra) ? JSON.stringify(post.extra) : (post.extra_json ?? '{}'),
    status: post.status ?? 'pending',
  };
}

/** Posts -> CSV text (UTF-8 BOM + CRLF by default). */
export function postsToCsv(posts, opts = {}) {
  return objectsToCsv(COLUMNS, posts.map(postToRecord), opts);
}

/** A ready-to-edit blank row, useful for the bulk builder. */
export function emptyRecord(overrides = {}) {
  return {
    post_id: '',
    platform: 'facebook',
    scheduled_at_iso: '',
    notify_before_min: String(DEFAULT_NOTIFY_BEFORE_MIN),
    title: '',
    text: '',
    media_ref: '',
    extra_json: '{}',
    status: 'pending',
    ...overrides,
  };
}
