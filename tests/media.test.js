import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import {
  isAbsoluteMediaRef, resolveLocalMedia, mediaSourceFor, checkPublishMedia, mediaExpectation,
} from '../server/media.js';

const MEDIA = mkdtempSync(resolve(tmpdir(), 'omni-media-'));
writeFileSync(resolve(MEDIA, 'post.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
mkdirSync(resolve(MEDIA, 'sub'), { recursive: true });
writeFileSync(resolve(MEDIA, 'sub', 'inner.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
writeFileSync(resolve(tmpdir(), 'omni-absolute.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

test('a bare filename resolves inside the media folder', () => {
  const result = resolveLocalMedia('post.png', MEDIA);
  assert.equal(result.ok, true);
  assert.equal(result.kind, 'folder');
  assert.equal(result.path, resolve(MEDIA, 'post.png'));
});

test('a relative subfolder inside the media folder works, but cannot escape it', () => {
  const inside = resolveLocalMedia('sub/inner.jpg', MEDIA);
  assert.equal(inside.ok, true);
  assert.equal(inside.path, resolve(MEDIA, 'sub', 'inner.jpg'));

  const escape = resolveLocalMedia('../../etc/passwd', MEDIA);
  assert.equal(escape.ok, false, 'a path above the media folder must not resolve');
});

test('an absolute path (Windows shape included) is accepted', () => {
  assert.equal(isAbsoluteMediaRef('/home/me/pic.png'), true);
  assert.equal(isAbsoluteMediaRef('C:\\Users\\me\\pic.png'), true);
  assert.equal(isAbsoluteMediaRef('C:/Users/me/pic.png'), true);
  assert.equal(isAbsoluteMediaRef('\\\\server\\share\\pic.png'), true);
  assert.equal(isAbsoluteMediaRef('pic.png'), false);
  assert.equal(isAbsoluteMediaRef('sub/pic.png'), false);

  const absolute = resolve(tmpdir(), 'omni-absolute.png');
  const found = resolveLocalMedia(absolute, MEDIA);
  assert.equal(found.ok, true);
  assert.equal(found.kind, 'absolute');
  assert.equal(found.path, absolute);
});

test('a missing absolute path says which path it looked at', () => {
  const missing = resolveLocalMedia('/no/such/folder/pic.png', MEDIA);
  assert.equal(missing.ok, false);
  assert.match(missing.message, /\/no\/such\/folder\/pic\.png/);
  assert.match(missing.message, /مسارًا مطلقًا/);
});

test('a missing filename says it looked in the media folder and offers the absolute form', () => {
  const missing = resolveLocalMedia('ghost.png', MEDIA);
  assert.equal(missing.ok, false);
  assert.match(missing.message, /لم أجد الصورة/);
  assert.ok(missing.message.includes(resolve(MEDIA, 'ghost.png')), missing.message);
  assert.match(missing.message, /مسارًا مطلقًا/);
  assert.ok(mediaExpectation(MEDIA).includes(MEDIA));
});

test('a Windows path on a Linux server is reported as a missing absolute path', () => {
  const result = resolveLocalMedia('C:\\Users\\me\\pictures\\post.jpg', MEDIA);
  assert.equal(result.ok, false);
  assert.match(result.message, /C:\\Users\\me\\pictures\\post\.jpg/);
});

test('a public URL is passed through, not treated as a file', () => {
  const source = mediaSourceFor({ media_ref: 'https://cdn.example.com/a.png', extra: {} }, MEDIA);
  assert.equal(source.kind, 'url');
  assert.equal(source.url, 'https://cdn.example.com/a.png');

  const fromExtra = mediaSourceFor({ media_ref: '', extra: { image_url: 'https://cdn.example.com/b.jpg' } }, MEDIA);
  assert.equal(fromExtra.kind, 'url');
});

test('no media in the row means nothing to check', () => {
  assert.equal(mediaSourceFor({ media_ref: '', extra: {} }, MEDIA).kind, 'none');
  assert.equal(checkPublishMedia({ media_ref: '', extra: {} }, { platform: 'facebook', mediaDir: MEDIA }).ok, true);
});

test('LinkedIn can carry a local file, so the check passes', () => {
  const result = checkPublishMedia({ media_ref: 'post.png', extra: {} }, { platform: 'linkedin', mediaDir: MEDIA });
  assert.equal(result.ok, true);
  assert.equal(result.media.kind, 'file');
});

test('a missing picture blocks every media-capable provider', () => {
  for (const platform of ['linkedin', 'facebook', 'pinterest', 'x']) {
    const result = checkPublishMedia({ media_ref: 'ghost.png', extra: {} }, { platform, mediaDir: MEDIA });
    assert.equal(result.ok, false, `${platform} must block`);
    assert.match(result.error, /لم يُنشر/);
    assert.match(result.error, /ghost\.png/);
  }
});

test('Facebook and Pinterest accept a local file; X still blocks one', () => {
  for (const platform of ['facebook', 'pinterest']) {
    const result = checkPublishMedia({ media_ref: 'post.png', extra: {} }, { platform, mediaDir: MEDIA });
    assert.equal(result.ok, true, `${platform} uploads the file itself`);
    assert.equal(result.media.kind, 'file');
    assert.ok(result.media.path.endsWith('post.png'));
  }

  const x = checkPublishMedia({ media_ref: 'post.png', extra: {} }, { platform: 'x', mediaDir: MEDIA });
  assert.equal(x.ok, false);
  assert.match(x.error, /X/);

  const withUrl = checkPublishMedia({ media_ref: 'post.png', extra: { media_url: 'https://cdn.example.com/a.png' } }, { platform: 'facebook', mediaDir: MEDIA });
  assert.equal(withUrl.ok, true);
});
