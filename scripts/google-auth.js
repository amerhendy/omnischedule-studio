#!/usr/bin/env node
/**
 * One-time Google authorization for Blogger.
 *
 *   npm run auth:google            # loopback flow (default, opens a local URL)
 *   npm run auth:google -- --manual  # paste-the-code flow (no local callback needed)
 *
 * What it does:
 *   1. asks for (or reads from .env) GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
 *   2. prints the consent URL for the Blogger scope, access_type=offline
 *   3. catches the authorization code on http://127.0.0.1:<port>/oauth2callback
 *      (or reads it from stdin in --manual mode)
 *   4. exchanges it for tokens, prints the refresh token and the exact .env lines
 *   5. lists the blogs on the account so you can copy the BLOGGER_BLOG_ID
 *
 * The refresh token does not expire; the app then gets fresh 1-hour access
 * tokens by itself (server/google-auth.js). Output contains secrets: do not
 * paste it into chats or commit it.
 */
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { loadEnv, env, ROOT } from '../server/env.js';

loadEnv();

const SCOPE = 'https://www.googleapis.com/auth/blogger';
const MANUAL = process.argv.includes('--manual');
const PORT = Number(process.env.OAUTH_LOOPBACK_PORT ?? 53682);
const REDIRECT = `http://127.0.0.1:${PORT}/oauth2callback`;
const TOKEN_ENDPOINT = env('GOOGLE_TOKEN_ENDPOINT', 'https://oauth2.googleapis.com/token');
const BLOGGER_BASE = env('BLOGGER_API_BASE', 'https://www.googleapis.com/blogger/v3').replace(/\/$/, '');

const rl = createInterface({ input: stdin, output: stdout });

async function ask(question, fallback = '') {
  if (fallback) return fallback;
  if (!stdin.isTTY) {
    console.error(`المتغير ${question} غير موجود. أضفه إلى .env أو مرّره كمتغير بيئة.`);
    process.exit(2);
  }
  const answer = (await rl.question(`${question}: `)).trim();
  if (!answer) {
    console.error('قيمة مطلوبة.');
    process.exit(2);
  }
  return answer;
}

const clientId = await ask('GOOGLE_CLIENT_ID', env('GOOGLE_CLIENT_ID'));
const clientSecret = await ask('GOOGLE_CLIENT_SECRET', env('GOOGLE_CLIENT_SECRET'));

const consentUrl = 'https://accounts.google.com/o/oauth2/v2/auth?'
  + new URLSearchParams({
    client_id: clientId,
    redirect_uri: MANUAL ? 'urn:ietf:wg:oauth:2.0:oob' : REDIRECT,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
  }).toString();

console.log('');
console.log('1) افتح هذا الرابط في المتصفح وسجّل الدخول بالحساب الذي يملك المدونة:');
console.log('');
console.log(consentUrl);
console.log('');
if (MANUAL) {
  console.log('2) بعد الموافقة انسخ "code" من الصفحة والصقه هنا.');
} else {
  console.log(`2) بعد الموافقة سيُعاد توجيهك إلى ${REDIRECT} تلقائيًا.`);
  console.log('   (إن كانت الصفحة لا تفتح، أعد التشغيل مع: npm run auth:google -- --manual)');
}
console.log('');

/** Wait for the code: loopback callback or pasted stdin. */
async function waitForCode() {
  if (MANUAL) {
    const code = (await rl.question('code: ')).trim();
    if (!code) throw new Error('لم يتم إدخال code');
    return code;
  }

  return new Promise((resolveCode, rejectCode) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', REDIRECT);
      if (url.pathname !== '/oauth2callback') {
        res.writeHead(404).end('not found');
        return;
      }
      const error = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="ar" dir="rtl"><body style="font-family:system-ui;padding:40px">
        <h2>${error ? 'تم رفض الوصول' : 'تم التحقق ✔'}</h2>
        <p>${error ? error : 'يمكنك إغلاق هذه الصفحة والعودة إلى الطرفية.'}</p></body></html>`);
      server.close();
      if (error) rejectCode(new Error(`رفض Google الطلب: ${error}`));
      else if (!code) rejectCode(new Error('لم يصل code من Google'));
      else resolveCode(code);
    });

    server.on('error', (error) => {
      rejectCode(new Error(`تعذر تشغيل المستمع المحلي على ${REDIRECT}: ${error.message}\nاستخدم: npm run auth:google -- --manual`));
    });

    server.listen(PORT, '127.0.0.1', () => {
      console.log(`في انتظار الموافقة على ${REDIRECT} … (5 دقائق كحد أقصى)`);
    });

    setTimeout(() => {
      server.close();
      rejectCode(new Error('انتهت المهلة. أعد المحاولة أو استخدم --manual.'));
    }, 5 * 60 * 1000).unref();
  });
}

const code = await waitForCode();

console.log('');
console.log('3) جارٍ تبديل code بتوكنات…');

const tokenRes = await fetch(TOKEN_ENDPOINT, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: MANUAL ? 'urn:ietf:wg:oauth:2.0:oob' : REDIRECT,
    grant_type: 'authorization_code',
  }).toString(),
});

const tokenText = await tokenRes.text();
let tokens = null;
try { tokens = JSON.parse(tokenText); } catch { /* raw below */ }

if (!tokenRes.ok || !tokens?.refresh_token) {
  const reason = tokens?.error_description || tokens?.error || tokenText.slice(0, 300);
  console.error(`\nتعذر الحصول على refresh_token: ${reason}`);
  if (tokens?.access_token && !tokens?.refresh_token) {
    console.error('وصل access_token بلا refresh_token. ألغِ وصول التطبيق من https://myaccount.google.com/permissions ثم أعد المحاولة.');
  }
  rl.close();
  process.exit(1);
}

// List the blogs so the user can copy BLOGGER_BLOG_ID.
let blogs = [];
try {
  const res = await fetch(`${BLOGGER_BASE}/users/self/blogs?maxResults=50`, {
    headers: { authorization: `Bearer ${tokens.access_token}` },
  });
  if (res.ok) blogs = (await res.json()).items ?? [];
} catch { /* listing is a convenience only */ }

const envBlock = [
  'GOOGLE_CLIENT_ID=' + clientId,
  'GOOGLE_CLIENT_SECRET=' + clientSecret,
  'BLOGGER_REFRESH_TOKEN=' + tokens.refresh_token,
  blogs[0] ? 'BLOGGER_BLOG_ID=' + blogs[0].id : '# BLOGGER_BLOG_ID=<من القائمة أدناه>',
].join('\n');

const file = resolve(ROOT, '.env.blogger');
writeFileSync(file, `${envBlock}\n`, { mode: 0o600 });

console.log('');
console.log('✅ تم. الأسطر التالية تُضاف إلى ملف .env (ونُسخت أيضًا إلى .env.blogger):');
console.log('');
console.log('────────────────────────────────────────────');
console.log(envBlock);
console.log('────────────────────────────────────────────');
console.log('');
if (blogs.length) {
  console.log('مدونات هذا الحساب:');
  for (const blog of blogs) console.log(`  • ${blog.id}  —  ${blog.name}  (${blog.url})`);
  console.log('');
}
console.log('الخطوة التالية:');
console.log('  cat .env.blogger >> .env     # ثم أعد تشغيل السيرفر: npm start');
console.log('لا تشارك هذا الناتج: فيه أسرار حسابك.');
rl.close();
