import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refreshCredits } from '../src/openrouter.mjs';

// T10b+: the credits request carries its own abort signal and a 402 is reported as payment-required.
test('openrouter refreshCredits: 402 -> payment-required, abort -> timeout, key never returned', async (t) => {
  const prev = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'sk-or-test-0123456789';
  t.after(() => { if (prev === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = prev; });
  const paid = await refreshCredits({ fetchImpl: async () => ({ ok: false, status: 402 }) });
  assert.equal(paid.error, 'payment-required');
  let signal = null;
  const hung = await refreshCredits({ timeoutMs: 20, fetchImpl: async (url, init) => {
    signal = init.signal;
    await new Promise((resolve) => setTimeout(resolve, 60));
    throw signal.reason;
  } });
  assert.ok(signal && signal.aborted);
  assert.equal(hung.error, 'timeout');
  assert.ok(!JSON.stringify([paid, hung]).includes('sk-or-test'));
});
