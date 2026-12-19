#!/usr/bin/env node
/**
 * UI test: the Bulk Builder must render a named input for every field a provider
 * declares, and those inputs must produce the right extra_json on the row.
 *
 * Runs against a real Chromium via puppeteer-core (not a project dependency):
 *   npm i -D puppeteer-core          # or: NODE_PATH=/path/to/node_modules
 *   npm run test:ui
 *
 * Without puppeteer-core (or Chrome) it prints a skip notice and exits 0.
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from '../helpers/free-port.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);

let puppeteer;
try {
  puppeteer = require('puppeteer-core');
} catch {
  console.log('⏭  skipped: puppeteer-core غير مثبت. شغّل: npm i -D puppeteer-core ثم npm run test:ui');
  process.exit(0);
}

const CHROME = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => existsSync(p));
if (!CHROME) {
  console.log('⏭  skipped: لم أجد Chrome. عيّن CHROME_PATH.');
  process.exit(0);
}

const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const failures = [];
const check = (ok, label, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

const dataDir = mkdtempSync(resolve(tmpdir(), 'omni-ui-'));
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', OMNI_STATE_DRIVER: 'json', OMNI_DATA_DIR: dataDir, NOTIFY_TICK_SECONDS: '3600' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let stderr = '';
child.stderr.on('data', (c) => { stderr += c.toString(); });

async function waitForServer() {
  for (let i = 0; i < 100; i += 1) {
    try { const res = await fetch(`${BASE}/api/health`); if (res.ok) return; } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`server did not start\n${stderr}`);
}

const cleanup = () => { child.kill('SIGTERM'); rmSync(dataDir, { recursive: true, force: true }); };

try {
  await waitForServer();

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1100 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(`${BASE}/#builder`, { waitUntil: 'networkidle2' });
  await page.waitForSelector('#bPlatform option');
  await page.select('#bPlatform', 'blogger');
  await page.waitForSelector('#bFields [data-extra-key="seo_title"]');

  const shape = await page.evaluate(() => ({
    seoTitleTag: document.querySelector('[data-extra-key="seo_title"]')?.tagName,
    metaTag: document.querySelector('[data-extra-key="meta_description"]')?.tagName,
    permalinkTag: document.querySelector('[data-extra-key="permalink"]')?.tagName,
    draftTag: document.querySelector('[data-extra-key="is_draft"]')?.type,
    draftChecked: document.querySelector('[data-extra-key="is_draft"]')?.checked,
    linksList: !!document.querySelector('.field-list[data-list-key="internal_links"]'),
    linksAdd: !!document.querySelector('.field-list[data-list-key="internal_links"] [data-add]'),
    labelsList: !!document.querySelector('.field-list[data-list-key="labels"]'),
    keywordsList: !!document.querySelector('.field-list[data-list-key="keywords_primary"]'),
    modeTag: document.querySelector('[data-extra-key="mode"]')?.tagName,
    rawEmpty: document.querySelector('#bExtra').value.trim() === '',
  }));
  check(shape.seoTitleTag === 'INPUT', 'seo_title is a text input', shape.seoTitleTag);
  check(shape.metaTag === 'TEXTAREA', 'meta_description is a textarea', shape.metaTag);
  check(shape.permalinkTag === 'INPUT', 'permalink is a text input', shape.permalinkTag);
  check(shape.draftTag === 'checkbox' && shape.draftChecked === true, 'is_draft is a checked checkbox by default');
  check(shape.linksList && shape.linksAdd, 'internal_links is a repeating list with an add button');
  check(shape.labelsList && shape.keywordsList, 'labels and keywords are repeating lists');
  check(shape.modeTag === 'SELECT', 'mode is a select', shape.modeTag);
  check(shape.rawEmpty, 'raw extra_json is not required (empty by default)');

  const type = async (selector, value) => { await page.click(selector); await page.type(selector, value); };
  await type('[data-extra-key="blog_id"]', '5263910527301506778');
  await type('[data-extra-key="seo_title"]', 'جدولة المنشورات عبر CSV');
  await type('[data-extra-key="meta_description"]', 'دليل عملي لجدولة المنشورات عبر ملف CSV واحد.');
  await type('[data-extra-key="permalink"]', 'schedule-posts-with-csv');

  const addRow = async (listKey) => page.click(`.field-list[data-list-key="${listKey}"] [data-add]`);
  await addRow('labels');
  await type('.field-list[data-list-key="labels"] .list-row:last-child [data-list-value]', 'تقنية');
  await addRow('labels');
  await type('.field-list[data-list-key="labels"] .list-row:last-child [data-list-value]', 'جدولة');
  await addRow('keywords_primary');
  await type('.field-list[data-list-key="keywords_primary"] .list-row:last-child [data-list-value]', 'جدولة المنشورات');
  await addRow('internal_links');
  await type('.field-list[data-list-key="internal_links"] .list-row:last-child [data-list-text]', 'مقال سابق');
  await type('.field-list[data-list-key="internal_links"] .list-row:last-child [data-list-url]', 'https://blog.example.com/a.html');

  await type('#bTitle', 'كيف تنظم منشوراتك عبر عدة منصات؟');
  await type('#bText', 'نص المقال التجريبي بالعربية.');
  const tomorrow = new Date(Date.now() + 86400000);
  const iso = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
  await page.$eval('#bStartDate', (el, v) => { el.value = v; }, iso);
  await page.$eval('#bTimes', (el) => { el.value = '20:15'; });

  await page.screenshot({ path: '/tmp/ui-builder-blogger.png', fullPage: false });
  await page.click('#bPreview');
  await new Promise((r) => setTimeout(r, 600));
  const previewCount = await page.$$eval('#bPreviewList .preview-item', (els) => els.length);
  const addEnabled = await page.$eval('#bAdd', (b) => !b.disabled);
  check(previewCount === 1 && addEnabled, 'preview built from the filled fields', `items=${previewCount}`);

  await page.click('#bAdd');
  await new Promise((r) => setTimeout(r, 1200));

  const posts = await (await fetch(`${BASE}/api/posts?platform=blogger`)).json();
  const post = posts.posts?.[0];
  check(!!post, 'the row was stored');
  const extra = post?.extra ?? {};
  check(extra.blog_id === '5263910527301506778', 'blog_id stored', JSON.stringify(extra.blog_id));
  check(extra.seo_title === 'جدولة المنشورات عبر CSV', 'seo_title stored', extra.seo_title);
  check(extra.meta_description === 'دليل عملي لجدولة المنشورات عبر ملف CSV واحد.', 'meta_description stored');
  check(extra.permalink === 'schedule-posts-with-csv', 'permalink stored', extra.permalink);
  check(JSON.stringify(extra.labels) === JSON.stringify(['تقنية', 'جدولة']), 'labels stored as an array', JSON.stringify(extra.labels));
  check(JSON.stringify(extra.keywords_primary) === JSON.stringify(['جدولة المنشورات']), 'keywords stored as an array');
  check(JSON.stringify(extra.internal_links) === JSON.stringify(['مقال سابق|https://blog.example.com/a.html']), 'internal link stored as text|url', JSON.stringify(extra.internal_links));
  check(extra.is_draft === true, 'is_draft stayed true (draft by default)');
  check(extra.mode === 'api', 'mode stored from the select', extra.mode);

  await page.select('#bPlatform', 'facebook');
  await new Promise((r) => setTimeout(r, 300));
  const fbShape = await page.evaluate(() => ({
    pageId: !!document.querySelector('[data-extra-key="page_id"]'),
    mediaUrl: !!document.querySelector('[data-extra-key="media_url"]'),
    seo: !!document.querySelector('[data-extra-key="seo_title"]'),
  }));
  check(fbShape.pageId && fbShape.mediaUrl && !fbShape.seo, 'Facebook shows its own fields and none of Blogger\'s');

  // A row that asks for a picture which does not exist must be refused before it is added.
  await page.select('#bPlatform', 'linkedin');
  await new Promise((r) => setTimeout(r, 300));
  await type('#bText', 'منشور بصورة مفقودة.');
  await page.click('#bMedia');
  await page.type('#bMedia', 'ghost-picture.png');
  await page.click('#bPreview');
  await new Promise((r) => setTimeout(r, 900));
  const missing = await page.evaluate(() => ({
    errorShown: !document.querySelector('#bMediaError').hidden,
    errorText: document.querySelector('#bMediaError').textContent,
    addDisabled: document.querySelector('#bAdd').disabled,
    previewItems: document.querySelectorAll('#bPreviewList .preview-item').length,
    previewText: document.querySelector('#bPreviewList').textContent,
  }));
  check(missing.errorShown && missing.errorText.includes('ghost-picture.png'), 'missing picture shows an inline error naming the file', missing.errorText.slice(0, 160));
  check(missing.addDisabled, 'the add button is disabled while a picture is missing');
  check(missing.previewItems === 1 && missing.previewText.includes('ghost-picture.png'), 'the blocked row is shown with its error instead of being offered for adding', missing.previewText.slice(0, 120));
  const storedMissing = await (await fetch(`${BASE}/api/posts?platform=linkedin`)).json();
  check((storedMissing.posts ?? []).length === 0, 'the blocked row was never stored');

  // The same row with a picture that exists goes through.
  await page.$eval('#bMedia', (el) => { el.value = ''; });
  await page.click('#bMedia');
  await page.type('#bMedia', 'sample.png');
  await page.click('#bPreview');
  await new Promise((r) => setTimeout(r, 900));
  const fixed = await page.evaluate(() => ({
    errorShown: !document.querySelector('#bMediaError').hidden,
    addDisabled: document.querySelector('#bAdd').disabled,
    previewItems: document.querySelectorAll('#bPreviewList .preview-item').length,
  }));
  check(!fixed.errorShown && !fixed.addDisabled && fixed.previewItems === 1, 'a picture that exists lets the row through', JSON.stringify(fixed));

  await page.screenshot({ path: '/tmp/ui-builder-media-block.png', fullPage: false });

  // Facebook accepts a local file now (it uploads the bytes), so no error appears.
  await page.select('#bPlatform', 'facebook');
  await new Promise((r) => setTimeout(r, 300));
  await page.click('#bText'); await page.type('#bText', 'منشور فيسبوك بصورة محلية.');
  await page.$eval('#bMedia', (el) => { el.value = ''; });
  await page.click('#bMedia');
  await page.type('#bMedia', 'sample.png');
  await page.click('#bPreview');
  await new Promise((r) => setTimeout(r, 900));
  const fbMedia = await page.evaluate(() => ({
    errorShown: !document.querySelector('#bMediaError').hidden,
    errorText: document.querySelector('#bMediaError').textContent,
    previewText: document.querySelector('#bPreviewList').textContent,
    previewItems: document.querySelectorAll('#bPreviewList .preview-item').length,
  }));
  check(!fbMedia.errorShown && fbMedia.previewItems === 1 && !fbMedia.previewText.includes('لم أضف الصف'),
    'Facebook accepts a local picture file (no media error)', fbMedia.errorText);

  // The import screen reports rows whose picture is missing instead of accepting them.
  await page.goto(`${BASE}/#io`, { waitUntil: 'networkidle2' });
  const badCsv = 'post_id,platform,scheduled_at_iso,notify_before_min,title,text,media_ref,extra_json,status\n'
    + 'imp-good,linkedin,2026-12-30T10:00:00+02:00,5,عنوان,نص سليم,sample.png,"{""author_urn"":""urn:li:person:abc""}",pending\n'
    + 'imp-bad,linkedin,2026-12-30T11:00:00+02:00,5,عنوان,نص بلا صورة,not-here.png,"{""author_urn"":""urn:li:person:abc""}",pending\n';
  await page.$eval('#ioText', (el, v) => { el.value = v; }, badCsv);
  await page.click('#ioImport');
  await new Promise((r) => setTimeout(r, 1200));
  const report = await page.evaluate(() => document.querySelector('#ioReport').textContent);
  check(report.includes('imp-bad') && report.includes('not-here.png'), 'the import report names the rejected row and its file', report.slice(0, 200));
  const imported = await (await fetch(`${BASE}/api/posts?platform=linkedin`)).json();
  const ids = (imported.posts ?? []).map((p) => p.post_id);
  check(ids.includes('imp-good') && !ids.includes('imp-bad'), 'only the good row was imported', JSON.stringify(ids));

  check(errors.length === 0, 'no console errors', errors.join(' | '));
  await page.screenshot({ path: '/tmp/ui-builder-fields.png', fullPage: false });
  await browser.close();
} catch (error) {
  console.error(`✗ ${error.message}`);
  failures.push(error.message);
} finally {
  cleanup();
}

if (failures.length) {
  console.error(`\n${failures.length} فشل`);
  process.exit(1);
}
console.log('\nكل فحوصات الواجهة ناجحة');
