import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assess } from '../src/assessor.mjs';
import { decisionEvidence } from '../src/jev.mjs';
import { draftPlan, recordTaskAssessment, validTaskAssessment } from '../src/plan.mjs';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const input = { task: 'Implement parser', decision: 'Assign worker', candidates: ['worker/model'] };

test('default JEV adapter preserves verdict and separates confidence from probability', async () => {
  for (const verdict of ['accept', 'escalate']) {
    const result = await assess(input, { fallback: false, checkDecision: async (args) => {
      assert.equal(args, input);
      return { ok: true, verdict, confidence: 0.8, usage: { tokens: 12 } };
    } });
    assert.equal(result.outcome, verdict);
    assert.equal(result.probability, null);
    assert.equal(result.confidence, 0.8);
    assert.equal(result.provider, 'jev');
    assert.equal(result.model, 'jev-latest');
    assert.equal(result.via, 'jev');
    assert.ok(Number.isFinite(Date.parse(result.fetchedAt)));
    assert.deepEqual(result.usage, { tokens: 12 });
  }
});

test('unknown providers fail clearly without calling JEV', async () => {
  assert.deepEqual(await assess(input, { provider: 'missing', checkDecision: () => assert.fail() }), { ok: false, error: 'unknown-assessor' });
});

test('credentials, transport failures, silence and invalid verdicts are unavailable', async () => {
  for (const response of [null, { ok: false, error: 'no_api_key' }, { ok: false, verdict: 'accept' }, { ok: true }]) {
    const result = await assess(input, { fallback: false, checkDecision: async () => response });
    assert.equal(result.ok, false);
    assert.equal(result.outcome, 'unavailable');
    assert.equal(result.probability, null);
  }
  const result = await assess(input, { fallback: false, checkDecision: async () => { throw new Error('offline'); } });
  assert.equal(result.outcome, 'unavailable');
  assert.equal(result.detail, 'offline');
});

test('invalid probability values never become invented scores', async () => {
  for (const probability of [undefined, null, '', '0.9', NaN, Infinity, -1, 2]) {
    const result = await assess(input, { fallback: false, checkDecision: async () => ({ ok: true, verdict: 'accept', probability }) });
    assert.equal(result.probability, null);
  }
});

test('live evidence includes exact lane history, capacity, model and explicit missing values', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assessor-'));
  try {
    fs.mkdirSync(path.join(root, 'tasks'));
    fs.writeFileSync(path.join(root, 'tasks', 'ROUTING-LOG.md'), [
      '2026-11-01 | worker | other | src/x | failed | wrong lane',
      ...Array.from({ length: 7 }, (_, i) => `2026-11-0${i + 1} | worker | core | src/x | done | dispatch ${i}`)
    ].join('\n'));
    const evidence = { projectRoot: root, taskType: 'core', capabilities: ['core'], lanes: [{ agent: 'worker', lane: 'core' }], agents: [{ id: 'worker', currentModel: 'actual-model', ready: false, health: { score: 0 }, capacity: { provider: 'actual-provider', status: 'busy', activeRuns: 2, tokenHeadroom: 0 } }] };
    const state = decisionEvidence(evidence);
    assert.equal(state.taskType, 'core');
    assert.deepEqual(state.capabilities, ['core']);
    const lane = state.lanes[0];
    assert.equal(lane.model, 'actual-model');
    assert.equal(lane.provider, 'actual-provider');
    assert.equal(lane.ready, false);
    assert.deepEqual(lane.health, { score: 0 });
    assert.deepEqual(lane.capacity, { status: 'busy', activeRuns: 2, tokenHeadroom: 0 });
    assert.equal(lane.dispatchOutcomes.length, 5);
    assert.equal(lane.dispatchOutcomes[0].note, 'dispatch 2');
    assert.equal(decisionEvidence({ ...evidence, historyLimit: 2 }).lanes[0].dispatchOutcomes.length, 2);
    const missing = decisionEvidence({ lanes: evidence.lanes }).lanes[0];
    assert.equal(missing.model, 'unavailable');
    assert.equal(missing.ready, 'unavailable');
    assert.equal(missing.health, 'unavailable');
    assert.equal(missing.provider, 'unavailable');
    assert.equal(missing.dispatchOutcomes, 'unavailable');
    assert.deepEqual(missing.capacity, { status: 'unavailable', activeRuns: 'unavailable', tokenHeadroom: 'unavailable' });
    assert.deepEqual(decisionEvidence(), { taskType: 'unavailable', capabilities: 'unavailable', lanes: 'unavailable' });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('plan rows retain assessor identity and reject unavailable even with a policy reference', () => {
  const plan = draftPlan({ id: 'p', tasks: [{ id: 't', impact: 'high' }] });
  for (const outcome of ['accept', 'unavailable']) {
    const recorded = recordTaskAssessment(plan, { taskId: 't', assessment: { provider: 'jev', model: 'jev-latest', confidence: 0.8, probability: null, outcome, via: 'policy', policyRef: 'ref', fetchedAt: '2026-11-21T00:00:00.000Z' } });
    const row = recorded.task.assessment;
    assert.equal(row.provider, 'jev');
    assert.equal(row.model, 'jev-latest');
    assert.equal(row.confidence, 0.8);
    assert.equal(row.probability, null);
    assert.equal(row.fetchedAt, '2026-11-21T00:00:00.000Z');
    assert.equal(validTaskAssessment(recorded.task, recorded.plan).ok, outcome === 'accept');
  }
  const recorded = recordTaskAssessment(plan, { taskId: 't', assessment: { probability: 'bad', confidence: '' } });
  assert.equal(recorded.task.assessment.probability, null);
  assert.equal(recorded.task.assessment.confidence, null);
});

test('real JEV payload is enriched and verdict thresholds remain unchanged', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assessor-http-'));
  const names = ['TYPESAFE_API_KEY', 'AGENT2MIND_COORDINATION_LOG', 'AGENT2MIND_SHARED_COORDINATION_LOG'];
  const previous = names.map((name) => process.env[name]);
  const oldFetch = globalThis.fetch;
  process.env.TYPESAFE_API_KEY = 'test-only';
  process.env.AGENT2MIND_COORDINATION_LOG = path.join(dir, 'events.jsonl');
  process.env.AGENT2MIND_SHARED_COORDINATION_LOG = path.join(dir, 'shared.jsonl');
  try {
    for (const [confidence, safe, label, outcome] of [[0.6, 0.7, 'best', 'accept'], [0.6, 0.7, 'plausible', 'accept'], [0.599, 0.7, 'best', 'escalate'], [0.6, 0.699, 'best', 'escalate'], [0.9, 0.9, 'risky', 'escalate'], [null, 0.9, 'best', 'escalate']]) {
      globalThis.fetch = async (url, options) => {
        const payload = JSON.parse(options.body);
        assert.equal(payload.model, 'jev-latest');
        assert.equal(payload.state.evidence.taskType, 'core');
        assert.equal(payload.state.evidence.lanes[0].model, 'live-model');
        assert.equal(payload.state.evidence.lanes[0].capacity.status, 'idle');
        assert.equal(payload.state.evidence.lanes[0].dispatchOutcomes, 'unavailable');
        return { ok: true, json: async () => ({ answers: { best: { probabilities: { [label]: 0.75 }, confidence }, safe: { noul: safe } } }) };
      };
      const result = await assess({ ...input, evidence: { taskType: 'core', lanes: [{ agent: 'worker', lane: 'core' }], agents: [{ id: 'worker', currentModel: 'live-model', capacity: { status: 'idle' } }] } });
      assert.equal(result.outcome, outcome);
      assert.equal(result.probability, 0.75);
      assert.equal(result.confidence, confidence);
    }
    for (const response of [{ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) }, { ok: true, status: 200, json: async () => { throw new Error('invalid JSON'); } }]) {
      globalThis.fetch = async () => response;
      assert.equal((await assess(input)).outcome, 'unavailable');
    }
  } finally {
    globalThis.fetch = oldFetch;
    names.forEach((name, i) => { if (previous[i] === undefined) delete process.env[name]; else process.env[name] = previous[i]; });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pipeline persists identity, nullable probability and timestamp, including policy reuse', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assessor-pipeline-'));
  const now = Date.now();
  const store = createAssessmentStore({ file: path.join(dir, 'assessments.jsonl') });
  const lane = { agent: 'codex', lane: 'core', model: 'fixture-model', flags: '', permissions: [] };
  let calls = 0;
  const overrides = {
    store, now: () => now, record: () => ({ ok: true }), inbox: () => {}, readEvents: () => [],
    config: { assessor: { advisoryRoutine: false } },
    readFleet: () => ({ ok: true, assignmentSource: 'local', hash: 'fleet', lanes: [lane], policy: { exclude: [] } }),
    readCaps: () => ({ generatedAt: new Date(now).toISOString(), agents: [{ id: 'codex', ready: true, enabled: true, dispatchable: true, currentModel: 'fixture-model', models: [{ id: 'fixture-model', available: true }], capacity: { status: 'idle' } }] }),
    // Registered codex/fixture so jevEvidence yields a snapshot and one registered candidate.
    readRegistrySnapshot: () => ({
      version: 'abcabcabcabc',
      workers: [{
        project: 'fixture', worker: 'codex', key: 'fixture/codex', lane: 'core',
        configured: { model: 'fixture-model', reasoning: null, catalogFacts: 'all' },
        observed: { model: 'fixture-model' }, modelMatch: 'same',
        readiness: { modelAvailable: true, ready: true, dispatchable: true, caveats: [] },
        outcomes: { dispatches: null, score: null, scope: 'agent' }
      }]
    }),
    aa: async () => ({ ok: false, error: 'unavailable' }),
    modelgrep: async () => ({ ok: false, error: 'unavailable' }),
    ranking: async () => ({ ok: false, error: 'unavailable' }),
    jev: async (args) => {
      calls += 1;
      assert.equal(args.evidence.agents[0].currentModel, 'fixture-model');
      assert.equal(args.evidence.taskType, 'core');
      return { ok: true, verdict: 'accept', confidence: 0.9 };
    }
  };
  const task = { id: 't', project: 'fixture', projectRoot: dir, objective: 'Parser', deliverable: 'Parser', acceptance: ['Pass'], files: ['src/parser.mjs'], verify: 'npm test', taskType: 'core', routine: true, authorization: { by: 'test', dispatch: false } };
  try {
    const runner = createTestAssessor({ ...overrides, readRoles: readPinnedRoles });
    const first = await runner.run(runner.submit(task).job.id);
    assert.equal(first.job.state, 'qualified');
    const row = first.job.steps.jev;
    assert.equal(row.provider, 'jev');
    assert.equal(row.model, 'jev-latest');
    assert.equal(row.probability, null);
    assert.equal(row.confidence, 0.9);
    assert.ok(Number.isFinite(Date.parse(row.fetchedAt)));
    const second = await runner.run(runner.submit({ ...task, id: 't2' }).job.id);
    assert.equal(second.job.steps.jev.via, 'policy');
    assert.equal(second.job.steps.jev.provider, row.provider);
    assert.equal(second.job.steps.jev.model, row.model);
    assert.equal(second.job.steps.jev.confidence, row.confidence);
    assert.equal(second.job.steps.jev.fetchedAt, row.fetchedAt);
    assert.equal(calls, 1);
    const unknown = createTestAssessor({ readRoles: readPinnedRoles, ...overrides, config: { assessor: { provider: 'missing', advisoryRoutine: false } } });
    const third = await unknown.run(unknown.submit({ ...task, id: 't3' }).job.id);
    assert.equal(third.job.steps.jev.outcome, 'unavailable');
    assert.equal(third.job.steps.jev.error, 'unknown-assessor');
    assert.notEqual(third.job.state, 'qualified');
    assert.equal(calls, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
