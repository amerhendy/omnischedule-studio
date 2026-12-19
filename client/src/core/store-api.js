import { BaseStore } from './store-base.js';

/**
 * Talks to the desktop Node server. Used when the client is served by
 * `npm start`, so the browser view and the desktop notifier share one state.
 */
export class ApiStore extends BaseStore {
  constructor({ registry, baseUrl = '', platformDefaults = {} } = {}) {
    super({ registry, driver: 'api', platformDefaults });
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  async #json(path, options = {}) {
    const res = await fetch(`${this.baseUrl}${path}`, {
      headers: { 'content-type': 'application/json', ...(options.headers ?? {}) },
      ...options,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
    return data;
  }

  async init() { await this.#json('/api/health'); this.ready = true; return this; }

  async readAll() { const data = await this.#json('/api/posts'); return data.posts ?? []; }
  async writeAll() { throw new Error('ApiStore: استخدم عمليات الـAPI (import/setStatus/tick) بدل الكتابة الكاملة'); }

  async list(filters = {}) {
    const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v != null && v !== '')).toString();
    const data = await this.#json(`/api/posts${params ? `?${params}` : ''}`);
    return data.posts ?? [];
  }
  async get(postId) {
    const data = await this.#json(`/api/posts/${encodeURIComponent(postId)}`);
    return data.post ?? null;
  }
  async stats() { return this.#json('/api/stats'); }
  async importCsvText(text, { now, dryRun = false, source = 'csv-import' } = {}) {
    return this.#json(`/api/posts/import${dryRun ? '?dryRun=1' : ''}`, {
      method: 'POST',
      body: JSON.stringify({ csv: text, now: now ? new Date(now).toISOString() : undefined, source }),
    });
  }
  async importPosts(posts, opts = {}) {
    return this.#json('/api/posts/import', { method: 'POST', body: JSON.stringify({ posts, now: opts.now ? new Date(opts.now).toISOString() : undefined, source: opts.source }) });
  }
  async exportCsv() {
    const res = await fetch(`${this.baseUrl}/api/posts/export.csv`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  }
  async setStatus(postId, status, { note = '', now = new Date() } = {}) {
    const data = await this.#json(`/api/posts/${encodeURIComponent(postId)}/status`, { method: 'POST', body: JSON.stringify({ status, note, now: new Date(now).toISOString() }) });
    return data.post;
  }
  async snooze(postId, minutes, { note = '', now = new Date() } = {}) {
    const data = await this.#json(`/api/posts/${encodeURIComponent(postId)}/snooze`, { method: 'POST', body: JSON.stringify({ minutes, note, now: new Date(now).toISOString() }) });
    return data.post;
  }
  async tick({ now = new Date(), graceMinutes } = {}) {
    return this.#json('/api/notify/tick', { method: 'POST', body: JSON.stringify({ now: new Date(now).toISOString(), graceMinutes }) });
  }
  async preview({ now = new Date(), graceMinutes } = {}) {
    return this.#json('/api/notify/preview', { method: 'POST', body: JSON.stringify({ now: new Date(now).toISOString(), graceMinutes }) });
  }
  async scheduleTable() { const data = await this.#json('/api/schedule'); return data.rows ?? []; }
  async addPost(record, { now = new Date() } = {}) {
    const data = await this.#json('/api/posts', { method: 'POST', body: JSON.stringify({ post: record, now: new Date(now).toISOString() }) });
    return data.post;
  }
  async remove(postId) { return this.#json(`/api/posts/${encodeURIComponent(postId)}`, { method: 'DELETE' }); }
}
export default ApiStore;
