/**
 * JSON API used by the browser client when it is served by this server, and by
 * the CLI tools. Every handler is a thin wrapper: validation and merging live in
 * the shared core, so the API can never drift from the browser logic.
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { createZip } from '../client/src/core/zip.js';
import { STATUSES, postsToCsv, COLUMNS, applyPlatformDefaults } from '../client/src/core/schema.js';
import { performRequest, hasAuth } from '../client/src/core/http.js';
import { wantsTitleSwap } from '../client/src/core/seo.js';
import { publishBloggerWithTitleSwap } from './blogger-publish.js';
import { bloggerIsDraft } from '../client/src/core/providers/blogger.js';
import { settingsSnapshot, settingsValues, env } from './env.js';
import { getGoogleAccessToken, googleAuthStatus } from './google-auth.js';
import { getPinterestAccessToken, pinterestAuthStatus } from './pinterest-auth.js';
import { getLinkedInAccessToken, linkedinAuthStatus } from './linkedin-auth.js';
import { publishLinkedInPost } from './linkedin-publish.js';
import { checkPublishMedia, checkRowMedia, mediaSourceFor, publicMediaUrl } from './media.js';
import { publishFacebookPhotoPost } from './facebook-publish.js';
import { publishPinterestPin } from './pinterest-publish.js';
import { facebookAuthStatus } from './facebook-auth.js';

const MAX_BODY = 8 * 1024 * 1024;

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(payload);
}

/** Creation-time media verdict for a row: null when fine, {error, hint} when the picture is missing. */
function rowMediaCheck(post, mediaDir) {
  const result = checkRowMedia(post, { mediaDir });
  return result.ok ? null : { error: result.error, hint: result.hint };
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('حجم الطلب كبير جدًا');
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(text); } catch { throw new Error('الطلب ليس JSON صالحًا'); }
}

/**
 * @param {{store:object, registry:object, notifier:object, config:object, sse:Set}} ctx
 */
export function createApi(ctx) {
  const { store, registry, notifier, config, sse } = ctx;

  function broadcast(event) {
    const payload = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const res of sse) {
      try { res.write(payload); } catch { sse.delete(res); }
    }
  }

  return async function handle(req, res, url) {
    const path = url.pathname;
    if (!path.startsWith('/api/')) return false;
    const method = req.method ?? 'GET';

    try {
      if (path === '/api/health' && method === 'GET') {
        json(res, 200, { ok: true, app: 'OmniSchedule Studio', version: '1.7.0', driver: store.driver, providers: registry.ids(), time: new Date().toISOString() });
        return true;
      }

      if (path === '/api/providers' && method === 'GET') {
        json(res, 200, { providers: registry.list() });
        return true;
      }

      if (path === '/api/auth/facebook' && method === 'GET') {
        json(res, 200, {
          status: facebookAuthStatus(settingsValues()),
          hint: 'شغّل npm run auth:facebook مرة واحدة للحصول على توكن صفحة دائم (أو --debug لفحص توكن).',
        });
        return true;
      }

      if (path === '/api/auth/linkedin' && method === 'GET') {
        json(res, 200, {
          status: linkedinAuthStatus(settingsValues()),
          hint: 'شغّل npm run auth:linkedin مرة واحدة (نطاق w_member_social)؛ التوكن يعيش ~60 يومًا.',
        });
        return true;
      }

      if (path === '/api/auth/linkedin/refresh' && method === 'POST') {
        try {
          const result = await getLinkedInAccessToken({ settings: settingsValues(), forceRefresh: true });
          json(res, 200, { ok: true, source: result.source, expires_at: result.expires_at, expires_in: result.expires_in, rotated: result.rotated, days_left: result.days_left });
        } catch (error) {
          json(res, 400, { ok: false, error: error.message, code: error.code ?? null });
        }
        return true;
      }

      if (path === '/api/auth/pinterest' && method === 'GET') {
        json(res, 200, {
          status: pinterestAuthStatus(settingsValues()),
          hint: 'شغّل npm run auth:pinterest مرة واحدة، ثم npm run pinterest:boards لمعرفة board_id.',
        });
        return true;
      }

      if (path === '/api/auth/pinterest/refresh' && method === 'POST') {
        try {
          const result = await getPinterestAccessToken({ settings: settingsValues(), forceRefresh: true });
          json(res, 200, { ok: true, source: result.source, expires_at: result.expires_at, expires_in: result.expires_in, rotated: result.rotated, refresh_expires_in: result.refresh_expires_in });
        } catch (error) {
          json(res, 400, { ok: false, error: error.message, code: error.code ?? null });
        }
        return true;
      }

      if (path === '/api/auth/google' && method === 'GET') {
        json(res, 200, {
          status: googleAuthStatus(settingsValues()),
          hint: 'شغّل npm run auth:google مرة واحدة للحصول على BLOGGER_REFRESH_TOKEN.',
        });
        return true;
      }

      if (path === '/api/auth/google/refresh' && method === 'POST') {
        try {
          const result = await getGoogleAccessToken({ settings: settingsValues(), forceRefresh: true });
          json(res, 200, { ok: true, source: result.source, expires_at: result.expires_at, expires_in: result.expires_in });
        } catch (error) {
          json(res, 400, { ok: false, error: error.message, code: error.code ?? null });
        }
        return true;
      }

      if (path === '/api/settings' && method === 'GET') {
        json(res, 200, {
          settings: settingsSnapshot(),
          note: 'تُعرض حالة التوكنات فقط (مضبوط/غير مضبوط) ولا تُعاد قيمها أبدًا. تُقرأ من .env.',
        });
        return true;
      }

      if (path === '/api/posts' && method === 'GET') {
        const posts = await store.list({
          platform: url.searchParams.get('platform'),
          status: url.searchParams.get('status'),
          q: url.searchParams.get('q'),
          from: url.searchParams.get('from'),
          to: url.searchParams.get('to'),
        });
        json(res, 200, { count: posts.length, posts });
        return true;
      }

      if (path === '/api/posts' && method === 'POST') {
        const body = await readBody(req);
        if (!body.post?.post_id) { json(res, 400, { error: 'post.post_id مطلوب' }); return true; }
        const media = rowMediaCheck(body.post, config.mediaDir);
        if (media) { json(res, 422, { blocked: 'media', error: media.error, hint: media.hint }); return true; }
        const post = await store.addPost(body.post, { now: body.now ? new Date(body.now) : new Date(), source: 'api' });
        broadcast({ type: 'changed', at: new Date().toISOString(), post_id: post.post_id });
        json(res, 201, { post });
        return true;
      }

      if (path === '/api/stats' && method === 'GET') {
        json(res, 200, await store.stats());
        return true;
      }

      if (path === '/api/schedule' && method === 'GET') {
        json(res, 200, { rows: await store.scheduleTable() });
        return true;
      }

      if (path === '/api/posts/import' && method === 'POST') {
        const body = await readBody(req);
        const dryRun = url.searchParams.get('dryRun') === '1' || body.dryRun === true;
        const now = body.now ? new Date(body.now) : new Date();
        let result;
        if (typeof body.csv === 'string') {
          result = await store.importCsvText(body.csv, { now, dryRun, source: body.source ?? 'api-import', mediaCheck: (post) => rowMediaCheck(post, config.mediaDir) });
        } else if (Array.isArray(body.posts)) {
          result = dryRun
            ? await store.importPosts(body.posts, { now, source: body.source ?? 'api-import', mediaCheck: (post) => rowMediaCheck(post, config.mediaDir), dryRun: true })
            : await store.importPosts(body.posts, { now, source: body.source ?? 'api-import', mediaCheck: (post) => rowMediaCheck(post, config.mediaDir) });
        } else {
          json(res, 400, { error: 'أرسل { csv: "..." } أو { posts: [...] }' });
          return true;
        }
        if (!dryRun && result.ok) broadcast({ type: 'changed', at: new Date().toISOString() });
        json(res, result.ok ? 200 : 422, result);
        return true;
      }

      if (path === '/api/posts/export.csv' && method === 'GET') {
        const csv = await store.exportCsv({ status: url.searchParams.get('status'), platform: url.searchParams.get('platform') });
        res.writeHead(200, {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': 'attachment; filename="posts.csv"',
          'cache-control': 'no-store',
        });
        res.end(csv);
        return true;
      }

      if (path === '/api/posts/export.zip' && method === 'GET') {
        const posts = await store.list({});
        const csv = postsToCsv(posts);
        const entries = [
          { name: 'posts.csv', data: csv },
          { name: 'manifest.json', data: `${JSON.stringify({ app: 'OmniSchedule Studio', exported_at: new Date().toISOString(), count: posts.length, columns: COLUMNS }, null, 2)}\n` },
        ];
        const added = new Set();
        for (const post of posts) {
          const ref = post.media_ref;
          if (!ref || added.has(ref)) continue;
          const file = resolve(config.mediaDir, basename(ref));
          if (existsSync(file) && statSync(file).isFile()) {
            entries.push({ name: `media/${basename(ref)}`, data: new Uint8Array(readFileSync(file)) });
            added.add(ref);
          }
        }
        const zip = createZip(entries);
        res.writeHead(200, {
          'content-type': 'application/zip',
          'content-disposition': 'attachment; filename="omnischedule-bundle.zip"',
          'content-length': String(zip.length),
          'cache-control': 'no-store',
        });
        res.end(Buffer.from(zip));
        return true;
      }

      if (path === '/api/notify/tick' && method === 'POST') {
        const body = await readBody(req);
        const result = await notifier.tick(body.now ? new Date(body.now) : new Date());
        broadcast({ type: 'changed', at: new Date().toISOString() });
        json(res, 200, result);
        return true;
      }

      if (path === '/api/notify/preview' && method === 'POST') {
        const body = await readBody(req);
        const plan = await store.preview({ now: body.now ? new Date(body.now) : new Date(), graceMinutes: body.graceMinutes ?? config.graceMinutes });
        json(res, 200, plan);
        return true;
      }

      if (path === '/api/events' && method === 'GET') {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        });
        res.write(`event: hello\ndata: ${JSON.stringify({ at: new Date().toISOString(), recent: notifier.recent })}\n\n`);
        sse.add(res);
        const keepAlive = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* closed */ } }, 25000);
        req.on('close', () => { clearInterval(keepAlive); sse.delete(res); });
        return true;
      }

      // Creation-time media check for the Bulk Builder and any API client.
      if (path === '/api/media/check' && method === 'POST') {
        const body = await readBody(req);
        const items = Array.isArray(body.items) ? body.items : [body];
        const results = items.map((item, index) => {
          const post = {
            post_id: item.post_id ?? `item-${index + 1}`,
            platform: item.platform ?? '',
            media_ref: item.media_ref ?? '',
            extra: item.extra ?? {},
          };
          const verdict = checkRowMedia(post, { mediaDir: config.mediaDir });
          return {
            post_id: post.post_id,
            ok: verdict.ok,
            kind: verdict.media?.kind ?? 'none',
            path: verdict.media?.path ?? verdict.media?.url ?? null,
            error: verdict.ok ? null : verdict.error,
            hint: verdict.ok ? null : verdict.hint,
          };
        });
        json(res, 200, { ok: results.every((r) => r.ok), media_dir: config.mediaDir, results });
        return true;
      }

      const statusMatch = path.match(/^\/api\/posts\/([^/]+)\/status$/);
      if (statusMatch && method === 'POST') {
        const body = await readBody(req);
        if (!STATUSES.includes(body.status)) { json(res, 400, { error: `status يجب أن يكون أحد: ${STATUSES.join(', ')}` }); return true; }
        const post = await store.setStatus(decodeURIComponent(statusMatch[1]), body.status, {
          note: body.note ?? '',
          now: body.now ? new Date(body.now) : new Date(),
          source: body.source ?? 'api',
        });
        broadcast({ type: 'changed', at: new Date().toISOString(), post_id: post.post_id });
        json(res, 200, { post });
        return true;
      }

      const snoozeMatch = path.match(/^\/api\/posts\/([^/]+)\/snooze$/);
      if (snoozeMatch && method === 'POST') {
        const body = await readBody(req);
        const post = await store.snooze(decodeURIComponent(snoozeMatch[1]), body.minutes ?? 10, {
          note: body.note ?? '',
          now: body.now ? new Date(body.now) : new Date(),
        });
        broadcast({ type: 'changed', at: new Date().toISOString(), post_id: post.post_id });
        json(res, 200, { post });
        return true;
      }

      // Build (and, in api mode with a token, actually send) the payload for one post.
      const executeMatch = path.match(/^\/api\/posts\/([^/]+)\/execute$/);
      if (executeMatch && method === 'POST') {
        const stored = await store.get(decodeURIComponent(executeMatch[1]));
        if (!stored) { json(res, 404, { error: 'المنشور غير موجود' }); return true; }
        // A published row is never sent again by accident: retrying after a partial
        // failure must not re-post to a destination that already succeeded.
        if (stored.status === 'published' && url.searchParams.get('force') !== '1') {
          json(res, 409, {
            executed: false, blocked: 'already_published',
            error: 'هذا المنشور نُشر بالفعل — لن أرسله مرة أخرى حتى لا يتكرر على المنصة.',
            hint: 'لو أردت نسخة ثانية عن قصد، استخدم منشورًا جديدًا بمعرّف جديد (أو force=1 من الـAPI).',
            post: stored,
          });
          return true;
        }
        // Rows imported before .env had the ids still publish correctly.
        const post = applyPlatformDefaults(stored, store.platformDefaults);
        const provider = registry.get(post.platform);
        if (!provider) { json(res, 400, { error: `لا يوجد مزود للمنصة ${post.platform}` }); return true; }

        // Google tokens last ~1 hour: exchange the refresh token here and hand the
        // short-lived access token to the provider/http layer for this one request.
        const baseSettings = settingsValues();
        let settings = baseSettings;
        let authError = null;
        if (post.platform === 'blogger') {
          try {
            const { token } = await getGoogleAccessToken({ settings: baseSettings });
            settings = { ...baseSettings, BLOGGER_ACCESS_TOKEN: token };
          } catch (error) {
            authError = error;
          }
        } else if (post.platform === 'pinterest') {
          try {
            const { token } = await getPinterestAccessToken({ settings: baseSettings });
            settings = { ...baseSettings, PINTEREST_ACCESS_TOKEN: token };
          } catch (error) {
            authError = error;
          }
        } else if (post.platform === 'linkedin') {
          try {
            const { token } = await getLinkedInAccessToken({ settings: baseSettings });
            settings = { ...baseSettings, LINKEDIN_ACCESS_TOKEN: token };
          } catch (error) {
            authError = error;
          }
        }
        const apiBase = env(
          post.platform === 'pinterest' ? 'PINTEREST_API_BASE'
            : post.platform === 'linkedin' ? 'LINKEDIN_API_BASE'
              : 'BLOGGER_API_BASE',
          '',
        ) || undefined;
        const descriptor = provider.executeMode(post, { settings, apiBase });

        if (descriptor.kind !== 'api_request') {
          json(res, 200, { descriptor, executed: false, reason: 'هذا النمط ينفذه الإنسان في المتصفح/التطبيق' });
          return true;
        }
        // A row that asks for a picture is never published without it: if the media
        // cannot travel with the post, the row fails loudly instead of going out text-only.
        if ((provider.limits?.media ?? 0) > 0) {
          const mediaCheck = checkPublishMedia(post, { platform: post.platform, mediaDir: config.mediaDir });
          if (!mediaCheck.ok) {
            const updated = await store.setStatus(post.post_id, 'failed', { note: mediaCheck.error, source: 'api-execute' });
            broadcast({ type: 'changed', at: new Date().toISOString(), post_id: post.post_id });
            json(res, 422, {
              descriptor, executed: false, blocked: 'media',
              error: mediaCheck.error, hint: mediaCheck.hint, media: mediaCheck.media,
              post: updated,
            });
            return true;
          }
        }
        if (authError) {
          json(res, 409, {
            descriptor, executed: false,
            error: authError.message,
            code: authError.code ?? null,
            hint: post.platform === 'pinterest'
              ? 'شغّل npm run auth:pinterest مرة واحدة، ثم أعد تشغيل السيرفر.'
              : post.platform === 'linkedin'
                ? 'شغّل npm run auth:linkedin مرة واحدة، ثم أعد تشغيل السيرفر.'
                : 'شغّل npm run auth:google مرة واحدة، ثم أعد تشغيل السيرفر.',
          });
          return true;
        }
        if (!hasAuth(post.platform, settings)) {
          json(res, 409, {
            descriptor, executed: false,
            error: post.platform === 'blogger'
              ? 'بلوجر يحتاج BLOGGER_REFRESH_TOKEN + GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET (شغّل npm run auth:google)، أو BLOGGER_ACCESS_TOKEN مؤقتًا.'
              : post.platform === 'pinterest'
                ? 'بينترست يحتاج PINTEREST_CLIENT_ID + PINTEREST_CLIENT_SECRET + PINTEREST_REFRESH_TOKEN (شغّل npm run auth:pinterest)، أو PINTEREST_ACCESS_TOKEN مؤقتًا.'
                : post.platform === 'linkedin'
                  ? 'لينكدإن يحتاج LINKEDIN_ACCESS_TOKEN + LINKEDIN_AUTHOR_URN (شغّل npm run auth:linkedin)، أو LINKEDIN_CLIENT_ID/SECRET + REFRESH_TOKEN إن مُنحا.'
                  : 'لا يوجد توكن مضبوط لهذه المنصة في .env',
          });
          return true;
        }
        // Blogger + permalink_title_swap: two calls (slug title, then the real one).
        if (post.platform === 'blogger' && wantsTitleSwap(post)) {
          const outcome = await publishBloggerWithTitleSwap({ post, descriptor, settings });
          if (outcome.ok) {
            const updated = await store.setStatus(post.post_id, 'published', {
              note: `أُرسل عبر blogger API${bloggerIsDraft(post) ? ' كمسودة' : ''} بحيلة الرابط: ${outcome.live_url ?? ''}`.trim(),
              source: 'api-execute',
            });
            broadcast({ type: 'changed', at: new Date().toISOString(), post_id: post.post_id });
            json(res, 200, { descriptor, executed: true, two_step: true, outcome, post: updated });
            return true;
          }
          const updated = await store.setStatus(post.post_id, 'failed', { note: outcome.error, source: 'api-execute' });
          json(res, 502, {
            descriptor, executed: true, two_step: true, outcome,
            error: outcome.error,
            post: updated,
            hint: outcome.live_with_slug
              ? 'المنشور حيّ على بلوجر بعنوان مؤقت — افتح الرابط وصحّح العنوان الآن.'
              : 'لم يُنشر شيء؛ أعد المحاولة بعد إصلاح الخطأ.',
          });
          return true;
        }

        // LinkedIn needs the Images API in front of the post when there is a picture,
        // and falls back to text-only with a warning if that path fails.
        if (post.platform === 'linkedin') {
          const outcome = await publishLinkedInPost({
            post,
            settings,
            token: settings.LINKEDIN_ACCESS_TOKEN,
            apiBase: apiBase || null,
            mediaDir: config.mediaDir,
          });
          if (outcome.ok) {
            const note = [
              'أُرسل عبر LinkedIn API',
              outcome.image.used ? 'مع صورة' : (outcome.image.skipped_reason ? `بدون صورة: ${outcome.image.skipped_reason}` : 'نص فقط'),
              outcome.post_urn || '',
            ].filter(Boolean).join(' · ');
            const updated = await store.setStatus(post.post_id, 'published', { note, source: 'api-execute' });
            broadcast({ type: 'changed', at: new Date().toISOString(), post_id: post.post_id });
            json(res, 200, { descriptor, executed: true, outcome, post: updated });
            return true;
          }
          const updated = await store.setStatus(post.post_id, 'failed', { note: outcome.error, source: 'api-execute' });
          json(res, 502, { descriptor, executed: true, outcome, error: outcome.error, post: updated });
          return true;
        }

        // Facebook: a local picture is uploaded as multipart bytes (unpublished
        // photo) and then carried by the Page post. Public URLs keep the generic path.
        if (post.platform === 'facebook' && !publicMediaUrl(post) && mediaSourceFor(post, config.mediaDir).kind === 'file') {
          const outcome = await publishFacebookPhotoPost({
            post, settings, token: settings.META_PAGE_TOKEN, apiBase, mediaDir: config.mediaDir,
          });
          if (outcome.ok) {
            const updated = await store.setStatus(post.post_id, 'published', {
              note: `أُرسل عبر Facebook API · صورة مرفوعة (photo ${outcome.photo_id}) · ${outcome.post_id}`,
              source: 'api-execute',
            });
            broadcast({ type: 'changed', at: new Date().toISOString(), post_id: post.post_id });
            json(res, 200, { descriptor, executed: true, outcome, post: updated });
            return true;
          }
          const updated = await store.setStatus(post.post_id, 'failed', { note: outcome.error, source: 'api-execute' });
          json(res, 502, { descriptor, executed: true, outcome, error: outcome.error, post: updated });
          return true;
        }

        // Pinterest: a local picture goes as base64 in media_source.
        if (post.platform === 'pinterest' && !publicMediaUrl(post) && mediaSourceFor(post, config.mediaDir).kind === 'file') {
          const outcome = await publishPinterestPin({
            post, settings, token: settings.PINTEREST_ACCESS_TOKEN, apiBase, mediaDir: config.mediaDir,
          });
          if (outcome.ok) {
            const updated = await store.setStatus(post.post_id, 'published', {
              note: `أُرسل عبر Pinterest API · صورة base64 · ${outcome.pin_id}`,
              source: 'api-execute',
            });
            broadcast({ type: 'changed', at: new Date().toISOString(), post_id: post.post_id });
            json(res, 200, { descriptor, executed: true, outcome, post: updated });
            return true;
          }
          const updated = await store.setStatus(post.post_id, 'failed', { note: outcome.error, source: 'api-execute' });
          json(res, 502, { descriptor, executed: true, outcome, error: outcome.error, post: updated });
          return true;
        }

        const result = await performRequest(descriptor.request, { platform: post.platform, settings });
        if (result.ok) {
          const updated = await store.setStatus(post.post_id, 'published', {
            note: `أُرسل عبر ${post.platform} API${post.platform === 'blogger' && bloggerIsDraft(post) ? ' كمسودة' : ''}`,
            source: 'api-execute',
          });
          broadcast({ type: 'changed', at: new Date().toISOString(), post_id: post.post_id });
          json(res, 200, { descriptor, executed: true, result, post: updated });
          return true;
        }
        await store.setStatus(post.post_id, 'failed', { note: `فشل النشر: ${result.error}`, source: 'api-execute' });
        json(res, 502, { descriptor, executed: true, result });
        return true;
      }

      const idMatch = path.match(/^\/api\/posts\/([^/]+)$/);
      if (idMatch && method === 'GET') {
        const post = await store.get(decodeURIComponent(idMatch[1]));
        if (post) json(res, 200, { post }); else json(res, 404, { error: 'المنشور غير موجود' });
        return true;
      }
      if (idMatch && method === 'DELETE') {
        const out = await store.remove(decodeURIComponent(idMatch[1]));
        broadcast({ type: 'changed', at: new Date().toISOString() });
        json(res, 200, out);
        return true;
      }

      json(res, 404, { error: `مسار غير معروف: ${method} ${path}` });
      return true;
    } catch (error) {
      json(res, 500, { error: error.message });
      return true;
    }
  };
}
