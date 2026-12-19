/**
 * OmniSchedule Studio - desktop server.
 * Serves the PWA client and a small JSON API over the same shared core the
 * Android build uses. No dependencies: node:http + node:sqlite only.
 */
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { registry } from '../client/src/core/providers/index.js';
import { env, envInt, ROOT, loadEnv } from './env.js';
import { openStore } from './state-store.js';
import { DesktopNotifier } from './notifier.js';
import { createApi } from './api.js';
import { serveStatic } from './static.js';

loadEnv();

const PORT = envInt('PORT', 4317);
const HOST = env('HOST', '127.0.0.1');
const CLIENT_DIR = resolve(ROOT, 'client');
const MEDIA_DIR = resolve(ROOT, env('MEDIA_DIR', './sample/media'));
const GRACE = envInt('OVERDUE_GRACE_MIN', 60);
const TICK_SECONDS = envInt('NOTIFY_TICK_SECONDS', 20);

const sse = new Set();

// One account per platform: these .env ids fill CSV rows that leave them blank.
const platformDefaults = Object.fromEntries(
  Object.entries({
    facebook: { page_id: env('META_PAGE_ID', '') },
    pinterest: { board_id: env('PINTEREST_BOARD_ID', '') },
    linkedin: { author_urn: env('LINKEDIN_AUTHOR_URN', '') },
    blogger: { blog_id: env('BLOGGER_BLOG_ID', '') },
  })
    .map(([platform, fields]) => [platform, Object.fromEntries(Object.entries(fields).filter(([, v]) => String(v).trim() !== ''))])
    .filter(([, fields]) => Object.keys(fields).length > 0),
);

const store = await openStore({ registry, driver: env('OMNI_STATE_DRIVER', 'auto'), dataDir: env('OMNI_DATA_DIR', './data'), platformDefaults });

const notifier = new DesktopNotifier({
  store,
  graceMinutes: GRACE,
  onEvent: (event) => {
    const payload = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const res of sse) {
      try { res.write(payload); } catch { sse.delete(res); }
    }
  },
});

const api = createApi({ store, registry, notifier, sse, config: { mediaDir: MEDIA_DIR, graceMinutes: GRACE } });

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? `${HOST}:${PORT}`}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const handled = await api(req, res, url);
      if (!handled) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":"not found"}'); }
      return;
    }
    if (serveStatic(req, res, url, CLIENT_DIR)) return;
    // Single page app fallback
    if (serveStatic(req, res, new URL('/index.html', url), CLIENT_DIR)) return;
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('404');
  } catch (error) {
    console.error('[server]', error);
    if (!res.headersSent) { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: error.message })); }
  }
});

server.listen(PORT, HOST, () => {
  notifier.start(TICK_SECONDS);
  const shown = HOST === '0.0.0.0' ? 'localhost' : HOST;
  console.log('');
  console.log('  OmniSchedule Studio');
  console.log(`  الواجهة:      http://${shown}:${PORT}`);
  console.log(`  التخزين:      ${store.driver} (${env('OMNI_DATA_DIR', './data')})`);
  console.log(`  المزودات:     ${registry.ids().join(', ')}`);
  console.log(`  الإشعارات:    كل ${TICK_SECONDS} ثانية، وسماحية التأخير ${GRACE} دقيقة`);
  console.log('');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    notifier.stop();
    server.close();
    await store.close?.();
    process.exit(0);
  });
}
