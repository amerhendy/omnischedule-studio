#!/usr/bin/env node
/**
 * Validate a posts.csv file without touching any state.
 *   node scripts/validate-csv.js sample/posts.sample.csv
 *   node scripts/validate-csv.js posts.csv --json
 * Exit code 0 = valid, 1 = errors, 2 = usage error.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { registry } from '../client/src/core/providers/index.js';
import { validateCsvDocument } from '../client/src/core/schema.js';

const args = process.argv.slice(2);
const json = args.includes('--json');
const file = args.find((a) => !a.startsWith('-'));

if (!file) {
  console.error('الاستخدام: node scripts/validate-csv.js <posts.csv> [--json]');
  process.exit(2);
}

let text;
try {
  text = readFileSync(resolve(file), 'utf8');
} catch (error) {
  console.error(`تعذر قراءة الملف: ${error.message}`);
  process.exit(2);
}

const result = validateCsvDocument(text, { registry, now: new Date() });

if (json) {
  console.log(JSON.stringify({ ok: result.ok, stats: result.stats, errors: result.errors, warnings: result.warnings, posts: result.posts.map((p) => ({ post_id: p.post_id, platform: p.platform, scheduled_at_iso: p.scheduled_at_iso, status: p.status })) }, null, 2));
} else {
  console.log(`الملف: ${file}`);
  console.log(`الصفوف: ${result.stats.rows}  ·  الأخطاء: ${result.errors.length}  ·  التحذيرات: ${result.warnings.length}`);
  for (const issue of result.issues) {
    const tag = issue.level === 'warning' ? 'تحذير' : 'خطأ  ';
    console.log(`  [${tag}] سطر ${issue.row ?? '-'} · ${issue.post_id || '-'} · ${issue.field}: ${issue.message}`);
  }
  console.log(result.ok ? 'النتيجة: الملف سليم ✔' : 'النتيجة: يوجد أخطاء ✘');
}

process.exit(result.ok ? 0 : 1);
