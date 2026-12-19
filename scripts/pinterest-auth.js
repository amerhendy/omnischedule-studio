#!/usr/bin/env node
/**
 * One-time Pinterest authorization (OAuth 2.0 authorization-code grant).
 *
 *   npm run auth:pinterest              # loopback flow
 *   npm run auth:pinterest -- --manual  # paste-the-code flow
 *
 * Gets a refresh token for the scopes this project needs
 * (boards:read, pins:read, pins:write) and prints the exact .env lines.
 * The refresh token rotates on every refresh; the server stores the newest one
 * in data/pinterest-auth.json, so you only need this script once.
 *
 * Register the redirect URI in the Pinterest app first:
 *   http://localhost:53683/callback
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

const SCOPES = ['boards:read', 'pins:read', 'pins:write'];
const MANUAL = process.argv.includes('--manual');
const PORT = Number(process.env.OAUTH_LOOPBACK_PORT_PINTEREST ?? 53683);
const REDIRECT = `http://localhost:${PORT}/callback`;
const TOKEN_ENDPOINT = env('PINTEREST_TOKEN_ENDPOINT', 'https://api.pinterest.com/v5/oauth/token');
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

const clientId = await ask('PINTEREST_CLIENT_ID', env('PINTEREST_CLIENT_ID'));
const clientSecret = await ask('PINTEREST_CLIENT_SECRET', env('PINTEREST_CLIENT_SECRET'));
const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

const consentUrl = `https://www.pinterest.com/oauth/?${new URLSearchParams({
  client_id: clientId,
  redirect_uri: REDIRECT,
  response_type: 'code',
  scope: SCOPES.join(','),
  state: STATE,
}).toString()}`;

console.log('');
console.log('1) افتح هذا الرابط وسجّل الدخول بحساب Pinterest الذي يملك اللوحات:');
console.log('');
console.log(consentUrl);
console.log('');
if (MANUAL) console.log('2) بعد الموافقة انسخ قيمة code من عنوان الصفحة والصقها هنا.');
else console.log(`2) سيُعاد توجيهك إلى ${REDIRECT} تلقائيًا.`);
console.log('');
console.log('   إن لم يعمل المنفذ المحلي: npm run auth:pinterest -- --manual');
console.log('   (تأكد أن هذا الرابط مسجّل في Redirect URIs داخل تطبيق Pinterest)');
console.log('');

async function waitForCode() {
  if (MANUAL) {
    const raw = (await rl.question('code (أو الرابط كاملًا): ')).trim();
    if (!raw) throw new Error('لم يتم إدخال code');
    try {
      const url = new URL(raw);
      const code = url.searchParams.get('code');
      if (code) return code;
    } catch { /* not a URL, treat as code */ }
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
      if (error) rejectCode(new Error(`رفض Pinterest الطلب: ${error}`));
      else if (state && state !== STATE) rejectCode(new Error('state غير مطابق — أعد المحاولة.'));
      else if (!code) rejectCode(new Error('لم يصل code من Pinterest'));
      else resolveCode(code);
    });

    server.on('error', (error) => {
      rejectCode(new Error(`تعذر تشغيل المستمع المحلي على ${REDIRECT}: ${error.message}\nاستخدم: npm run auth:pinterest -- --manual`));
    });

    server.listen(PORT, '127.0.0.1', () => console.log(`في انتظار الموافقة على ${REDIRECT} … (5 دقائق كحد أقصى)`));
    setTimeout(() => { server.close(); rejectCode(new Error('انتهت المهلة. أعد المحاولة أو استخدم --manual.')); }, 5 * 60 * 1000).unref();
  });
}

const code = await waitForCode();
console.log('');
console.log('3) جارٍ تبديل code بتوكنات…');

const res = await fetch(TOKEN_ENDPOINT, {
  method: 'POST',
  headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT,
    continuous_refresh: 'true',
  }).toString(),
});

const text = await res.text();
let tokens = null;
try { tokens = JSON.parse(text); } catch { /* raw below */ }

if (!res.ok || !tokens?.refresh_token) {
  const reason = tokens?.error_description || tokens?.message || tokens?.error || text.slice(0, 300);
  console.error(`\nتعذر الحصول على refresh_token: ${reason}`);
  if (res.status === 403) {
    console.error('403 من Pinterest غالبًا يعني: التطبيق غير معتمد بعد، أو الحساب ليس Business، أو نطاق غير مسموح.');
    console.error('راجع: حساب Business، ونطاقات التطبيق (boards:read, pins:read, pins:write)، وRedirect URI مسجّل.');
  }
  rl.close();
  process.exit(1);
}

const envBlock = [
  'PINTEREST_CLIENT_ID=' + clientId,
  'PINTEREST_CLIENT_SECRET=' + clientSecret,
  'PINTEREST_REFRESH_TOKEN=' + tokens.refresh_token,
  '# ثم: npm run pinterest:boards لمعرفة PINTEREST_BOARD_ID',
].join('\n');

const file = resolve(ROOT, '.env.pinterest');
writeFileSync(file, `${envBlock}\n`, { mode: 0o600 });

console.log('');
console.log('✅ تم. الأسطر التالية تُضاف إلى .env (ونُسخت أيضًا إلى .env.pinterest):');
console.log('');
console.log('────────────────────────────────────────────');
console.log(envBlock);
console.log('────────────────────────────────────────────');
console.log('');
if (tokens.expires_in) console.log(`توكن الوصول صالح ~${Math.round(Number(tokens.expires_in) / 86400)} يومًا، والتوكن يُجدَّد تلقائيًا.`);
if (tokens.refresh_token_expires_in) console.log(`توكن التجديد صالح ~${Math.round(Number(tokens.refresh_token_expires_in) / 86400)} يومًا (continuous refresh يجدده).`);
console.log('');
console.log('الخطوة التالية:');
console.log('  cat .env.pinterest >> .env');
console.log('  npm run pinterest:boards        # لمعرفة board_id');
console.log('لا تشارك هذا الناتج: فيه أسرار حسابك.');
rl.close();
