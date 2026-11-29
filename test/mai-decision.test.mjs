import test from 'node:test';
import assert from 'node:assert/strict';
import { assess, replay } from '../src/assessor.mjs';

const input = { task: 'Implement parser', decision: 'Assign worker' };
const body = (probability = 0.8, safe = 0.9, level = 'best', confidence = 0.2) => ({ answers: {
  best: { probabilities: { 3: probability }, legend: { 3: level }, confidence }, safe: { noul: safe }
}, usage: { input_tokens: 34, output_tokens: 1 } });
const config = (response) => ({ provider: 'mai-decision', key: 'test-secret', fetch: async (url, options) => {
  assert.match(url, /providers\/microsoft\/v1\/systemone$/);
  assert.equal(options.headers['api-key'], 'test-secret');
  const payload = JSON.parse(options.body);
  assert.equal(payload.model, 'decision-1.1');
  assert.deepEqual(payload.questions.best.criteria, ['wrong', 'risky', 'plausible', 'best']);
  assert.equal(payload.questions.safe.type, 'noul');
  return { ok: true, json: async () => response };
} });

test('MAI maps score and noul independently of confidence at threshold boundaries', async () => {
  for (const [p, safe, level, expected] of [[0.6, 0.7, 'best', 'accept'], [0.6, 0.7, 'plausible', 'accept'], [0.599, 0.9, 'best', 'escalate'], [0.9, 0.699, 'best', 'escalate'], [0.9, 0.9, 'risky', 'escalate']]) {
    const result = await assess(input, config(body(p, safe, level)));
    assert.equal(result.outcome, expected);
    assert.equal(result.probability, p);
    assert.equal(result.confidence, 0.2);
    assert.equal(result.provider, 'mai-decision');
    assert.equal(result.model, 'microsoft-decision-1.1');
    assert.deepEqual(result.usage, { input_tokens: 34, output_tokens: 1 });
  }
});

test('missing or invalid evidence never supplies invented scores', async () => {
  for (const value of [undefined, null, '', '0.9', NaN, Infinity, -1, 2]) {
    const data = body();
    data.answers.best.probabilities = { best: value };
    data.answers.best.confidence = value;
    const result = await assess(input, config(data));
    assert.equal(result.probability, null);
    assert.equal(result.confidence, null);
    assert.equal(result.outcome, 'escalate');
    data.answers.safe.noul = value;
    assert.equal((await assess(input, config(data))).outcome, 'unavailable');
  }
  for (const data of [null, {}, { answers: {} }]) assert.equal((await assess(input, config(data))).outcome, 'unavailable');
});

test('HTTP errors and transport/JSON failures are unavailable and do not leak keys', async () => {
  for (const status of [400, 404, 429, 500]) {
    const result = await assess(input, { provider: 'mai-decision', key: 'secret', deployment: 'wrong', fetch: async (_, options) => {
      assert.equal(JSON.parse(options.body).model, 'wrong');
      return { ok: false, status, headers: new Headers({ 'retry-after': '10' }) };
    } });
    assert.equal(result.outcome, 'unavailable');
    assert.equal(result.probability, null);
    assert.equal(result.status, status);
    if (status === 429) { assert.match(result.detail, /retry/i); assert.equal(result.retryAfter, '10'); }
  }
  for (const fetch of [async () => { throw Error('secret'); }, async () => ({ ok: true, json: async () => { throw Error('secret'); } })]) {
    const result = await assess(input, { provider: 'mai-decision', key: 'secret', fetch });
    assert.equal(result.outcome, 'unavailable');
    assert.equal(JSON.stringify(result).includes('secret'), false);
  }
});

test('shadow outcomes never override any primary outcome', async () => {
  for (const verdict of ['accept', 'escalate', 'unavailable']) {
    const result = await assess(input, { ...config(body()), provider: 'both', fallback: false, checkDecision: async () => ({ ok: verdict !== 'unavailable', verdict }) });
    assert.equal(result.outcome, verdict);
    assert.equal(result.provider, 'jev');
    assert.equal(result.shadow.outcome, 'accept');
  }
  const result = await assess(input, { ...config(null), provider: 'both', fallback: false, checkDecision: async () => ({ ok: true, verdict: 'accept' }) });
  assert.equal(result.outcome, 'accept');
  assert.equal(result.shadow.outcome, 'unavailable');
});

test('replay counts stored results, disagreements, absent baselines and cached calls', async () => {
  const rows = ['accept', 'escalate', 'unavailable'].map((outcome, id) => ({ id, input: { ...input, decision: String(id) }, primary: { outcome }, assessments: { shadow: { outcome: 'accept' } } }));
  const stored = await replay(rows, { shadow: () => assert.fail() });
  assert.equal(stored.shadow.n, 3);
  assert.equal(stored.shadow.accept, 3);
  assert.equal(stored.shadow.agreement, 1 / 3);
  assert.deepEqual(stored.shadow.disagreements, [{ id: 1, primary: 'escalate', outcome: 'accept' }, { id: 2, primary: 'unavailable', outcome: 'accept' }]);
  let calls = 0;
  const cache = new Map();
  const assessors = { live: async () => { calls++; throw Error('offline'); } };
  const first = await replay([{ input }], assessors, { cache, now: () => 0 });
  assert.equal(first.live.unavailable, 1);
  assert.equal(first.live.agreement, null);
  assert.equal(first.live.assessments[0].fetchedAt, '1970-01-01T00:00:00.000Z');
  await replay([{ input }], assessors, { cache });
  assert.equal(calls, 1);
});

// R3: deployment, timeout and fallback deployments come from the ms-decision role.
const roleRun = (role, replies, extra = {}) => {
  const sent = [];
  const logged = [];
  const cfg = { provider: 'mai-decision', key: 'test-secret', role, recordModelUse: (e) => logged.push(e), ...extra,
    fetch: async (url, options) => {
      const model = JSON.parse(options.body).model;
      sent.push(model);
      const reply = replies[model] ?? replies['*'];
      return typeof reply === 'number'
        ? { ok: false, status: reply, headers: { get: () => null }, json: async () => ({}) }
        : { ok: true, json: async () => reply };
    } };
  return { cfg, sent, logged };
};

test('R3: no role keeps decision-1.1; Decision-1.1 in roles.json is sent as decision-1.1', async () => {
  for (const role of [{}, { model: '' }, { model: 'Decision-1.1' }]) {
    const { cfg, sent, logged } = roleRun(role, { '*': body() });
    const result = await assess(input, cfg);
    assert.equal(result.outcome, 'accept');
    assert.deepEqual(sent, ['decision-1.1']);
    assert.equal(result.deployment, 'decision-1.1');
    assert.deepEqual(logged, [], 'no fallback, nothing logged');
  }
});

test('R3: fallback deployments are tried in order on http/api errors and each attempt is logged', async () => {
  const role = { provider: 'azure-openai', model: 'Decision-1.1', fallback: [
    { provider: 'azure-openai', model: 'decision-b' }, { provider: 'other', model: 'skipped' }, { provider: 'azure-openai', model: 'decision-c' }] };
  const { cfg, sent, logged } = roleRun(role, { 'decision-1.1': 503, 'decision-b': 500, 'decision-c': body() });
  const result = await assess(input, cfg);
  assert.deepEqual(sent, ['decision-1.1', 'decision-b', 'decision-c'], 'other-provider entry skipped');
  assert.equal(result.outcome, 'accept');
  assert.equal(result.deployment, 'decision-c');
  assert.deepEqual(logged.map((e) => [e.role, e.configured, e.actual, e.fallback, e.detail]), [
    ['ms-decision', 'decision-1.1', 'decision-b', true, 'http_error 500'],
    ['ms-decision', 'decision-1.1', 'decision-c', true, 'answered']
  ]);
  for (const e of logged) assert.ok(!/test-secret/.test(JSON.stringify(e)), 'no key in the log');
});

test('R3: a missing key never triggers a fallback; all fallbacks failing returns the last error', async () => {
  const role = { model: 'decision-1.1', fallback: [{ model: 'decision-b' }] };
  // key '' is not nullish, so no vault or env lookup happens: the test does not depend on the machine.
  const noKey = roleRun(role, { '*': body() }, { key: '' });
  const r1 = await assess(input, noKey.cfg);
  assert.equal(r1.error, 'no_api_key');
  assert.deepEqual(noKey.sent, []);
  const down = roleRun(role, { '*': 502 });
  const r2 = await assess(input, down.cfg);
  assert.deepEqual(down.sent, ['decision-1.1', 'decision-b']);
  assert.equal(r2.outcome, 'unavailable');
  assert.equal(r2.error, 'http_error');
  assert.equal(r2.deployment, 'decision-b');
});

test('R3: the role timeout reaches the request', async () => {
  const seen = [];
  const orig = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => { seen.push(ms); return orig.call(AbortSignal, ms); };
  try {
    await assess(input, roleRun({ timeoutMs: 15000 }, { '*': body() }).cfg);
    await assess(input, roleRun({}, { '*': body() }).cfg);
  } finally { AbortSignal.timeout = orig; }
  assert.deepEqual(seen, [15000, 60000]);
});
