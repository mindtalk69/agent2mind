import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assess } from '../src/assessor.mjs';
import { validateDecisionProfile } from '../src/decision-profile.mjs';

const input = { task: 'Review a change', decision: 'Assign codex' };
const hosted = 'https://api.typesafe.ai/v1/systemone';
const local = 'http://127.0.0.1:8765/v1/systemone';
const answers = {
  best: { probabilities: { 0: 0.9 }, legend: { 0: 'best' }, confidence: 0.2, x_jev_confidence: 0.8 },
  safe: { noul: 0.9 }
};

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-laya-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, 'coordination.jsonl');
  const shared = path.join(dir, 'shared.jsonl');
  const payloads = path.join(dir, 'jev-payloads.jsonl');
  const env = {
    TYPESAFE_API_KEY: randomUUID(), JEV_KEY_FILE: path.join(dir, 'missing-jev-key'),
    LAYA_ENDPOINT: '', LAYA_KEY_FILE: '', A2M_ASSESSOR_FALLBACK: '',
    AGENT2MIND_STATE: dir, AGENT2MIND_COORDINATION: 'on', AGENT2MIND_COORDINATION_LOG: log,
    AGENT2MIND_SHARED_COORDINATION_LOG: shared, AGENT2MIND_JEV_PAYLOADS: payloads
  };
  for (const [name, value] of Object.entries(env)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ answers }) }));
  return { dir, log, shared, payloads, fetch };
}

test('laya-local posts to the profile endpoint without a bearer key and uses x_jev_confidence', async (t) => {
  const { fetch, payloads } = setup(t);
  process.env.LAYA_ENDPOINT = 'http://localhost:8000/env';
  const endpoint = 'http://localhost:9000/v1/systemone';
  const result = await assess(input, { profile: { provider: 'laya-local', options: { endpoint } } });
  assert.equal(result.outcome, 'accept');
  assert.equal(result.confidence, 0.8);
  assert.equal(result.provider, 'laya-local');
  assert.equal(result.via, 'laya-local');
  assert.equal(result.decidedBy, 'laya-local');
  assert.equal(result.model, 'laya');
  assert.equal(fetch.mock.callCount(), 1);
  const [url, request] = fetch.mock.calls[0].arguments;
  assert.equal(url, endpoint);
  assert.equal(request.method, 'POST');
  assert.equal(Object.hasOwn(request.headers, 'authorization'), false);
  assert.equal(fs.existsSync(payloads), false);
});

test('laya-local uses the environment endpoint and sends a bearer key when configured', async (t) => {
  const { dir, fetch } = setup(t);
  const key = randomUUID();
  const keyFile = path.join(dir, 'local-key');
  fs.writeFileSync(keyFile, `${key}\n`);
  process.env.LAYA_ENDPOINT = 'http://localhost:8000/v1/systemone';
  const result = await assess(input, { profile: { provider: 'laya-local', options: { keyFile } } });
  assert.equal(result.outcome, 'accept');
  const [url, request] = fetch.mock.calls[0].arguments;
  assert.equal(url, process.env.LAYA_ENDPOINT);
  assert.equal(request.headers.authorization, `Bearer ${key}`);
});

test('laya-service without a Laya key is unavailable before fetch even with a JEV key', async (t) => {
  const { fetch } = setup(t);
  const result = await assess(input, { profile: { provider: 'laya-service' } });
  assert.equal(result.outcome, 'unavailable');
  assert.equal(result.error, 'no_api_key');
  assert.equal(result.provider, 'laya-service');
  assert.equal(fetch.mock.callCount(), 0);
});

test('laya-service sends the file key and removes echoes from results and logs', async (t) => {
  const { dir, log, shared, payloads, fetch } = setup(t);
  const key = randomUUID();
  const keyFile = path.join(dir, 'service-key');
  fs.writeFileSync(keyFile, `${key}\n`);
  process.env.LAYA_KEY_FILE = path.join(dir, 'missing-service-key');
  const profile = { provider: 'laya-service', options: { keyFile } };
  const authorization = `Bearer ${key}`;
  fetch.mock.mockImplementationOnce(async () => ({ ok: true, json: async () => ({
    answers: { ...answers, best: { ...answers.best, confidence: 0.9 } }, usage: { authorization }
  }) }));
  const result = await assess(input, { profile });
  assert.equal(result.outcome, 'accept');
  assert.equal(result.confidence, 0.9);
  const [url, request] = fetch.mock.calls[0].arguments;
  assert.equal(url, hosted);
  assert.equal(request.headers.authorization, authorization);
  assert.ok(!request.body.includes(key));

  fetch.mock.mockImplementationOnce(async () => ({ ok: false, status: 401, json: async () => ({ authorization }) }));
  const failure = await assess(input, { profile });
  assert.equal(failure.error, 'api_error');
  assert.equal(failure.status, 401);
  for (const value of [JSON.stringify(result), JSON.stringify(failure), fs.readFileSync(log, 'utf8'), fs.readFileSync(shared, 'utf8')]) {
    assert.ok(!value.includes(key));
  }
  assert.equal(fs.existsSync(payloads), false);
});

test('laya-service uses LAYA_KEY_FILE when a profile key file is absent', async (t) => {
  const { dir, fetch } = setup(t);
  const key = randomUUID();
  process.env.LAYA_KEY_FILE = path.join(dir, 'service-key');
  fs.writeFileSync(process.env.LAYA_KEY_FILE, key);
  const result = await assess(input, { profile: { provider: 'laya-service' } });
  assert.equal(result.outcome, 'escalate');
  assert.equal(fetch.mock.calls[0].arguments[1].headers.authorization, `Bearer ${key}`);
});

test('a JEV decision profile can fall back to the default local Laya endpoint', async (t) => {
  const { fetch } = setup(t);
  delete process.env.TYPESAFE_API_KEY;
  const result = await assess(input, { profile: { provider: 'jev', fallback: ['laya-local'] } });
  assert.equal(result.outcome, 'accept');
  assert.equal(result.decidedBy, 'laya-local');
  assert.equal(result.fallback, true);
  assert.equal(result.primary.provider, 'jev');
  assert.equal(result.primary.outcome, 'unavailable');
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[0], local);
});

test('Laya routes share the JEV capability evidence requirement', async (t) => {
  const { fetch } = setup(t);
  const evidence = { capabilitySnapshot: null, candidates: [] };
  const result = await assess({ ...input, evidence }, { profile: { provider: 'laya-local', fallback: ['laya-service'] } });
  assert.equal(result.error, 'no_evidence');
  assert.match(result.fallbackDetail, /no capability evidence/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('decision profiles accept Laya providers and require valid endpoint and keyFile strings', () => {
  const options = { endpoint: local, keyFile: '/tmp/example-key' };
  assert.equal(validateDecisionProfile('local', { provider: 'laya-local', options }).ok, true);
  assert.equal(validateDecisionProfile('hosted', { provider: 'laya-service', options: { endpoint: hosted } }).ok, true);
  for (const invalid of [{ endpoint: 8765 }, { endpoint: 'file:///tmp/example-key' }, { endpoint: 'http://' }, { keyFile: {} }]) {
    assert.equal(validateDecisionProfile('invalid', { provider: 'laya-local', options: invalid }).ok, false);
  }
});
