/**
 * Desktop state backends. Both extend the shared BaseStore, so import merging,
 * status transitions and notification ticking behave exactly like the browser.
 *
 *   sqlite -> node:sqlite (Node >= 22.5, built in, no npm package)
 *   json   -> one atomic JSON file (fallback, and the portable option)
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { BaseStore } from '../client/src/core/store-base.js';

export class JsonFileStore extends BaseStore {
  constructor({ registry, file, platformDefaults }) {
    super({ registry, driver: 'json', platformDefaults });
    this.file = file;
  }

  async init() {
    mkdirSync(resolve(this.file, '..'), { recursive: true });
    if (!existsSync(this.file)) this.#write([]);
    this.ready = true;
    return this;
  }

  #read() {
    try {
      const raw = readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw || '{}');
      return Array.isArray(parsed.posts) ? parsed.posts : [];
    } catch {
      return [];
    }
  }

  #write(records) {
    const tmp = `${this.file}.${process.pid}.tmp`;
    const payload = JSON.stringify({ version: 1, updated_at: new Date().toISOString(), posts: records }, null, 2);
    writeFileSync(tmp, payload, 'utf8');
    renameSync(tmp, this.file); // atomic replace: a crash never leaves half a file
  }

  async readAll() { return this.#read(); }
  async writeAll(records) { this.#write(records); }
  async close() {}
}

export class SqliteStore extends BaseStore {
  constructor({ registry, file, DatabaseSync, platformDefaults }) {
    super({ registry, driver: 'sqlite', platformDefaults });
    this.file = file;
    this.DatabaseSync = DatabaseSync;
  }

  async init() {
    mkdirSync(resolve(this.file, '..'), { recursive: true });
    this.db = new this.DatabaseSync(this.file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS posts (
        post_id    TEXT PRIMARY KEY,
        platform   TEXT,
        status     TEXT,
        scheduled  TEXT,
        payload    TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_posts_status ON posts(status);
      CREATE INDEX IF NOT EXISTS idx_posts_sched  ON posts(scheduled);
    `);
    this.ready = true;
    return this;
  }

  async readAll() {
    const rows = this.db.prepare('SELECT payload FROM posts').all();
    return rows.map((r) => JSON.parse(r.payload));
  }

  async writeAll(records) {
    const insert = this.db.prepare('INSERT OR REPLACE INTO posts (post_id, platform, status, scheduled, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
    const now = new Date().toISOString();
    this.db.exec('BEGIN');
    try {
      this.db.exec('DELETE FROM posts');
      for (const r of records) insert.run(r.post_id, r.platform ?? '', r.status ?? '', r.scheduled_at_iso ?? '', JSON.stringify(r), now);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async close() { this.db?.close(); this.db = null; }
}

/**
 * Open the desktop store. Prefers SQLite, falls back to JSON when the Node
 * build has no node:sqlite (or when OMNI_STATE_DRIVER=json).
 */
export async function openStore({ registry, driver = 'auto', dataDir = './data', platformDefaults = {} }) {
  const dir = resolve(dataDir);
  mkdirSync(dir, { recursive: true });
  const wanted = driver || 'auto';

  if (wanted === 'sqlite' || wanted === 'auto') {
    try {
      const { DatabaseSync } = await import('node:sqlite');
      const store = new SqliteStore({ registry, file: resolve(dir, 'omnischedule.sqlite'), DatabaseSync, platformDefaults });
      await store.init();
      return store;
    } catch (error) {
      if (wanted === 'sqlite') {
        console.warn(`[state] SQLite غير متاح (${error.message}) - سيتم استخدام JSON`);
      }
    }
  }

  const store = new JsonFileStore({ registry, file: resolve(dir, 'state.json'), platformDefaults });
  await store.init();
  return store;
}

export function resetStoreFiles(dataDir = './data') {
  const dir = resolve(dataDir);
  for (const name of ['omnischedule.sqlite', 'omnischedule.sqlite-wal', 'omnischedule.sqlite-shm', 'state.json']) {
    const p = resolve(dir, name);
    if (existsSync(p)) rmSync(p);
  }
}
