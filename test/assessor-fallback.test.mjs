import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assess } from '../src/assessor.mjs';

const input = { task: 'Implement parser', decision: 'Assign worker', candidates: ['worker/model'] };

const sumopod = { id: 'sumopod', kind: 'sumopod', endpoint: 'https://ai.sumopod.com/v1/' };
const vaultKey = 'test-sumopod-key-never-log';
const registryProfile = {
  provider: 'jev', fallback: ['mai-decision'], options: { provider: 'sumopod', model: 'jev-1.14.0' }
};

function registryCheck(t, providers) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-jev-provider-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const registry = path.join(dir, 'providers.json');
  const log = path.join(dir, 'coordination.jsonl');
  const shared = path.join(dir, 'shared.jsonl');
  fs.writeFileSync(registry, JSON.stringify({ providers }));
  const env = {
    AGENT2MIND_PROVIDERS: registry, AGENT2MIND_COORDINATION: 'on', AGENT2MIND_COORDINATION_LOG: log,
    AGENT2MIND_SHARED_COORDINATION_LOG: shared, AGENT2MIND_JEV_PAYLOADS: 'off',
    A2M_ASSESSOR_FALLBACK: 'on', TYPESAFE_API_KEY: 'test-direct-key'
  };
  for (const [name, value] of Object.entries(env)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({
      answers: {
        best: { type: 'score', probabilities: { 3: 0.9 }, legend: { 3: 'best' }, confidence: 0.8 },
        safe: { type: 'noul', noul: 0.9 }
      },
      usage: { cost: 0.01, echoed: vaultKey }
    })
  }));
  return { dir, log, shared, fetch };
}

test('a registry JEV profile sends the chosen model and vault key to SumoPod and redacts the key', async (t) => {
  const { log, shared, fetch } = registryCheck(t, [sumopod]);
  const stderr = t.mock.method(console, 'error', () => {});
  const readProviderKey = t.mock.fn(() => vaultKey);
  const result = await assess(input, { profile: registryProfile, readProviderKey, fallback: false });
  assert.equal(fetch.mock.callCount(), 1);
  const [endpoint, request] = fetch.mock.calls[0].arguments;
  assert.equal(endpoint, 'https://ai.sumopod.com/v1/systemone');
  assert.deepEqual(readProviderKey.mock.calls.map((call) => call.arguments), [['sumopod']]);
  assert.equal(request.headers.authorization, `Bearer ${vaultKey}`);
  assert.equal(JSON.parse(request.body).model, 'jev-1.14.0');
  assert.equal(result.outcome, 'accept');
  assert.equal(result.decidedBy, 'jev');
  assert.equal(result.model, 'jev-1.14.0');
  assert.equal(result.usage.echoed, '[redacted]');
  for (const output of [request.body, JSON.stringify(result), fs.readFileSync(log, 'utf8'),
    fs.readFileSync(shared, 'utf8'), JSON.stringify(stderr.mock.calls)]) {
    assert.equal(output.includes(vaultKey), false);
  }
});

test('unavailable JEV registry providers continue to the profile fallback without a TypeSafe request', async (t) => {
  const { fetch } = registryCheck(t, [
    sumopod, { ...sumopod, id: 'disabled', enabled: false }, { ...sumopod, id: 'wrong-kind', kind: 'openai' }
  ]);
  const readProviderKey = t.mock.fn(() => null);
  const assessMai = t.mock.fn(async () => ({ ok: true, outcome: 'accept' }));
  for (const [provider, detail] of [
    ['unknown', /not registered/], ['wrong-kind', /unsupported kind/],
    ['disabled', /disabled/], ['sumopod', /key.*(?:missing|unreadable)/i]
  ]) {
    const profile = { ...registryProfile, options: { ...registryProfile.options, provider } };
    const result = await assess(input, { profile, readProviderKey, assessMai });
    assert.equal(result.decidedBy, 'ms-decision', provider);
    assert.equal(result.primary.outcome, 'unavailable');
    assert.match(result.primary.detail, detail);
  }
  assert.equal(assessMai.mock.callCount(), 4);
  assert.deepEqual(readProviderKey.mock.calls.map((call) => call.arguments), [['sumopod']]);
  assert.equal(fetch.mock.callCount(), 0);
});

test('a JEV registry profile honors explicit endpoint and key file overrides', async (t) => {
  const { dir, fetch } = registryCheck(t, [{ ...sumopod, id: 'typesafe', kind: 'jev' }]);
  const keyFile = path.join(dir, 'override.key');
  const endpoint = 'https://decision.example.com/custom-check';
  fs.writeFileSync(keyFile, 'test-override-key\n');
  const readProviderKey = t.mock.fn(() => vaultKey);
  const result = await assess(input, {
    profile: { provider: 'jev', options: { provider: 'typesafe', endpoint, keyFile } }, readProviderKey
  });
  const [url, request] = fetch.mock.calls[0].arguments;
  assert.equal(url, endpoint);
  assert.equal(request.headers.authorization, 'Bearer test-override-key');
  assert.equal(JSON.parse(request.body).model, 'jev-latest');
  assert.equal(result.model, 'jev-latest');
  assert.equal(result.outcome, 'accept');
  assert.equal(readProviderKey.mock.callCount(), 0);
});

test('a direct JEV profile can pin the model while using the hosted endpoint and key', async (t) => {
  const { dir, fetch } = registryCheck(t, []);
  const keyFile = path.join(dir, 'unused.key');
  fs.writeFileSync(keyFile, 'test-unrelated-key');
  const result = await assess(input, {
    profile: { provider: 'jev', options: { model: 'jev-1.14.0', endpoint: 'http://127.0.0.1:8765/v1/systemone', keyFile } }
  });
  const [url, request] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://api.typesafe.ai/v1/systemone');
  assert.equal(request.headers.authorization, 'Bearer test-direct-key');
  assert.equal(JSON.parse(request.body).model, 'jev-1.14.0');
  assert.equal(result.model, 'jev-1.14.0');
  assert.equal(result.outcome, 'accept');
});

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

const evidenced = (evidence) => ({ ...input, evidence });
const noEvidenceDetail = (snapshot) => `no capability evidence for JEV (snapshot ${snapshot}, registered candidates 0)`;

test('null capability snapshot skips JEV and MS Decision accepts', async () => {
  for (const capabilitySnapshot of [null, '']) {
    let jevCalls = 0;
    const args = evidenced({ capabilitySnapshot, note: 'no capability snapshot; facts unknown', candidates: [] });
    const result = await assess(args, {
      checkDecision: async () => { jevCalls += 1; return { ok: true, verdict: 'accept' }; },
      assessMai: async (received) => {
        assert.equal(received, args);
        return { ok: true, outcome: 'accept', provider: 'mai-decision', detail: 'MS accepted' };
      }
    });
    assert.equal(jevCalls, 0);
    assert.equal(result.outcome, 'accept');
    assert.equal(result.decidedBy, 'ms-decision');
    assert.equal(result.fallback, true);
    assert.equal(result.primary.error, 'no_evidence');
    assert.equal(result.primary.detail, noEvidenceDetail('missing'));
  }
});

test('unregistered candidates skip JEV and MS Decision accepts', async () => {
  for (const candidates of [[{ worker: 'ghost', registered: false }, { worker: 'other', registered: false }], []]) {
    let jevCalls = 0;
    const args = evidenced({ capabilitySnapshot: 'abcabcabcabc', project: 'fixture', candidates });
    const result = await assess(args, {
      checkDecision: async () => { jevCalls += 1; return { ok: true, verdict: 'escalate' }; },
      assessMai: async () => ({ ok: true, outcome: 'accept', provider: 'mai-decision' })
    });
    assert.equal(jevCalls, 0);
    assert.equal(result.outcome, 'accept');
    assert.equal(result.decidedBy, 'ms-decision');
    assert.equal(result.fallback, true);
    assert.equal(result.primary.error, 'no_evidence');
    assert.equal(result.primary.detail, noEvidenceDetail('abcabcabcabc'));
  }
});

test('one registered candidate still calls JEV', async () => {
  let jevCalls = 0;
  const args = evidenced({
    capabilitySnapshot: 'abcabcabcabc', note: 'facts', project: 'fixture',
    candidates: [{ worker: 'ghost', registered: false }, { worker: 'pi', registered: true }]
  });
  const result = await assess(args, {
    fallback: false,
    checkDecision: async (received) => {
      jevCalls += 1;
      assert.equal(received, args);
      return { ok: true, verdict: 'accept' };
    },
    assessMai: async () => { throw new Error('MS should not run'); }
  });
  assert.equal(jevCalls, 1);
  assert.equal(result.outcome, 'accept');
  assert.equal(result.decidedBy, 'jev');
});

test('inputs without jevEvidence still call JEV', async () => {
  const cases = [
    input,
    evidenced({ taskType: 'core', lanes: [{ agent: 'worker', lane: 'core' }] }),
    evidenced({ candidates: [{ worker: 'pi', registered: false }] })
  ];
  for (const args of cases) {
    let jevCalls = 0;
    const result = await assess(args, {
      fallback: false,
      checkDecision: async (received) => {
        jevCalls += 1;
        assert.equal(received, args);
        return { ok: true, verdict: 'accept' };
      },
      assessMai: async () => { throw new Error('MS should not run'); }
    });
    assert.equal(jevCalls, 1);
    assert.equal(result.outcome, 'accept');
    assert.equal(result.decidedBy, 'jev');
  }
});

test('routing evidence with a null snapshot skips JEV and MS Decision accepts', async () => {
  let jevCalls = 0;
  let maiCalls = 0;
  const args = evidenced({
    capabilitySnapshot: null, note: 'no capability snapshot; facts unknown', candidates: [],
    projectRoot: '/tmp/proj', taskType: 'core', capabilities: ['core'],
    lanes: [{ agent: 'worker', lane: 'core' }], agents: [], historyLimit: 5
  });
  const result = await assess(args, {
    checkDecision: async () => { jevCalls += 1; return { ok: true, verdict: 'escalate' }; },
    assessMai: async (received) => {
      maiCalls += 1;
      assert.equal(received, args);
      return { ok: true, outcome: 'accept', provider: 'mai-decision', detail: 'MS accepted' };
    }
  });
  assert.equal(jevCalls, 0);
  assert.equal(maiCalls, 1);
  assert.equal(result.outcome, 'accept');
  assert.equal(result.decidedBy, 'ms-decision');
  assert.equal(result.fallback, true);
  assert.equal(result.primary.error, 'no_evidence');
  assert.equal(result.primary.detail, noEvidenceDetail('missing'));
});

test('routing evidence with a snapshot and a registered candidate still calls JEV', async () => {
  let jevCalls = 0;
  const args = evidenced({
    capabilitySnapshot: 'abcabcabcabc', note: 'facts',
    candidates: [{ worker: 'pi', registered: true }],
    projectRoot: '/tmp/proj', taskType: 'core', capabilities: ['core'],
    lanes: [{ agent: 'worker', lane: 'core' }], agents: [], historyLimit: 5
  });
  const result = await assess(args, {
    fallback: false,
    checkDecision: async (received) => {
      jevCalls += 1;
      assert.equal(received, args);
      return { ok: true, verdict: 'accept' };
    },
    assessMai: async () => { throw new Error('MS should not run'); }
  });
  assert.equal(jevCalls, 1);
  assert.equal(result.outcome, 'accept');
  assert.equal(result.decidedBy, 'jev');
});

test('disabled fallback reports unavailable no_evidence without calling MS Decision', async () => {
  let maiCalls = 0;
  const result = await assess(evidenced({ capabilitySnapshot: null, candidates: [] }), {
    fallback: false,
    checkDecision: async () => { throw new Error('JEV should not run'); },
    assessMai: async () => { maiCalls += 1; return { outcome: 'accept' }; }
  });
  assert.equal(maiCalls, 0);
  assert.equal(result.ok, false);
  assert.equal(result.outcome, 'unavailable');
  assert.equal(result.error, 'no_evidence');
  assert.equal(result.provider, 'jev');
  assert.equal(result.model, 'jev-latest');
  assert.equal(result.via, 'jev');
  assert.equal(result.probability, null);
  assert.equal(result.confidence, null);
  assert.equal(result.decidedBy, undefined);
  assert.equal(result.detail, noEvidenceDetail('missing'));
  assert.equal(Number.isFinite(Date.parse(result.fetchedAt)), true);
});

test('shadow mode keeps the unavailable JEV primary and still runs the shadow', async () => {
  let jevCalls = 0;
  const result = await assess(evidenced({ capabilitySnapshot: null, candidates: [] }), {
    provider: 'both',
    key: 'test-secret',
    fetch: async () => ({ ok: true, json: async () => ({ answers: {
      best: { probabilities: { 3: 0.8 }, legend: { 3: 'best' }, confidence: 0.2 },
      safe: { noul: 0.9 }
    } }) }),
    checkDecision: async () => { jevCalls += 1; return { ok: true, verdict: 'accept' }; }
  });
  assert.equal(jevCalls, 0);
  assert.equal(result.outcome, 'unavailable');
  assert.equal(result.error, 'no_evidence');
  assert.equal(result.provider, 'jev');
  assert.equal(result.decidedBy, undefined);
  assert.equal(result.fallback, undefined);
  assert.equal(result.shadow.outcome, 'accept');
  assert.equal(result.shadow.provider, 'mai-decision');
});

test('project decision profile uses its provider and records the profile', async () => {
  let maiCalls = 0;
  const profile = { name: 'microsoft', provider: 'mai-decision', fallback: [] };
  const result = await assess(input, {
    profile,
    assessMai: async (received) => { maiCalls += 1; assert.equal(received, input); return { outcome: 'accept' }; }
  });
  assert.equal(result.outcome, 'accept');
  assert.equal(result.decidedBy, 'ms-decision');
  assert.equal(result.profile, 'microsoft');
  assert.equal(maiCalls, 1);
});

test('explicit decision profile honors config fallback false', async () => {
  let maiCalls = 0;
  const result = await assess(input, {
    profile: { name: 'jev-only', provider: 'jev', fallback: ['mai-decision'] },
    fallback: false,
    checkDecision: async () => ({ ok: false, error: 'no_api_key' }),
    assessMai: async () => { maiCalls += 1; return { outcome: 'accept' }; }
  });
  assert.equal(result.outcome, 'unavailable');
  assert.equal(result.profile, 'jev-only');
  assert.equal(maiCalls, 0);
});

test('explicit decision profile honors environment fallback off', async (t) => {
  const oldValue = process.env.A2M_ASSESSOR_FALLBACK;
  t.after(() => {
    if (oldValue === undefined) delete process.env.A2M_ASSESSOR_FALLBACK;
    else process.env.A2M_ASSESSOR_FALLBACK = oldValue;
  });
  process.env.A2M_ASSESSOR_FALLBACK = 'off';
  let maiCalls = 0;
  const result = await assess(input, {
    profile: { name: 'jev-only', provider: 'jev', fallback: ['mai-decision'] },
    checkDecision: async () => ({ ok: false, error: 'no_api_key' }),
    assessMai: async () => { maiCalls += 1; return { outcome: 'accept' }; }
  });
  assert.equal(result.outcome, 'unavailable');
  assert.equal(maiCalls, 0);
});

test('explicit decision profile uses injected MS Decision assessor', async () => {
  let maiCalls = 0;
  const result = await assess(input, {
    profile: { name: 'jev-ms', provider: 'jev', fallback: ['mai-decision'] },
    checkDecision: async () => ({ ok: false, error: 'offline', detail: 'JEV offline' }),
    assessMai: async () => { maiCalls += 1; return { ok: true, outcome: 'accept', provider: 'mai-decision' }; }
  });
  assert.equal(result.outcome, 'accept');
  assert.equal(result.decidedBy, 'ms-decision');
  assert.equal(maiCalls, 1);
});

test('project decision profile tries fallbacks in order only while unavailable', async () => {
  const calls = [];
  const profile = { name: 'ordered', provider: 'h2o-lightning', fallback: ['mai-decision', 'jev'] };
  const result = await assess(input, {
    profile,
    assessH2o: async () => { calls.push('h2o'); return { outcome: 'unavailable', detail: 'offline' }; },
    assessMai: async () => { calls.push('mai'); return { outcome: 'unavailable', detail: 'offline' }; },
    checkDecision: async () => { calls.push('jev'); return { ok: true, verdict: 'accept' }; }
  });
  assert.deepEqual(calls, ['h2o', 'mai', 'jev']);
  assert.equal(result.outcome, 'accept');
  assert.equal(result.decidedBy, 'jev');
  assert.equal(result.profile, 'ordered');
});

test('explicit profile preserves primary and fallback details on double failure', async () => {
  const result = await assess(input, {
    profile: { name: 'jev-ms', provider: 'jev', fallback: ['mai-decision'] },
    checkDecision: async () => ({ ok: false, error: 'api_error', detail: 'JEV offline' }),
    assessMai: async () => ({ ok: false, outcome: 'unavailable', detail: 'MS offline' })
  });
  assert.equal(result.outcome, 'unavailable');
  assert.equal(result.primary.detail, 'JEV offline');
  assert.equal(result.detail, 'jev: JEV offline; mai-decision: MS offline');
  assert.equal(result.fallbackDetail, 'MS offline');
  assert.equal(result.profile, 'jev-ms');
});

test('MS Decision primary stays primary when its JEV fallback also fails', async () => {
  const result = await assess(input, {
    profile: { name: 'microsoft', provider: 'mai-decision', fallback: ['jev'] },
    assessMai: async () => ({ outcome: 'unavailable', detail: 'MS offline' }),
    checkDecision: async () => ({ ok: false, error: 'api_error', detail: 'JEV offline' })
  });
  assert.equal(result.primary.provider, 'mai-decision');
  assert.equal(result.primary.detail, 'MS offline');
  assert.equal(result.detail, 'mai-decision: MS offline; jev: JEV offline');
  assert.equal(result.detail.match(/mai-decision:/g).length, 1);
  assert.equal(result.detail.match(/jev:/g).length, 1);
  assert.equal(result.fallbackDetail, 'JEV offline');
});

test('explicit profile labels double failures with their configured providers', async () => {
  const result = await assess(input, {
    profile: { name: 'h2o-jev', provider: 'h2o-lightning', fallback: ['jev'] },
    assessH2o: async () => ({ outcome: 'unavailable', detail: 'H2O offline' }),
    checkDecision: async () => ({ ok: false, error: 'api_error', detail: 'JEV offline' })
  });
  assert.equal(result.primary.provider, 'h2o-lightning');
  assert.equal(result.primary.detail, 'H2O offline');
  assert.equal(result.detail, 'h2o-lightning: H2O offline; jev: JEV offline');
  assert.equal(result.fallbackDetail, 'JEV offline');
});

test('invalid project decision profile is held unavailable', async () => {
  const result = await assess(input, { profile: { name: 'bad name', provider: 'jev' } });
  assert.equal(result.outcome, 'unavailable');
  assert.equal(result.error, 'invalid_profile');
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

  const skipped = await assess(evidenced({ capabilitySnapshot: null, candidates: [] }), {
    checkDecision: async () => { throw new Error('JEV should not run'); },
    assessMai: async () => { maiCalls += 1; return { outcome: 'accept' }; }
  });
  assert.equal(skipped.outcome, 'unavailable');
  assert.equal(skipped.error, 'no_evidence');
  assert.equal(skipped.detail, noEvidenceDetail('missing'));
  assert.equal(maiCalls, 0);
});
