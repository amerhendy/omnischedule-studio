/**
 * RFC 4180 CSV for the OmniSchedule Studio contract.
 *
 * Rules that matter for this project:
 *  - The exported file is UTF-8 WITH BOM (\uFEFF) and CRLF line endings, so that
 *    Excel on Windows shows Arabic text correctly and opens it with one click.
 *  - Quoting is minimal: a field is quoted only when it contains , " CR or LF.
 *  - Embedded newlines inside quoted fields are preserved (multi-line post text).
 */

export const UTF8_BOM = '\uFEFF';

export function stripBom(text) {
  return typeof text === 'string' && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Parse CSV text into an array of records (array of arrays of strings).
 * Tolerant of CRLF / LF / CR and of a leading BOM.
 */
export function parseCsv(input, { delimiter = ',' } = {}) {
  const text = stripBom(String(input ?? ''));
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  const pushField = () => { row.push(field); field = ''; };
  const pushRow = () => { pushField(); rows.push(row); row = []; };

  while (i < text.length) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i += 1; continue;
      }
      field += ch; i += 1; continue;
    }

    if (ch === '"') { inQuotes = true; i += 1; continue; }
    if (ch === delimiter) { pushField(); i += 1; continue; }
    if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      pushRow(); i += 1; continue;
    }
    if (ch === '\n') { pushRow(); i += 1; continue; }
    field += ch; i += 1;
  }

  if (field.length > 0 || row.length > 0) pushRow();
  // Drop trailing fully-empty rows (common when the file ends with a newline).
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c === '')) rows.pop();
  return rows;
}

/** Quote one field if it needs it. */
export function escapeField(value, delimiter = ',') {
  const s = value == null ? '' : String(value);
  const needs = s.includes('"') || s.includes(delimiter) || s.includes('\n') || s.includes('\r');
  return needs ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Serialize records to CSV text.
 * @param {string[]} header
 * @param {Array<Array<string|number>>} rows
 * @param {{bom?:boolean, eol?:string, delimiter?:string}} [opts]
 */
export function toCsv(header, rows, { bom = true, eol = '\r\n', delimiter = ',' } = {}) {
  const lines = [header.map((h) => escapeField(h, delimiter)).join(delimiter)];
  for (const row of rows) {
    lines.push(row.map((cell) => escapeField(cell, delimiter)).join(delimiter));
  }
  return `${bom ? UTF8_BOM : ''}${lines.join(eol)}${eol}`;
}

/** Convert parsed rows into objects keyed by the header row. */
export function rowsToObjects(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return { header: [], records: [] };
  const header = rows[0].map((h) => h.trim());
  const records = [];
  for (let r = 1; r < rows.length; r += 1) {
    const cells = rows[r];
    if (cells.every((c) => c === '')) continue;
    const obj = {};
    header.forEach((key, idx) => { obj[key] = cells[idx] ?? ''; });
    obj.__row = r + 1; // 1-based line number in the file, for error messages
    records.push(obj);
  }
  return { header, records };
}

/** Objects -> CSV text using an explicit column order. */
export function objectsToCsv(columns, objects, opts = {}) {
  const rows = objects.map((obj) => columns.map((c) => obj[c] ?? ''));
  return toCsv(columns, rows, opts);
}
