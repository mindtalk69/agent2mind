// Provider account balance (PRD T10b). A lane on an empty account is not routable: dsh showed
// `ready` while DeepSeek answered 402. Read-only; the key is read from the 600 vault, sent only
// to the provider, and never written, logged or returned (the cache keeps a fingerprint).
import fs from 'node:fs';
import * as P from './paths.mjs';
import { readProviderKey, fingerprint } from './provider-vault.mjs';
import * as OR from './openrouter.mjs';

export const CREDITS_FILE = () => P.dataFile('provider-credits.json');
export const DEEPSEEK_BALANCE_URL = 'https://api.deepseek.com/user/balance';
export const LOW_BALANCE = 2; // same threshold as OpenRouter credits in capacity.mjs

// Which account pays for an agent's runs. Explicit: an agent not listed here is unknown, not ok.
export const AGENT_BILLING = Object.freeze({ dsh: 'deepseek' });
export function billingProvider(agent) {
  if (!agent) return null;
  if (AGENT_BILLING[agent.id]) return AGENT_BILLING[agent.id];
  return agent.capacity && agent.capacity.provider === 'openrouter' ? 'openrouter' : null;
}

export function statusFor(entry) {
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
  fetchImpl = globalThis.fetch, readKey = (id) => readProviderKey(id), openrouter = () => OR.refreshCredits(),
  file = CREDITS_FILE(), now = Date.now()
} = {}) {
  const entries = [await deepseekCredit({ key: readKey('deepseek'), fetchImpl, now })];
  let or = null;
  try { or = await openrouter(); } catch (e) { or = { ok: false, error: errorClass(e) }; }
  entries.push(openrouterCredit(or));
  const out = { at: new Date(now).toISOString(), providers: {} };
  for (const e of entries) out.providers[e.provider] = { ...e, status: statusFor(e) };
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, file);
  return out;
}

export function readProviderCredits(file = CREDITS_FILE()) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
