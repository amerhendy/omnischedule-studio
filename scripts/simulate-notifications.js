#!/usr/bin/env node
/**
 * Notification simulator (CLI).
 * Loads a CSV into memory, then advances a virtual clock minute by minute and
 * prints exactly the notifications the desktop/mobile app would fire.
 *
 *   node scripts/simulate-notifications.js sample/posts.sample.csv
 *   node scripts/simulate-notifications.js posts.csv --from 2026-12-20T17:00:00+02:00 --minutes 180 --step 1
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { registry } from '../client/src/core/providers/index.js';
import { validateCsvDocument } from '../client/src/core/schema.js';
import { MemoryStore } from '../client/src/core/store-memory.js';

function arg(name, fallback = null) {
  const idx = process.argv.indexOf(`--${name}`);
  return idx === -1 ? fallback : process.argv[idx + 1];
}

const file = process.argv.slice(2).find((a) => !a.startsWith('-') && !String(process.argv[process.argv.indexOf(a) - 1] ?? '').startsWith('--'));
const from = new Date(arg('from', new Date().toISOString()));
const minutes = Number(arg('minutes', 24 * 60));
const step = Math.max(1, Number(arg('step', 1)));
const grace = Number(arg('grace', 60));

if (!file) {
  console.error('الاستخدام: node scripts/simulate-notifications.js <posts.csv> [--from ISO] [--minutes N] [--step N]');
  process.exit(2);
}

const validation = validateCsvDocument(readFileSync(resolve(file), 'utf8'), { registry, now: from });
if (!validation.ok) {
  console.error(`الملف به ${validation.errors.length} خطأ؛ أصلحه أولًا (شغّل validate-csv.js).`);
  for (const e of validation.errors.slice(0, 10)) console.error(`  سطر ${e.row}: ${e.message}`);
  process.exit(1);
}

const store = new MemoryStore({ registry });
await store.importPosts(validation.posts, { now: from, source: 'simulator' });

console.log(`محاكاة ${validation.posts.length} منشورًا من ${from.toISOString()} لمدة ${minutes} دقيقة (خطوة ${step})`);
let fired = 0;
for (let t = 0; t <= minutes; t += step) {
  const now = new Date(from.getTime() + t * 60000);
  const result = await store.tick({ now, graceMinutes: grace });
  for (const item of result.notifications) {
    fired += 1;
    const rel = item.minutes_until_scheduled >= 0 ? `بعد ${item.minutes_until_scheduled} دقيقة` : `متأخر ${Math.abs(item.minutes_until_scheduled)} دقيقة`;
    console.log(`[${now.toISOString()}] 🔔 ${item.post_id} (${item.platform}) — ${rel} — الموعد ${item.scheduled_at_iso}`);
  }
  for (const item of result.revived) console.log(`[${now.toISOString()}] ↻ ${item.post_id} انتهى التأجيل وعاد للانتظار`);
}
console.log(`انتهت المحاكاة: ${fired} إشعارًا.`);
const stats = await store.stats();
console.log('الحالات:', JSON.stringify({ pending: stats.pending, notified: stats.notified, snoozed: stats.snoozed }));
