import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  statusFor, parseDeepseekBalance, deepseekCredit, openrouterCredit, refreshProviderCredits,
  readProviderCredits, billingProvider, DEEPSEEK_BALANCE_URL
} from '../src/provider-credit.mjs';

const KEY = 'sk-test-0123456789abcdef0123456789';
const json = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const balance = (total, available = true) => ({ is_available: available, balance_infos: [{ currency: 'USD', total_balance: String(total), granted_balance: '0.00', topped_up_balance: String(total) }] });

test('deepseek balance: ok / low / empty by total and is_available', async () => {
  for (const [body, want] of [[balance(10), 'ok'], [balance(0.74), 'low'], [balance(0), 'empty'], [balance(5, false), 'empty']]) {
    const e = await deepseekCredit({ key: KEY, fetchImpl: json(200, body) });
    assert.equal(e.ok, true);
    assert.equal(statusFor(e), want);
  }
});

test('deepseek request goes to the balance URL with the bearer key only', async () => {
  let seen = null;
  await deepseekCredit({ key: KEY, fetchImpl: async (url, init) => { seen = { url, init }; return json(200, balance(3))(); } });
  assert.equal(seen.url, DEEPSEEK_BALANCE_URL);
  assert.equal(seen.init.headers.authorization, 'Bearer ' + KEY);
});

test('errors are classified, never ok, and never carry the key', async () => {
  const cases = [
    [json(401, { error: 'bad key' }), 'auth'],
    [json(500, {}), 'http-500'],
    [json(200, { nope: true }), 'bad-response'],
    [async () => { throw new TypeError('fetch failed'); }, 'network']
  ];
  for (const [fetchImpl, error] of cases) {
    const e = await deepseekCredit({ key: KEY, fetchImpl });
    assert.equal(e.ok, false);
    assert.equal(e.error, error);
    assert.equal(statusFor(e), 'unknown');
    assert.ok(!JSON.stringify(e).includes(KEY));
  }
  // 402 Payment Required: the account is empty, not unknown (PRD D5).
  const paid = await deepseekCredit({ key: KEY, fetchImpl: json(402, {}) });
  assert.equal(paid.error, 'payment-required');
  assert.equal(statusFor(paid), 'empty');
  assert.ok(!JSON.stringify(paid).includes(KEY));
  const none = await deepseekCredit({ key: null, fetchImpl: () => { throw new Error('must not fetch'); } });
  assert.equal(none.error, 'no-key');
});

test('parseDeepseekBalance rejects unexpected shapes', () => {
  assert.equal(parseDeepseekBalance(null), null);
  assert.equal(parseDeepseekBalance({ balance_infos: 'x' }), null);
  assert.deepEqual(parseDeepseekBalance(balance(1.5)).balances, [{ currency: 'USD', total: 1.5 }]);
});

test('openrouter: remaining maps to a balance; no cap or failure is unknown', () => {
  assert.equal(statusFor(openrouterCredit({ ok: true, remaining: 0, limit: 10 })), 'empty');
  assert.equal(statusFor(openrouterCredit({ ok: true, remaining: 1, limit: 10 })), 'low');
  assert.equal(statusFor(openrouterCredit({ ok: true, remaining: null, limit: null })), 'unknown');
  assert.equal(statusFor(openrouterCredit({ ok: false, error: 'no key' })), 'unknown');
});

test('refresh writes a 600 cache with status and fingerprint, never the key', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-credit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'provider-credits.json');
  const out = await refreshProviderCredits({
    fetchImpl: json(200, balance(0.74)), readKey: (id) => (id === 'deepseek' ? KEY : null),
    openrouter: async () => ({ ok: false, error: 'no key' }), file, now: Date.parse('2026-11-28T12:00:00Z')
  });
  assert.equal(out.providers.deepseek.status, 'low');
  assert.equal(out.providers.openrouter.status, 'unknown');
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.includes(KEY));
  assert.match(out.providers.deepseek.fingerprint, /^[0-9a-f]{12}$/);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  // Read at the same clock the cache was written with; the real clock made this a time bomb (stale after 24h).
  assert.deepEqual(readProviderCredits(file, { now: Date.parse('2026-11-28T12:00:00Z') }), out);
  assert.equal(readProviderCredits(path.join(dir, 'missing.json')), null);
});

test('billing provider mapping is explicit; unlisted agents are unknown', () => {
  assert.equal(billingProvider({ id: 'dsh' }), 'deepseek');
  assert.equal(billingProvider({ id: 'pi', capacity: { provider: 'openrouter' } }), 'openrouter');
  assert.equal(billingProvider({ id: 'codex', capacity: { provider: 'openai' } }), null);
  assert.equal(billingProvider(null), null);
});

test('a cached balance older than 24h is unknown (stale), never ok/low', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-credit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'provider-credits.json');
  const at = Date.parse('2026-11-28T12:00:00Z');
  await refreshProviderCredits({ fetchImpl: json(200, balance(10)), readKey: () => KEY, openrouter: async () => ({ ok: false }), file, now: at });
  assert.equal(readProviderCredits(file, { now: at + 3600e3 }).providers.deepseek.status, 'ok');
  const old = readProviderCredits(file, { now: at + 25 * 3600e3 }).providers.deepseek;
  assert.equal(old.status, 'unknown');
  assert.match(old.error, /stale cache from 2026-11-28T12:00:00/);
});

test('default key read honours DEEPSEEK_API_KEY like the provider CLI', async (t) => {
  const prev = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = KEY;
  t.after(() => { if (prev === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = prev; });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-credit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let auth = null;
  await refreshProviderCredits({
    fetchImpl: async (url, init) => { auth = init.headers.authorization; return json(200, balance(3))(); },
    openrouter: async () => ({ ok: false }), file: path.join(dir, 'c.json')
  });
  assert.equal(auth, 'Bearer ' + KEY);
});

test('a hung OpenRouter leg is bounded by the timeout', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-credit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const started = Date.now();
  const out = await refreshProviderCredits({
    fetchImpl: json(200, balance(3)), readKey: () => KEY, openrouter: () => new Promise(() => {}),
    timeoutMs: 50, file: path.join(dir, 'c.json')
  });
  assert.ok(Date.now() - started < 2000);
  assert.equal(out.providers.openrouter.status, 'unknown');
  assert.equal(out.providers.openrouter.error, 'timeout');
});

test('T10b+: a future-dated cache is unknown (stale), not fresh', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-credit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'provider-credits.json');
  const at = Date.parse('2026-11-28T12:00:00Z');
  await refreshProviderCredits({ fetchImpl: json(200, balance(10)), readKey: () => KEY, openrouter: async () => ({ ok: false }), file, now: at });
  assert.equal(readProviderCredits(file, { now: at - 3600e3 }).providers.deepseek.status, 'unknown');
  assert.equal(readProviderCredits(file, { now: at }).providers.deepseek.status, 'ok');
});

test('T10b+: OpenRouter 402 is empty; the OpenRouter leg receives the timeout', async (t) => {
  assert.equal(statusFor(openrouterCredit({ ok: false, error: 'payment-required' })), 'empty');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-credit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let seen = null;
  const out = await refreshProviderCredits({
    fetchImpl: json(200, balance(3)), readKey: () => KEY, timeoutMs: 1234, file: path.join(dir, 'c.json'),
    openrouter: async (opts) => { seen = opts; return { ok: false, error: 'payment-required' }; }
  });
  assert.equal(seen.timeoutMs, 1234);
  assert.equal(out.providers.openrouter.status, 'empty');
});
