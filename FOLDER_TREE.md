# OmniSchedule Studio — شجرة المجلدات

```
omnischedule-studio/
├── package.json                  # بلا أي تبعيات للتشغيل على الكمبيوتر (Node 20.11+)
├── capacitor.config.json         # إعداد Capacitor (webDir = client)
├── .env.example                  # قالب المتغيرات والتوكنات (لا أسرار في المستودع)
├── .env.blogger                  # (يُنشأ بـauth:google) أسطر بلوجر — مستثنى في .gitignore
├── .gitignore
├── README.md
├── FOLDER_TREE.md                # هذا الملف
│
├── server/                       # خادم الكمبيوتر (Node فقط، بدون Express)
│   ├── index.js                  # نقطة التشغيل: static + API + notifier loop
│   ├── api.js                    # كل مسارات /api/* (استيراد، تصدير، حالات، تنفيذ، SSE)
│   ├── state-store.js            # SQLite (node:sqlite) أو JSON — كلاهما يرث BaseStore
│   ├── notifier.js               # دورة الإشعارات على الكمبيوتر (كل 20 ثانية افتراضيًا)
│   ├── google-auth.js            # تبادل refresh token بـaccess token وتخزينه مؤقتًا (بلوجر)
│   ├── blogger-publish.js        # حيلة الرابط: نشر بعنوان مؤقت ثم تعديل العنوان (طلبان)
│   ├── pinterest-auth.js         # تبادل refresh token (Basic auth) + حفظ التوكن المدوّر
│   ├── linkedin-auth.js          # توكن لينكدإن: ثابت أو refresh، حالة الانتهاء، اختيار author URN
│   ├── linkedin-publish.js       # POST /rest/posts + Images API (register → PUT → ربط)؛ صورة ناقصة = لا نشر
│   ├── facebook-auth.js          # تبادل fb_exchange_token، /me/accounts، /debug_token، حالة الانتهاء
│   ├── facebook-publish.js       # رفع الصورة multipart (published=false) ثم /feed بـ attached_media
│   ├── pinterest-publish.js      # media_source من نوع image_base64 (حد 20 ميجابايت)
│   ├── media.js                  # حل media_ref (اسم في media/ أو مسار مطلق) وقاعدتا التحقق عند الإضافة والنشر
│   ├── static.js                 # تقديم client/ مع حماية من الخروج خارج المجلد
│   └── env.js                    # قارئ .env صغير + لقطة "مضبوط/غير مضبوط" للتوكنات
│
├── client/                       # واجهة الويب/PWA/WebView (HTML+CSS+JS خام، بلا build)
│   ├── index.html                # الشاشات الست (منشئ، جدول، استيراد/تصدير، محاكي، منصات، إعدادات)
│   ├── styles.css                # تصميم RTL كامل
│   ├── app.js                    # منطق الواجهة (يستخدم النواة نفسها في كل بيئة)
│   ├── manifest.webmanifest      # بيانات PWA
│   ├── sw.js                     # Service Worker (عمل دون اتصال + نقر الإشعار)
│   ├── icons/                    # أيقونات 192 و512
│   └── src/core/                 # ← النواة المشتركة بين الكمبيوتر والموبايل
│       ├── csv.js                # قراءة/كتابة RFC 4180 + UTF-8 BOM + CRLF
│       ├── schema.js             # عقد الأعمدة + كل قواعد التحقق
│       ├── scheduler.js          # حساب وقت التنبيه، الحالات، التأجيل، المتأخرات
│       ├── merge.js              # قواعد الدمج: لا فقدان لحالة أي منشور
│       ├── store-base.js         # كل العمليات فوق أي تخزين (readAll/writeAll فقط)
│       ├── store-memory.js       # تخزين في الذاكرة (اختبارات + محاكي CLI)
│       ├── store-idb.js          # IndexedDB (متصفح / PWA / WebView)
│       ├── store-api.js          # عميل يتحدث مع خادم الكمبيوتر (نفس الحالة)
│       ├── store.js              # اختيار التخزين تلقائيًا حسب البيئة
│       ├── settings.js           # طبقة المفاتيح (server / Capacitor / localStorage)
│       ├── notifications.js      # إشعارات محلية: Capacitor أو Web Notification أو console
│       ├── http.js               # المكان الوحيد الذي ينفّذ طلب نشر فعلي (API mode)
│       ├── fields.js             # تحويل حقول المزودات إلى نماذج (نص/نص طويل/قائمة/مربع اختيار)
│       ├── seo.js                # حقول SEO اليدوية + بلوك جاهز للنسخ + دمج الروابط الداخلية
│       ├── zip.js                # كاتب ZIP بدون مكتبات (حزمة CSV + وسائط)
│       ├── util.js               # تواريخ ISO مع Offset، أدوات صغيرة
│       └── providers/            # ← مزودو المنصات (ملف لكل منصة)
│           ├── index.js          # السجل + شرح العقد + كيف تضيف منصة جديدة
│           ├── _shared.js        # أدوات مشتركة للتحقق وصياغة المسودات
│           ├── facebook.js
│           ├── whatsapp.js
│           ├── x.js
│           ├── blogger.js
│           ├── linkedin.js
│           └── pinterest.js
│
├── scripts/                      # أدوات سطر أوامر
│   ├── validate-csv.js           # تحقق من ملف CSV (كود خروج 0/1) — للـCI
│   ├── simulate-notifications.js # محاكي الإشعارات بالساعة الافتراضية
│   ├── google-auth.js            # تفويض بلوجر (loopback 53682) وحفظ .env.blogger
│   ├── pinterest-auth.js         # تفويض بينترست (loopback 53683) وحفظ .env.pinterest
│   ├── pinterest-boards.js       # يعرض اللوحات ومعرّف كل واحدة
│   ├── linkedin-auth.js          # تفويض لينكدإن (loopback 53684) وحفظ .env.linkedin
│   ├── facebook-auth.js          # توكن صفحة فيسبوك: تبادل + صفحات + --debug، وحفظ .env.facebook
│   └── make-sample-csv.js        # يولّد sample/posts.sample.csv
│
├── sample/
│   ├── posts.sample.csv          # 6 صفوف جاهزة (بلوجر كمسودة + حقول SEO)
│   └── media/sample.png          # صورة تجريبية لـ media_ref
│
├── tests/                        # node --test (169 اختبارًا) + اختبار واجهة
│   ├── csv.test.js
│   ├── schema.test.js
│   ├── providers.test.js
│   ├── scheduler.test.js
│   ├── merge.test.js
│   ├── store.test.js
│   ├── zip.test.js
│   ├── server.test.js            # اختبار تكاملي: يشغّل الخادم فعليًا ويستخدم الـAPI
│   ├── google-auth.test.js       # تبادل/تخزين refresh token (fetch مزيّف، بلا Google)
│   ├── blogger-refresh.test.js   # تكامل: refresh token فقط + خادم Google وهمي محلي
│   ├── seo.test.js               # حقول SEO، دمج الروابط الداخلية، نص البلوك وتصدير Markdown
│   ├── blogger-swap.test.js      # تكامل: حيلة الرابط (POST ثم PUT) وفشل التعديل
│   ├── fields.test.js            # أنواع حقول المزودات وتحويلها إلى extra_json
│   ├── pinterest-auth.test.js    # تبادل/تدوير refresh token (fetch مزيّف)
│   ├── pinterest-refresh.test.js # تكامل: بينترست بـrefresh token + رابط عام
│   ├── pinterest-publish.test.js # تكامل: رفع base64 + حد 20 ميجابايت
│   ├── facebook-publish.test.js  # تكامل: multipart + attached_media + حد 10 ميجابايت
│   ├── facebook-auth.test.js     # تبادل fb_exchange_token + الصفحات + debug_token + السكربت
│   ├── linkedin-auth.test.js     # انتهاء التوكن، نافذة التحذير، refresh، حفظ التوكن المدوّر
│   ├── media.test.js             # مسار الصورة: اسم/مسار مطلق/منع الخروج، ومنع النشر بلا صورة
│   ├── linkedin-publish.test.js  # تكامل: /rest/posts + الهيدرات + مسار الصور + منع النشر بلا صورة
│   ├── ui/bulk-builder.mjs       # اختبار واجهة في Chromium (npm run test:ui)
│   └── helpers/free-port.js      # منفذ حر من النظام لاختبارات التكامل (بلا تصادم)
│
├── data/                         # (يُنشأ تلقائيًا) state: sqlite أو state.json
└── android/                      # (يُنشأ لاحقًا بواسطة npx cap add android)
```
