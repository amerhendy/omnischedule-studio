/**
 * OmniSchedule Studio - client application.
 * Vanilla ES modules: no build step, so the exact same files run in the browser,
 * in the PWA and inside the Capacitor Android WebView.
 */
import { registry } from './src/core/providers/index.js';
import { createStore } from './src/core/store.js';
import {
  validateCsvDocument, validatePost, postsToCsv, postToRecord,
  COLUMNS, STATUS_LABELS, DEFAULT_NOTIFY_BEFORE_MIN,
} from './src/core/schema.js';
import { computeNotifyAt } from './src/core/scheduler.js';
import { createNotifier, platformLabel } from './src/core/notifications.js';
import { performRequest, hasAuth } from './src/core/http.js';
import { createZip } from './src/core/zip.js';
import { toIsoWithOffset } from './src/core/util.js';
import { createSettings, SETTING_KEYS } from './src/core/settings.js';
import { bloggerSeoBlock, seoBlockMarkdown } from './src/core/seo.js';
import { bloggerIsDraft } from './src/core/providers/blogger.js';
import { fieldsFor, initialValues, buildExtra } from './src/core/fields.js';

/* ─────────────────────────── DOM helpers ─────────────────────────── */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let toastTimer = null;
function toast(message, isError = false) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.toggle('is-error', isError);
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-visible'), 3600);
}

// Compact, unambiguous and copy-friendly: 2026-12-18 20:10 (local time).
function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtRelative(iso) {
  const d = new Date(iso).getTime();
  if (Number.isNaN(d)) return '';
  const diff = Math.round((d - Date.now()) / 60000);
  if (diff === 0) return 'الآن';
  if (diff > 0) return diff < 60 ? `بعد ${diff} دقيقة` : `بعد ${Math.round(diff / 60)} ساعة`;
  return diff > -60 ? `منذ ${Math.abs(diff)} دقيقة` : `منذ ${Math.round(Math.abs(diff) / 60)} ساعة`;
}

function localInputValue(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function download(filename, data, mime = 'text/csv;charset=utf-8') {
  const blob = data instanceof Uint8Array ? new Blob([data], { type: mime }) : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

function openExternal(url) {
  const win = window.open(url, globalThis.Capacitor?.isNativePlatform?.() ? '_system' : '_blank');
  if (!win) toast('المتصفح منع فتح النافذة؛ اسمح بالنوافذ المنبثقة.', true);
}

/* ─────────────────────────── app state ─────────────────────────── */
const app = {
  store: null,
  settings: null,
  notifier: null,
  previewRows: [],
  simNow: new Date(),
  feed: [],
  serverMode: false,
  eventSource: null,
  tickTimer: null,
};

/* ─────────────────────────── boot ─────────────────────────── */
async function init() {
  $('#bTz').value = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local';
  $('#bStartDate').value = new Date().toISOString().slice(0, 10);
  $('#simNow').value = localInputValue();

  try {
    app.store = await createStore({ registry });
  } catch (error) {
    toast(`تعذر فتح التخزين: ${error.message}`, true);
    return;
  }
  app.serverMode = app.store.driver === 'api';
  app.settings = await createSettings({ serverMode: app.serverMode });
  app.notifier = createNotifier({ onEvent: (event) => { if (event.type === 'error') toast(event.message, true); } });

  $('#envBadge').textContent = `${registry.ids().length} منصات · ${app.store.driver}`;
  $('#envBadge').title = app.serverMode ? 'متصل بسيرفر الكمبيوتر' : 'تخزين محلي في المتصفح';

  populatePlatformSelects();
  renderProviderCards();
  renderProviderInfo();
  renderSettings();
  renderSystemInfo();
  refreshAuthNotice();
  await refreshTable();
  await refreshStats();
  wireEvents();
  startRealtime();
  updatePermissionState();

  // Deep link (#table, #io, …) so the Capacitor app and the browser can open a tab directly.
  const initialTab = location.hash.replace('#', '').trim();
  if (initialTab) activateTab(initialTab);
  window.addEventListener('hashchange', () => {
    const name = location.hash.replace('#', '').trim();
    if (name) activateTab(name);
  });
}

/* ─────────────────────────── tabs ─────────────────────────── */
function activateTab(name) {
  const tab = $(`.tab[data-tab="${name}"]`);
  if (!tab) return;
  $$('.tab').forEach((t) => t.classList.toggle('is-active', t === tab));
  $$('.panel').forEach((p) => p.classList.toggle('is-active', p.id === `tab-${name}`));
  if (name === 'table') refreshTable();
  if (name === 'settings') { renderSettings(); renderSystemInfo(); }
}

function wireTabs() {
  $$('.tab').forEach((tab) => tab.addEventListener('click', () => activateTab(tab.dataset.tab)));
}

/* ─────────────────────────── builder ─────────────────────────── */
function populatePlatformSelects() {
  const opts = registry.list().map((p) => `<option value="${p.id}">${esc(p.label)}</option>`).join('');
  $('#bPlatform').innerHTML = opts;
  $('#fPlatform').innerHTML = `<option value="">الكل</option>${opts}`;
}

function renderProviderInfo() {
  const provider = registry.get($('#bPlatform').value);
  const box = $('#bProviderInfo');
  if (!provider) { box.textContent = '—'; return; }
  const limits = Object.entries(provider.limits ?? {}).map(([k, v]) => `${k}: ${v}`).join(' · ');
  box.innerHTML = `
    <div><b>${esc(provider.label)}</b>${provider.labelEn ? ` <span class="hint">(${esc(provider.labelEn)})</span>` : ''}</div>
    <div class="modes">${provider.modes.map((m) => `<span class="mode">${esc(m)}</span>`).join('')}</div>
    <div class="hint">الحدود: ${esc(limits || '—')}</div>
    <ul>${(provider.fields ?? []).map((f) => `<li><code>${esc(f.key)}</code> — ${esc(f.label)}${f.required ? ' <b>(مطلوب)</b>' : ''}${f.example ? ` <span class="hint">مثال: ${esc(f.example)}</span>` : ''}</li>`).join('')}</ul>`;
  $('#bFieldsTitle').textContent = provider.label;
  renderProviderFields();
}

/* ── provider-declared fields: rendered from metadata, never hard-coded ── */
function listRowMarkup(field, row = {}) {
  const remove = '<button type="button" class="btn btn-small btn-ghost" data-remove aria-label="حذف">×</button>';
  if (field.itemType === 'link') {
    return `<div class="list-row">
      <input type="text" data-list-text placeholder="نص الرابط" value="${esc(row.text ?? '')}" />
      <input type="text" data-list-url class="ltr" placeholder="https://…" value="${esc(row.url ?? '')}" />
      ${remove}
    </div>`;
  }
  return `<div class="list-row">
    <input type="text" data-list-value placeholder="${esc(field.example || 'قيمة')}" value="${esc(row.value ?? '')}" />
    ${remove}
  </div>`;
}

function fieldMarkup(field, value) {
  const required = field.required ? ' <b class="req">*</b>' : '';
  const hint = field.hint ? `<em class="hint">${esc(field.hint)}</em>` : '';
  if (field.type === 'boolean') {
    return `<label class="field field-check">
      <span><input type="checkbox" data-extra-key="${esc(field.key)}" ${value ? 'checked' : ''} /> ${esc(field.label)}${required}</span>
      ${hint}
    </label>`;
  }
  if (field.type === 'list') {
    const rows = Array.isArray(value) ? value : [];
    return `<div class="field field-wide field-list" data-list-key="${esc(field.key)}" data-extra-key="${esc(field.key)}" data-item-type="${esc(field.itemType)}">
      <span>${esc(field.label)}${required}</span>
      <div class="list-rows">${rows.map((row) => listRowMarkup(field, row)).join('')}</div>
      <button type="button" class="btn btn-small" data-add>إضافة سطر</button>
      ${hint}
    </div>`;
  }
  if (field.type === 'select') {
    const options = (field.options ?? []).map((opt) => `<option value="${esc(opt)}" ${String(value) === String(opt) ? 'selected' : ''}>${esc(opt)}</option>`).join('');
    return `<label class="field">
      <span>${esc(field.label)}${required}</span>
      <select data-extra-key="${esc(field.key)}">${options}</select>
      ${hint}
    </label>`;
  }
  if (field.type === 'textarea') {
    return `<label class="field field-wide">
      <span>${esc(field.label)}${required}</span>
      <textarea data-extra-key="${esc(field.key)}" rows="3" placeholder="${esc(field.example)}">${esc(value ?? '')}</textarea>
      ${hint}
    </label>`;
  }
  return `<label class="field">
    <span>${esc(field.label)}${required}</span>
    <input type="text" data-extra-key="${esc(field.key)}" placeholder="${esc(field.example)}" value="${esc(value ?? '')}" />
    ${hint}
  </label>`;
}

function wireListButtons(scope) {
  $$('[data-remove]', scope).forEach((btn) => {
    btn.addEventListener('click', () => btn.closest('.list-row')?.remove());
  });
  $$('[data-add]', scope).forEach((btn) => {
    btn.addEventListener('click', () => {
      const container = btn.closest('.field-list');
      const provider = registry.get($('#bPlatform').value);
      const field = fieldsFor(provider).find((f) => f.key === container.dataset.listKey);
      const rows = $('.list-rows', container);
      rows.insertAdjacentHTML('beforeend', listRowMarkup(field));
      wireListButtons(rows);
      const inputs = $$('input', rows);
      inputs[inputs.length - (field?.itemType === 'link' ? 2 : 1)]?.focus();
    });
  });
}

function renderProviderFields() {
  const provider = registry.get($('#bPlatform').value);
  const box = $('#bFields');
  if (!provider) { box.innerHTML = ''; return; }
  const fields = fieldsFor(provider);
  const values = initialValues(fields);
  box.innerHTML = fields.map((field) => fieldMarkup(field, values[field.key])).join('');
  wireListButtons(box);
}

/** Read the rendered inputs back into a values object keyed by field key. */
function collectFieldValues() {
  const provider = registry.get($('#bPlatform').value);
  const values = {};
  for (const field of fieldsFor(provider)) {
    const node = $(`#bFields [data-extra-key="${field.key}"]`);
    if (!node) continue;
    if (field.type === 'boolean') { values[field.key] = node.checked; continue; }
    if (field.type === 'list') {
      values[field.key] = $$('.list-row', node).map((row) => (field.itemType === 'link'
        ? { text: $('[data-list-text]', row)?.value ?? '', url: $('[data-list-url]', row)?.value ?? '' }
        : { value: $('[data-list-value]', row)?.value ?? '' }));
      continue;
    }
    values[field.key] = node.value;
  }
  return values;
}

/** Declared fields over the raw extra_json escape hatch. */
function collectExtra() {
  const raw = $('#bExtra').value.trim();
  let base = {};
  if (raw) {
    try {
      base = JSON.parse(raw);
      if (!base || typeof base !== 'object' || Array.isArray(base)) throw new Error('يجب أن يكون كائن JSON');
    } catch (error) {
      throw new Error(`extra_json غير صالح: ${error.message}`);
    }
  }
  const provider = registry.get($('#bPlatform').value);
  return buildExtra(fieldsFor(provider), collectFieldValues(), { base });
}

function parseTimes(input) {
  return String(input ?? '')
    .split(/[,،\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      const m = /^(\d{1,2}):(\d{2})$/.exec(t);
      if (!m) return null;
      const h = Number(m[1]);
      const mi = Number(m[2]);
      if (h > 23 || mi > 59) return null;
      return { h, mi };
    })
    .filter(Boolean);
}

function applyTemplate(template, vars) {
  return String(template ?? '').replace(/\{(date|day|n|platform)\}/g, (_, key) => vars[key] ?? '');
}

function buildBatch() {
  const platform = $('#bPlatform').value;
  const provider = registry.get(platform);
  const startRaw = $('#bStartDate').value;
  const days = Math.max(1, Math.min(90, Number($('#bDays').value) || 1));
  const times = parseTimes($('#bTimes').value);
  const notifyBefore = Math.max(0, Math.min(10080, Number($('#bNotify').value) || 0));
  const prefix = ($('#bPrefix').value || 'post').replace(/[^A-Za-z0-9._-]/g, '');
  const mediaRef = $('#bMedia').value.trim();
  const titleTemplate = $('#bTitle').value;
  const textTemplate = $('#bText').value;

  const issues = [];
  if (!startRaw) issues.push({ level: 'error', message: 'اختر تاريخ البداية.' });
  if (times.length === 0) issues.push({ level: 'error', message: 'أدخل وقتًا واحدًا على الأقل بصيغة HH:MM.' });
  if (!textTemplate.trim()) issues.push({ level: 'error', message: 'نص المنشور مطلوب.' });
  if (!provider) issues.push({ level: 'error', message: 'منصة غير معروفة.' });

  let extra = {};
  try {
    extra = collectExtra();
  } catch (error) {
    issues.push({ level: 'error', message: error.message });
    extra = {};
  }

  if (issues.length) return { posts: [], issues };

  const [y, m, d] = startRaw.split('-').map(Number);
  const posts = [];
  let n = 0;
  for (let day = 0; day < days; day += 1) {
    for (const time of times) {
      n += 1;
      const at = new Date(y, m - 1, d + day, time.h, time.mi, 0, 0);
      const vars = {
        date: at.toLocaleDateString('ar-EG', { day: '2-digit', month: '2-digit', year: 'numeric' }),
        day: at.toLocaleDateString('ar-EG', { weekday: 'long' }),
        n: String(n),
        platform: platformLabel(platform),
      };
      const stamp = `${at.getFullYear()}${String(at.getMonth() + 1).padStart(2, '0')}${String(at.getDate()).padStart(2, '0')}-${String(time.h).padStart(2, '0')}${String(time.mi).padStart(2, '0')}`;
      posts.push({
        post_id: `${prefix}-${platform}-${stamp}`,
        platform,
        scheduled_at_iso: toIsoWithOffset(at),
        notify_before_min: notifyBefore,
        title: applyTemplate(titleTemplate, vars),
        text: applyTemplate(textTemplate, vars),
        media_ref: mediaRef,
        extra,
        extra_json: JSON.stringify(extra),
        status: 'pending',
        _issues: [],
      });
    }
  }
  return { posts, issues: [] };
}

/**
 * Ask the server whether every picture these rows point at really exists.
 * A row whose image is missing is refused before it is ever added.
 */
async function checkMediaRows(posts) {
  const wanted = posts.filter((p) => String(p.media_ref ?? '').trim() || String(p.extra?.image_url ?? p.extra?.media_url ?? '').trim());
  if (!app.serverMode || !wanted.length) return new Map();
  try {
    const res = await fetch('/api/media/check', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: wanted.map((p) => ({ post_id: p.post_id, platform: p.platform, media_ref: p.media_ref ?? '', extra: p.extra ?? {} })) }),
    });
    const data = await res.json();
    return new Map((data.results ?? []).map((r) => [r.post_id, r]));
  } catch {
    return new Map();
  }
}

async function renderPreview() {
  const { posts, issues } = buildBatch();
  const box = $('#bPreviewList');
  const now = new Date();

  const allIssues = [...issues];
  const media = await checkMediaRows(posts);
  const validated = posts.map((post) => {
    const postIssues = validatePost(post, { registry, now });
    const verdict = media.get(post.post_id);
    if (verdict && !verdict.ok) {
      postIssues.push({ level: 'error', field: 'media_ref', code: 'media_missing', message: verdict.error, hint: verdict.hint });
    }
    allIssues.push(...postIssues.map((i) => ({ ...i, post_id: post.post_id })));
    return { post, issues: postIssues };
  });

  // Inline error next to the media input, naming the path that was looked for.
  const mediaError = $('#bMediaError');
  if (mediaError) {
    const firstBad = [...media.values()].find((v) => !v.ok);
    mediaError.hidden = !firstBad;
    mediaError.textContent = firstBad ? firstBad.error : '';
  }

  app.previewRows = validated.filter((row) => row.issues.every((i) => i.level === 'warning')).map((row) => row.post);

  if (validated.length === 0) {
    box.className = 'preview-list empty';
    box.innerHTML = allIssues.map((i) => `<div class="issue ${i.level === 'warning' ? 'warning' : ''}">${esc(i.message)}</div>`).join('') || 'لم يتم توليد أي شيء بعد.';
    $('#bAdd').disabled = true;
    return;
  }

  box.className = 'preview-list';
  box.innerHTML = validated.map(({ post, issues: postIssues }) => `
    <div class="preview-item">
      <h4>${esc(post.post_id)} · ${esc(platformLabel(post.platform))}</h4>
      <div class="meta">${esc(fmtDate(post.scheduled_at_iso))} · تنبيه ${esc(post.notify_before_min)} دقيقة قبل (${esc(fmtDate(computeNotifyAt(post).toISOString()))})</div>
      <div>${esc((post.title ? `${post.title} — ` : '') + post.text).slice(0, 220)}</div>
      ${postIssues.length ? `<div class="actions">${postIssues.map((i) => `<div class="issue ${i.level === 'warning' ? 'warning' : ''}">${esc(i.message)}</div>`).join('')}</div>` : ''}
    </div>`).join('');

  $('#bAdd').disabled = app.previewRows.length === 0;
  if (allIssues.length) toast(`${allIssues.filter((i) => i.level !== 'warning').length} خطأ و${allIssues.filter((i) => i.level === 'warning').length} تحذير`, false);
}

async function addPreviewToTable() {
  if (!app.previewRows.length) return;
  const result = await app.store.importPosts(app.previewRows, { now: new Date(), source: 'bulk-builder' });
  const s = result.summary ?? {};
  toast(`أُضيف ${s.added ?? 0} · حُدّث ${s.updated ?? 0} · محفوظ ${s.preserved ?? 0}`);
  app.previewRows = [];
  $('#bAdd').disabled = true;
  await refreshTable();
  await refreshStats();
}

/* ─────────────────────────── table ─────────────────────────── */
async function refreshTable() {
  if (!app.store) return;
  const filters = {
    platform: $('#fPlatform').value || null,
    status: $('#fStatus').value || null,
    q: $('#fQuery').value.trim() || null,
    from: $('#fFrom').value ? new Date(`${$('#fFrom').value}T00:00:00`).toISOString() : null,
    to: $('#fTo').value ? new Date(`${$('#fTo').value}T23:59:59`).toISOString() : null,
  };
  const posts = await app.store.list(filters);
  const body = $('#tableBody');
  if (!posts.length) {
    body.innerHTML = '<tr><td colspan="7" class="empty">لا توجد منشورات مطابقة. أضف دفعة أو استورد ملف CSV.</td></tr>';
    return;
  }
  body.innerHTML = posts.map((post) => {
    const notifyAt = computeNotifyAt(post).toISOString();
    const actions = [];
    actions.push(`<button class="btn btn-small" data-action="payload" data-id="${esc(post.post_id)}">تشغيل</button>`);
    if (post.platform === 'blogger') {
      actions.push(`<button class="btn btn-small" data-action="seo" data-id="${esc(post.post_id)}">SEO</button>`);
    }
    if (!['published', 'skipped'].includes(post.status)) {
      actions.push(`<button class="btn btn-small" data-action="notified" data-id="${esc(post.post_id)}">تنبيه</button>`);
      actions.push(`<button class="btn btn-small" data-action="snooze" data-id="${esc(post.post_id)}">تأجيل</button>`);
      actions.push(`<button class="btn btn-small" data-action="published" data-id="${esc(post.post_id)}">نُشر</button>`);
      actions.push(`<button class="btn btn-small" data-action="skipped" data-id="${esc(post.post_id)}">تجاوز</button>`);
      actions.push(`<button class="btn btn-small btn-danger" data-action="failed" data-id="${esc(post.post_id)}">فشل</button>`);
    }
    actions.push(`<button class="btn btn-small btn-ghost" data-action="delete" data-id="${esc(post.post_id)}">حذف</button>`);
    return `<tr>
      <td class="mono">${esc(post.post_id)}${post.orphaned ? ' <span class="pill pill-snoozed">خارج الملف</span>' : ''}</td>
      <td>${esc(platformLabel(post.platform))}</td>
      <td>${esc(fmtDate(post.scheduled_at_iso))}<div class="hint">${esc(fmtRelative(post.scheduled_at_iso))}</div></td>
      <td>${esc(fmtDate(notifyAt))}</td>
      <td><span class="pill pill-${esc(post.status)}">${esc(STATUS_LABELS[post.status] ?? post.status)}</span></td>
      <td class="cell-text">${esc(post.title ? `${post.title} — ${post.text}` : post.text)}</td>
      <td><div class="row-actions">${actions.join('')}</div></td>
    </tr>`;
  }).join('');
}

async function refreshStats() {
  if (!app.store) return;
  const stats = await app.store.stats();
  const chips = [
    ['الإجمالي', stats.total],
    ['قيد الانتظار', stats.pending],
    ['تم التنبيه', stats.notified],
    ['مؤجل', stats.snoozed],
    ['تم النشر', stats.published],
    ['متجاوز', stats.skipped],
    ['فشل', stats.failed],
    ['خارج الملف', stats.orphaned],
  ];
  const html = chips.map(([label, value]) => `<span class="stat">${esc(label)}<b>${esc(value ?? 0)}</b></span>`).join('');
  $('#statsBar').innerHTML = html;
  $('#ioStats').innerHTML = `${html}<span class="stat">التخزين<b>${esc(stats.driver ?? app.store.driver)}</b></span>`;
}

/* ─────────────────────────── post actions ─────────────────────────── */
async function handleAction(action, postId) {
  const post = await app.store.get(postId);
  if (!post) return toast('المنشور غير موجود', true);

  if (action === 'payload') return showPayload(post);
  if (action === 'seo') return showSeo(post);
  if (action === 'notified') { await app.store.setStatus(postId, 'notified', { note: 'تنبيه يدوي' }); }
  if (action === 'published') { await app.store.setStatus(postId, 'published', { note: 'نُشر يدويًا' }); }
  if (action === 'skipped') { await app.store.setStatus(postId, 'skipped', { note: 'تجاوز يدوي' }); }
  if (action === 'failed') {
    const note = window.prompt('سبب الفشل؟', 'رفضت المنصة المنشور') ?? '';
    await app.store.setStatus(postId, 'failed', { note });
  }
  if (action === 'snooze') {
    const raw = window.prompt('تأجيل التنبيه كم دقيقة؟', '10');
    if (raw === null) return;
    const minutes = Math.max(1, Number(raw) || 10);
    const updated = await app.store.snooze(postId, minutes, {});
    toast(`أُجّل حتى ${fmtDate(updated.snooze_until)}`);
  }
  if (action === 'delete') {
    if (!window.confirm(`حذف ${postId} نهائيًا من التخزين المحلي؟`)) return;
    await app.store.remove(postId);
    toast('تم الحذف');
  }
  await refreshTable();
  await refreshStats();
}

async function showPayload(post) {
  const provider = registry.get(post.platform);
  if (!provider) return toast('لا يوجد مزود لهذه المنصة', true);
  const descriptor = provider.executeMode(post, { settings: {} });
  const dialog = $('#detailDialog');
  $('#dlgTitle').textContent = `${post.post_id} · ${platformLabel(post.platform)}`;

  const buttons = [];
  if (descriptor.intentUrl) buttons.push(`<button class="btn btn-primary" type="button" id="dlgOpen">فتح نافذة المنصة</button>`);
  if (descriptor.clipboardText) buttons.push(`<button class="btn" type="button" id="dlgCopy">نسخ النص</button>`);
  if (descriptor.draft) buttons.push(`<button class="btn" type="button" id="dlgDraft">تنزيل المسودة</button>`);
  if (descriptor.kind === 'api_request') buttons.push(`<button class="btn btn-primary" type="button" id="dlgApi">نشر عبر API</button>`);

  $('#dlgContent').innerHTML = `
    <div class="kv">
      <dt>النمط</dt><dd><span class="mode">${esc(descriptor.mode)}</span> (${esc(descriptor.kind)})</dd>
      <dt>الموعد</dt><dd>${esc(fmtDate(post.scheduled_at_iso))}</dd>
      <dt>الحالة</dt><dd>${esc(STATUS_LABELS[post.status] ?? post.status)}</dd>
    </div>
    ${descriptor.notes ? `<p class="hint">${esc(descriptor.notes)}</p>` : ''}
    ${descriptor.intentUrl ? `<p class="hint mono">${esc(descriptor.intentUrl)}</p>` : ''}
    <pre class="code">${esc(JSON.stringify(descriptor.request ?? descriptor.payload ?? descriptor.draft ?? descriptor, null, 2).slice(0, 4000))}</pre>
    <div class="actions">${buttons.join('')}</div>
    <h3>سجل الحالة</h3>
    <div class="feed">${(post.history ?? []).slice(-8).reverse().map((h) => `<div class="feed-item"><h4>${esc(h.type)}</h4><div class="meta">${esc(fmtDate(h.at))}${h.note ? ` · ${esc(h.note)}` : ''}</div></div>`).join('') || '<div class="empty">لا يوجد سجل.</div>'}</div>`;

  if (descriptor.intentUrl) $('#dlgOpen')?.addEventListener('click', () => openExternal(descriptor.intentUrl));
  if (descriptor.clipboardText) $('#dlgCopy')?.addEventListener('click', async () => { await copyText(descriptor.clipboardText); toast('تم نسخ النص'); });
  if (descriptor.draft) $('#dlgDraft')?.addEventListener('click', () => download(descriptor.draft.filename, descriptor.draft.content, descriptor.draft.mime));
  if (descriptor.kind === 'api_request') $('#dlgApi')?.addEventListener('click', () => publishViaApi(post, descriptor));

  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

/**
 * The post-publish screen: every field Blogger's API could not set, one row per
 * field with its own copy button, so it can be pasted into Blogger's UI directly.
 */
function showSeo(post, { afterPublish = false, liveUrl = null } = {}) {
  const block = bloggerSeoBlock(post);
  const draft = bloggerIsDraft(post);
  const rows = [
    ['عنوان SEO المقترح', block.seo_title],
    ['الوصف التعريفي (Meta description)', block.meta_description],
    ['الرابط المختصر المطلوب', block.permalink],
    ['الكلمات المفتاحية الأساسية', block.keywords_primary.join(', ')],
    ['الكلمات المفتاحية الثانوية', block.keywords_secondary.join(', ')],
  ].filter(([, value]) => value && value !== '—');

  const banner = afterPublish
    ? `<div class="notice ${draft ? 'notice-draft' : 'notice-live'}">
         ${draft
           ? 'أُرسل إلى بلوجر <b>كمسودة</b>. انسخ الحقول التالية واحدة واحدة إلى محرر بلوجر، ثم اضغط «نشر» هناك.'
           : 'أُرسل إلى بلوجر <b>منشورًا مباشرًا</b>. يمكنك تعديل هذه الحقول في بلوجر الآن.'}
         ${liveUrl ? `<div class="hint mono">${esc(liveUrl)}</div>` : ''}
       </div>`
    : '';

  const fieldRows = rows.length
    ? rows.map(([label, value], index) => `
        <div class="seo-row">
          <div class="seo-label">${esc(label)}</div>
          <div class="seo-value">${esc(value)}</div>
          <button class="btn btn-small" type="button" data-copy-index="${index}">نسخ</button>
        </div>`).join('')
    : '<div class="empty">لا توجد حقول يدوية في هذا المنشور.</div>';

  const dialog = $('#detailDialog');
  $('#dlgTitle').textContent = afterPublish ? `تم الإرسال · أكمل حقول SEO · ${post.post_id}` : `بلوك SEO · ${post.post_id}`;
  $('#dlgContent').innerHTML = `
    ${banner}
    <p class="hint">يُرسل عبر API: العنوان، المحتوى، التصنيفات، حالة المسودة. أما هذه الحقول فليس لها حقل في واجهة بلوجر البرمجية (الرابط للقراءة فقط).</p>
    <div class="seo-rows">${fieldRows}</div>
    <div class="actions">
      ${rows.length ? '<button class="btn btn-primary" type="button" id="seoCopyAll">نسخ الكل</button>' : ''}
      ${post.extra?.blog_id ? '<button class="btn" type="button" id="seoOpenBlogger">فتح بلوجر</button>' : ''}
      <button class="btn btn-ghost" type="button" id="seoShowFull">عرض البلوك الكامل</button>
    </div>
    <pre class="code" id="seoFullBlock" hidden>${esc(block.text)}</pre>`;

  $$('#dlgContent [data-copy-index]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const [label, value] = rows[Number(btn.dataset.copyIndex)];
      await copyText(value);
      toast(`تم نسخ: ${label}`);
    });
  });
  $('#seoCopyAll')?.addEventListener('click', async () => {
    await copyText(rows.map(([label, value]) => `${label}: ${value}`).join('\n'));
    toast('تم نسخ كل الحقول');
  });
  $('#seoOpenBlogger')?.addEventListener('click', () => openExternal(`https://www.blogger.com/blog/posts/${post.extra.blog_id}`));
  $('#seoShowFull')?.addEventListener('click', () => {
    const pre = $('#seoFullBlock');
    pre.hidden = !pre.hidden;
  });

  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

async function exportSeoBlock() {
  const posts = await app.store.list({ platform: 'blogger' });
  if (!posts.length) return toast('لا توجد منشورات بلوجر بعد', true);
  download('seo-block.md', seoBlockMarkdown(posts), 'text/markdown; charset=utf-8');
  toast(`تم تنزيل بلوك SEO (${posts.length} منشورًا)`);
}

async function publishViaApi(post, descriptor) {
  const values = app.settings.canEdit ? await app.settings.all() : {};
  const settings = { ...values };
  if (app.serverMode) {
    try {
      const res = await fetch(`/api/posts/${encodeURIComponent(post.post_id)}/execute`, { method: 'POST' });
      const data = await res.json();
      const sent = data.executed && (data.result?.ok || data.outcome?.ok);
      if (sent) {
        toast('تم الإرسال إلى API');
      } else {
        const message = data.error ?? data.result?.error ?? data.outcome?.error ?? 'لم يتم النشر';
        toast([message, data.hint].filter(Boolean).join(' — '), true);
      }
      $('#detailDialog').close();
      await refreshTable();
      await refreshStats();
      if (sent && post.platform === 'blogger') {
        const liveUrl = data.outcome?.live_url ?? data.result?.body?.url ?? null;
        showSeo(data.post ?? post, { afterPublish: true, liveUrl });
      }
      return;
    } catch (error) {
      return toast(`فشل الاتصال بالسيرفر: ${error.message}`, true);
    }
  }
  if (!hasAuth(post.platform, settings)) {
    return toast('لا يوجد توكن لهذه المنصة. أضفه في الإعدادات أو استخدم نمط share_intent.', true);
  }
  const result = await performRequest(descriptor.request, { platform: post.platform, settings });
  if (result.ok) {
    const updated = await app.store.setStatus(post.post_id, 'published', { note: `أُرسل عبر ${post.platform} API` });
    toast('تم الإرسال إلى API');
    $('#detailDialog').close();
    await refreshTable();
    await refreshStats();
    if (post.platform === 'blogger') showSeo(updated, { afterPublish: true, liveUrl: result.body?.url ?? null });
  } else {
    await app.store.setStatus(post.post_id, 'failed', { note: `فشل النشر: ${result.error}` });
    toast(`فشل النشر: ${result.error}`, true);
    await refreshTable();
  }
}

/* ─────────────────────────── import / export ─────────────────────────── */
function renderReport(result) {
  const box = $('#ioReport');
  if (!result) { box.className = 'report empty'; box.textContent = 'لا توجد نتائج بعد.'; return; }
  const summary = result.summary ? `<div class="stat">أُضيف<b>${result.summary.added}</b></div><div class="stat">حُدّث<b>${result.summary.updated}</b></div><div class="stat">محفوظ<b>${result.summary.preserved}</b></div><div class="stat">خارج الملف<b>${result.summary.orphaned}</b></div>` : '';
  const rejected = (result.summary?.rejected_media ?? []).map((r) => `
    <div class="issue error">
      <b>${esc(r.post_id ?? '')}</b> · ${esc(platformLabel(r.platform))} · media_ref: <code>${esc(r.media_ref ?? '')}</code> — ${esc(r.error)}
      ${r.hint ? `<div class="hint">${esc(r.hint)}</div>` : ''}
    </div>`).join('');
  const issues = (result.issues ?? []).slice(0, 60).map((i) => `
    <div class="issue ${i.level === 'warning' ? 'warning' : ''}">
      ${i.row ? `سطر ${i.row} · ` : ''}${i.post_id ? `<b>${esc(i.post_id)}</b> · ` : ''}<b>${esc(i.field ?? '')}</b> — ${esc(i.message)}
    </div>`).join('');
  box.className = 'report';
  box.innerHTML = `
    <div class="stats">
      <span class="stat">الحالة<b>${result.ok ? 'سليم' : 'به أخطاء'}</b></span>
      ${summary}
      ${result.stats ? `<span class="stat">صفوف<b>${result.stats.rows ?? 0}</b></span>` : ''}
      ${result.summary?.rejected_media_count ? `<span class="stat">مرفوض (صورة مفقودة)<b>${result.summary.rejected_media_count}</b></span>` : ''}
    </div>
    ${rejected}
    ${issues || (rejected ? '' : '<div class="empty">لا مشاكل.</div>')}`;
}

async function validateOnly() {
  const text = $('#ioText').value;
  if (!text.trim()) return toast('ألصق محتوى CSV أو اختر ملفًا', true);
  const result = validateCsvDocument(text, { registry, now: new Date() });
  renderReport({ ...result, summary: null });
  toast(result.ok ? `الملف سليم (${result.posts.length} صفوف)` : `${result.errors.length} خطأ`, !result.ok);
}

async function importCsv() {
  const text = $('#ioText').value;
  if (!text.trim()) return toast('ألصق محتوى CSV أو اختر ملفًا', true);
  const result = await app.store.importCsvText(text, { now: new Date(), source: 'csv-import' });
  renderReport(result);
  const rejectedCount = result.summary?.rejected_media_count ?? 0;
  toast(
    result.ok
      ? `تم الدمج (${result.summary?.added ?? 0} جديد${rejectedCount ? ` · رُفض ${rejectedCount} لصورة مفقودة` : ''})`
      : 'لم يتم الاستيراد: أخطاء تحقق',
    !result.ok || rejectedCount > 0,
  );
  await refreshTable();
  await refreshStats();
}

async function exportCsv(onlyPending = false) {
  const csv = onlyPending
    ? postsToCsv(await app.store.list({ status: 'pending' }))
    : await app.store.exportCsv();
  download('posts.csv', csv);
  toast('تم تنزيل posts.csv');
}

async function exportZip() {
  if (app.serverMode) {
    window.location.href = '/api/posts/export.zip';
    toast('جارٍ تنزيل الحزمة من السيرفر');
    return;
  }
  const posts = await app.store.list({});
  const zip = createZip([
    { name: 'posts.csv', data: postsToCsv(posts) },
    { name: 'manifest.json', data: `${JSON.stringify({ app: 'OmniSchedule Studio', exported_at: new Date().toISOString(), count: posts.length, columns: COLUMNS }, null, 2)}\n` },
  ]);
  download('omnischedule-bundle.zip', zip, 'application/zip');
  toast('تم تنزيل الحزمة (بدون الوسائط في وضع المتصفح)');
}

/* ─────────────────────────── simulator ─────────────────────────── */
function simDate() {
  const value = $('#simNow').value;
  return value ? new Date(value) : new Date();
}

function renderFeed() {
  const box = $('#simFeed');
  if (!app.feed.length) { box.className = 'feed empty'; box.textContent = 'لا توجد إشعارات في هذه الجلسة.'; return; }
  box.className = 'feed';
  box.innerHTML = app.feed.map((item) => `
    <div class="feed-item">
      <h4>${esc(platformLabel(item.platform))} · ${esc(item.post_id)}</h4>
      <div class="meta">${esc(fmtDate(item.scheduled_at_iso))} · ${item.late ? 'فات موعده' : `بعد ${item.minutes_until_scheduled} دقيقة`} · أُطلق ${esc(fmtDate(item.fired_at))}</div>
    </div>`).join('');
}

async function simTick() {
  const now = simDate();
  const result = await app.store.tick({ now, graceMinutes: Number($('#simGrace').value) || 60 });
  if (result.notifications.length) {
    app.feed = [...result.notifications.map((n) => ({ ...n, fired_at: now.toISOString() })), ...app.feed].slice(0, 40);
    await app.notifier.notify(result.notifications);
    toast(`${result.notifications.length} إشعار في ${fmtDate(now.toISOString())}`);
  } else {
    toast('لا شيء مستحق في هذا الوقت');
  }
  renderFeed();
  await refreshTable();
  await refreshStats();
}

async function simPreview() {
  const now = simDate();
  const plan = await app.store.preview({ now, graceMinutes: Number($('#simGrace').value) || 60 });
  const list = (items) => (items.length ? `<ul class="plain-list">${items.map((line) => `<li>${line}</li>`).join('')}</ul>` : '<div class="meta">—</div>');
  const lines = [];
  lines.push(`<div class="feed-item"><h4>مستحق الآن: ${plan.notifications.length}</h4>${list(plan.notifications.map((n) => `${esc(n.post_id)} — ${esc(fmtDate(n.scheduled_at_iso))}`))}</div>`);
  lines.push(`<div class="feed-item"><h4>قادم</h4>${list(plan.upcoming.map((u) => `${esc(u.post_id)} — تنبيه ${esc(fmtDate(u.notify_at))}`))}</div>`);
  lines.push(`<div class="feed-item"><h4>متأخر</h4>${list(plan.overdue.map((o) => `${esc(o.post_id)} — متأخر ${o.minutes_late} دقيقة`))}</div>`);
  const box = $('#simFeed');
  box.className = 'feed';
  box.innerHTML = lines.join('');
}

function simStep(minutes) {
  const next = new Date(simDate().getTime() + minutes * 60000);
  $('#simNow').value = localInputValue(next);
}

async function simJumpToNext() {
  const rows = await app.store.scheduleTable({ now: simDate() });
  const next = rows.find((r) => r.minutes_until_notify > 0);
  if (!next) return toast('لا توجد تنبيهات قادمة', true);
  $('#simNow').value = localInputValue(new Date(next.notify_at));
  toast(`الوقت الآن ${fmtDate(next.notify_at)} — اضغط تشغيل`);
}

/* ─────────────────────────── providers & settings ─────────────────────────── */
function renderProviderCards() {
  $('#providerCards').innerHTML = registry.list().map((p) => `
    <div class="provider-card">
      <h3>${esc(p.label)} ${p.labelEn ? `<span class="hint">${esc(p.labelEn)}</span>` : ''}</h3>
      <div class="modes">${p.modes.map((m) => `<span class="mode">${esc(m)}</span>`).join('')}</div>
      <dl>
        <dt>الحدود</dt><dd>${esc(Object.entries(p.limits ?? {}).map(([k, v]) => `${k}: ${v}`).join(' · ') || '—')}</dd>
        <dt>الحقول</dt><dd>${esc((p.fields ?? []).map((f) => f.key).join(', ') || '—')}</dd>
        ${p.docs ? `<dt>التوثيق</dt><dd><a href="${esc(p.docs)}" target="_blank" rel="noreferrer">${esc(p.docs)}</a></dd>` : ''}
      </dl>
    </div>`).join('');
}

async function renderSettings() {
  if (!app.settings) return;
  $('#settingsBackendNote').textContent = `${app.settings.note} (التخزين: ${app.settings.backend})`;
  const values = await app.settings.all();
  const flags = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, !!v && v !== '']));
  const editable = app.settings.canEdit;
  $('#settingsForm').innerHTML = SETTING_KEYS.map((s) => `
    <label class="field">
      <span>${esc(s.label)} <span class="hint">${esc(s.hint)}</span></span>
      <input type="password" data-key="${esc(s.key)}" placeholder="${flags[s.key] ? '•••• مضبوط' : 'غير مضبوط'}" ${editable ? '' : 'readonly'} autocomplete="off" />
    </label>`).join('');
}

async function saveSettings() {
  if (!app.settings.canEdit) return toast('المفاتيح تُدار من .env على الكمبيوتر', true);
  const inputs = $$('#settingsForm input[data-key]');
  for (const input of inputs) {
    if (input.value.trim()) await app.settings.set(input.dataset.key, input.value.trim());
    input.value = '';
  }
  await renderSettings();
  toast('تم حفظ المفاتيح محليًا');
}

async function clearSettings() {
  if (!app.settings.canEdit) return toast('المفاتيح تُدار من .env على الكمبيوتر', true);
  await app.settings.clear();
  await renderSettings();
  toast('تم مسح المفاتيح');
}

async function renderSystemInfo() {
  if (!app.store) return;
  const stats = await app.store.stats();
  const configured = Object.values(await app.settings.all()).filter(Boolean).length;

  // Auth modes (server mode only): refresh token / static token / not set.
  let google = null;
  let pinterest = null;
  let linkedin = null;
  let facebook = null;
  if (app.serverMode) {
    try { google = (await (await fetch('/api/auth/google')).json()).status; } catch { google = null; }
    try { pinterest = (await (await fetch('/api/auth/pinterest')).json()).status; } catch { pinterest = null; }
    try { linkedin = (await (await fetch('/api/auth/linkedin')).json()).status; } catch { linkedin = null; }
    try { facebook = (await (await fetch('/api/auth/facebook')).json()).status; } catch { facebook = null; }
  }
  renderAuthNotice(linkedin, facebook);
  const authLabel = (status, command, staticNote) => {
    if (!app.serverMode) return '— (وضع المتصفح)';
    if (!status || status.mode === 'none') return `غير مهيأ — شغّل ${command}`;
    if (status.mode === 'refresh') {
      return `refresh token ✓${status.cached_access_token ? ' (توكن وصول مؤقت جاهز)' : ''}${status.refresh_token_rotated_on_disk ? ' · التوكن المدوّر محفوظ' : ''}`;
    }
    return staticNote;
  };
  const bloggerLabel = authLabel(google, 'npm run auth:google', 'access token مؤقت (ينتهي بعد ~ساعة)');
  const pinterestLabel = authLabel(pinterest, 'npm run auth:pinterest', 'access token مؤقت (ينتهي بعد ~30 يومًا)');
  const facebookLabel = (() => {
    if (!app.serverMode) return '— (وضع المتصفح)';
    if (!facebook || facebook.mode === 'none') return 'غير مهيأ — شغّل npm run auth:facebook';
    if (facebook.no_expiry) return 'توكن صفحة لا ينتهي ✓';
    if (facebook.expired) return 'منتهٍ — أعد npm run auth:facebook';
    if (facebook.days_left != null) return `ينتهي خلال ${facebook.days_left} يومًا`;
    return 'توكن صفحة مضبوط (تاريخ الانتهاء غير معروف)';
  })();

  const linkedinLabel = (() => {
    if (!app.serverMode) return '— (وضع المتصفح)';
    if (!linkedin || linkedin.mode === 'none') return 'غير مهيأ — شغّل npm run auth:linkedin';
    const base = linkedin.mode === 'refresh' ? 'refresh token ✓' : 'access token';
    if (linkedin.expired) return `${base} · منتهٍ — أعد التفويض`;
    if (linkedin.days_left != null) return `${base} · ينتهي خلال ${linkedin.days_left} يومًا`;
    return `${base} · تاريخ الانتهاء غير معروف (أضف LINKEDIN_TOKEN_EXPIRES_AT)`;
  })();
  const rows = [
    ['التخزين', stats.driver ?? app.store.driver],
    ['وضع التشغيل', app.serverMode ? 'سيرفر كمبيوتر (API)' : 'متصفح/موبايل (IndexedDB)'],
    ['المنصات', registry.ids().join(', ')],
    ['عدد المنشورات', String(stats.total ?? 0)],
    ['محرك الإشعارات', app.notifier?.kind ?? '—'],
    ['المنطقة الزمنية', Intl.DateTimeFormat().resolvedOptions().timeZone],
    ['المفاتيح', `${configured} مضبوط`],
    ['بلوجر', bloggerLabel],
    ['بينترست', pinterestLabel],
    ['لينكدإن', linkedinLabel],
    ['فيسبوك', facebookLabel],
  ];
  $('#systemInfo').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
}

/** Warn before a LinkedIn token lapses — self-serve tokens die after ~60 days. */
function renderAuthNotice(linkedin, facebook) {
  const box = $('#authNotice');
  if (!box) return;
  const lines = [];
  let severe = false;
  if (linkedin && linkedin.mode !== 'none' && (linkedin.expiring_soon || linkedin.expired)) {
    if (linkedin.expired) {
      severe = true;
      lines.push(`انتهى توكن لينكدإن${linkedin.needs_reauth ? ' — النشر على لينكدإن سيفشل' : ''}. أعد التفويض: <code>npm run auth:linkedin</code>.`);
    } else {
      lines.push(`توكن لينكدإن ينتهي خلال <b>${esc(linkedin.days_left)} يومًا</b> (${esc(fmtDate(linkedin.expires_at))}). أعد التفويض: <code>npm run auth:linkedin</code>.`);
    }
  }
  if (facebook && facebook.mode !== 'none' && (facebook.expiring_soon || facebook.expired)) {
    if (facebook.expired) {
      severe = true;
      lines.push(`انتهى توكن صفحة فيسبوك — النشر على فيسبوك سيفشل. أعد: <code>npm run auth:facebook</code>.`);
    } else {
      lines.push(`توكن صفحة فيسبوك ينتهي خلال <b>${esc(facebook.days_left)} يومًا</b> (${esc(fmtDate(facebook.expires_at))}). أعد: <code>npm run auth:facebook</code>.`);
    }
  }
  if (!app.serverMode || !lines.length) { box.hidden = true; return; }
  box.hidden = false;
  box.className = `notice ${severe ? 'notice-live' : 'notice-draft'}`;
  box.innerHTML = lines.join('<br>');
}

async function refreshAuthNotice() {
  if (!app.serverMode) return;
  let linkedin = null;
  let facebook = null;
  try { linkedin = (await (await fetch('/api/auth/linkedin')).json()).status; } catch { /* ignore */ }
  try { facebook = (await (await fetch('/api/auth/facebook')).json()).status; } catch { /* ignore */ }
  renderAuthNotice(linkedin, facebook);
}

function updatePermissionState() {
  const state = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  const label = { granted: 'مسموح', denied: 'مرفوض', default: 'لم يُطلب بعد', unsupported: 'غير مدعوم في هذه البيئة' }[state] ?? state;
  $('#permissionState').textContent = `حالة الإشعارات: ${label} (${app.notifier?.kind ?? '—'})`;
}

/* ─────────────────────────── realtime ─────────────────────────── */
function startRealtime() {
  if (app.serverMode) {
    const es = new EventSource('/api/events');
    app.eventSource = es;
    es.addEventListener('notifications', async (event) => {
      const data = JSON.parse(event.data);
      await app.notifier.notify(data.items);
      toast(`${data.items.length} تنبيه نشر`);
      await refreshTable();
      await refreshStats();
    });
    es.addEventListener('changed', () => { refreshTable(); refreshStats(); });
    es.onerror = () => { /* the browser reconnects automatically */ };
    return;
  }
  // Standalone (browser/PWA/Android): run the same tick locally.
  app.tickTimer = setInterval(async () => {
    try {
      const result = await app.store.tick({ now: new Date() });
      if (result.notifications.length) {
        await app.notifier.notify(result.notifications);
        app.feed = [...result.notifications.map((n) => ({ ...n, fired_at: new Date().toISOString() })), ...app.feed].slice(0, 40);
        renderFeed();
        await refreshTable();
        await refreshStats();
      }
    } catch (error) {
      console.error(error);
    }
  }, 20000);
}

/* ─────────────────────────── events ─────────────────────────── */
function wireEvents() {
  wireTabs();

  $('#bPlatform').addEventListener('change', renderProviderInfo);
  $('#bPreview').addEventListener('click', renderPreview);
  $('#bAdd').addEventListener('click', addPreviewToTable);

  $('#tableBody').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-action]');
    if (btn) handleAction(btn.dataset.action, btn.dataset.id).catch((error) => toast(error.message, true));
  });

  ['#fQuery', '#fPlatform', '#fStatus', '#fFrom', '#fTo'].forEach((sel) => {
    $(sel).addEventListener('input', () => { refreshTable().catch(() => {}); });
  });
  $('#fReset').addEventListener('click', () => {
    ['#fQuery', '#fPlatform', '#fStatus', '#fFrom', '#fTo'].forEach((sel) => { $(sel).value = ''; });
    refreshTable();
  });

  $('#ioFile').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    $('#ioText').value = text.replace(/^\uFEFF/, '');
    $('#ioFileName').textContent = `${file.name} · ${(file.size / 1024).toFixed(1)} كيلوبايت`;
    toast(`تم تحميل ${file.name}`);
  });
  $('#ioValidate').addEventListener('click', () => validateOnly().catch((e) => toast(e.message, true)));
  $('#ioImport').addEventListener('click', () => importCsv().catch((e) => toast(e.message, true)));
  $('#ioExportCsv').addEventListener('click', () => exportCsv(false).catch((e) => toast(e.message, true)));
  $('#ioExportPending').addEventListener('click', () => exportCsv(true).catch((e) => toast(e.message, true)));
  $('#ioExportZip').addEventListener('click', () => exportZip().catch((e) => toast(e.message, true)));
  $('#ioSeoBlock').addEventListener('click', () => exportSeoBlock().catch((e) => toast(e.message, true)));
  $('#ioSample').addEventListener('click', () => download('posts.sample.csv', sampleCsv()));

  $('#simTick').addEventListener('click', () => simTick().catch((e) => toast(e.message, true)));
  $('#simPlus1').addEventListener('click', () => simStep(1));
  $('#simPlus5').addEventListener('click', () => simStep(5));
  $('#simNext').addEventListener('click', () => simJumpToNext().catch((e) => toast(e.message, true)));
  $('#simPreview').addEventListener('click', () => simPreview().catch((e) => toast(e.message, true)));

  $('#settingsSave').addEventListener('click', () => saveSettings().catch((e) => toast(e.message, true)));
  $('#settingsClear').addEventListener('click', () => clearSettings().catch((e) => toast(e.message, true)));
  $('#settingsPermission').addEventListener('click', async () => { await app.notifier.requestPermission(); updatePermissionState(); });
  $('#settingsTestNotify').addEventListener('click', async () => {
    await app.notifier.notify([{ post_id: 'test-1', platform: 'facebook', title: 'إشعار تجريبي', scheduled_at_iso: new Date(Date.now() + 300000).toISOString(), minutes_until_scheduled: 5, late: false }]);
    toast('أُرسل إشعار تجريبي');
  });
  $('#btnPermission').addEventListener('click', async () => { await app.notifier.requestPermission(); updatePermissionState(); toast('حالة الإشعارات: ' + app.notifier.permission); });

  $('#ioColumns').textContent = COLUMNS.join(', ');

  // keep the payload dialog honest when a post is opened twice
  // (skip the clear when the close event arrives after the dialog was reopened,
  //  which happens on the publish -> SEO reminder hand-off)
  $('#detailDialog').addEventListener('close', () => {
    if (!$('#detailDialog').open) $('#dlgContent').innerHTML = '';
  });
}

function sampleCsv() {
  const base = Date.now() + 3600000;
  const rows = [
    { post_id: 'sample-fb-1', platform: 'facebook', scheduled_at_iso: toIsoWithOffset(new Date(base)), notify_before_min: '5', title: 'منشور تجريبي', text: 'هذا منشور تجريبي على صفحة فيسبوك.', media_ref: '', extra_json: '{"page_id":"1029384756"}', status: 'pending' },
    { post_id: 'sample-wa-1', platform: 'whatsapp', scheduled_at_iso: toIsoWithOffset(new Date(base + 1800000)), notify_before_min: '10', title: '', text: 'رسالة واتساب تجريبية.', media_ref: '', extra_json: '{"phone":"201234567890"}', status: 'pending' },
    { post_id: 'sample-x-1', platform: 'x', scheduled_at_iso: toIsoWithOffset(new Date(base + 3600000)), notify_before_min: '5', title: '', text: 'تجربة نشر على إكس.', media_ref: '', extra_json: '{}', status: 'pending' },
  ];
  return postsToCsv(rows);
}

init().catch((error) => {
  console.error(error);
  toast(`تعذر بدء التطبيق: ${error.message}`, true);
});
