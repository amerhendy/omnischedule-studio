#!/usr/bin/env node
/**
 * List the Pinterest boards of the authorized account, with their ids, so
 * board_id is copied instead of guessed.
 *
 *   npm run pinterest:boards
 *   npm run pinterest:boards -- --json
 *
 * Uses the same token resolution as publishing: refresh token first (cached),
 * otherwise a static PINTEREST_ACCESS_TOKEN.
 */
import { loadEnv } from '../server/env.js';
import { getPinterestAccessToken } from '../server/pinterest-auth.js';

loadEnv();

const API_BASE = (process.env.PINTEREST_API_BASE || 'https://api.pinterest.com/v5').replace(/\/$/, '');
const asJson = process.argv.includes('--json');

let token;
try {
  ({ token } = await getPinterestAccessToken({}));
} catch (error) {
  console.error(error.message);
  process.exit(2);
}

const boards = [];
let bookmark = null;
for (let page = 0; page < 10; page += 1) {
  const url = new URL(`${API_BASE}/boards`);
  url.searchParams.set('page_size', '100');
  if (bookmark) url.searchParams.set('bookmark', bookmark);

  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* raw */ }

  if (!res.ok) {
    const reason = data?.message || data?.error_description || data?.error || text.slice(0, 300);
    console.error(`فشل جلب اللوحات (HTTP ${res.status}): ${reason}`);
    if (res.status === 403) {
      console.error('403: قد يكون PINNER_DATA_ACCESS_DENIED — التطبيقات المسجلة من 2026-09-14 قد تحتاج حساب Business.');
      console.error('راجع أيضاً نطاق boards:read في تطبيق Pinterest.');
    }
    if (res.status === 401) console.error('401: التوكن غير صالح — أعد: npm run auth:pinterest');
    process.exit(1);
  }

  boards.push(...(data?.items ?? []));
  bookmark = data?.bookmark ?? null;
  if (!bookmark) break;
}

if (asJson) {
  console.log(JSON.stringify({ count: boards.length, boards: boards.map((b) => ({ id: b.id, name: b.name, privacy: b.privacy, pin_count: b.pin_count })) }, null, 2));
  process.exit(0);
}

if (!boards.length) {
  console.log('لا توجد لوحات في هذا الحساب. أنشئ لوحة في Pinterest أولًا.');
  process.exit(0);
}

console.log(`اللوحات (${boards.length}):`);
console.log('');
for (const board of boards) {
  const privacy = board.privacy ? ` · ${board.privacy}` : '';
  const pins = board.pin_count != null ? ` · ${board.pin_count} بن` : '';
  console.log(`  • ${board.id}  —  ${board.name}${privacy}${pins}`);
  console.log(`      PINTEREST_BOARD_ID=${board.id}`);
}
console.log('');
console.log('انسخ معرّف اللوحة إلى .env (أو في extra_json.board_id للصف)، ثم أعد تشغيل السيرفر.');
