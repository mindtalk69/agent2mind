import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';

export const KEY_FILE = path.join(P.STATE_DIR, 'openrouter.key');
const MODELS_CACHE = P.dataFile('openrouter-models.json');
const CREDITS_CACHE = P.dataFile('openrouter-credits.json');
const MODELS_TTL = 6 * 3600e3, CREDITS_TTL = 60e3;
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// The key is never copied or logged: we read it where it already lives.
// Precedence: env → the key file agent2mind owns → pi's auth.json → opencode's auth.json.
// The key is never copied into a second place; env.sh references this file instead.
export function keySource() {
  if (process.env.OPENROUTER_API_KEY) return { key: process.env.OPENROUTER_API_KEY, source: 'OPENROUTER_API_KEY' };
  try {
    const k = fs.readFileSync(KEY_FILE, 'utf8').trim();
    if (k) return { key: k, source: KEY_FILE.replace(P.HOME, '~') };
  } catch {}
  const pi = readJson(path.join(P.HOME, '.pi', 'agent', 'auth.json'));
  if (pi?.openrouter?.key) return { key: pi.openrouter.key, source: '~/.pi/agent/auth.json' };
  const oc = readJson(path.join(P.HOME, '.local', 'share', 'opencode', 'auth.json'));
  if (oc?.openrouter?.key) return { key: oc.openrouter.key, source: 'opencode auth.json' };
  return null;
}

const mask = (k) => (k && k.length > 14 ? k.slice(0, 9) + '…' + k.slice(-4) : 'set');
export function keyInfo() {
  const k = keySource();
  return k ? { found: true, source: k.source, masked: mask(k.key), owned: k.source.endsWith('openrouter.key') } : { found: false };
}

export function saveKey(raw) {
  const k = String(raw || '').trim();
  if (!/^sk-or-v1-[A-Za-z0-9]{16,}$/.test(k)) throw new Error('that does not look like an OpenRouter key (expected sk-or-v1-…)');
  fs.mkdirSync(P.STATE_DIR, { recursive: true });
  fs.writeFileSync(KEY_FILE, k + '\n', { mode: 0o600 });
  fs.chmodSync(KEY_FILE, 0o600);
  return { source: KEY_FILE.replace(P.HOME, '~'), masked: mask(k) };
}

export function removeKey() {
  try { fs.unlinkSync(KEY_FILE); return true; } catch { return false; }
}

export async function refreshModels() {
  const res = await fetch('https://openrouter.ai/api/v1/models', { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error('models http ' + res.status);
  const body = await res.json();
  const models = (body.data || []).map((m) => {
    const p = m.pricing || {};
    const prompt = Number(p.prompt ?? 0), completion = Number(p.completion ?? 0);
    return {
      id: m.id, name: m.name || m.id, context: m.context_length || null,
      promptPerM: prompt * 1e6, completionPerM: completion * 1e6,
      free: m.id.endsWith(':free') || (prompt === 0 && completion === 0)
    };
  }).sort((a, b) => a.id.localeCompare(b.id));
  const out = { at: new Date().toISOString(), count: models.length, free: models.filter((m) => m.free).length, models };
  fs.writeFileSync(MODELS_CACHE, JSON.stringify(out));
  return out;
}

// timeoutMs aborts the request itself, so a hung endpoint can neither stall the caller nor write the
// cache later (T10b+). A failed request leaves the previous cache untouched.
export async function refreshCredits({ timeoutMs = 15000, fetchImpl = globalThis.fetch } = {}) {
  const k = keySource();
  if (!k) return { ok: false, error: 'no key' };
  let res;
  try {
    res = await fetchImpl('https://openrouter.ai/api/v1/key', { headers: { authorization: 'Bearer ' + k.key }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    return { ok: false, error: e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : 'network', source: k.source };
  }
  if (!res.ok) return { ok: false, error: res.status === 402 ? 'payment-required' : 'http ' + res.status, source: k.source };
  const d = (await res.json()).data || {};
  const out = {
    ok: true, at: new Date().toISOString(), source: k.source,
    usage: d.usage ?? null, limit: d.limit ?? null, remaining: d.limit_remaining ?? null,
    freeTier: !!d.is_free_tier, label: d.label || null
  };
  fs.writeFileSync(CREDITS_CACHE, JSON.stringify(out));
  return out;
}

export function modelsCache() {
  const c = readJson(MODELS_CACHE);
  if (!c) return { at: null, count: 0, free: 0, models: [], stale: true };
  return { ...c, stale: Date.now() - Date.parse(c.at) > MODELS_TTL };
}

export function creditsCache() {
  const c = readJson(CREDITS_CACHE);
  if (!c) return { ok: false, error: 'not refreshed yet' };
  return { ...c, stale: Date.now() - Date.parse(c.at) > CREDITS_TTL };
}

// price for a model id, tolerant of the agent-specific prefixes
export function priceFor(id) {
  if (!id) return null;
  const bare = id.replace(/^openrouter\//, '');
  const m = modelsCache().models.find((x) => x.id === bare || x.id === id);
  return m ? { promptPerM: m.promptPerM, completionPerM: m.completionPerM, free: m.free, context: m.context } : null;
}

export function isOpenRouterId(id) {
  if (!id) return false;
  const bare = id.replace(/^openrouter\//, '');
  return modelsCache().models.some((m) => m.id === bare);
}
