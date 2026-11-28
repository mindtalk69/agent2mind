import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assess, replay } from '../src/assessor.mjs';

const input = { task: 'Implement parser', decision: 'Assign worker' };
const response = (p = 0.8, safe = 0.9, level = 'best', confidence = 0.2) => ({
  answers: { best: { probabilities: { 3: p }, legend: { 3: level }, confidence }, safe: { noul: safe } },
  usage: { input_tokens: 34, output_tokens: 1 }
});
const config = (body) => ({ provider: 'h2o', endpoint: 'http://127.0.0.1:8000/v1/systemone', key: 'test-secret',
  fetch: async () => ({ ok: true, json: async () => body }) });

// Environment fixtures never depend on this host's optional assessor configuration.
function environment(t, values = {}) {
  for (const name of ['A2M_ASSESSOR_PROVIDER', 'H2O_DECISION_ENDPOINT', 'H2O_LIGHTNING_ENDPOINT', 'H2O_MODEL_PATH', 'H2O_API_KEY', 'H2O_DECISION_MODEL']) {
    const previous = process.env[name];
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
    if (values[name] === undefined) delete process.env[name]; else process.env[name] = values[name];
  }
}

test('H2O aliases are optional and missing setup never calls a service', async t => {
  environment(t);
  for (const provider of ['h2o', 'h2o-lightning']) {
    const result = await assess(input, { provider, fetch: () => assert.fail('must not fetch') });
    assert.equal(result.outcome, 'unavailable');
    assert.equal(result.error, 'not_configured');
    assert.equal(result.provider, 'h2o-lightning');
    assert.match(result.detail, /H2O_DECISION_ENDPOINT/);
  }
});

test('preflight resolves environment, directory evidence and explicit overrides', async t => {
  environment(t);
  const { checkH2oEnv, H2O_HF_REPO, H2O_HF_COMMIT } = await import('../src/h2o-decision.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h2o-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  process.env.H2O_MODEL_PATH = dir;
  let env = checkH2oEnv();
  assert.equal(env.ready, false);
  assert.equal(env.modelDownloaded, true);
  assert.equal(env.repo, H2O_HF_REPO);
  assert.equal(env.commit, H2O_HF_COMMIT);
  assert.match(env.reason, /weights found/);
  assert.equal((await assess(input, { provider: 'h2o' })).error, 'no_endpoint');
  fs.writeFileSync(path.join(dir, 'ordinary-file'), 'not a model directory');
  assert.equal(checkH2oEnv({ modelPath: path.join(dir, 'ordinary-file') }).modelDownloaded, false);
  process.env.H2O_LIGHTNING_ENDPOINT = 'http://alias';
  assert.equal(checkH2oEnv().endpoint, 'http://alias');
  process.env.H2O_DECISION_ENDPOINT = 'http://preferred';
  process.env.H2O_API_KEY = 'secret';
  env = checkH2oEnv({ endpoint: 'http://explicit', modelPath: '/missing' });
  assert.equal(env.endpoint, 'http://explicit');
  assert.equal(env.ready, true);
  assert.equal(env.modelDownloaded, false);
  assert.equal(env.hasApiKey, true);
  assert.equal(checkH2oEnv().endpoint, 'http://preferred');
});

test('H2O request bounds input, retains evidence and supports optional authentication', async t => {
  environment(t, { H2O_DECISION_MODEL: 'served-model' });
  const { assessH2o } = await import('../src/h2o-decision.mjs');
  for (const key of [undefined, 'secret']) {
    const result = await assessH2o({ task: 'x'.repeat(21000), decision: 'y'.repeat(11000), candidates: Array(25).fill('worker'), evidence: { taskType: 'core' } }, {
      endpoint: 'http://local', key, deployment: 'deployment', model: 'record-model', fetch: async (url, options) => {
        assert.equal(url, 'http://local');
        assert.equal(options.method, 'POST');
        assert.equal(options.headers['content-type'], 'application/json');
        assert.equal(options.headers.Authorization, key ? `Bearer ${key}` : undefined);
        assert.equal(options.headers['api-key'], key);
        assert.ok(options.signal instanceof AbortSignal);
        const body = JSON.parse(options.body);
        assert.equal(body.model, 'deployment');
        assert.equal(body.state.task.length, 20000);
        assert.equal(body.state.decision.length, 10000);
        assert.equal(body.state.candidates.length, 20);
        assert.equal(body.state.evidence.taskType, 'core');
        assert.deepEqual(body.questions.best.criteria, ['wrong', 'risky', 'plausible', 'best']);
        assert.equal(body.questions.safe.type, 'noul');
        return { ok: true, json: async () => response() };
      }
    });
    assert.equal(result.outcome, 'accept');
    assert.equal(result.model, 'record-model');
    assert.equal(result.via, 'h2o-lightning');
    assert.ok(Number.isFinite(Date.parse(result.fetchedAt)));
    assert.deepEqual(result.usage, response().usage);
  }
  assert.equal((await assessH2o()).detail, 'task and decision are required');
});

test('H2O uses strict score/scope thresholds and independent nullable confidence', async () => {
  for (const [p, safe, level, outcome] of [[0.6, 0.7, 'best', 'accept'], [0.6, 0.7, 'plausible', 'accept'], [0.599, 0.9, 'best', 'escalate'], [0.9, 0.699, 'best', 'escalate'], [0.9, 0.9, 'risky', 'escalate']]) {
    const result = await assess(input, config(response(p, safe, level)));
    assert.equal(result.outcome, outcome);
    assert.equal(result.probability, p);
    assert.equal(result.confidence, 0.2);
  }
  for (const value of [undefined, null, '', '0.9', NaN, Infinity, -1, 2]) {
    const body = response();
    body.answers.best.probabilities = { best: value };
    body.answers.best.confidence = value;
    const result = await assess(input, config(body));
    assert.equal(result.probability, null);
    assert.equal(result.confidence, null);
    assert.equal(result.outcome, 'escalate');
    body.answers.safe.noul = value;
    assert.equal((await assess(input, config(body))).outcome, 'unavailable');
  }
  for (const body of [null, {}, { answers: {} }]) assert.equal((await assess(input, config(body))).outcome, 'unavailable');
  const body = response();
  body.answers.best.probabilities = { wrong: 0.1, plausible: 0.8, invalid: 2 };
  delete body.answers.best.legend;
  assert.equal((await assess(input, config(body))).level, 'plausible');
});

test('HTTP, transport and invalid JSON failures are unavailable without leaking keys', async () => {
  for (const fetch of [
    ...[400, 404, 429, 500].map(status => async () => ({ ok: false, status, text: () => 'test-secret' })),
    async () => { throw Error('test-secret'); },
    async () => ({ ok: true, json: async () => { throw Error('test-secret'); } })
  ]) {
    const result = await assess(input, { ...config(), fetch });
    assert.equal(result.outcome, 'unavailable');
    assert.equal(result.probability, null);
    assert.equal(JSON.stringify(result).includes('test-secret'), false);
  }
});

test('provider env is honored while explicit provider wins', async t => {
  environment(t, { A2M_ASSESSOR_PROVIDER: 'h2o' });
  assert.equal((await assess(input)).error, 'not_configured');
  assert.equal((await assess(input, { provider: 'jev', fallback: false, checkDecision: async () => ({ ok: true, verdict: 'accept' }) })).provider, 'jev');
});

test('named shadows and all preserve every primary outcome and start in parallel', async () => {
  for (const provider of ['jev', 'both', 'all']) {
    for (const shadow of [true, 'mai-decision', 'h2o', 'h2o-lightning']) {
      for (const verdict of ['accept', 'escalate', 'unavailable']) {
        let started = false;
        const result = await assess(input, { ...config(response()), provider, shadow,
          fetch: async () => { started = true; return { ok: true, json: async () => response() }; },
          fallback: false,
          checkDecision: async () => { await new Promise(resolve => setImmediate(resolve)); assert.equal(started, true); return { ok: verdict !== 'unavailable', verdict }; }
        });
        assert.equal(result.provider, 'jev');
        assert.equal(result.outcome, verdict);
        assert.equal(result.shadow.outcome, 'accept');
        assert.equal(result.shadow.provider, provider === 'all' || !String(shadow).startsWith('h2o') ? 'mai-decision' : 'h2o-lightning');
        if (provider === 'all') assert.equal(result.shadows['h2o-lightning'].outcome, 'accept');
      }
    }
  }
  const result = await assess(input, { provider: 'jev', shadow: 'missing', fallback: false, checkDecision: async () => ({ ok: true, verdict: 'accept' }) });
  assert.equal(result.outcome, 'accept');
  assert.equal(result.shadow.error, 'unknown-assessor');
});

test('three-assessor replay counts unavailable local results without changing JEV', async t => {
  environment(t);
  const result = await replay([{ input, primary: { outcome: 'accept' } }], {
    jev: args => assess(args, { fallback: false, checkDecision: async () => ({ ok: true, verdict: 'accept' }) }),
    'mai-decision': args => assess(args, { ...config(response()), provider: 'mai-decision' }),
    'h2o-lightning': args => assess(args, { provider: 'h2o-lightning' })
  });
  assert.equal(result.jev.accept, 1);
  assert.equal(result['mai-decision'].accept, 1);
  assert.equal(result['h2o-lightning'].unavailable, 1);
  assert.equal(result['h2o-lightning'].agreement, 0);
});

test('unavailable H2O shadows preserve JEV and boolean false disables shadowing', async t => {
  environment(t);
  for (const verdict of ['accept', 'escalate', 'unavailable']) {
    const result = await assess(input, { provider: 'jev', shadow: 'h2o', fallback: false,
      checkDecision: async () => ({ ok: verdict !== 'unavailable', verdict }) });
    assert.equal(result.outcome, verdict);
    assert.equal(result.shadow.error, 'not_configured');
    assert.equal(result.shadow.outcome, 'unavailable');
  }
  const result = await assess(input, { shadow: false, fallback: false, checkDecision: async () => ({ ok: true, verdict: 'accept' }), fetch: () => assert.fail() });
  assert.equal(result.provider, 'jev');
  assert.equal(result.shadow, undefined);
});

test('environment endpoint and model are used without optional key or local weights', async t => {
  environment(t, { H2O_LIGHTNING_ENDPOINT: 'http://local/v1/systemone', H2O_DECISION_MODEL: 'local-model' });
  let payload;
  const result = await assess({ ...input, candidates: 'invalid' }, { provider: 'h2o-lightning', fetch: async (url, options) => {
    assert.equal(url, 'http://local/v1/systemone');
    payload = JSON.parse(options.body);
    assert.equal(options.headers.Authorization, undefined);
    return { ok: true, json: async () => response() };
  } });
  assert.equal(result.outcome, 'accept');
  assert.equal(result.model, 'local-model');
  assert.equal(payload.model, 'local-model');
  assert.deepEqual(payload.state.candidates, []);
});
