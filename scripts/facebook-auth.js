#!/usr/bin/env node
/**
 * One-time Facebook Page token setup.
 *
 *   npm run auth:facebook                    # paste a short-lived user token
 *   npm run auth:facebook -- --token EAAB…   # pass it directly
 *   npm run auth:facebook -- --debug         # what is this token? (type, scopes, expiry)
 *
 * Why: the Graph API Explorer gives a user token that dies in an hour or two, and
 * a Page token taken from it dies too. This exchanges the token for a long-lived
 * user token (~60 days), lists the Pages you manage with their Page tokens, and
 * writes .env.facebook. A Page token obtained this way does not expire on its own.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { loadEnv, env, ROOT } from '../server/env.js';
import {
  exchangeForLongLivedUserToken, listPages, debugToken, REQUIRED_SCOPES,
} from '../server/facebook-auth.js';

loadEnv();

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i === -1 ? null : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true);
};
const DEBUG = argv.includes('--debug');
const TOKEN_FLAG = typeof flag('--token') === 'string' ? flag('--token') : '';
const PAGE_FLAG = typeof flag('--page') === 'string' ? flag('--page') : '';
const ASSUME_YES = argv.includes('--yes') || argv.includes('-y');

const rl = createInterface({ input: stdin, output: stdout });
const interactive = stdin.isTTY && !ASSUME_YES;

async function ask(question) {
  if (!interactive) {
    console.error(`المتغير ${question} مطلوب. أضفه إلى .env أو مرّره كمتغير بيئة.`);
    process.exit(2);
  }
  const answer = (await rl.question(`${question}: `)).trim();
  if (!answer) { console.error('قيمة مطلوبة.'); process.exit(2); }
  return answer;
}

const appId = env('FACEBOOK_APP_ID', '') || await ask('FACEBOOK_APP_ID');
const appSecret = env('FACEBOOK_APP_SECRET', '') || await ask('FACEBOOK_APP_SECRET');
const apiBase = env('META_API_BASE', '') || null;

const token = TOKEN_FLAG || env('META_PAGE_TOKEN', '') || env('META_USER_TOKEN', '') || await ask('التوكن قصير العمر (من Graph API Explorer)');

if (DEBUG) {
  const info = await debugToken({ token, appId, appSecret, apiBase });
  if (!info.ok) { console.error(`\n${info.error}`); rl.close(); process.exit(1); }
  console.log('');
  console.log('نتيجة فحص التوكن (/debug_token):');
  console.log(`  النوع: ${info.type}`);
  console.log(`  صالح: ${info.is_valid ? 'نعم' : 'لا'}`);
  console.log(`  التطبيق: ${info.app_id ?? '—'}`);
  console.log(`  النطاقات: ${info.scopes.length ? info.scopes.join(', ') : '—'}`);
  if (info.missing_scopes.length) console.log(`  ناقص للنشر: ${info.missing_scopes.join(', ')}`);
  console.log(`  الانتهاء: ${info.no_expiry ? 'لا ينتهي' : info.expires_at}`);
  console.log(`  أُنشئ: ${info.issued_at ?? '—'} · انتهاء صلاحية الوصول للبيانات: ${info.data_access_expires_at ?? '—'}`);
  if (info.type === 'USER') {
    console.log('');
    console.log('هذا توكن مستخدم: بدّل التوكن إلى توكن صفحة دائم بـ: npm run auth:facebook -- --token <التوكن>');
  }
  console.log('');
  rl.close();
  process.exit(0);
}

console.log('');
console.log('1) جارٍ تبادل التوكن القصير بتوكن مستخدم طويل العمر (~60 يومًا)…');
const exchange = await exchangeForLongLivedUserToken({ token, appId, appSecret, apiBase });
if (!exchange.ok) {
  console.error(`\n${exchange.error}`);
  console.error('تأكد أن التوكن لم ينته بعد، وأن FACEBOOK_APP_ID/SECRET صحيحان.');
  rl.close();
  process.exit(1);
}
console.log(`   ✅ توكن مستخدم طويل العمر، ينتهي: ${exchange.expires_at}`);

console.log('2) جارٍ قراءة صفحاتك…');
const pages = await listPages({ userToken: exchange.token, apiBase });
if (!pages.ok) {
  console.error(`\n${pages.error}`);
  console.error('تحقق من نطاق pages_show_list.');
  rl.close();
  process.exit(1);
}
if (!pages.pages.length) {
  console.error('\nلم أجد أي صفحة يديرها هذا الحساب. تأكد أنك مدير صفحة، وأن pages_show_list ممنوح.');
  rl.close();
  process.exit(1);
}

console.log('');
pages.pages.forEach((page, index) => {
  console.log(`  ${index + 1}) ${page.name} — id: ${page.id}${page.tasks.length ? ` — ${page.tasks.join(', ')}` : ''}`);
});
console.log('');

let chosen = null;
if (PAGE_FLAG) {
  chosen = /^\d+$/.test(PAGE_FLAG) && Number(PAGE_FLAG) <= pages.pages.length
    ? pages.pages[Number(PAGE_FLAG) - 1]
    : pages.pages.find((page) => page.id === PAGE_FLAG);
  if (!chosen) { console.error(`لم أجد الصفحة «${PAGE_FLAG}».`); rl.close(); process.exit(1); }
} else if (pages.pages.length === 1) {
  chosen = pages.pages[0];
} else if (interactive) {
  const answer = (await rl.question(`اختر رقم الصفحة [1]: `)).trim() || '1';
  chosen = pages.pages[Number(answer) - 1];
  if (!chosen) { console.error('رقم غير صالح.'); rl.close(); process.exit(1); }
} else {
  chosen = pages.pages[0];
  console.log(`(بلا اختيار: استخدمت الأولى — ${chosen.name}. استخدم --page لتغييرها.)`);
}

console.log('');
console.log('3) جارٍ فحص صلاحية توكن الصفحة…');
const pageInfo = await debugToken({ token: chosen.access_token, appId, appSecret, apiBase });
let expiryLine = '# تعذر فحص انتهاء توكن الصفحة (راجع --debug)';
let expiresAt = '';
let noExpiry = false;
if (pageInfo.ok) {
  if (pageInfo.no_expiry) {
    noExpiry = true;
    expiryLine = '# توكن الصفحة لا ينتهي (expires_at=0) — يبقى صالحًا حتى تغيير كلمة السر أو إلغاء الوصول';
  } else {
    expiresAt = pageInfo.expires_at;
    expiryLine = `META_PAGE_TOKEN_EXPIRES_AT=${expiresAt}`;
  }
  if (pageInfo.missing_scopes.length) {
    console.log(`   ⚠️ نطاقات ناقصة على توكن الصفحة: ${pageInfo.missing_scopes.join(', ')} — النشر قد يفشل بـ403.`);
  }
}

const lines = [
  `FACEBOOK_APP_ID=${appId}`,
  `FACEBOOK_APP_SECRET=${appSecret}`,
  `META_USER_TOKEN=${exchange.token}`,
  `META_TOKEN_EXPIRES_AT=${exchange.expires_at}`,
  `META_PAGE_ID=${chosen.id}`,
  `META_PAGE_TOKEN=${chosen.access_token}`,
  expiryLine,
];
const block = lines.join('\n');
const file = resolve(ROOT, '.env.facebook');
writeFileSync(file, `${block}\n`, { mode: 0o600 });

console.log('');
console.log('✅ تم. الأسطر التالية تُضاف إلى .env (ونُسخت أيضًا إلى .env.facebook):');
console.log('');
console.log('────────────────────────────────────────────');
console.log(block);
console.log('────────────────────────────────────────────');
console.log('');
console.log(`الصفحة: ${chosen.name} (${chosen.id})`);
console.log(`توكن المستخدم ينتهي: ${exchange.expires_at} (~60 يومًا).`);
console.log(noExpiry ? 'توكن الصفحة لا ينتهي — لا حاجة لإعادة التفويض دوريًا.' : `توكن الصفحة ينتهي: ${expiresAt || 'غير معروف'}.`);
console.log('');
console.log('الخطوة التالية:');
console.log('  cat .env.facebook >> .env');
console.log('  npm start');
console.log(`النطاقات المطلوبة: ${REQUIRED_SCOPES.join(', ')}`);
console.log('لا تشارك هذا الناتج: فيه أسرار حسابك.');
rl.close();
