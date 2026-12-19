/**
 * Tiny .env loader (no dotenv dependency). Reads ./.env once, never overrides
 * real environment variables, and exposes typed accessors with defaults.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let loaded = false;

export function loadEnv(file = resolve(ROOT, '.env')) {
  if (loaded) return;
  loaded = true;
  if (!existsSync(file)) return;
  const text = readFileSync(file, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export function env(key, fallback = '') {
  loadEnv();
  const value = process.env[key];
  return value === undefined || value === '' ? fallback : value;
}

export function envInt(key, fallback) {
  const n = Number.parseInt(env(key, ''), 10);
  return Number.isFinite(n) ? n : fallback;
}

/** Tokens live only in memory/process env; the API reports presence, never values. */
export const TOKEN_KEYS = [
  'META_PAGE_TOKEN', 'META_PAGE_ID', 'META_PAGE_TOKEN_EXPIRES_AT',
  'META_USER_TOKEN', 'META_TOKEN_EXPIRES_AT',
  'FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET',
  'X_BEARER_TOKEN',
  'LINKEDIN_ACCESS_TOKEN', 'LINKEDIN_AUTHOR_URN', 'LINKEDIN_TOKEN_EXPIRES_AT',
  'LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET', 'LINKEDIN_REFRESH_TOKEN',
  'PINTEREST_ACCESS_TOKEN', 'PINTEREST_BOARD_ID',
  'PINTEREST_REFRESH_TOKEN', 'PINTEREST_CLIENT_ID', 'PINTEREST_CLIENT_SECRET',
  'BLOGGER_ACCESS_TOKEN', 'BLOGGER_BLOG_ID',
  'BLOGGER_REFRESH_TOKEN', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET',
];

export function settingsSnapshot() {
  loadEnv();
  const out = {};
  for (const key of TOKEN_KEYS) out[key] = { set: String(process.env[key] ?? '').trim() !== '' };
  return out;
}

export function settingsValues() {
  loadEnv();
  const out = {};
  for (const key of TOKEN_KEYS) out[key] = process.env[key] ?? '';
  return out;
}
