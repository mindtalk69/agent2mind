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
