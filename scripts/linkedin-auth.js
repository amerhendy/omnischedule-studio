#!/usr/bin/env node
/**
 * One-time LinkedIn authorization for the REST Posts API.
 *
 *   npm run auth:linkedin              # loopback on 127.0.0.1:53684/callback
 *   npm run auth:linkedin -- --manual  # paste-the-code flow
 *
 * Scope: w_member_social (posting as the member) + openid profile (to read the
 * member id and build urn:li:person:…). Member tokens last ~60 days and a
 * refresh token is NOT guaranteed for self-serve products, so this script also
 * stores the expiry and the app warns you before it lapses.
 *
 * Register http://127.0.0.1:53684/callback in the app's Auth settings first,
 * and add the "Share on LinkedIn" product.
 * Output contains secrets: do not share it.
 */
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { loadEnv, env, ROOT } from '../server/env.js';

loadEnv();

const SCOPES = ['w_member_social', 'openid', 'profile'];
const MANUAL = process.argv.includes('--manual');
const PORT = Number(process.env.OAUTH_LOOPBACK_PORT_LINKEDIN ?? 53684);
const REDIRECT = `http://127.0.0.1:${PORT}/callback`;
const TOKEN_ENDPOINT = env('LINKEDIN_TOKEN_ENDPOINT', 'https://www.linkedin.com/oauth/v2/accessToken');
const API_BASE = env('LINKEDIN_API_BASE', 'https://api.linkedin.com').replace(/\/$/, '');
const STATE = randomBytes(12).toString('hex');

const rl = createInterface({ input: stdin, output: stdout });

async function ask(question, fallback = '') {
  if (fallback) return fallback;
  if (!stdin.isTTY) {
    console.error(`المتغير ${question} غير موجود. أضفه إلى .env أو مرّره كمتغير بيئة.`);
    process.exit(2);
  }
  const answer = (await rl.question(`${question}: `)).trim();
  if (!answer) { console.error('قيمة مطلوبة.'); process.exit(2); }
  return answer;
}

const clientId = await ask('LINKEDIN_CLIENT_ID', env('LINKEDIN_CLIENT_ID'));
const clientSecret = await ask('LINKEDIN_CLIENT_SECRET', env('LINKEDIN_CLIENT_SECRET'));

const consentUrl = `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams({
  response_type: 'code',
  client_id: clientId,
  redirect_uri: REDIRECT,
  state: STATE,
  scope: SCOPES.join(' '),
}).toString()}`;

console.log('');
console.log('1) افتح هذا الرابط وسجّل الدخول بحساب لينكدإن الذي سينشر:');
console.log('');
console.log(consentUrl);
console.log('');
if (MANUAL) console.log('2) بعد الموافقة انسخ code من عنوان الصفحة والصقه هنا.');
else console.log(`2) سيُعاد توجيهك إلى ${REDIRECT} تلقائيًا.`);
console.log('');
console.log('   تأكد أن Redirect URI هذا مسجّل في التطبيق، وأن المنتج "Share on LinkedIn" مضاف.');
console.log('');

async function waitForCode() {
  if (MANUAL) {
    const raw = (await rl.question('code (أو الرابط كاملًا): ')).trim();
    if (!raw) throw new Error('لم يتم إدخال code');
    try {
      const url = new URL(raw);
      const code = url.searchParams.get('code');
      if (code) return code;
    } catch { /* not a URL */ }
    return raw;
  }
  return new Promise((resolveCode, rejectCode) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', REDIRECT);
      if (url.pathname !== '/callback') { res.writeHead(404).end('not found'); return; }
      const error = url.searchParams.get('error') ?? url.searchParams.get('error_description');
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="ar" dir="rtl"><body style="font-family:system-ui;padding:40px">
        <h2>${error ? 'تم رفض الوصول' : 'تم التحقق ✔'}</h2>
        <p>${error ? error : 'يمكنك إغلاق هذه الصفحة والعودة إلى الطرفية.'}</p></body></html>`);
      server.close();
      if (error) rejectCode(new Error(`رفض LinkedIn الطلب: ${error}`));
      else if (state && state !== STATE) rejectCode(new Error('state غير مطابق — أعد المحاولة.'));
      else if (!code) rejectCode(new Error('لم يصل code من LinkedIn'));
      else resolveCode(code);
    });
    server.on('error', (error) => rejectCode(new Error(`تعذر تشغيل المستمع المحلي على ${REDIRECT}: ${error.message}\nاستخدم: npm run auth:linkedin -- --manual`)));
    server.listen(PORT, '127.0.0.1', () => console.log(`في انتظار الموافقة على ${REDIRECT} … (5 دقائق كحد أقصى)`));
    setTimeout(() => { server.close(); rejectCode(new Error('انتهت المهلة. أعد المحاولة أو استخدم --manual.')); }, 5 * 60 * 1000).unref();
  });
}

const code = await waitForCode();
console.log('');
console.log('3) جارٍ تبديل code بتوكن…');

const res = await fetch(TOKEN_ENDPOINT, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT,
    client_id: clientId,
    client_secret: clientSecret,
  }).toString(),
});

const text = await res.text();
let tokens = null;
try { tokens = JSON.parse(text); } catch { /* raw */ }

if (!res.ok || !tokens?.access_token) {
  const reason = tokens?.error_description || tokens?.error || text.slice(0, 300);
  console.error(`\nتعذر الحصول على توكن: ${reason}`);
  if (res.status === 401 || tokens?.error === 'invalid_client') console.error('راجع Client ID/Secret.');
  if (tokens?.error === 'invalid_redirect_uri') console.error(`أضف ${REDIRECT} في Authorized redirect URLs داخل التطبيق.`);
  rl.close();
  process.exit(1);
}

const expiresIn = Number(tokens.expires_in) || 5184000;
const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();

// Who am I -> urn:li:person:<sub>
let authorUrn = '';
try {
  const me = await fetch(`${API_BASE}/v2/userinfo`, { headers: { authorization: `Bearer ${tokens.access_token}` } });
  if (me.ok) {
    const profile = await me.json();
    if (profile.sub) authorUrn = `urn:li:person:${profile.sub}`;
  } else {
    console.warn(`تنبيه: تعذر قراءة ملفك (HTTP ${me.status}). ضع LINKEDIN_AUTHOR_URN يدويًا (urn:li:person:…).`);
  }
} catch { /* author is a convenience */ }

const lines = [
  'LINKEDIN_CLIENT_ID=' + clientId,
  'LINKEDIN_CLIENT_SECRET=' + clientSecret,
  'LINKEDIN_ACCESS_TOKEN=' + tokens.access_token,
  'LINKEDIN_TOKEN_EXPIRES_AT=' + expiresAt,
  authorUrn ? 'LINKEDIN_AUTHOR_URN=' + authorUrn : '# LINKEDIN_AUTHOR_URN=urn:li:person:<معرّفك>',
];
if (tokens.refresh_token) {
  lines.push('LINKEDIN_REFRESH_TOKEN=' + tokens.refresh_token);
} else {
  lines.push('# لا يوجد refresh_token (غير مضمون في المنتجات self-serve) — التوكن ينتهي بعد ~60 يومًا وتحتاج إعادة التفويض.');
}

const block = lines.join('\n');
const file = resolve(ROOT, '.env.linkedin');
writeFileSync(file, `${block}\n`, { mode: 0o600 });

console.log('');
console.log('✅ تم. الأسطر التالية تُضاف إلى .env (ونُسخت أيضًا إلى .env.linkedin):');
console.log('');
console.log('────────────────────────────────────────────');
console.log(block);
console.log('────────────────────────────────────────────');
console.log('');
console.log(`التوكن ينتهي: ${expiresAt} (${Math.round(expiresIn / 86400)} يومًا).`);
if (!tokens.refresh_token) console.log('لا يوجد refresh token — الواجهة ستنبهك قبل 7 أيام من الانتهاء لإعادة التفويض.');
console.log('');
console.log('الخطوة التالية:');
console.log('  cat .env.linkedin >> .env');
console.log('  npm start');
console.log('لا تشارك هذا الناتج: فيه أسرار حسابك.');
rl.close();
