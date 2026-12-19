import test from 'node:test';
import assert from 'node:assert/strict';
import { registry } from '../client/src/core/providers/index.js';
import { authorizeRequest, performRequest, hasAuth } from '../client/src/core/http.js';

const post = (over = {}) => ({
  post_id: 'p1', platform: 'x', scheduled_at_iso: '2026-12-20T18:30:00+02:00',
  notify_before_min: 5, title: '', text: 'مرحبا', media_ref: '', extra: {}, status: 'pending', ...over,
});

test('every provider implements the contract', () => {
  assert.deepEqual(registry.ids(), ['facebook', 'whatsapp', 'x', 'blogger', 'linkedin', 'pinterest']);
  for (const provider of registry.list()) {
    assert.ok(provider.modes.length > 0, `${provider.id} needs modes`);
    const p = registry.get(provider.id);
    assert.equal(typeof p.validate, 'function');
    assert.equal(typeof p.preparePayload, 'function');
    assert.equal(typeof p.executeMode, 'function');
    assert.ok(p.limits && typeof p.limits === 'object');
  }
});

test('executeMode returns a descriptor for every mode of every provider', () => {
  for (const meta of registry.list()) {
    const provider = registry.get(meta.id);
    for (const mode of meta.modes) {
      const p = post({
        platform: meta.id,
        title: 'عنوان',
        media_ref: 'sample.png',
        extra: {
          mode,
          page_id: '1029384756', phone: '201234567890', board_id: '987654321012',
          blog_id: '1234567890123456789', author_urn: 'urn:li:person:abc',
          media_url: 'https://example.com/a.png',
        },
      });
      const descriptor = provider.executeMode(p, { settings: {} });
      assert.equal(descriptor.mode, mode, `${meta.id}/${mode}`);
      assert.ok(['api_request', 'intent', 'clipboard', 'draft'].includes(descriptor.kind), `${meta.id}/${mode} kind=${descriptor.kind}`);
      if (descriptor.kind === 'api_request') assert.ok(descriptor.request.url.startsWith('https://'));
      if (descriptor.kind === 'intent') assert.ok(descriptor.intentUrl.startsWith('https://'));
      if (descriptor.kind === 'draft') assert.ok(descriptor.draft.filename && descriptor.draft.content);
    }
  }
});

test('an unknown mode falls back to the provider default', () => {
  const descriptor = registry.get('whatsapp').executeMode(post({ platform: 'whatsapp', extra: { mode: 'api' } }), {});
  assert.equal(descriptor.mode, 'share_intent');
});

test('WhatsApp builds a wa.me link with the encoded text and the phone', () => {
  const descriptor = registry.get('whatsapp').executeMode(post({ platform: 'whatsapp', text: 'أهلًا بك', extra: { phone: '+20 123 456 7890' } }), {});
  assert.equal(descriptor.intentUrl, `https://wa.me/201234567890?text=${encodeURIComponent('أهلًا بك')}`);
});

test('WhatsApp rejects an impossible phone number and warns when it is missing', () => {
  const bad = registry.get('whatsapp').validate(post({ platform: 'whatsapp', extra: { phone: '123' } }), {});
  assert.ok(bad.some((i) => i.code === 'invalid'));
  const missing = registry.get('whatsapp').validate(post({ platform: 'whatsapp', extra: {} }), {});
  assert.ok(missing.some((i) => i.level === 'warning'));
});

test('X appends the extra url once', () => {
  const { payload } = registry.get('x').preparePayload(post({ text: 'خبر', extra: { url: 'https://example.com' } }), {});
  assert.equal(payload.text, 'خبر\nhttps://example.com');
  const again = registry.get('x').preparePayload(post({ text: 'خبر https://example.com', extra: { url: 'https://example.com' } }), {});
  assert.equal(again.payload.text, 'خبر https://example.com');
});

test('Blogger builds an HTML draft and escapes the title', () => {
  const descriptor = registry.get('blogger').executeMode(post({ platform: 'blogger', title: 'A <b>', text: '<p>x</p>', extra: { mode: 'draft_export' } }), {});
  assert.equal(descriptor.kind, 'draft');
  assert.ok(descriptor.draft.content.includes('&lt;b&gt;'));
  assert.ok(descriptor.draft.content.includes('<p>x</p>'));
});

test('Blogger keeps the HTML content byte for byte and defaults to a draft', () => {
  const html = '<h2>عنوان عربي</h2>\n<p>نص فيه "علامات" & رموز <strong>وسوم</strong></p>\n<ul><li>نقطة</li></ul>';
  const provider = registry.get('blogger');
  const byDefault = provider.executeMode(post({ platform: 'blogger', title: 'عنوان', text: html, extra: { blog_id: '123456789012' } }), {});
  assert.equal(byDefault.request.body.content, html, 'content must not be escaped, trimmed or rewritten');
  assert.equal(byDefault.request.body.title, 'عنوان');
  assert.ok(byDefault.request.url.includes('isDraft=true'), 'draft is the default');
  assert.ok(byDefault.notes.includes('مسودة'));

  const live = provider.executeMode(post({ platform: 'blogger', title: 't', text: html, extra: { blog_id: '123456789012', is_draft: false } }), {});
  assert.ok(live.request.url.includes('isDraft=false'), 'publishing live is a deliberate choice');
  assert.ok(live.notes.includes('مباشرة'));

  const stringTrue = provider.executeMode(post({ platform: 'blogger', title: 't', text: html, extra: { blog_id: '123456789012', is_draft: 'true' } }), {});
  assert.ok(stringTrue.request.url.includes('isDraft=true'));
});

test('Blogger honours ctx.apiBase so tests never call Google', () => {
  const descriptor = registry.get('blogger').executeMode(
    post({ platform: 'blogger', title: 't', text: '<p>x</p>', extra: { blog_id: '123456789012' } }),
    { apiBase: 'http://127.0.0.1:9999/blogger/v3' },
  );
  assert.equal(descriptor.request.url.startsWith('http://127.0.0.1:9999/blogger/v3/blogs/'), true);
});

test('Blogger sends only what the API takes: title, content, labels, isDraft', () => {
  const html = '<p>محتوى</p>';
  const descriptor = registry.get('blogger').executeMode(post({
    platform: 'blogger', title: 'العنوان', text: html,
    extra: {
      blog_id: '123456789012', labels: ['تقنية', 'جدولة'], is_draft: false,
      seo_title: 'عنوان SEO', meta_description: 'وصف', permalink: 'my-slug',
      keywords_primary: ['جدولة'], keywords_secondary: ['بلوجر'],
      internal_links: ['سابق|https://blog.example.com/a.html'],
    },
  }), {});

  const body = descriptor.request.body;
  assert.deepEqual(Object.keys(body).sort(), ['content', 'labels', 'title']);
  assert.equal(body.title, 'العنوان');
  assert.deepEqual(body.labels, ['تقنية', 'جدولة']);
  assert.equal(body.content, '<p>محتوى</p>\n<p><a href="https://blog.example.com/a.html">سابق</a></p>');
  assert.equal(JSON.stringify(body).includes('عنوان SEO'), false);
  assert.equal(JSON.stringify(body).includes('my-slug'), false);
  assert.ok(descriptor.request.url.includes('isDraft=false'));
  assert.equal(descriptor.two_step, false);
});

test('Blogger with permalink_title_swap publishes under the slug title first', () => {
  const descriptor = registry.get('blogger').executeMode(post({
    platform: 'blogger', title: 'العنوان الحقيقي', text: '<p>x</p>',
    extra: { blog_id: '123456789012', permalink: 'my-slug', permalink_title_swap: true },
  }), {});
  assert.equal(descriptor.two_step, true);
  assert.equal(descriptor.request.body.title, 'my-slug');
  assert.ok(descriptor.notes.includes('العنوان الحقيقي'));
});

test('Blogger SEO validation: permalink shape, swap prerequisites, link urls, meta length', () => {
  const provider = registry.get('blogger');
  const base = { platform: 'blogger', title: 'ع', text: '<p>x</p>', extra: { blog_id: '123456789012' } };

  const badSlug = provider.validate(post({ ...base, extra: { ...base.extra, permalink: 'my slug/here' } }), {});
  assert.ok(badSlug.some((i) => i.code === 'invalid_permalink'));

  const swapNoSlug = provider.validate(post({ ...base, extra: { ...base.extra, permalink_title_swap: true } }), {});
  assert.ok(swapNoSlug.some((i) => i.code === 'swap_needs_permalink'));

  const badLink = provider.validate(post({ ...base, extra: { ...base.extra, internal_links: ['نص|ftp://x'] } }), {});
  assert.ok(badLink.some((i) => i.code === 'invalid_link_url'));

  const longMeta = provider.validate(post({ ...base, extra: { ...base.extra, meta_description: 'ط'.repeat(200) } }), {});
  assert.ok(longMeta.some((i) => i.code === 'meta_long' && i.level === 'warning'));

  const manualSlug = provider.validate(post({ ...base, extra: { ...base.extra, permalink: 'my-slug' } }), {});
  assert.ok(manualSlug.some((i) => i.code === 'permalink_manual' && i.level === 'warning'));

  const clean = provider.validate(post({ ...base, extra: { ...base.extra, seo_title: 'ع', meta_description: 'ط'.repeat(120), permalink: 'my-slug', permalink_title_swap: true, keywords_primary: ['أ'], internal_links: ['أ|https://x.test/1'] } }), {});
  assert.deepEqual(clean.filter((i) => i.level === 'error'), []);
});

test('authorizeRequest injects the token without touching the body', () => {
  const request = { method: 'POST', url: 'https://graph.facebook.com/v21.0/123/feed', headers: {}, body: { message: 'hi' } };
  const fb = authorizeRequest(request, 'facebook', { META_PAGE_TOKEN: 'tok123' });
  assert.ok(fb.url.includes('access_token=tok123'));
  const x = authorizeRequest({ method: 'POST', url: 'https://api.x.com/2/tweets', headers: {}, body: {} }, 'x', { X_BEARER_TOKEN: 'bt' });
  assert.equal(x.headers.authorization, 'Bearer bt');
  assert.throws(() => authorizeRequest(request, 'facebook', {}), /لا يوجد توكن/);
});

test('hasAuth only reports true for a real token', () => {
  assert.equal(hasAuth('x', { X_BEARER_TOKEN: 'abc' }), true);
  assert.equal(hasAuth('x', { X_BEARER_TOKEN: '  ' }), false);
  assert.equal(hasAuth('whatsapp', {}), false);
});

test('performRequest sends the authorized request and reports failures', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    if (url.includes('fail')) return { ok: false, status: 401, text: async () => JSON.stringify({ error: { message: 'bad token' } }) };
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'tweet-1' }) };
  };
  const ok = await performRequest({ method: 'POST', url: 'https://api.x.com/2/tweets', headers: {}, body: { text: 'hi' } }, { platform: 'x', settings: { X_BEARER_TOKEN: 'tok' }, fetchImpl: fakeFetch });
  assert.equal(ok.ok, true);
  assert.equal(ok.body.id, 'tweet-1');
  assert.equal(calls[0].init.headers.authorization, 'Bearer tok');
  assert.equal(calls[0].init.body, JSON.stringify({ text: 'hi' }));

  const bad = await performRequest({ method: 'POST', url: 'https://api.x.com/fail', headers: {}, body: {} }, { platform: 'x', settings: { X_BEARER_TOKEN: 'tok' }, fetchImpl: fakeFetch });
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 401);
  assert.equal(bad.error, 'bad token');
});

test('linkedin descriptor posts to /rest/posts with the version headers', () => {
  const provider = registry.get('linkedin');
  const descriptor = provider.executeMode(
    post({ platform: 'linkedin', title: 'عنوان', text: 'نص المنشور', media_ref: 'sample.png', extra: { author_urn: 'urn:li:organization:5515715', visibility: 'PUBLIC' } }),
    { settings: { LINKEDIN_ACCESS_TOKEN: 'tok' }, apiBase: 'https://api.linkedin.com', version: '202612' },
  );
  assert.equal(descriptor.kind, 'api_request');
  assert.equal(descriptor.request.method, 'POST');
  assert.equal(descriptor.request.url, 'https://api.linkedin.com/rest/posts');
  assert.equal(descriptor.request.headers['LinkedIn-Version'], '202612');
  assert.equal(descriptor.request.headers['X-Restli-Protocol-Version'], '2.0.0');

  const body = descriptor.request.body;
  assert.equal(body.author, 'urn:li:organization:5515715');
  assert.equal(body.visibility, 'PUBLIC');
  assert.equal(body.lifecycleState, 'PUBLISHED');
  assert.equal(body.isReshareDisabledByAuthor, false);
  assert.match(body.commentary, /نص المنشور/);
  assert.equal(body.content.media.id, 'urn:li:image:<uploaded>');
  assert.ok(descriptor.notes.includes('Images API'), descriptor.notes);

  const authorized = authorizeRequest(descriptor.request, 'linkedin', { LINKEDIN_ACCESS_TOKEN: 'tok' });
  assert.equal(authorized.headers.authorization, 'Bearer tok');
  assert.equal(authorized.headers['LinkedIn-Version'], '202612');
});

test('linkedin validation warns when no author urn can be resolved', () => {
  const provider = registry.get('linkedin');
  const issues = provider.validate(post({ platform: 'linkedin', extra: {} }), { settings: {} });
  assert.ok(issues.some((i) => String(i.message ?? i).includes('LINKEDIN_AUTHOR_URN')), JSON.stringify(issues));
});
