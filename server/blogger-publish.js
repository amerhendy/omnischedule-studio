/**
 * The one explicit Blogger workaround: keep a wanted URL slug.
 *
 * Blogger generates the permalink from the title and has no writable `url`, so
 * the only way to land on a chosen slug is:
 *   1. publish with the slug as the title  -> Blogger builds the URL from it
 *   2. immediately patch the real title    -> the URL stays
 *
 * That is two calls in that order, and the second one can fail while the post is
 * already live. When it does, the failure is reported loudly and the post is
 * marked failed with the live URL so a human fixes the title right away.
 *
 * Runs only when the row sets `extra_json.permalink_title_swap: true`.
 */
import { performRequest } from '../client/src/core/http.js';
import { bloggerPatchRequest } from '../client/src/core/providers/blogger.js';
import { slugTitle } from '../client/src/core/seo.js';

const GOOGLE_BASE = 'https://www.googleapis.com/blogger/v3';

export function bloggerTargets(descriptorUrl, fallbackBase = GOOGLE_BASE) {
  const url = new URL(descriptorUrl);
  const match = url.pathname.match(/^(.*\/blogs\/(\d+)\/posts)\/?$/);
  if (!match) throw new Error(`تعذر قراءة معرّف المدونة من رابط النشر: ${descriptorUrl}`);
  const base = `${url.origin}${match[1].replace(/\/blogs\/\d+\/posts$/, '')}` || fallbackBase;
  return { base, blogId: match[2] };
}

/**
 * @returns {Promise<{ok:boolean, stage:'publish'|'patch'|'done', live_url:string|null, post_id:string|null,
 *                    title:string, slug_title:string, steps:Array, error?:string, live_with_slug?:boolean}>}
 */
export async function publishBloggerWithTitleSwap({ post, descriptor, settings = {}, fetchImpl = globalThis.fetch, base = null }) {
  const slug = slugTitle(post);
  const target = bloggerTargets(descriptor.request.url, base);
  const steps = [];

  const first = await performRequest(descriptor.request, { platform: 'blogger', settings, fetchImpl });
  steps.push({ step: 'publish_with_slug_title', ok: first.ok, status: first.status, body: first.body, error: first.error ?? null });
  if (!first.ok) {
    return {
      ok: false, stage: 'publish', live_url: null, post_id: null,
      title: post.title, slug_title: slug, steps,
      error: `فشل النشر: ${first.error ?? `HTTP ${first.status}`}`,
    };
  }

  const id = first.body?.id ? String(first.body.id) : null;
  const liveUrl = first.body?.url ?? null;
  if (!id) {
    return {
      ok: false, stage: 'publish', live_url: liveUrl, post_id: null,
      title: post.title, slug_title: slug, steps,
      error: 'نُشر المنشور لكن بلوجر لم يُرجع معرّف المنشور، فلا يمكن تعديل العنوان تلقائيًا.',
      live_with_slug: true,
    };
  }

  const patch = bloggerPatchRequest(post, { base: target.base, blogId: target.blogId, id });
  const second = await performRequest(patch, { platform: 'blogger', settings, fetchImpl });
  steps.push({ step: 'patch_real_title', ok: second.ok, status: second.status, body: second.body, error: second.error ?? null });

  if (!second.ok) {
    return {
      ok: false, stage: 'patch', live_url: liveUrl, post_id: id,
      title: post.title, slug_title: slug, steps, live_with_slug: true,
      error: `⚠️ المنشور منشور الآن بالعنوان المؤقت "${slug}" ولم يُعدَّل العنوان.`
        + `${liveUrl ? ` الرابط: ${liveUrl}` : ''}`
        + ` عدّل العنوان يدويًا فورًا. (سبب الفشل: ${second.error ?? `HTTP ${second.status}`})`,
    };
  }

  return {
    ok: true, stage: 'done', live_url: liveUrl, post_id: id,
    title: post.title, slug_title: slug, steps,
  };
}
