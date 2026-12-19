#!/usr/bin/env node
/** Writes sample/posts.sample.csv with one row per platform, dated a few hours from now. */
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { postsToCsv } from '../client/src/core/schema.js';
import { toIsoWithOffset } from '../client/src/core/util.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(ROOT, 'sample/posts.sample.csv');
mkdirSync(dirname(out), { recursive: true });

const base = Date.now() + 2 * 3600 * 1000;
const at = (hours) => toIsoWithOffset(new Date(base + hours * 3600 * 1000));

const rows = [
  {
    post_id: 'sample-fb-001',
    platform: 'facebook',
    scheduled_at_iso: at(0),
    notify_before_min: 5,
    title: 'منشور فيسبوك تجريبي',
    text: 'نبدأ الأسبوع بمنشور تعريفي عن خدماتنا. شاركنا رأيك في التعليقات.',
    media_ref: 'sample.png',
    extra_json: { page_id: '1029384756', link: 'https://example.com' },
    status: 'pending',
  },
  {
    post_id: 'sample-wa-001',
    platform: 'whatsapp',
    scheduled_at_iso: at(1),
    notify_before_min: 10,
    title: '',
    text: 'تذكير: اجتماع الفريق غدًا الساعة العاشرة صباحًا.',
    media_ref: '',
    extra_json: { phone: '201234567890' },
    status: 'pending',
  },
  {
    post_id: 'sample-x-001',
    platform: 'x',
    scheduled_at_iso: at(2),
    notify_before_min: 5,
    title: '',
    text: 'إطلاق جديد قريبًا… تابعنا.',
    media_ref: '',
    extra_json: { url: 'https://example.com' },
    status: 'pending',
  },
  {
    post_id: 'sample-li-001',
    platform: 'linkedin',
    scheduled_at_iso: at(3),
    notify_before_min: 15,
    title: '',
    text: 'نبحث عن مهندس برمجيات أول للانضمام إلى فريقنا. التفاصيل في الرابط.',
    media_ref: '',
    extra_json: { author_urn: 'urn:li:person:demo123', visibility: 'PUBLIC' },
    status: 'pending',
  },
  {
    post_id: 'sample-blog-001',
    platform: 'blogger',
    scheduled_at_iso: at(5),
    notify_before_min: 30,
    title: 'كيف تنظم منشوراتك عبر عدة منصات؟',
    text: '<p>في هذا المقال نشرح طريقة عملية لجدولة المنشورات عبر ملف CSV موحّد…</p>',
    media_ref: '',
    extra_json: {
      blog_id: '1234567890123456789',
      labels: ['إنتاجية', 'أدوات'],
      is_draft: true,
      seo_title: 'جدولة المنشورات عبر CSV: دليل عملي',
      meta_description: 'طريقة عملية لتنظيم منشوراتك على فيسبوك وإكس ولينكدإن وبلوجر عبر ملف CSV واحد مع إشعارات قبل النشر.',
      permalink: 'schedule-posts-with-csv',
      keywords_primary: ['جدولة المنشورات', 'CSV'],
      keywords_secondary: ['بلوجر', 'أتمتة'],
      internal_links: ['مقال سابق|https://example.blogspot.com/2026/11/old-post.html'],
    },
    status: 'pending',
  },
  {
    post_id: 'sample-pin-001',
    platform: 'pinterest',
    scheduled_at_iso: at(6),
    notify_before_min: 5,
    title: 'أفكار تنظيم المكتب',
    text: 'مجموعة أفكار سريعة لتنظيم مساحة العمل.',
    media_ref: 'sample.png',
    extra_json: { board_id: '987654321012', link: 'https://example.com', media_url: 'https://example.com/sample.png' },
    status: 'pending',
  },
];

writeFileSync(out, postsToCsv(rows.map((r) => ({ ...r, extra_json: JSON.stringify(r.extra_json) }))), 'utf8');
console.log(`كُتب ${out} (${rows.length} صفوف)`);
