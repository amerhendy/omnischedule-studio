#!/usr/bin/env node
/**
 * Copy-ready SEO blocks for Blogger posts.
 *
 *   npm run seo-block -- sample/posts.sample.csv
 *   npm run seo-block -- posts.csv --out seo.md
 *   npm run seo-block -- posts.csv --json
 *
 * The Blogger API takes only title, content, labels and isDraft. The SEO title,
 * meta description, permalink and keywords have no API field (url is read-only),
 * so this export gives you the exact strings to paste into Blogger's UI.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { registry } from '../client/src/core/providers/index.js';
import { validateCsvDocument } from '../client/src/core/schema.js';
import { bloggerSeoBlock, seoBlockMarkdown } from '../client/src/core/seo.js';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback = null) => {
  const idx = args.indexOf(`--${name}`);
  return idx === -1 ? fallback : args[idx + 1];
};

const file = args.find((a) => !a.startsWith('-') && args[args.indexOf(a) - 1] !== '--out');
if (!file) {
  console.error('الاستخدام: node scripts/seo-block.js <posts.csv> [--out seo.md] [--json] [--force]');
  process.exit(2);
}

const text = readFileSync(resolve(file), 'utf8');
const result = validateCsvDocument(text, { registry, now: new Date() });

if (!result.ok && !flag('force')) {
  console.error(`الملف به ${result.errors.length} خطأ؛ أصلحه أولًا أو استخدم --force.`);
  for (const e of result.errors.slice(0, 10)) console.error(`  سطر ${e.row}: ${e.message}`);
  process.exit(1);
}

const bloggerPosts = result.posts.filter((p) => p.platform === 'blogger');
if (!bloggerPosts.length) {
  console.error('لا توجد صفوف بلوجر في الملف.');
  process.exit(1);
}

if (flag('json')) {
  const payload = bloggerPosts.map((post) => bloggerSeoBlock(post));
  const out = `${JSON.stringify({ generated_at: new Date().toISOString(), count: payload.length, blocks: payload }, null, 2)}\n`;
  const target = value('out');
  if (target) { writeFileSync(resolve(target), out, 'utf8'); console.log(`كُتب ${target}`); }
  else console.log(out);
  process.exit(0);
}

const markdown = seoBlockMarkdown(bloggerPosts);
const out = value('out');
if (out) {
  writeFileSync(resolve(out), markdown, 'utf8');
  console.log(`كُتب ${out} (${bloggerPosts.length} منشورًا)`);
} else {
  console.log(markdown);
}
