import { BaseStore } from './store-base.js';

const DB_NAME = 'omnischedule';
const DB_VERSION = 1;
const STORE = 'posts';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'post_id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** IndexedDB backend: the default in the browser, the PWA and the Android WebView. */
export class IndexedDbStore extends BaseStore {
  constructor({ registry, platformDefaults = {} } = {}) {
    super({ registry, driver: 'indexeddb', platformDefaults });
    this.db = null;
  }

  async init() {
    if (typeof indexedDB === 'undefined') throw new Error('IndexedDB غير متاح في هذه البيئة');
    this.db = await openDb();
    this.ready = true;
    return this;
  }

  #tx(mode) { return this.db.transaction(STORE, mode).objectStore(STORE); }

  async readAll() {
    return new Promise((resolve, reject) => {
      const req = this.#tx('readonly').getAll();
      req.onsuccess = () => resolve(req.result ?? []);
      req.onerror = () => reject(req.error);
    });
  }

  async writeAll(records) {
    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      store.clear();
      for (const record of records) store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async close() { this.db?.close(); this.db = null; }
}

export default IndexedDbStore;
