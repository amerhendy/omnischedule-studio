/**
 * Helpers shared by every provider. A provider file should only need this
 * module plus its own platform knowledge - no imports from the core scheduler.
 */

export const err = (field, code, message) => ({ field, code, message, level: 'error' });
export const warn = (field, code, message) => ({ field, code, message, level: 'warning' });

export function checkTextLength(text, limit, field = 'text') {
  const len = Array.from(String(text ?? '')).length;
  if (limit == null) return [];
  if (len > limit) {
    return [err(field, 'text_too_long', `النص ${len} حرفًا والحد الأقصى للمنصة ${limit}.`)];
  }
  if (len > limit * 0.95) {
    return [warn(field, 'text_near_limit', `النص قريب من الحد (${len}/${limit}).`)];
  }
  return [];
}

export function requireText(post, field = 'text') {
  const value = String(post[field] ?? '').trim();
  return value.length > 0 ? [] : [err(field, 'required', `الحقل ${field} مطلوب لهذه المنصة.`)];
}

export function requireExtra(post, key, { label = key, pattern = null, hint = '' } = {}) {
  const value = post.extra?.[key];
  const empty = value == null || String(value).trim() === '';
  if (empty) return [err(`extra_json.${key}`, 'required', `الحقل ${label} مطلوب لهذه المنصة.${hint ? ` ${hint}` : ''}`)];
  if (pattern && !pattern.test(String(value).trim())) {
    return [err(`extra_json.${key}`, 'invalid', `${label} بصيغة غير صحيحة${hint ? ` (${hint})` : ''}.`)];
  }
  return [];
}

/** Build a plain-text draft file descriptor used by draft_export mode. */
export function textDraft(post, extension = 'txt', mime = 'text/plain; charset=utf-8') {
  const head = [
    `platform: ${post.platform}`,
    `post_id: ${post.post_id}`,
    `scheduled_at: ${post.scheduled_at_iso}`,
    post.title ? `title: ${post.title}` : null,
    post.media_ref ? `media_ref: ${post.media_ref}` : null,
    '---',
    '',
  ].filter(Boolean).join('\n');
  return {
    filename: `${post.post_id}.${extension}`,
    mime,
    content: `${head}${post.text ?? ''}\n`,
  };
}

/** Modes resolution: explicit extra.mode wins, then provider default, then first mode. */
export function resolveMode(provider, post) {
  const wanted = String(post.extra?.mode ?? '').trim();
  if (wanted && provider.modes.includes(wanted)) return wanted;
  return provider.defaultMode ?? provider.modes[0];
}

export function asString(value) {
  return value == null ? '' : String(value).trim();
}
