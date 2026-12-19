/**
 * Provider-declared form fields.
 *
 * The Bulk Builder renders its inputs from each provider's own `fields`
 * metadata, so adding a platform (or a field to an existing one) never needs a
 * UI change. These helpers are pure so the mapping is testable without a DOM.
 *
 * Field metadata:
 *   { key, label, type: 'text'|'textarea'|'boolean'|'list'|'select',
 *     required: true|'api', example, hint, enum, itemType: 'text'|'link', default }
 */
export const FIELD_TYPES = ['text', 'textarea', 'boolean', 'list', 'select'];

export function normalizeField(field, provider = {}) {
  const type = field.type ?? (field.enum ? 'select' : 'text');
  return {
    key: field.key,
    label: field.label ?? field.key,
    hint: field.hint ?? '',
    example: field.example ?? '',
    required: field.required === true || field.required === 'api',
    requiredForApi: field.required === 'api',
    type: FIELD_TYPES.includes(type) ? type : 'text',
    itemType: field.itemType ?? (field.key === 'internal_links' ? 'link' : 'text'),
    options: field.enum ?? (type === 'select' ? (provider.modes ?? []) : []),
    default: field.default,
  };
}

/** Every field to render for a provider, including the execution-mode selector. */
export function fieldsFor(provider) {
  const list = (provider?.fields ?? []).map((field) => normalizeField(field, provider));
  if (provider && !list.some((f) => f.key === 'mode')) {
    list.push(normalizeField({ key: 'mode', label: 'نمط التنفيذ', enum: provider.modes, default: provider.defaultMode }, provider));
  }
  return list;
}

/** Starting values for a freshly rendered form. */
export function initialValues(fields) {
  const values = {};
  for (const field of fields) {
    if (field.type === 'boolean') values[field.key] = field.default === true;
    else if (field.type === 'list') values[field.key] = [];
    else values[field.key] = field.default == null ? '' : String(field.default);
  }
  return values;
}

/** One internal-link row -> the compact "text|url" form the CSV uses. */
export function linkRowToValue(row) {
  const text = String(row?.text ?? '').trim();
  const url = String(row?.url ?? '').trim();
  if (!text && !url) return '';
  return `${text || url}|${url}`;
}

/**
 * Merge form values over a raw extra_json object.
 * Declared fields win; empty values are removed so the CSV stays clean.
 */
export function buildExtra(fields, values, { base = {} } = {}) {
  const out = { ...base };
  for (const field of fields) {
    const value = values?.[field.key];
    if (field.type === 'boolean') {
      out[field.key] = value === true || value === 'true';
      continue;
    }
    if (field.type === 'list') {
      const rows = Array.isArray(value) ? value : [];
      const items = rows
        .map((row) => (field.itemType === 'link' ? linkRowToValue(row) : String(row?.value ?? row ?? '').trim()))
        .filter(Boolean);
      if (items.length) out[field.key] = items;
      else delete out[field.key];
      continue;
    }
    const text = String(value ?? '').trim();
    if (text === '') delete out[field.key];
    else out[field.key] = text;
  }
  return out;
}

/** Reverse of buildExtra for list fields: extra -> rows for the UI. */
export function extraToListRows(field, extra) {
  const raw = extra?.[field.key];
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    if (field.itemType !== 'link') return { value: String(item) };
    const [text, ...rest] = String(item).split('|');
    return { text: text.trim(), url: rest.join('|').trim() };
  });
}
