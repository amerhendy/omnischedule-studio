/**
 * Provider registry.
 *
 * ── How to add a new platform (e.g. TikTok) ──────────────────────────────
 * 1. Create one file in this folder, e.g. `tiktok.js`, exporting a default object
 *    that implements the provider contract below.
 * 2. Add one line to the imports/list at the bottom of this file.
 * That is all: the CSV validator, the scheduler, the UI table, the CLI and the
 * server pick it up automatically. No core file changes.
 *
 * ── Provider contract ────────────────────────────────────────────────────
 * {
 *   id: string                 // must equal the `platform` value used in the CSV
 *   label: string              // Arabic UI label
 *   labelEn?: string
 *   docs?: string              // official API docs URL
 *   modes: string[]            // any of 'api' | 'share_intent' | 'clipboard_open' | 'draft_export'
 *   defaultMode: string        // used when extra_json.mode is absent
 *   limits: { text?: number, title?: number, media?: number }
 *   fields: [{ key, label, required: boolean|'api', type?, enum?, example? }]
 *   validate(post, ctx) -> Array<{ field, code, message, level:'error'|'warning' }>
 *   preparePayload(post, ctx) -> { mode, payload }        // pure, no network
 *   executeMode(post, ctx) -> {                            // pure, no network
 *       mode,
 *       kind: 'api_request' | 'intent' | 'clipboard' | 'draft',
 *       request?: { method, url, headers, body },          // kind=api_request
 *       intentUrl?: string,                                // kind=intent|clipboard
 *       clipboardText?: string,
 *       draft?: { filename, mime, content },
 *       notes?: string
 *   }
 * }
 *
 * Rules for provider authors:
 *  - No secrets: read tokens from ctx.settings only, never hardcode them.
 *  - No side effects: validate/preparePayload/executeMode must be pure so the
 *    same code runs in Node tests, the desktop app and the Android WebView.
 *  - Network calls belong to the core (core/http.js performRequest), not here.
 */
import facebook from './facebook.js';
import whatsapp from './whatsapp.js';
import x from './x.js';
import blogger from './blogger.js';
import linkedin from './linkedin.js';
import pinterest from './pinterest.js';

export const builtinProviders = [facebook, whatsapp, x, blogger, linkedin, pinterest];

export class ProviderRegistry {
  constructor(providers = []) {
    this.providers = new Map();
    for (const p of providers) this.register(p);
  }

  register(provider) {
    if (!provider?.id) throw new Error('Provider needs an id');
    for (const key of ['validate', 'preparePayload', 'executeMode']) {
      if (typeof provider[key] !== 'function') throw new Error(`Provider ${provider.id} is missing ${key}()`);
    }
    if (!Array.isArray(provider.modes) || provider.modes.length === 0) {
      throw new Error(`Provider ${provider.id} needs a non-empty modes array`);
    }
    if (this.providers.has(provider.id)) throw new Error(`Provider ${provider.id} is already registered`);
    this.providers.set(provider.id, provider);
    return provider;
  }

  has(id) { return this.providers.has(id); }
  get(id) { return this.providers.get(id) ?? null; }
  ids() { return [...this.providers.keys()]; }
  list() {
    return [...this.providers.values()].map((p) => ({
      id: p.id, label: p.label, labelEn: p.labelEn, docs: p.docs,
      modes: p.modes, defaultMode: p.defaultMode ?? p.modes[0],
      limits: p.limits, fields: p.fields ?? [],
    }));
  }
}

export const registry = new ProviderRegistry(builtinProviders);
export default registry;
