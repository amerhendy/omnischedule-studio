/**
 * Service worker: caches the app shell so the PWA (and the Capacitor WebView)
 * works offline. API calls always go to the network.
 */
const CACHE = 'omnischedule-v1';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './src/core/csv.js',
  './src/core/schema.js',
  './src/core/scheduler.js',
  './src/core/merge.js',
  './src/core/store.js',
  './src/core/store-base.js',
  './src/core/store-memory.js',
  './src/core/store-idb.js',
  './src/core/store-api.js',
  './src/core/settings.js',
  './src/core/notifications.js',
  './src/core/http.js',
  './src/core/zip.js',
  './src/core/util.js',
  './src/core/providers/index.js',
  './src/core/providers/_shared.js',
  './src/core/providers/facebook.js',
  './src/core/providers/whatsapp.js',
  './src/core/providers/x.js',
  './src/core/providers/blogger.js',
  './src/core/providers/linkedin.js',
  './src/core/providers/pinterest.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/api/') || event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request).then((cached) => cached ?? fetch(event.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match('./index.html'))),
  );
});

// Tapping a local notification focuses the app (Capacitor forwards this event).
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => (list.length ? list[0].focus() : self.clients.openWindow('./'))));
});
