import { BaseStore } from './store-base.js';

/** In-memory store: tests, the simulator, and any environment without storage. */
export class MemoryStore extends BaseStore {
  constructor({ registry, records = [], platformDefaults = {} } = {}) {
    super({ registry, driver: 'memory', platformDefaults });
    this.records = records.map((r) => ({ ...r }));
  }
  async readAll() { return this.records.map((r) => ({ ...r })); }
  async writeAll(records) { this.records = records.map((r) => ({ ...r })); }
  async clear() { this.records = []; }
}
export default MemoryStore;
