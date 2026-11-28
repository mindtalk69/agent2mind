import test from 'node:test';
import assert from 'node:assert/strict';
import { assess } from '../src/assessor.mjs';

const input = { task: 'Implement parser', decision: 'Assign worker', candidates: ['worker/model'] };

test('JEV accept returns its verdict without calling MS Decision', async () => {
  let maiCalls = 0;
  const result = await assess(input, {
    checkDecision: async () => ({ ok: true, verdict: 'accept' }),
    assessMai: async () => { maiCalls += 1; }
  });
  assert.equal(result.outcome, 'accept');
  assert.equal(result.decidedBy, 'jev');
  assert.equal(maiCalls, 0);
});

test('JEV escalate stands without calling MS Decision', async () => {
  let maiCalls = 0;
  const result = await assess(input, {
    checkDecision: async () => ({ ok: true, verdict: 'escalate' }),
    assessMai: async () => { maiCalls += 1; }
  });
  assert.equal(result.outcome, 'escalate');
  assert.equal(result.decidedBy, 'jev');
  assert.equal(maiCalls, 0);
});

test('MS Decision decides when JEV errors', async () => {
  const result = await assess(input, {
    checkDecision: async () => { throw new Error('JEV offline'); },
    assessMai: async (args) => {
      assert.equal(args, input);
      return { ok: true, outcome: 'accept', provider: 'mai-decision', detail: 'MS accepted' };
    }
  });
  assert.equal(result.outcome, 'accept');
  assert.equal(result.decidedBy, 'ms-decision');
  assert.equal(result.fallback, true);
  assert.deepEqual(result.primary, {
    provider: 'jev', outcome: 'unavailable', detail: 'JEV offline'
  });
});

test('MS Decision escalation is returned when JEV is unavailable', async () => {
  const result = await assess(input, {
    checkDecision: async () => ({ ok: false, error: 'no_api_key' }),
    assessMai: async () => ({ ok: true, outcome: 'escalate', provider: 'mai-decision' })
  });
  assert.equal(result.outcome, 'escalate');
  assert.equal(result.decidedBy, 'ms-decision');
  assert.equal(result.fallback, true);
  assert.deepEqual(result.primary, {
    provider: 'jev', outcome: 'unavailable', detail: 'no_api_key'
  });
});

test('both unavailable results include both provider details', async () => {
  const result = await assess(input, {
    checkDecision: async () => ({ ok: false, error: 'no_api_key', detail: 'JEV key missing' }),
    assessMai: async () => ({ ok: false, outcome: 'unavailable', detail: 'MS key missing' })
  });
  assert.equal(result.outcome, 'unavailable');
  assert.match(result.detail, /JEV: JEV key missing/);
  assert.match(result.detail, /MS Decision: MS key missing/);
  assert.equal(result.fallbackDetail, 'MS key missing');
});

test('fallback can be disabled by config or environment', async (t) => {
  let maiCalls = 0;
  const config = {
    checkDecision: async () => ({ ok: false, error: 'no_api_key' }),
    assessMai: async () => { maiCalls += 1; return { outcome: 'accept' }; }
  };
  const disabledByConfig = await assess(input, { ...config, fallback: false });
  assert.equal(disabledByConfig.outcome, 'unavailable');
  assert.equal(maiCalls, 0);

  const oldValue = process.env.A2M_ASSESSOR_FALLBACK;
  t.after(() => {
    if (oldValue === undefined) delete process.env.A2M_ASSESSOR_FALLBACK;
    else process.env.A2M_ASSESSOR_FALLBACK = oldValue;
  });
  process.env.A2M_ASSESSOR_FALLBACK = 'off';
  const disabledByEnvironment = await assess(input, config);
  assert.equal(disabledByEnvironment.outcome, 'unavailable');
  assert.equal(maiCalls, 0);
});
