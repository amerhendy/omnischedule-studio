/**
 * Settings layer for platform tokens.
 *
 * Three backends, in order of safety:
 *   server  - desktop: tokens live in .env, the API only reports "set / not set".
 *   secure  - Capacitor: @capacitor/preferences (or a SecureStorage plugin when
 *             installed). Never bundled into the repo, never logged.
 *   local   - browser fallback: localStorage, marked as development-only in the UI.
 *
 * Secrets are never written into source files and never returned by the server.
 */

export const SETTING_KEYS = [
  { key: 'META_PAGE_TOKEN', label: 'Facebook Page Token', platform: 'facebook', hint: 'صلاحية pages_manage_posts' },
  { key: 'META_PAGE_ID', label: 'Facebook Page ID', platform: 'facebook', hint: 'اختياري: يمكن وضعه في extra_json.page_id' },
  { key: 'META_PAGE_TOKEN_EXPIRES_AT', label: 'Facebook Page Token Expiry (ISO)', platform: 'facebook', hint: 'يكتبه npm run auth:facebook؛ تُظهر الواجهة تحذيرًا قبل 7 أيام (أو «لا ينتهي»)' },
  { key: 'META_USER_TOKEN', label: 'Facebook User Token (طويل العمر)', platform: 'facebook', hint: 'من npm run auth:facebook — يُستخدم لتحديث توكن الصفحة لاحقًا' },
  { key: 'META_TOKEN_EXPIRES_AT', label: 'Facebook User Token Expiry (ISO)', platform: 'facebook', hint: 'يكتبه سكربت التفويض' },
  { key: 'FACEBOOK_APP_ID', label: 'Facebook App ID', platform: 'facebook', hint: 'من developers.facebook.com' },
  { key: 'FACEBOOK_APP_SECRET', label: 'Facebook App Secret', platform: 'facebook', hint: 'من developers.facebook.com' },
  { key: 'X_BEARER_TOKEN', label: 'X Bearer Token', platform: 'x', hint: 'OAuth 2.0 بصلاحية tweet.write' },
  { key: 'LINKEDIN_ACCESS_TOKEN', label: 'LinkedIn Access Token', platform: 'linkedin', hint: 'يعيش ~60 يومًا؛ من npm run auth:linkedin' },
  { key: 'LINKEDIN_TOKEN_EXPIRES_AT', label: 'LinkedIn Token Expiry (ISO)', platform: 'linkedin', hint: 'يكتبه سكربت التفويض؛ تُظهر الواجهة تحذيرًا قبل 7 أيام' },
  { key: 'LINKEDIN_REFRESH_TOKEN', label: 'LinkedIn Refresh Token (إن مُنح)', platform: 'linkedin', hint: 'غير مضمون لمنتجات self-serve' },
  { key: 'LINKEDIN_CLIENT_ID', label: 'LinkedIn Client ID', platform: 'linkedin', hint: 'من تطبيق LinkedIn Developer' },
  { key: 'LINKEDIN_CLIENT_SECRET', label: 'LinkedIn Client Secret', platform: 'linkedin', hint: 'من تطبيق LinkedIn Developer' },
  { key: 'LINKEDIN_AUTHOR_URN', label: 'LinkedIn Author URN', platform: 'linkedin', hint: 'urn:li:person:… أو urn:li:organization:…' },
  { key: 'PINTEREST_REFRESH_TOKEN', label: 'Pinterest Refresh Token', platform: 'pinterest', hint: 'الأنسب: يتجدد تلقائيًا (npm run auth:pinterest)' },
  { key: 'PINTEREST_CLIENT_ID', label: 'Pinterest Client ID', platform: 'pinterest', hint: 'من تطبيق Pinterest Developer' },
  { key: 'PINTEREST_CLIENT_SECRET', label: 'Pinterest Client Secret', platform: 'pinterest', hint: 'من تطبيق Pinterest Developer' },
  { key: 'PINTEREST_ACCESS_TOKEN', label: 'Pinterest Access Token (مؤقت)', platform: 'pinterest', hint: 'ينتهي بعد ~30 يومًا؛ للاختبار فقط' },
  { key: 'PINTEREST_BOARD_ID', label: 'Pinterest Board ID', platform: 'pinterest', hint: 'اختياري: يمكن وضعه في extra_json.board_id' },
  { key: 'BLOGGER_REFRESH_TOKEN', label: 'Blogger Refresh Token', platform: 'blogger', hint: 'الأنسب: لا ينتهي (npm run auth:google)' },
  { key: 'GOOGLE_CLIENT_ID', label: 'Google Client ID', platform: 'blogger', hint: 'من Google Cloud OAuth client' },
  { key: 'GOOGLE_CLIENT_SECRET', label: 'Google Client Secret', platform: 'blogger', hint: 'من Google Cloud OAuth client' },
  { key: 'BLOGGER_ACCESS_TOKEN', label: 'Blogger Access Token (مؤقت)', platform: 'blogger', hint: 'ينتهي بعد ~ساعة؛ للاختبار فقط' },
  { key: 'BLOGGER_BLOG_ID', label: 'Blogger Blog ID', platform: 'blogger', hint: 'اختياري: يمكن وضعه في extra_json.blog_id' },
];

const STORAGE_KEY = 'omnischedule.settings.v1';

export async function createSettings({ serverMode = false } = {}) {
  const isNative = globalThis.Capacitor?.isNativePlatform?.() === true;

  if (serverMode) {
    let flags = {};
    try {
      const res = await fetch('/api/settings');
      if (res.ok) flags = (await res.json()).settings ?? {};
    } catch { /* offline server mode */ }
    return {
      backend: 'server',
      canEdit: false,
      note: 'التوكنات تُقرأ من ملف .env على الكمبيوتر. الواجهة تعرض حالتها فقط ولا تستطيع قراءة قيمتها.',
      async has(key) { return flags[key]?.set === true; },
      async get() { return ''; },
      async all() { return Object.fromEntries(Object.entries(flags).map(([k, v]) => [k, v.set ? '(مضبوط)' : ''])); },
      async set() { throw new Error('عدّل .env ثم أعد تشغيل السيرفر'); },
      async clear() { throw new Error('عدّل .env ثم أعد تشغيل السيرفر'); },
    };
  }

  if (isNative) {
    try {
      const { Preferences } = await import('@capacitor/preferences');
      const read = async () => JSON.parse((await Preferences.get({ key: STORAGE_KEY })).value ?? '{}');
      return {
        backend: 'secure',
        canEdit: true,
        note: 'المفاتيح محفوظة في تخزين التطبيق على الجهاز (Capacitor Preferences). لا تُرسل لأي خادم.',
        async has(key) { return !!((await read())[key]); },
        async get(key) { return (await read())[key] ?? ''; },
        async all() { return read(); },
        async set(key, value) { const data = await read(); data[key] = value; await Preferences.set({ key: STORAGE_KEY, value: JSON.stringify(data) }); },
        async clear() { await Preferences.remove({ key: STORAGE_KEY }); },
      };
    } catch { /* fall through to local */ }
  }

  const read = () => {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}'); } catch { return {}; }
  };
  return {
    backend: 'local',
    canEdit: true,
    note: 'المفاتيح محفوظة في localStorage لهذا المتصفح (مناسب للتجربة فقط). للإنتاج استخدم تشغيل السيرفر مع .env.',
    async has(key) { return !!read()[key]; },
    async get(key) { return read()[key] ?? ''; },
    async all() { return read(); },
    async set(key, value) { const data = read(); if (value) data[key] = value; else delete data[key]; localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); },
    async clear() { localStorage.removeItem(STORAGE_KEY); },
  };
}
