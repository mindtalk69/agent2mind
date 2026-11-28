// Provider account balance (PRD T10b). A lane on an empty account is not routable: dsh showed
// `ready` while DeepSeek answered 402. Read-only; the key is read from the 600 vault, sent only
// to the provider, and never written, logged or returned (the cache keeps a fingerprint).
import fs from 'node:fs';
import * as P from './paths.mjs';
import { readProviderKey, fingerprint } from './provider-vault.mjs';
import * as OR from './openrouter.mjs';
import { providerEnvKey } from './provider-kinds.mjs';

export const CREDITS_FILE = () => P.dataFile('provider-credits.json');
export const DEEPSEEK_BALANCE_URL = 'https://api.deepseek.com/user/balance';
export const LOW_BALANCE = 2; // same threshold as OpenRouter credits in capacity.mjs
export const CREDITS_MAX_AGE_MS = 24 * 3600e3; // an older cached balance proves nothing about now

// Which account pays for an agent's runs. Explicit: an agent not listed here is unknown, not ok.
export const AGENT_BILLING = Object.freeze({ dsh: 'deepseek' });
export function billingProvider(agent) {
  if (!agent) return null;
  if (AGENT_BILLING[agent.id]) return AGENT_BILLING[agent.id];
  return agent.capacity && agent.capacity.provider === 'openrouter' ? 'openrouter' : null;
}

export function statusFor(entry) {
  // 402 Payment Required is the account telling us it is empty (the dsh case in PRD D5).
  if (entry && entry.error === 'payment-required') return 'empty';
  if (!entry || !entry.ok) return 'unknown';
  if (entry.available === false) return 'empty';
  const totals = (entry.balances || []).map((b) => b.total).filter(Number.isFinite);
  if (!totals.length) return 'unknown';
  const best = Math.max(...totals);
  return best <= 0 ? 'empty' : best < LOW_BALANCE ? 'low' : 'ok';
}

export function parseDeepseekBalance(body) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.balance_infos)) return null;
  return {
    available: body.is_available === true ? true : body.is_available === false ? false : null,
    balances: body.balance_infos.map((b) => ({ currency: String(b.currency || ''), total: Number(b.total_balance) }))
  };
}

const errorClass = (e) => (e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : 'network');

export async function deepseekCredit({ key, fetchImpl = globalThis.fetch, timeoutMs = 15000, now = Date.now() } = {}) {
  const at = new Date(now).toISOString();
  if (!key) return { provider: 'deepseek', ok: false, error: 'no-key', at };
  const fp = fingerprint(key);
  let res;
  try {
    res = await fetchImpl(DEEPSEEK_BALANCE_URL, { headers: { authorization: 'Bearer ' + key, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    return { provider: 'deepseek', ok: false, error: errorClass(e), fingerprint: fp, at };
  }
  if (!res.ok) return { provider: 'deepseek', ok: false, error: res.status === 401 || res.status === 403 ? 'auth' : res.status === 402 ? 'payment-required' : 'http-' + res.status, fingerprint: fp, at };
  let parsed = null;
  try { parsed = parseDeepseekBalance(await res.json()); } catch { parsed = null; }
  if (!parsed) return { provider: 'deepseek', ok: false, error: 'bad-response', fingerprint: fp, at };
  return { provider: 'deepseek', ok: true, ...parsed, fingerprint: fp, at };
}

// OpenRouter already has a credits reader; map its result to the same shape.
export function openrouterCredit(credits) {
  if (!credits || !credits.ok) return { provider: 'openrouter', ok: false, error: (credits && credits.error) || 'unknown', at: (credits && credits.at) || null };
  const remaining = credits.remaining;
  return {
    provider: 'openrouter', ok: true, available: null, at: credits.at || null,
    // limit null = no cap on the key: the balance is not known from this endpoint.
    balances: Number.isFinite(remaining) ? [{ currency: 'USD', total: remaining }] : []
  };
}

export async function refreshProviderCredits({
  fetchImpl = globalThis.fetch, readKey = (id) => readProviderKey(id, { envKey: providerEnvKey({ kind: id }) }),
  openrouter = (opts) => OR.refreshCredits(opts), timeoutMs = 15000, file = CREDITS_FILE(), now = Date.now()
} = {}) {
  const entries = [await deepseekCredit({ key: readKey('deepseek'), fetchImpl, timeoutMs, now })];
  // refreshCredits aborts its own request; the race is a backstop so an injected or future reader cannot stall the audit.
  let or = null, timer = null;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), timeoutMs); });
  try { or = await Promise.race([openrouter({ timeoutMs }), timeout]); } catch (e) { or = { ok: false, error: errorClass(e) }; } finally { clearTimeout(timer); }
  entries.push(openrouterCredit(or));
  const out = { at: new Date(now).toISOString(), providers: {} };
  for (const e of entries) out.providers[e.provider] = { ...e, status: statusFor(e) };
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, file);
  return out;
}

// A cached balance older than maxAgeMs is reported as unknown (stale), never as ok/low.
export function readProviderCredits(file = CREDITS_FILE(), { now = Date.now(), maxAgeMs = CREDITS_MAX_AGE_MS } = {}) {
  let c = null;
  try { c = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  if (!c || typeof c !== 'object' || !c.providers) return null;
  const at = Date.parse(c.at);
  // A future timestamp (clock skew, hand edit) proves nothing about now either (T10b+).
  if (Number.isFinite(at) && now - at >= 0 && now - at <= maxAgeMs) return c;
  const providers = {};
  for (const [id, e] of Object.entries(c.providers)) providers[id] = { ...e, status: 'unknown', error: `stale cache from ${c.at || 'unknown time'}` };
  return { ...c, providers };
}
