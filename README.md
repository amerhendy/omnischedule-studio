# OmniSchedule Studio

برنامج لإنشاء وتعديل والتحقق من ملفات CSV تحتوي منشورات مجدولة على عدة منصات
(فيسبوك، واتساب، إكس/تويتر، بلوجر، لينكدإن، بينترست)، يعمل على الكمبيوتر بـ Node.js،
ونفس الواجهة والمنطق تُغلَّف لاحقًا إلى `.apk` عبر Capacitor **بدون إعادة كتابة أي منطق**.

أسلوب العمل: **إشعار محلي قبل موعد النشر (5 دقائق افتراضيًا) + تنفيذ نصف آلي/مباشر
(Human-in-the-Loop)**، لا خادم يعمل 24/7. المنصات التي لا توفر API للنشر تُفتح بنافذة
مشاركة مع النص جاهزًا، والبشر يضغطون «نشر».

---

## 1. التشغيل السريع على الكمبيوتر

المتطلبات: **Node.js 20.11 أو أحدث** (يفضَّل 22 لاستخدام SQLite المدمج). لا حاجة إلى `npm install`
— المشروع بلا أي تبعيات خارجية على الكمبيوتر.

```bash
cd omnischedule-studio
cp .env.example .env      # اختياري: عدّل المنفذ أو أضف توكنات
npm start                 # أو: node server/index.js
```

ثم افتح: **http://127.0.0.1:4317**

ما يحدث عند التشغيل:

- تُقدَّم واجهة `client/` كتطبيق ويب.
- تُفتح قاعدة الحالة: `data/omnischedule.sqlite` (أو `data/state.json` إن لم يتوفر `node:sqlite`).
- يعمل مؤقّت الإشعارات كل 20 ثانية (`NOTIFY_TICK_SECONDS`)، ويطبع الإشعارات في الطرفية
  ويدفعها للواجهة عبر Server-Sent Events.

أوامر أخرى:

```bash
npm test                                      # 169 اختبارًا (وحدات + تكامل عبر HTTP)
npm run validate -- sample/posts.sample.csv   # تحقق من ملف CSV (كود خروج 0 = سليم)
npm run simulate -- sample/posts.sample.csv --minutes 720 --step 5
npm run sample                                # يولّد sample/posts.sample.csv من جديد
npm run auth:google                           # مرة واحدة: تفويض بلوجر والحصول على refresh token
npm run seo-block -- sample/posts.sample.csv  # بلوك SEO جاهز للنسخ لكل منشورات بلوجر
npm run test:ui                               # اختبار واجهة حقيقي (يحتاج puppeteer-core + Chrome)
npm run auth:pinterest                        # مرة واحدة: تفويض بينترست (refresh token)
npm run pinterest:boards                      # يعرض لوحاتك ومعرّف كل لوحة
npm run auth:linkedin                         # مرة واحدة: تفويض لينكدإن (توكن ~60 يومًا)
npm run auth:facebook                         # مرة واحدة: توكن صفحة فيسبوك دائم من توكن قصير
npm run auth:facebook -- --debug              # فحص توكن: نوعه ونطاقاته وانتهاؤه
```

---

## 2. الواجهة (6 شاشات)

| الشاشة | ما تفعله |
|---|---|
| **منشئ الدفعة** | منصة + أول يوم + عدد أيام + أوقات يومية (مثل `18:00, 21:30`) + قالب نص فيه `{date} {day} {n} {platform}` → معاينة مع تحقق فوري لكل صف → إضافة إلى الجدول |
| **الجدول** | تصفية بالمنصة/الحالة/التاريخ/النص، وحالة كل منشور، وأزرار: تشغيل، تنبيه، تأجيل، نُشر، تجاوز، فشل، حذف |
| **استيراد / تصدير** | لصق أو اختيار `posts.csv`، «تحقق فقط» أو «استيراد ودمج»، وتنزيل `posts.csv` أو حزمة ZIP (CSV + مجلد الوسائط) |
| **محاكي الإشعارات** | نفس منطق الإشعارات لكن بساعة تختارها (+1 دقيقة، +5، اقفز لأقرب تنبيه، معاينة بلا تعديل) |
| **المنصات** | بطاقات لكل مزود: أنماط التنفيذ، الحدود، الحقول، رابط التوثيق |
| **الإعدادات** | حالة المفاتيح (مضبوط/غير مضبوط)، صلاحية الإشعارات، إشعار تجريبي، معلومات النظام |

زر **تشغيل** في الجدول يبني «حِمل التنفيذ» (payload) للمنشور ويعرضه:

- `api` → الطلب الكامل (method/url/headers/body) مع زر «نشر عبر API».
- `share_intent` → رابط نافذة المشاركة (`wa.me`، `x.com/intent/post`، …) + نسخ النص.
- `clipboard_open` → نسخ النص وفتح المنصة.
- `draft_export` → تنزيل مسودة (txt / html / json).

### 2.1 حقول المنصات في منشئ الدفعة

منشئ الدفعة لا يعرف أي منصة بالاسم: يقرأ `provider.fields` لكل مزود ويرسم حقلًا لكل واحدة.

| نوع الحقل (`type`) | يظهر كـ | أمثلة |
|---|---|---|
| `text` | مربع نص | `page_id`, `blog_id`, `author_urn`, `permalink`, `seo_title` |
| `textarea` | منطقة نص | `meta_description` |
| `boolean` | مربع اختيار | `is_draft` (مفعّل افتراضيًا)، `long_form`، `permalink_title_swap` |
| `list` | قائمة قابلة للتكرار + زر «إضافة سطر» | `labels`, `keywords_primary`, `keywords_secondary`, `internal_links` |
| `select` | قائمة منسدلة | `mode`, `visibility` |

- `internal_links` تُعرض كصفوف (نص + رابط) وتُخزَّن بصيغة `نص|https://…`.
- لا حاجة لكتابة JSON لأي منشور عادي. صندوق **extra_json** أصبح «خيارات متقدمة» مطويًا،
  ويُستخدم فقط لحقول غير معلنة؛ ما تكتبه في الحقول يغلب ما في الصندوق.
- إضافة منصة جديدة أو حقل جديد لا تحتاج أي تعديل في الواجهة: يكفي وصف الحقل في ملف المزود
  (`{ key, label, type, itemType, enum, default, example, hint }`) — انظر القسم 5.

---

## 3. عقد ملف CSV الموحّد

- الترميز: **UTF-8 مع BOM** ونهايات أسطر **CRLF** — يفتح في Excel مباشرة بالعربية.
- الأعمدة بالترتيب (أي عمود إضافي يُهمل مع تحذير):

| العمود | إلزامي | الوصف |
|---|---|---|
| `post_id` | ✔ | معرّف فريد: حروف/أرقام و `. _ : -` حتى 64 حرفًا. هو مفتاح الدمج والتخزين |
| `platform` | ✔ | `facebook` · `whatsapp` · `x` · `blogger` · `linkedin` · `pinterest` |
| `scheduled_at_iso` | ✔ | ISO-8601 **مع Offset أو Z**: `2026-12-20T18:30:00+02:00` |
| `notify_before_min` | — | دقائق التنبيه قبل الموعد (0–10080، الافتراضي 5) |
| `title` | — | عنوان (مطلوب لبلوجر، اختياري لغيره) |
| `text` | ✔ | نص المنشور (يُسمح بأسطر متعددة داخل علامات اقتباس) |
| `media_ref` | — | صورة الصف: اسم ملف داخل `MEDIA_DIR` **أو مسار مطلق** على الجهاز (مثل `C:\Users\me\pic.jpg` أو `/home/me/pic.jpg`)، أو رابط `https://` |
| `extra_json` | — | كائن JSON بحقول المنصة (`page_id`, `phone`, `board_id`, `labels`, `mode`, …). حقول الهوية الناقصة تُكمَل من `.env` (انظر أسفل) |
| `status` | — | `pending` · `notified` · `published` · `snoozed` · `skipped` · `failed` (الافتراضي `pending`) |

### قواعد التحقق (قبل أي كتابة)

1. وجود أعمدة العقد الأساسية، وتحذير على أي عمود غير معروف.
2. `post_id` غير مكرر داخل الملف (وإلا خطأ)، وغير فارغ، وبصيغة صحيحة.
3. التاريخ بصيغة ISO مع Offset، وتاريخ حقيقي (لا `2026-02-31`)، وفي **المستقبل** لأي منشور غير منتهٍ.
4. قواعد كل منصة عبر مزودها: حدود الطول، الحقول الإضافية المطلوبة (`page_id`, `board_id`, `blog_id`, `author_urn`)، الصورة في بينترست، العنوان في بلوجر…
5. `extra_json` كائن JSON صالح.
6. الكتابة **ذرية**: SQLite في معاملة واحدة، وملف JSON عبر كتابة ملف مؤقت ثم `rename`.

### حقول من `.env` تُكمِل الصفوف الناقصة

إذا كنت تستخدم حسابًا واحدًا لكل منصة، ضع المعرّفات في `.env` واتركها فارغة في الـCSV:

| المنصة | المتغير | يُستخدم عندما |
|---|---|---|
| بلوجر | `BLOGGER_BLOG_ID` | `extra_json.blog_id` فارغ |
| فيسبوك | `META_PAGE_ID` | `extra_json.page_id` فارغ |
| بينترست | `PINTEREST_BOARD_ID` | `extra_json.board_id` فارغ |
| لينكدإن | `LINKEDIN_AUTHOR_URN` | `extra_json.author_urn` فارغ |

القيمة المكتوبة في الصف نفسها تتقدّم دائمًا على `.env`.

### مثال صف

```csv
post_id,platform,scheduled_at_iso,notify_before_min,title,text,media_ref,extra_json,status
sample-fb-001,facebook,2026-12-18T17:04:09+02:00,5,منشور تجريبي,"نبدأ الأسبوع بمنشور تعريفي.","sample.png","{""page_id"":""1029384756""}",pending
```

---

### 3.1 قاعدة الصورة: لا نشر بدونها، وتُتحقق عند الإضافة
إن طلب الصف صورة (`media_ref` أو `extra_json.image_url`/`media_url`)، فالتحقق يحدث **قبل الإضافة**:

- **منشئ الدفعات:** عند توليد المعاينة يتحقق الخادم من كل صورة؛ الصف الذي صورته غير موجود يظهر
  بخطأ أحمر يسمّي الملف والمسار الذي بحث فيه، ويُعطَّل زر «أضف إلى الجدول» — فلا يُضاف الصف أصلًا.
- **استيراد CSV:** الصفوف التي صورتها مفقودة **لا تُستورد**، وتظهر في تقرير الاستيراد تحت
  «مرفوض (صورة مفقودة)» مع `post_id` والملف ورسالة الخطأ.
- **عند النشر (آخر خط دفاع):** لو حُذف الملف بعد الإضافة، يفشل الصف ولا يُرسل شيء.

وبقية القاعدة:

- إن كانت الصورة موجودة ويمكن للمنصة استلامها → تُرفع وتُنشر مع المنشور.
- إن لم تُوجد، أو فشل رفعها → **يفشل الصف** (`failed`) برسالة تسمّي الملف والمسار الذي بحث فيه،
  ولا يُرسل شيء إلى المنصة. صحّح `media_ref` ثم أعد المحاولة.
- **لا إعادة إرسال تلقائية:** المنشور الذي حالته `published` لا يُرسل مرة أخرى (الطلب يعيد 409)،
  حتى لا يتكرر على المنصة عند إعادة المحاولة بعد فشل جزئي.
- `media_ref` يقبل: اسم ملف داخل مجلد الوسائط، أو مسارًا مطلقًا على جهاز الخادم
  (Windows: `C:\Users\...\pic.jpg`، ماك/لينكس: `/Users/.../pic.jpg`)، أو رابطًا عامًا.
- الملف المحلي مدعوم في لينكدإن وفيسبوك (multipart، حتى 10 ميجابايت) وبينترست (base64، حتى 20 ميجابايت)،
  ورابط `https://` مدعوم أيضًا (وله الأولوية لو وُجد الاثنان). إكس لا يرفع وسائط في هذا التطبيق؛
  أزل `media_ref` أو استخدم `share_intent`.

---

## 4. المنصات وأنماط التنفيذ

| المنصة | الأنماط | ملاحظات |
|---|---|---|
| فيسبوك (صفحة) | `api` · `share_intent` · `draft_export` | Graph API v21 `/feed` أو `/photos`. يحتاج `page_id` + توكن صفحة بصلاحية `pages_manage_posts`. **الصورة المحلية تُرفع multipart** (حتى 10 ميجابايت) ثم تُربط بالمنشور، أو رابط عام (القسم 7.5) |
| واتساب | `share_intent` · `clipboard_open` · `draft_export` | لا API نشر للأرقام الشخصية؛ `wa.me/<phone>?text=` يفتح التطبيق/الويب بالنص جاهزًا |
| إكس (تويتر) | `api` · `share_intent` · `draft_export` | 280 حرفًا (أو 25000 مع `long_form`). API v2 `/2/tweets` |
| بلوجر | `api` · `draft_export` | نص HTML كما هو، يحتاج `blog_id` + **refresh token** (القسم 7.1). يُرسل **كمسودة افتراضيًا**، مع `labels` وحقول SEO اليدوية (القسم 7.2) |
| لينكدإن | `api` · `share_intent` · `draft_export` | `POST /rest/posts` (لا `ugcPosts` المهجورة) مع `LinkedIn-Version`، `author_urn` شخص أو مؤسسة، صور عبر Images API؛ إن تعذرت الصورة يفشل الصف ولا يُنشر نص فقط، حد 3000 حرف (القسم 7.4) |
| بينترست | `api` · `draft_export` | API v5، يحتاج `board_id` + صورة (ملف محلي **base64** حتى 20 ميجابايت أو رابط عام). **refresh token** يُجدَّد تلقائيًا (القسم 7.3 و7.6) |

يمكن فرض النمط لكل صف عبر `extra_json: {"mode":"share_intent"}`.

---

## 5. البنية المعمارية

```
CSV ─► schema.js (تحقق) ─► merge.js (دمج بلا فقدان حالة) ─► Store (IndexedDB / SQLite / JSON)
                                    │
                        scheduler.js (pending → notified → published/skipped/failed، وتأجيل)
                                    │
               notifications.js (Capacitor Local Notifications / Web / console)
                                    │
                  providers/*.js (validate · preparePayload · executeMode)
                                    │
                         http.js (المكان الوحيد الذي ينفّذ طلب شبكة)
```

- **النواة** في `client/src/core/` مكتوبة ES Modules بلا اعتماد على DOM أو Node،
  لذلك تعمل كما هي في: الطرفية (اختبارات/CLI)، المتصفح، PWA، وWebView أندرويد.
- **الخادم** لا يكرّر المنطق: يستورد نفس ملفات النواة.
- **التخزين** يُختار تلقائيًا: `api` (عند تقديم الواجهة من الخادم) ← `indexeddb` ← `memory`.

### إضافة منصة جديدة (مثال: TikTok لاحقًا)

1. أنشئ ملفًا واحدًا `client/src/core/providers/tiktok.js`:

```js
import { checkTextLength, requireText, textDraft, resolveMode, warn } from './_shared.js';

export default {
  id: 'tiktok',
  label: 'تيك توك',
  labelEn: 'TikTok',
  docs: 'https://developers.tiktok.com/doc/content-posting-api-reference-direct-post',
  modes: ['api', 'share_intent', 'draft_export'],
  defaultMode: 'share_intent',
  limits: { text: 2200, media: 1 },
  fields: [
    { key: 'privacy', label: 'الخصوصية', type: 'select', enum: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'], default: 'PUBLIC_TO_EVERYONE' },
    { key: 'mode', label: 'نمط التنفيذ', type: 'select', enum: ['api', 'share_intent', 'draft_export'] },
  ],

  validate(post) {
    const errors = [...requireText(post)];
    errors.push(...checkTextLength(post.text, 2200));
    if (!post.media_ref) errors.push(warn('media_ref', 'video_needed', 'تيك توك يحتاج فيديو.'));
    return errors;
  },

  preparePayload(post) {
    return {
      mode: resolveMode(this, post),
      payload: { title: post.text, privacy: post.extra?.privacy ?? 'PUBLIC_TO_EVERYONE' },
    };
  },

  executeMode(post) {
    const { mode, payload } = this.preparePayload(post);
    if (mode === 'api') {
      return {
        mode, kind: 'api_request',
        request: { method: 'POST', url: 'https://open.tiktokapis.com/v2/post/publish/video/init/', headers: { 'content-type': 'application/json' }, body: payload },
      };
    }
    if (mode === 'share_intent') return { mode, kind: 'clipboard', clipboardText: payload.title, notes: 'افتح تيك توك والصق النص.' };
    return { mode, kind: 'draft', draft: textDraft(post) };
  },
};
```

2. أضف سطرين في `client/src/core/providers/index.js`:

```js
import tiktok from './tiktok.js';
export const builtinProviders = [facebook, whatsapp, x, blogger, linkedin, pinterest, tiktok];
```

3. (اختياري) أضف مفتاح التوكن في `http.js` داخل `AUTH_FIELDS`، وفي `SETTING_KEYS`
   داخل `settings.js`، وفي `.env.example`.

انتهى: التحقق، والجدول، والمحاكي، والتصدير، **وحقول منشئ الدفعة** كلها تلتقط المنصة تلقائيًا.
**العقد الكامل موثّق أعلى `providers/index.js`.**

---

## 6. الحالة المحلية وقواعد الدمج (لا فقدان حالة)

الحالات: `pending` · `notified` · `published` · `snoozed` · `skipped` · `failed`.

عند استيراد ملف CSV جديد:

| الحالة | ما يحدث |
|---|---|
| `post_id` جديد | يُضاف بسجل تاريخ (`created`) |
| موجود و`published/skipped/failed` | **يُجمَّد كما هو** (المحتوى والحالة والتواريخ) |
| موجود و`pending` | يُحدَّث المحتوى والتاريخ من الملف |
| موجود و`notified` والملف يقول `pending` | يبقى `notified` (لا تنبيه مكرر) |
| موجود في التخزين وغائب عن الملف | **يبقى** ويُعلَّم `orphaned: true` — لا يُحذف أبدًا |

كل تغيير حالة يُضاف إلى `history` (حتى 100 مدخل) مع السبب والمصدر.

---

## 7. الإشعارات

- **الكمبيوتر**: الطرفية + الواجهة (SSE) كل 20 ثانية.
- **المتصفح**: Web Notifications عبر Service Worker (زر «تفعيل الإشعارات»).
- **أندرويد**: `@capacitor/local-notifications`، مع جدولة مسبقة لكل التنبيهات
  (`scheduleAhead`) حتى تعمل والشاشة مغلقة.
- **المحاكي**: نفس دالة `store.tick({ now })` لكن بساعة تختارها — يحرّك الحالات فعلًا،
  وهناك «معاينة بدون تعديل» عبر `store.preview()`.

منطق التنبيه: `notify_at = scheduled_at - notify_before_min`. المنشور المتأخر عن
`scheduled_at + OVERDUE_GRACE_MIN` (60 افتراضيًا) يظهر في قائمة «متأخر» ولا تتغيّر حالته تلقائيًا.
التأجيل: `snoozed` + `snooze_until`، وعند انتهائه يعود `pending` ثم يُنبَّه إن كان مستحقًا.

---

## 7.1 بلوجر: التوكن الذي لا ينتهي (Refresh Token)

`access_token` من Google ينتهي بعد ~ساعة. لذلك:

- `BLOGGER_ACCESS_TOKEN` → **للاختبار السريع فقط**: يعمل مرة ثم يفشل بـ`invalid_grant` أو `401`.
- `BLOGGER_REFRESH_TOKEN` + `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` → **الحل الدائم**:
  الخادم يبدّل الـrefresh token بتوكن وصول جديد عند الحاجة، ويحتفظ به في الذاكرة حتى دقيقة قبل انتهائه
  (`server/google-auth.js`). لا حاجة لإعادة التشغيل كل ساعة.

### ما شُحن فعلًا: `npm run auth:google` (تدفّق loopback + بديل يدوي)

شحنت التدفّق المحلي (loopback) لأنه الأنسب لمن يعمل على الكمبيوتر: لا نسخ ولصق لأكواد،
ولا حاجة لصفحة OAuth Playground. ومعه بديل `--manual` إن كان المتصفح على جهاز آخر أو منع
شيء ما المنفذ المحلي. (بديل OAuth Playground موثّق أسفل القسم لمن يفضّله.)

**قبل التشغيل، مرة واحدة في Google Cloud (5 دقائق):**

1. <https://console.cloud.google.com> → مشروع جديد.
2. APIs & Services → Library → **Blogger API v3** → Enable.
3. OAuth consent screen → External → أضف بريدك في **Test users**.
4. Credentials → Create credentials → OAuth client ID → النوع **Desktop app**
   (يقبل أي منفذ محلي؛ لو اخترت Web app فأضف `http://127.0.0.1:53682/oauth2callback` في Authorized redirect URIs).
5. انسخ Client ID وClient Secret إلى `.env`:

```dotenv
GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-xxxxxxxxxxxxxxxx
```

**ثم:**

```bash
npm run auth:google
# أو إن لم يعمل المنفذ المحلي:
npm run auth:google -- --manual
```

ما يفعله السكربت:

1. يطبع رابط الموافقة (نطاق `blogger`، `access_type=offline`، `prompt=consent` ليضمن refresh token).
2. يستقبل `code` على `http://127.0.0.1:53682/oauth2callback` (أو من الطرفية في وضع `--manual`).
3. يبدّل الـcode بتوكنات ويطبع **الأسطر الجاهزة**، ويكتبها أيضًا في `.env.blogger` بصلاحية 600
   (مستثنى في `.gitignore`).
4. يسرد مدونات الحساب مع `BLOGGER_BLOG_ID` لكل واحدة، لتنسخ معرّف المدونة مباشرة.

الأسطر التي تُضاف إلى `.env`:

```dotenv
GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-xxxxxxxxxxxxxxxx
BLOGGER_REFRESH_TOKEN=1//0gXXXXXXXX-XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
BLOGGER_BLOG_ID=5263910527301506778
```

`BLOGGER_BLOG_ID` اختياري إن كان كل صف يحتوي `extra_json.blog_id`؛ وإن تركته فارغًا في الصفوف
فسيُستخدم هذا المتغير تلقائيًا (وكذلك `META_PAGE_ID` و`PINTEREST_BOARD_ID` و`LINKEDIN_AUTHOR_URN`).

ثم:

```bash
cat .env.blogger >> .env      # أو الصق الأسطر يدويًا
npm start                     # أعد تشغيل السيرفر ليقرأ .env
```

للتحقق: `GET /api/auth/google` يعيد `{refresh_ready: true, mode: "refresh"}` بلا أي قيمة سرية،
و`POST /api/auth/google/refresh` يجبر التجديد فورًا (مفيد بعد إبطال التوكن من حسابك).

### البديل: OAuth Playground (بلا سكربت)

1. <https://developers.google.com/oauthplayground> → أيقونة الترس → ✅ *Use your own OAuth credentials*
   → الصق Client ID وClient Secret.
2. في قائمة النطاقات اكتب `https://www.googleapis.com/auth/blogger` → **Authorize APIs** → سجّل الدخول.
3. **Exchange authorization code for tokens** → انسخ `Refresh token` والصقه في `BLOGGER_REFRESH_TOKEN`.

> **مهم:** إن كان OAuth client من نوع *Web application* فأضف
> `https://developers.google.com/oauthplayground` في Authorized redirect URIs، وإلا سترى
> `redirect_uri_mismatch`.

### أمان

- السكربت يطبع أسرارًا في طرفيتك: لا تشارك الناتج ولا ترفعه.
- `.env` و`.env.blogger` مستثنيان في `.gitignore`؛ ولا يُعاد أي توكن عبر الـAPI إطلاقًا،
  فقط `{set: true/false}` وحالة الكاش.

---

## 7.2 بلوجر: حقول SEO — ما يُرسل وما يُنسخ يدويًا

حقول المنشور الكاملة مدعومة في `extra_json`، لكن واجهة Blogger API v3 لا تقبل إلا أربعة:
**العنوان، المحتوى (HTML)، التصنيفات، وحالة المسودة**. الحقول الأخرى تُحفظ وتُتحقق وتُعرض
كبلوك جاهز للنسخ بدل الإيهام بإرسالها.

| الحقل في `extra_json` | يُرسل عبر API؟ | ملاحظات |
|---|---|---|
| `title` (عمود CSV) | ✅ نعم | عنوان المنشور |
| `text` (عمود CSV) | ✅ نعم | HTML كما هو، حرفًا بحرف |
| `labels` | ✅ نعم | مصفوفة تصنيفات |
| `is_draft` | ✅ نعم | **الافتراضي `true` (مسودة)**؛ `false` اختيار صريح للنشر المباشر |
| `internal_links` | ✅ داخل المحتوى | تُدمج في نهاية الـHTML بترتيبها، `<p><a href=…>نص</a></p>` لكل رابط |
| `seo_title` | ❌ يدوي | لا يوجد حقل عنوان SEO منفصل في الـAPI |
| `meta_description` | ❌ يدوي | `customMetaData` موجود لكن بلوجر لا يستخدمه كوصف بحث |
| `permalink` | ❌ يدوي | `url` للقراءة فقط؛ بلوجر يولّد الرابط من العنوان |
| `keywords_primary` / `keywords_secondary` | ❌ يدوي | نص أو مصفوفة؛ تظهر في البلوك |
| `permalink_title_swap` | ⚠️ اختياري | حيلة الرابط (انظر أسفل) — معطّلة افتراضيًا |

### التدفّق الموصى به (مسودة ← إكمال يدوي ← نشر)

1. يُرسل المنشور إلى بلوجر **كمسودة** افتراضيًا (`is_draft` غير موجود = مسودة).
2. بعد نجاح الإرسال تفتح الواجهة **نافذة «أكمل حقول SEO»**: صف لكل حقل لا تقبله الـAPI،
   مع زر **نسخ** لكل حقل وزر «نسخ الكل»، ورابط المسودة، وزر «فتح بلوجر».
3. تلصق الحقول في محرر بلوجر واحدًا واحدًا، ثم تضغط **نشر** هناك.

النشر المباشر يبقى متاحًا: `extra_json: {"is_draft": false}` — ويظهر تحذير في التحقق
لأنه بلا مراجعة. زر **SEO** في الجدول يعيد فتح نفس النافذة لأي منشور في أي وقت.

### بلوك SEO الجاهز

- في الواجهة: زر **SEO** في صف أي منشور بلوجر → نفس النافذة (حقل لكل سطر + نسخ)،
  مع «عرض البلوك الكامل» لنسخ كل شيء دفعة واحدة.
- من الطرفية: `npm run seo-block -- posts.csv` (أو `--out seo.md` أو `--json`).
- من تبويب «استيراد/تصدير»: زر **تنزيل بلوك SEO لبلوجر (Markdown)**.

البلوك يحتوي: العنوان، عنوان SEO المقترح، الوصف التعريفي، الرابط المختصر المطلوب، الكلمات
الأساسية والثانوية، التصنيفات، والروابط الداخلية — أي كل ما يُلصق في واجهة بلوجر.

### حيلة الرابط المختصر (اختيارية، معطّلة افتراضيًا)

`extra_json: {"permalink": "my-slug", "permalink_title_swap": true}`

1. يُنشر المنشور بعنوان مؤقت = `my-slug` فيولّد بلوجر الرابط المطلوب.
2. فورًا يُعدَّل العنوان إلى العنوان الحقيقي (طلب `PUT` ثانٍ) فيبقى الرابط.

إن فشل الطلب الثاني **يبقى المنشور حيًّا بالعنوان المؤقت**: ترجع الواجهة خطأ 502 صريحًا مع
الرابط، وتُعلَّم الحالة `failed` بملاحظة تقول ذلك، لتصحيح العنوان يدويًا فورًا.
بلا هذا الخيار يبقى النشر طلبًا واحدًا كما كان.

### مثال `extra_json` كامل لبلوجر

```json
{
  "blog_id": "5263910527301506778",
  "labels": ["تقنية", "جدولة"],
  "is_draft": false,
  "seo_title": "جدولة المنشورات عبر CSV: دليل عملي",
  "meta_description": "طريقة عملية لتنظيم منشوراتك على عدة منصات عبر ملف CSV واحد.",
  "permalink": "schedule-posts-with-csv",
  "keywords_primary": ["جدولة المنشورات", "CSV"],
  "keywords_secondary": ["بلوجر", "أتمتة"],
  "internal_links": ["مقال سابق|https://example.blogspot.com/2026/11/old-post.html"],
  "permalink_title_swap": false
}
```

---

## 7.3 بينترست: التطبيق والتوكن و board_id

### لماذا refresh token
`access_token` في Pinterest يعيش **30 يومًا** (`expires_in 2592000`)، و`refresh_token` **60 يومًا**
ومع `continuous_refresh` يُجدَّد بلا حد. لذلك:

- `PINTEREST_ACCESS_TOKEN` → للاختبار السريع فقط.
- `PINTEREST_CLIENT_ID` + `PINTEREST_CLIENT_SECRET` + `PINTEREST_REFRESH_TOKEN` → الخادم يجدّد
  توكن الوصول قبل انتهائه بخمس دقائق ويحتفظ به في الذاكرة (`server/pinterest-auth.js`).

**نقطة مهمة:** بينترست **يدوّر** refresh token مع كل تجديد (يعيد واحدًا جديدًا). السيرفر يحفظ
الجديد في `data/pinterest-auth.json` (صلاحية 600) ويستخدمه تلقائيًا في المرة القادمة، فلا تحتاج
تعديل `.env` بعد أول مرة. لو حذفت الملف أو ألغيت الوصول، أعد `npm run auth:pinterest`.

### إنشاء التطبيق (مرة واحدة)

1. <https://developers.pinterest.com> → **My apps** → **Create app**.
2. في **Configure**: أضف Redirect URI:
   `http://localhost:53683/callback`
   (بينترست تطلب https لغير localhost).
3. في **Scopes** فعّل: `boards:read` · `pins:read` · `pins:write`.
4. انسخ **App ID** (Client ID) و**App secret** إلى `.env`.

> **تنبيه 403:** التطبيقات المسجّلة من **2026-09-14** قد تحصل على
> `403 PINNER_DATA_ACCESS_DENIED` لحسابات غير Business. الحل: استخدم حساب **Pinterest Business**
> (أو تطبيقًا قديمًا معتمدًا). الرسالة تظهر كما هي في الواجهة والطرفية.

### الحصول على التوكن ثم board_id

```bash
# 1) التفويض (يفتح رابط الموافقة، يستقبل code على 127.0.0.1:53683)
npm run auth:pinterest
#    بديل إن لم يعمل المنفذ المحلي:
npm run auth:pinterest -- --manual

# 2) الأسطر تُطبع وتُكتب في .env.pinterest
cat .env.pinterest >> .env

# 3) لوحاتك ومعرّف كل واحدة
npm run pinterest:boards
#    أو للبرمجة: npm run pinterest:boards -- --json
```

الأسطر التي تُضاف إلى `.env`:

```dotenv
PINTEREST_CLIENT_ID=1234567
PINTEREST_CLIENT_SECRET=abcdef0123456789
PINTEREST_REFRESH_TOKEN=pinr_XXXXXXXXXXXX
PINTEREST_BOARD_ID=987654321012
```

`PINTEREST_BOARD_ID` اختياري إن كان كل صف فيه `extra_json.board_id`؛ وإن تُرك فارغًا فسيُستخدم
المتغير تلقائيًا (مثل بقية معرّفات الحساب).

### ما يُرسل عبر API

`POST https://api.pinterest.com/v5/pins` بحامل التوكن: `board_id`، `title`، `description` (نص
المنشور)، `link`، `alt_text`، و`media_source` من نوع `image_url` (لذا `extra_json.media_url`
مطلوب للنشر عبر API؛ `media_ref` يكفي للمسودة).

للتحقق من الحالة: `GET /api/auth/pinterest` يعيد `{refresh_ready, mode, refresh_token_rotated_on_disk}`
بلا أي قيمة سرية، و`POST /api/auth/pinterest/refresh` يجبر التجديد (ويخبرك هل دار التوكن).

---

## 7.4 لينكدإن: التطبيق والتوكن و author URN

### ما تغيّر في LinkedIn (مهم)
طريقة `ugcPosts` + `assets` القديمة **مهجورة**. النشر الآن:

```http
POST https://api.linkedin.com/rest/posts
Authorization: Bearer <token>
LinkedIn-Version: 202611
X-Restli-Protocol-Version: 2.0.0
Content-Type: application/json

{ "author": "urn:li:person:…", "commentary": "نص المنشور", "visibility": "PUBLIC",
  "distribution": { "feedDistribution": "MAIN_FEED", "targetEntities": [], "thirdPartyDistributionChannels": [] },
  "lifecycleState": "PUBLISHED", "isReshareDisabledByAuthor": false }
```

- الرد الناجح **201** ومعه هيدر `x-restli-id` = معرّف المنشور؛ نعرضه في ملاحظة المنشور.
- `LinkedIn-Version` **إلزامي** بصيغة `YYYYMM`. لو ردّ الخادم **426** فالنسخة غير مدعومة:
  غيّر `LINKEDIN_VERSION` في `.env` إلى `202601` أو أحدث. (القيمة الافتراضية `202611`.)

### إنشاء التطبيق (مرة واحدة)
1. <https://developer.linkedin.com> → **Create app** (اربطه بصفحة LinkedIn تملكها).
2. تبويب **Products** → اطلب **Share on LinkedIn** (يمنح `w_member_social` بلا مراجعة).
3. تبويب **Auth** → أضف Redirect URL: `http://127.0.0.1:53684/callback`
4. انسخ **Client ID** و**Client Secret** إلى `.env`.

### التوكن
توكن العضو يعيش **~60 يومًا**. المنتجات self-serve **لا تضمن** `refresh_token`، لذلك:

- إن مُنح refresh token → الخادم يجدّده تلقائيًا ويحفظه في `data/linkedin-auth.json` (صلاحية 600).
- إن لم يُمنح → الخادم يعرف تاريخ الانتهاء من `LINKEDIN_TOKEN_EXPIRES_AT`، والواجهة تعرض
  **تحذيرًا أحمر** قبل 7 أيام من الانتهاء: «توكن لينكدإن ينتهي خلال N يومًا — أعد `npm run auth:linkedin`».
  وإن انتهى فعلًا فالمنشور يفشل برسالة صريحة تطلب إعادة التفويض، لا بـ401 صامت.

```bash
# 1) التفويض (يفتح رابط الموافقة، يستقبل code على 127.0.0.1:53684)
npm run auth:linkedin
#    بديل إن لم يعمل المنفذ المحلي:
npm run auth:linkedin -- --manual

# 2) الأسطر تُطبع وتُكتب في .env.linkedin
cat .env.linkedin >> .env
```

الأسطر التي تُضاف إلى `.env`:

```dotenv
LINKEDIN_CLIENT_ID=86abc123defg
LINKEDIN_CLIENT_SECRET=WPL_AP1.xxxxxxxx
LINKEDIN_ACCESS_TOKEN=AQV...
LINKEDIN_TOKEN_EXPIRES_AT=2027-02-16T09:12:00.000Z
LINKEDIN_AUTHOR_URN=urn:li:person:abc123XYZ
# اختياري، فقط إن منحه LinkedIn:
# LINKEDIN_REFRESH_TOKEN=AQX...
```

`LINKEDIN_AUTHOR_URN` يُشتق تلقائيًا من `GET /v2/userinfo` (يحتاج `openid profile`).
للنشر باسم **صفحة** ضع `urn:li:organization:<id>` في `extra_json.author_urn` للصف
(أو في `LINKEDIN_AUTHOR_URN` إن كانت كل المنشورات للصفحة). قيمة الصف تتقدّم دائمًا.

### الصور: ثلاث نداءات مع رجوع آمن
1. `POST /rest/images?action=initializeUpload` → `{ value: { uploadUrl, image: "urn:li:image:…" } }`
2. `PUT <uploadUrl>` بالبايتات (الرابط موقَّع مسبقًا، **بلا** هيدر `Authorization`).
3. `POST /rest/posts` مع `content: { media: { id: "urn:li:image:…" } }` (+ `altText` إن وُجد).

لو فشلت أي خطوة من الثلاث (أو لم يوجد الملف): **لا يُنشر شيء**. الصف يصبح `failed` برسالة
تسمّي الملف والمسار الذي بحث فيه، ويمكنه تصحيح `media_ref` وإعادة المحاولة.
الصورة تُقرأ من مجلد الوسائط عبر `media_ref` (اسم ملف أو مسار مطلق) أو تُنزَّل من `extra_json.image_url`.
وإن تعذر إيجادها أو رفعها **لا يُنشر المنشور** (الصف يفشل برسالة تسمّي الملف والمسار).

### للتحقق
- `GET /api/auth/linkedin` → `{mode, days_left, expiring_soon, expired, needs_reauth, author_urn, refresh_ready}` بلا أي سر.
- `POST /api/auth/linkedin/refresh` → يجبر التجديد (إن وُجد refresh token).
- `POST /api/posts/<id>/execute` → ينشر فعلًا؛ والرد يحمل `outcome.image` و`outcome.post_urn`.

---

## 7.5 فيسبوك: رفع الصورة من الملف مباشرة
Graph API لا يقرأ ملفًا من القرص، لكن حافة الصور تقبل البايتات كـ`multipart/form-data`. صفٌّ فيه
نص وصورة يُنشر بنداءين متتاليين:

```http
POST https://graph.facebook.com/v21.0/{page-id}/photos
Authorization: Bearer <PAGE_TOKEN>
Content-Type: multipart/form-data
  source=<بايتات الملف>   published=false

→ 200 {"id":"<PHOTO_ID>","post_id":"..."}      # لم يُنشر شيء بعد
```

```http
POST https://graph.facebook.com/v21.0/{page-id}/feed
Content-Type: application/x-www-form-urlencoded
  message=<نص المنشور>
  attached_media[0]={"media_fbid":"<PHOTO_ID>"}

→ 200 {"id":"<PAGE_POST_ID>"}
```

- يحتاج توكن **صفحة** بصلاحية `pages_manage_posts` (`META_PAGE_TOKEN`).
- **الحد 10 ميجابايت** للصورة الواحدة؛ الملف الأكبر يُرفض قبل أي نداء برسالة تذكر الحجم والحد والمسار.
- الصور غير المنشورة تبقى على خوادم Meta نحو 24 ساعة، والنداءان يحدثان متتاليين مباشرة.
- لو فشل الرفع أو إنشاء المنشور: **لا يُنشر شيء**، والصف يفشل برسالة تسمّي السبب.
- لو كان للصف `extra_json.media_url` (رابط عام) فالمسار القديم يُستخدم ويُرسل الرابط بدل الملف.

---

## 7.6 بينترست: رفع الصورة base64
بدل رابط عام يمكن إرسال الملف نفسه داخل الطلب:

```http
POST https://api.pinterest.com/v5/pins
{ "board_id": "987654321012",
  "title": "…", "description": "…", "alt_text": "…", "link": "…",
  "media_source": { "source_type": "image_base64", "content_type": "image/png", "data": "<base64>" } }
```

- **الحد 20 ميجابايت** (حد Pinterest للصور)؛ الملف الأكبر يُرفض قبل الإرسال برسالة تذكر الحجم والحد والمسار.
- `content_type` يُستنتج من الامتداد (`png`/`jpeg`/`webp`/`gif`/`bmp`/`tiff`).
- لو وُجد `extra_json.media_url` فسيُستخدم `image_url` بدل base64 (أخف وأسرع).
- الفشل = لا نشر، والصف يفشل برسالته (مع تلميح 401/403 الخاص ببينترست).

---

## 7.7 فيسبوك: من توكن المستخدم القصير إلى توكن صفحة دائم

### الفخ الذي يقع فيه الجميع
Graph API Explorer يعطيك **توكن مستخدم قصير العمر** (ساعة أو ساعتان). توكن الصفحة المأخوذ منه
يموت معه، فتنجح أول مرة ثم تفشل بعد ساعة بـ401/403 بلا سبب واضح. الحل: بدّل التوكن القصير
بتوكن مستخدم **طويل العمر (~60 يومًا)**، ثم خُذ توكن الصفحة من `/me/accounts` — وهذا **لا ينتهي**
من تلقاء نفسه (يبقى حتى تغيير كلمة السر أو إلغاء الوصول).

### إنشاء التطبيق (مرة واحدة)
1. <https://developers.facebook.com> → **My Apps** → **Create App** → نوع **Business**.
2. أضف المنتج **Facebook Login for Business** (أو Login) وأضف الصفحة كأصل للتطبيق.
3. في **App settings → Basic** انسخ **App ID** و**App Secret** إلى `.env`
   (`FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`).
4. الصلاحيات المطلوبة: `pages_show_list` · `pages_manage_posts` · `pages_read_engagement`
   (التطبيق في وضع Development يكفيه أن تكون مدير الصفحة؛ لا حاجة لمراجعة التطبيق لاستخدامك الشخصي).
5. في Graph API Explorer اختر تطبيقك، أضف هذه الصلاحيات، ثم **Generate Access Token** ووافق على الصفحة.

### الأوامر
```bash
# 1) بدّل التوكن القصير واحصل على توكن الصفحة (يكتب .env.facebook بصلاحية 600)
npm run auth:facebook -- --token EAAB...
#    أو بدون --token ليلصقه عند الطلب:
npm run auth:facebook
#    لو عندك أكثر من صفحة: --page 2   (أو --page <page-id>)

# 2) الأسطر إلى .env
cat .env.facebook >> .env
npm start
```

ما يفعله السكربت بالترتيب:
1. `GET /oauth/access_token?grant_type=fb_exchange_token&client_id=…&client_secret=…&fb_exchange_token=<التوكن>` → توكن مستخدم طويل العمر + تاريخ انتهائه.
2. `GET /me/accounts?fields=id,name,access_token,tasks` → صفحاتك ومعرّفاتها وتوكناتها.
3. `GET /debug_token` لكل توكن صفحة → هل ينتهي؟ (`expires_at=0` = لا ينتهي) وما نطاقاته.
4. يطبع الأسطر ويكتب `.env.facebook`.

### الأسطر التي تُضاف إلى `.env`
```dotenv
FACEBOOK_APP_ID=1234567890
FACEBOOK_APP_SECRET=abcdef0123456789
META_USER_TOKEN=EAAB...long-lived
META_TOKEN_EXPIRES_AT=2027-02-16T09:12:00.000Z
META_PAGE_ID=1029384756
META_PAGE_TOKEN=EAAB...page
# توكن الصفحة لا ينتهي عادةً؛ إن كان له انتهاء يكتب السكربت:
# META_PAGE_TOKEN_EXPIRES_AT=2027-02-16T09:12:00.000Z
```
- توكن صفحة بلا انتهاء ⇒ الواجهة تقول «توكن صفحة لا ينتهي ✓».
- توكن صفحة له انتهاء ⇒ يظهر تحذير أعلى الشاشة قبل **7 أيام**، مثل لينكدإن.

### عندما يفشل النشر بـ403
```bash
npm run auth:facebook -- --debug --token <التوكن>
```
يطبع نوع التوكن (USER أم PAGE)، ومعرّف التطبيق، والنطاقات، وما الناقص منها للنشر، وهل ينتهي.
هكذا يُشخَّص الـ403 بدل تخمينه: غالبًا توكن مستخدم بدل توكن صفحة، أو نطاق `pages_manage_posts` ناقص.

---

## 8. التحويل إلى Android عبر Capacitor (خطوات APK)

> هذه الخطوات مكتوبة ومُراجَعة، لكنها **لم تُنفَّذ هنا** لعدم توفر Android SDK/JDK في بيئة البناء.
> الواجهة نفسها مُختبرة في متصفح حقيقي (Chromium) بلا أخطاء.

### 8.1 التهيئة (مرة واحدة)

```bash
npm i -D @capacitor/cli
npm i @capacitor/core @capacitor/android @capacitor/local-notifications @capacitor/preferences
npx cap init "OmniSchedule Studio" com.omnischedule.studio --web-dir=client
npx cap add android
npx cap sync android
```

`capacitor.config.json` موجود بالفعل بنفس القيم، لذا يكفي `npx cap add android`.

### 8.2 إعدادات أندرويد المطلوبة

في `android/app/src/main/AndroidManifest.xml` داخل `<manifest>`:

```xml
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />
<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
```

وداخل `<application>` أضف مستقبل استعادة التنبيهات بعد إعادة التشغيل:

```xml
<receiver android:exported="false"
    android:name="com.capacitorjs.plugins.localnotifications.LocalNotificationRestoreReceiver">
  <intent-filter>
    <action android:name="android.intent.action.BOOT_COMPLETED" />
  </intent-filter>
</receiver>
```

> على Android 13+ إن استخدمت `SCHEDULE_EXACT_ALARM` اطلب `AlarmManager.canScheduleExactAlarms()`،
> أو اكتفِ بـ`allowWhileIdle: true` (مضبوط في `notifications.js`).

### 8.3 الملفات والوسائط

- زر «اختيار ملف CSV» يستخدم `<input type="file">`، ويعمل في WebView عبر منتقي ملفات أندرويد.
- في وضع الموبايل تُحفظ الحالة في IndexedDB داخل WebView (تبقى بعد إغلاق التطبيق).
- تنزيل CSV/ZIP يستخدم Blob + `<a download>`؛ على أندرويد الحديث يذهب إلى مجلد التنزيلات.

### 8.4 البناء

```bash
npx cap sync android
cd android
./gradlew assembleDebug        # android/app/build/outputs/apk/debug/app-debug.apk
./gradlew assembleRelease      # يحتاج keystore
```

توقيع إصدار:

```bash
keytool -genkey -v -keystore omnischedule.keystore -alias omnischedule \
        -keyalg RSA -keysize 2048 -validity 10000
```

ثم `android/key.properties` (خارج git) و`signingConfigs` في `android/app/build.gradle`.

تثبيت على الجهاز: `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`

### 8.5 بعد كل تعديل في الواجهة

```bash
npx cap copy android && npx cap sync android
```

لا يوجد build للواجهة (Vanilla ES Modules)، لذا `copy` كافٍ.

---

## 9. الإعدادات والأمان

- **لا أسرار في الكود ولا في المستودع.** `.env.example` قالب فقط، و`.env` مستثنى في `.gitignore`.
- على الكمبيوتر: التوكنات في `.env`، و`GET /api/settings` يعيد **حالة** كل مفتاح
  (`{set: true/false}`) ولا يعيد قيمته أبدًا. النشر عبر API يتم داخل الخادم.
- على الموبايل: `settings.js` يستخدم `@capacitor/preferences` عند توفرها، وإلا `localStorage`
  (موسوم في الواجهة كمناسب للتجربة فقط). للإنتاج يُنصح بإضافة
  `@aparajita/capacitor-secure-storage` وتبديل الطبقة في `settings.js` فقط.
- الأفضلية العامة: `share_intent` / `draft_export` بلا توكنات إطلاقًا، و`api` عند الحاجة فقط.
- الخادم يستمع افتراضيًا على `127.0.0.1` فقط؛ لا تعرّضه على الشبكة بلا حماية.

صلاحيات التوكنات المطلوبة:

| المنصة | الصلاحية |
|---|---|
| فيسبوك | `pages_manage_posts`, `pages_read_engagement` (توكن صفحة طويل الأمد) |
| إكس | OAuth 2.0: `tweet.write`, `tweet.read`, `users.read` |
| لينكدإن | `w_member_social` (أو `w_organization_social` للصفحات) |
| بينترست | `boards:read`, `pins:read`, `pins:write` — مع **refresh token** (`npm run auth:pinterest`) بدل access token شهر واحد |
| بلوجر | نطاق `https://www.googleapis.com/auth/blogger` — مع **refresh token** (`npm run auth:google`) لا access token ساعة واحدة |

---

## 10. الاختبارات

```bash
npm test
```

تغطي: CSV (BOM/CRLF/الاقتباس/الأسطر المتعددة)، قواعد التحقق كاملة، كل مزود في كل نمط،
منطق الجدولة والتأجيل والمتأخرات، قواعد الدمج، التخزين، كاتب ZIP، و**اختبارا تكامل**
يشغّلان الخادم فعليًا على منفذ عشوائي ويستدعيان الـAPI (استيراد، تصدير، tick، إعدادات، 404).

واختبارات بلوجر تحديدًا (21 اختبارًا):
- `tests/google-auth.test.js` — تبادل refresh token، التخزين المؤقت حتى قرب الانتهاء، `forceRefresh`،
  الرجوع إلى access token ثابت، ورسائل `invalid_grant` (بـ`fetch` مزيّف، بلا اتصال بـGoogle).
- `tests/blogger-refresh.test.js` — تكامل كامل: **refresh token فقط** بلا access token، مع
  `GOOGLE_TOKEN_ENDPOINT` و`BLOGGER_API_BASE` موجّهين إلى خادم وهمي محلي؛ يتحقق أن
  التوكن يُبادل مرة واحدة ويُخزَّن، وأن `Authorization: Bearer` يُرسل، وأن `content` يصل
  **حرفيًا كما هو**، وأن `isDraft=false/true` محترم، وأن السجلات لا تسرّب أي سر.
- `tests/seo.test.js` — تطبيع الكلمات والروابط الداخلية، دمجها الحتمي، نص بلوك SEO وحقوله،
  وتصدير Markdown.
- `tests/fields.test.js` — حقول المزودات: الأنواع، القيم الافتراضية، وتحويل ما يُكتب في الواجهة
  إلى `extra_json` الصحيح (بما فيها القوائم و`نص|رابط`).
- `tests/pinterest-auth.test.js` (9) — تبادل refresh token بـBasic auth، التخزين حتى قرب
  الانتهاء (30 يومًا)، تدوير التوكن وحفظه بصلاحية 600، الرجوع إلى access token ثابت،
  `invalid_grant`، وإيقاف `continuous_refresh`.
- `tests/pinterest-publish.test.js` (5 تكامل) — بينترست بـrefresh token فقط مع خادم وهمي:
  التوكن يُبادل مرة واحدة، `Bearer` يُرسل إلى `/v5/pins`، `board_id`/`media_source` صحيحة،
  والتوكن المدوّر يُحفظ على القرص.
- `tests/ui/bulk-builder.mjs` — **اختبار واجهة حقيقي** في Chromium: اختيار بلوجر يُظهر الحقول
  المسمّاة، تعبئتها تنتج `extra_json` الصحيح، وبلوجر لا يحتاج الصندوق الخام. يحتاج
  `npm i -D puppeteer-core` وChrome؛ بدونهما يُتخطّى برسالة واضحة.
- `tests/media.test.js` (11) — مسار الصورة: اسم ملف داخل مجلد الوسائط، مسار مطلق (بصيغة Windows أيضًا)،
  منع الخروج خارج المجلد بـ`..`، رسالة واضحة تسمّي ما بحث عنه، وقاعدة المنع لكل منصة تدعم الوسائط.
- تحقق إنشاء الصف (داخل `tests/linkedin-publish.test.js` و`tests/ui/bulk-builder.mjs`): الاستيراد يرفض
  الصف ذا الصورة المفقودة ويسمّيه في التقرير، ومنشئ الدفعات يعطّل الإضافة، والمنشور المنشور مسبقًا
  لا يُرسل ثانية (409) عند إعادة المحاولة، وصورة مفقودة = صفر نداء نشر.
- `tests/linkedin-auth.test.js` (8) — توكن ثابت صالح/منتهٍ (`LINKEDIN_TOKEN_EXPIRED` مع خطوة إعادة
  تفويض)، نافذة التحذير 7 أيام، تبادل refresh token إن وُجد، حفظ التوكن المدوّر بصلاحية 600،
  اختيار `author_urn` (صف ثم `.env` ثم رفض غير الصالح)، وعدم تسريب أي سر في الحالة.
- `tests/facebook-auth.test.js` (9) — تبادل `fb_exchange_token` (بمعاملاته الصحيحة)، قراءة
  `/me/accounts` بالتوكن الطويل، `debug_token` (توكن دائم `expires_at=0` مقابل توكن بتاريخ انتهاء،
  والنطاقات الناقصة)، حالة الواجهة (لا ينتهي / تحذير 7 أيام / منتهٍ)، وتشغيل السكربت فعليًا على
  خادم وهمي: يكتب `.env.facebook` بصلاحية 600 بالأسطر الصحيحة، و`--debug` لا يكتب شيئًا.
- `tests/facebook-publish.test.js` (5، تكامل) — خادم Graph وهمي: جسم `multipart/form-data` يحتوي
  `source` بالبايتات و`published=false`، ثم `/feed` بـ`attached_media[0]={"media_fbid":…}`،
  مسار مطلق يعمل، ملف اختفى بعد الاستيراد = صفر نداء، وملف 11 ميجابايت يُرفض قبل الإرسال.
- `tests/pinterest-publish.test.js` (5، تكامل) — خادم Pinterest وهمي: `media_source` من نوع
  `image_base64` مع `content_type` صحيح، وفكّ الترميز يعيد بايتات الملف نفسها، ومسار مطلق،
  وملف 21 ميجابايت يُرفض قبل الإرسال، وملف مفقود = صفر نداء.
- `tests/pinterest-refresh.test.js` (5، تكامل) — مسار الرابط العام مع refresh token فقط (كما في 1.4.0).
- `tests/linkedin-publish.test.js` (10، تكامل) — خادم لينكدإن وهمي: شكل جسم `POST /rest/posts`
  حرفيًا (`author`, `commentary`, `visibility`, `distribution`, `lifecycleState`, `isReshareDisabledByAuthor`)،
  هيدرا `LinkedIn-Version` و`X-Restli-Protocol-Version` في كل نداء، `urn:li:organization:` من الصف
  مقابل `urn:li:person:` من `.env`، مسار الصورة الثلاثي (register → PUT بالبايتات → ربطها)،
  مسار صورة بمسار مطلق، **منع النشر تمامًا** عند صورة مفقودة (422 ولا نداء `/rest/posts`)،
  رفض صف الاستيراد ذي الصورة المفقودة مع تسميته، منع الملف المحلي لفيسبوك/بينترست/إكس،
  منع إعادة إرسال منشور منشور (409)، قراءة `x-restli-id`، رسالة 426 الصريحة، وتحذير الانتهاء
  عبر `/api/auth/linkedin`.
- `tests/blogger-swap.test.js` — حيلة الرابط: طلبان بالترتيب (POST بعنوان الرابط ثم PUT
  بالعنوان الحقيقي)، محتوى متطابق في الاثنين، وفشل الطلب الثاني يظهر 502 صريحًا مع الرابط
  ويعلّم المنشور `failed`.

---

## 11. حدود معروفة

- أنماط `api` تبني الطلب وتنفّذه فقط عند وجود توكن صالح؛ لم يُجرَّب أي نشر حقيقي على
  منصات فعلية (لا حسابات ولا توكنات في بيئة التطوير).
- واتساب بلا API نشر (قرار المنصة)؛ دائمًا `share_intent`.
- بلوجر يحتاج محتوى/صورًا داخل HTML أو مصدرًا عامًا؛ فيسبوك وبينترست يقبلان الملف المحلي الآن (بحدود 10 و20 ميجابايت).
- توكن صفحة فيسبوك عادةً دائم، لكنه يسقط إذا غيّر كلمة سر حسابه أو ألغى صلاحية التطبيق — عندها `npm run auth:facebook` مرة أخرى.
- إكس لا يرفع وسائط عبر هذا التطبيق؛ الصف الذي فيه `media_ref` يفشل بدل النشر نصًا.
- لينكدإن: التوكن ~60 يومًا و`refresh_token` غير مضمون في المنتجات self-serve — الواجهة تنبّه
  قبل 7 أيام من الانتهاء وتطلب إعادة `npm run auth:linkedin`. لم يُجرَّب نشر حقيقي (لا حساب).
- خطوات Capacitor/APK موثّقة لكن غير منفَّذة (تحتاج Android SDK/JDK).
- دقة إشعارات أندرويد قد تتأثر بوضع توفير الطاقة في بعض الشركات المصنّعة.

---

## 12. استكشاف الأخطاء

| المشكلة | الحل |
|---|---|
| `EADDRINUSE` | غيّر `PORT` في `.env` |
| «SQLite غير متاح» | Node < 22.5 → استخدم `OMNI_STATE_DRIVER=json` |
| Excel يظهر العربية مشوّهة | استورد الملف عبر Data → From Text/CSV واختر UTF-8 (الملف نفسه سليم بـBOM) |
| الإشعارات لا تظهر في المتصفح | زر «تفعيل الإشعارات» + إعدادات الموقع في المتصفح |
| لينكدإن: `HTTP 426` | `LinkedIn-Version` قديمة/غير مدعومة → `LINKEDIN_VERSION=202601` أو أحدث ثم أعد التشغيل |
| لينكدإن: `HTTP 401` | التوكن منتهٍ أو ملغى → `npm run auth:linkedin` ثم `cat .env.linkedin >> .env` |
| لينكدإن: `HTTP 403` | النطاق `w_member_social` ناقص أو المنتج «Share on LinkedIn» غير مضاف للتطبيق |
| «لم أضف الصف: الصورة المطلوبة غير موجودة» | صحّح `media_ref` ثم أعد الاستيراد/المعاينة — الصف لم يُضف أصلًا، والرسالة تذكر المسار الذي بحث فيه |
| «حجم الصورة … وFacebook يقبل حتى 10 ميجابايت» | صغّر الصورة (أو استخدم رابطًا عامًا في `extra_json.media_url`) |
| «حجم الصورة … وPinterest يقبل حتى 20 ميجابايت» | صغّر الصورة أو استخدم `extra_json.media_url` |
| «نُشر بالفعل — لن أرسله مرة أخرى» | حماية من التكرار: المنشور حالته `published`. أنشئ صفًا جديدًا بمعرّف جديد لو أردت نسخة ثانية |
| لينكدإن: `invalid_redirect_uri` | أضف `http://127.0.0.1:53684/callback` في Auth داخل التطبيق |
| «لا يوجد توكن» عند النشر | أضف التوكن في `.env` أو استخدم `share_intent` عبر `extra_json.mode` |
| بلوجر: `invalid_grant` / انتهى بعد ساعة | استخدم refresh token: `npm run auth:google` ثم أعد تشغيل السيرفر |
| بلوجر: `redirect_uri_mismatch` | أضف `http://127.0.0.1:53682/oauth2callback` في Authorized redirect URIs أو استخدم OAuth client نوع Desktop |
| بلوجر: `403` أو «Blogger API has not been used» | فعّل Blogger API v3 في المشروع نفسه، وتأكد أن بريدك مضاف في Test users |
| بلوجر: «الرابط المختصر» لا يظهر في المنشور | بلوجر لا يقبل رابطًا مخصصًا؛ انسخه من بلوك SEO، أو فعّل `permalink_title_swap` |
| بلوجر: فشل تعديل العنوان بعد النشر | المنشور حيّ بعنوان مؤقت — افتح الرابط (يظهر في الخطأ) وصحّح العنوان يدويًا |
| بينترست: `403 PINNER_DATA_ACCESS_DENIED` | حساب Business، أو تطبيق مسجّل قبل 2026-09-14؛ راجع النطاقات وRedirect URI |
| بينترست: `invalid_grant` | التوكن أُلغي/انتهى أو من تطبيق آخر → `npm run auth:pinterest` من جديد |
| بينترست: `board_id` غير معروف | `npm run pinterest:boards` يطبع المعرّفات |
