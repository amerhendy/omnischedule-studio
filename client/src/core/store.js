import { MemoryStore } from './store-memory.js';
import { IndexedDbStore } from './store-idb.js';
import { ApiStore } from './store-api.js';

/**
 * Pick the right backend for where we are running:
 *   served by the Node server  -> ApiStore   (shared with the desktop notifier)
 *   browser / PWA / Capacitor  -> IndexedDbStore
 *   no storage at all          -> MemoryStore (tests, simulator)
 */
export async function createStore({ registry, prefer = 'auto', baseUrl = '' } = {}) {
  const order = prefer === 'auto' ? ['api', 'indexeddb', 'memory'] : [prefer];
  const problems = [];
  for (const kind of order) {
    try {
      if (kind === 'api') {
        if (typeof fetch !== 'function') throw new Error('fetch غير متاح');
        const store = new ApiStore({ registry, baseUrl });
        await store.init();
        return store;
      }
      if (kind === 'indexeddb') {
        if (typeof indexedDB === 'undefined') throw new Error('IndexedDB غير متاح');
        const store = new IndexedDbStore({ registry });
        await store.init();
        return store;
      }
      if (kind === 'memory') {
        const store = new MemoryStore({ registry });
        await store.init();
        return store;
      }
      throw new Error(`backend غير معروف: ${kind}`);
    } catch (error) {
      problems.push(`${kind}: ${error.message}`);
    }
  }
  const store = new MemoryStore({ registry });
  await store.init();
  store.problems = problems;
  return store;
}

export { MemoryStore, IndexedDbStore, ApiStore };
