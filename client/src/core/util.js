/**
 * Small shared helpers. Deliberately dependency-free so the same file runs in
 * Node (server, tests, CLI) and in the browser/Capacitor WebView.
 */

/** ISO-8601 instant WITH an explicit offset or Z. Returns {date, offsetMin, text} or null. */
const ISO_WITH_OFFSET = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/;

export function parseIsoWithOffset(value) {
  if (typeof value !== 'string') return null;
  const m = ISO_WITH_OFFSET.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s = '0', ms = '0', off] = m;
  const nums = [y, mo, d, h, mi, s].map(Number);
  const [Y, MO, D, H, MI, S] = nums;
  if (MO < 1 || MO > 12 || D < 1 || D > 31 || H > 23 || MI > 59 || S > 59) return null;
  let offsetMin = 0;
  if (off !== 'Z') {
    const sign = off[0] === '-' ? -1 : 1;
    const oh = Number(off.slice(1, 3));
    const om = Number(off.slice(4, 6));
    if (oh > 14 || om > 59) return null;
    offsetMin = sign * (oh * 60 + om);
  }
  const utcMs = Date.UTC(Y, MO - 1, D, H, MI, S, Number(ms.padEnd(3, '0')));
  const date = new Date(utcMs - offsetMin * 60000);
  // Reject impossible calendar dates (e.g. 2026-02-31) that Date.UTC rolls over.
  const probe = new Date(utcMs);
  if (probe.getUTCFullYear() !== Y || probe.getUTCMonth() !== MO - 1 || probe.getUTCDate() !== D) return null;
  return { date, offsetMin, text: value.trim() };
}

/** Format an instant as local wall-clock ISO with offset, e.g. 2026-12-20T18:30:00+02:00 */
export function toIsoWithOffset(date) {
  const d = date instanceof Date ? date : new Date(date);
  const pad = (n, w = 2) => String(Math.abs(n)).padStart(w, '0');
  const offMin = -d.getTimezoneOffset();
  const sign = offMin >= 0 ? '+' : '-';
  const abs = Math.abs(offMin);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

export function nowIso(now = new Date()) {
  return new Date(now).toISOString();
}

export function minutesBetween(a, b) {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000);
}

/** Stable, filesystem-safe slug. */
export function slugify(value, fallback = 'item') {
  const s = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return s || fallback;
}

export function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(String(value ?? '').trim(), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Safe JSON object parse for the extra_json column. */
export function parseJsonObject(value) {
  if (value == null || String(value).trim() === '') return { ok: true, value: {} };
  try {
    const parsed = JSON.parse(value);
    if (!isPlainObject(parsed)) return { ok: false, error: 'extra_json must be a JSON object' };
    return { ok: true, value: parsed };
  } catch (err) {
    return { ok: false, error: `extra_json is not valid JSON: ${err.message}` };
  }
}

/** Truncate for log/table display without splitting surrogate pairs. */
export function ellipsize(text, max = 80) {
  const s = String(text ?? '');
  const chars = Array.from(s);
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join('')}…`;
}

/** Deterministic 31-bit numeric id derived from a string (Capacitor notification ids). */
export function numericId(value) {
  let hash = 2166136261;
  for (const ch of String(value)) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 1) % 2147483647;
}
