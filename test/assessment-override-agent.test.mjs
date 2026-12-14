import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

async function hold(t, { ranking } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-override-agent-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const agent = {
    id: 'codex', enabled: true, ready: true, dispatchable: true,
    currentModel: 'test-model', models: [{ id: 'test-model', available: true }]
  };
  const qwen = {
    id: 'qwen', enabled: false, ready: true, dispatchable: true,
    currentModel: 'qwen-model', models: [{ id: 'qwen-model', available: true }], health: { score: 90 }
  };
  const fleet = {
    ok: true, assignmentSource: 'local', hash: 'fleet', policy: { exclude: [] },
    lanes: [{ agent: 'codex', lane: 'core', permissions: [] }, { agent: 'qwen', lane: 'core', permissions: [] }]
  };
  const offline = async () => ({ ok: false, error: 'offline fixture' });
  const assess = t.mock.fn(async () => ({ ok: true, outcome: 'escalate', via: 'jev' }));
  const dispatched = [];
  const record = t.mock.fn();
  const assessor = createTestAssessor({ readRoles: readPinnedRoles,
    store, cache: createEvidenceCache({ file: null }),
    config: { assessor: { advisoryRoutine: false } },
    readCaps: () => ({ generatedAt: new Date().toISOString(), agents: [agent, qwen] }),
    readFleet: () => fleet,
    readRegistrySnapshot: () => null, readEvents: () => [], readProviderCredits: () => ({}),
    record, inbox: () => {}, aa: offline, modelgrep: offline, ranking: ranking || offline, assess,
    dispatch: async ({ lane }) => { dispatched.push(lane.agent + '/' + lane.model); return { ok: true }; }
  });
  const { job: submitted } = assessor.submit({
    id: 'override-agent', project: 'test', projectRoot: dir, objective: 'test named override',
    deliverable: 'module', acceptance: ['tests pass'], files: ['src/test.mjs'], verify: 'npm test',
    taskType: 'core', brief: path.join(dir, 'brief.md'), authorization: { by: 'claude', dispatch: true }
  });
  const { job } = await assessor.run(submitted.id);
  assert.equal(job.state, 'awaiting-orchestrator');
  const decision = { assessmentId: job.id, decision: 'authorize', by: 'claude', note: 'Use Codex' };
  const env = { ...process.env, AGENT2MIND_STATE: dir, AGENT2MIND_DATA: dir,
    AGENT2MIND_ASSESSMENTS: store.file, AGENT2MIND_COORDINATION_LOG: path.join(dir, 'coordination.jsonl'),
    AGENT2MIND_SHARED_COORDINATION_LOG: path.join(dir, 'shared-coordination.jsonl') };
  const run = (args, input) => spawnSync(process.execPath, args, {
    cwd: new URL('..', import.meta.url), env, input, encoding: 'utf8', timeout: 10000
  });
  return { assessor, store, job, decision, dispatched, record, run, agent, qwen, fleet, assess };
}

test('a matching named override is recorded and dispatches the named worker', async (t) => {
  const s = await hold(t);
  assert.match(s.job.summary, /codex\/test-model/);
  const result = s.assessor.decide({ ...s.decision, agent: 'codex', model: 'test-model' });
  assert.equal(result.ok, true);
  const { state, steps } = s.store.get(s.job.id);
  assert.equal(state, 'queued');
  assert.equal(steps.jev.namedAgent, 'codex');
  assert.equal(steps.jev.namedModel, 'test-model');
  const { job } = await s.assessor.run(s.job.id);
  assert.equal(job.state, 'dispatched');
  assert.deepEqual(s.dispatched, ['codex/test-model']);
});

test('an agent-only override binds the held model', async (t) => {
  const s = await hold(t);
  const result = s.assessor.decide({ ...s.decision, agent: 'codex' });
  assert.equal(result.ok, true);
  assert.equal(result.job.steps.jev.namedModel, 'test-model');
});

test('the authorized lane stays first when local ranking favors idle Qwen', async (t) => {
  const s = await hold(t);
  assert.equal(s.assessor.decide({ ...s.decision, agent: 'codex' }).ok, true);
  s.qwen.enabled = true;

  const { job } = await s.assessor.run(s.job.id);
  assert.equal(job.steps.local.proposed.agent, 'codex');
  assert.deepEqual(job.steps.local.shortlist.map(({ agent, rank }) => [agent, rank]), [['codex', 2], ['qwen', 1]]);
  assert.equal(job.state, 'dispatched');
  assert.equal(job.steps.jev.via, 'orchestrator-override');
  assert.equal(s.assess.mock.callCount(), 1);
  assert.deepEqual(s.dispatched, ['codex/test-model']);
});

test('the authorized lane stays first when external evidence favors idle Qwen', async (t) => {
  const ranking = async () => ({ ok: true, count: 2, data: [{ id: 'qwen-model' }, { id: 'test-model' }] });
  const s = await hold(t, { ranking });
  assert.equal(s.assessor.decide({ ...s.decision, agent: 'codex' }).ok, true);
  s.qwen.enabled = true;
  s.qwen.health.score = 0;

  const { job } = await s.assessor.run(s.job.id);
  assert.deepEqual(job.steps.local.shortlist.map(({ agent, rank }) => [agent, rank]), [['codex', 1], ['qwen', 2]]);
  assert.equal(job.steps.local.proposed.agent, 'codex');
  assert.equal(job.state, 'dispatched');
  assert.equal(job.steps.jev.via, 'orchestrator-override');
  assert.equal(s.assess.mock.callCount(), 1);
  assert.deepEqual(s.dispatched, ['codex/test-model']);
});

test('a busy authorized lane stays queued until that lane frees up', async (t) => {
  const s = await hold(t);
  assert.equal(s.assessor.decide({ ...s.decision, agent: 'codex' }).ok, true);
  s.agent.capacity = { status: 'busy', activeRuns: 1 };
  s.qwen.enabled = true;

  const { job: queued } = await s.assessor.run(s.job.id);
  assert.equal(queued.state, 'qualified');
  assert.deepEqual(queued.requires, ['capacity']);
  assert.match(queued.summary, /authorized agent codex is busy/);
  assert.equal(queued.steps.local.proposed.agent, 'codex');
  assert.equal(queued.steps.local.shortlist[0].agent, 'codex');
  assert.equal(queued.steps.jev.via, 'orchestrator-override');
  assert.equal(s.assess.mock.callCount(), 1);
  assert.deepEqual(s.dispatched, []);
  assert.deepEqual((await s.assessor.tick()).triggered, []);

  s.agent.capacity = { status: 'idle', activeRuns: 0 };
  assert.deepEqual((await s.assessor.tick()).triggered, [{ id: s.job.id, reason: 'capacity freed' }]);
  const job = s.store.get(s.job.id);
  assert.equal(job.state, 'dispatched');
  assert.equal(job.steps.jev.via, 'orchestrator-override');
  assert.equal(s.assess.mock.callCount(), 1);
  assert.deepEqual(s.dispatched, ['codex/test-model']);
});

test('an excluded authorized lane is held without proposing an alternative', async (t) => {
  const s = await hold(t);
  assert.equal(s.assessor.decide({ ...s.decision, agent: 'codex' }).ok, true);
  s.qwen.enabled = true;
  s.fleet.policy.exclude = ['codex'];
  s.fleet.hash = 'fleet-changed';

  const { job } = await s.assessor.run(s.job.id);
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.deepEqual(job.requires, ['orchestrator-decision']);
  assert.match(job.summary, /authorized agent codex is no longer eligible: excluded by project policy/);
  assert.equal(job.steps.local.proposed, null);
  assert.equal(s.assess.mock.callCount(), 1);
  assert.deepEqual(s.dispatched, []);
});

test('a queued authorized lane that becomes unready is held even when no lane is eligible', async (t) => {
  const s = await hold(t);
  assert.equal(s.assessor.decide({ ...s.decision, agent: 'codex' }).ok, true);
  s.agent.capacity = { status: 'busy', activeRuns: 1 };
  assert.equal((await s.assessor.run(s.job.id)).job.state, 'qualified');

  s.agent.ready = false;
  await s.assessor.tick();
  const job = s.store.get(s.job.id);
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.deepEqual(job.requires, ['orchestrator-decision']);
  assert.match(job.summary, /authorized agent codex is no longer eligible: not ready/);
  assert.equal(job.steps.local.proposed, null);
  assert.equal(s.assess.mock.callCount(), 1);
  assert.deepEqual(s.dispatched, []);
});

test('an empty project fleet still blocks a job with a named override', async (t) => {
  const s = await hold(t);
  const { ok, job: authorized } = s.assessor.decide({ ...s.decision, agent: 'codex' });
  assert.equal(ok, true);
  s.fleet.lanes = [];

  const { job } = await s.assessor.run(s.job.id);
  const reason = 'no lane is assigned in this project (fleet.json lanes is empty)';
  assert.equal(job.state, 'blocked');
  assert.equal(job.steps.local.status, 'blocked');
  assert.deepEqual(job.steps.local.reasons, [reason]);
  assert.equal(job.steps.local.proposed, undefined);
  assert.ok(job.summary.includes(reason));
  assert.doesNotMatch(job.summary, /authorized agent/);
  assert.deepEqual(job.steps.jev, authorized.steps.jev);
  assert.equal(s.assess.mock.callCount(), 1);
  assert.deepEqual(s.dispatched, []);
});

test('removing a queued authorized lane holds the job through fleet reassessment', async (t) => {
  const s = await hold(t);
  assert.equal(s.assessor.decide({ ...s.decision, agent: 'codex' }).ok, true);
  s.agent.capacity = { status: 'busy', activeRuns: 1 };
  s.qwen.enabled = true;
  assert.equal((await s.assessor.run(s.job.id)).job.state, 'qualified');

  s.fleet.lanes = s.fleet.lanes.filter(({ agent }) => agent !== 'codex');
  s.fleet.hash = 'fleet-changed';
  assert.deepEqual((await s.assessor.tick()).triggered, [{ id: s.job.id, reason: 'fleet assignment changed' }]);
  const job = s.store.get(s.job.id);
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.deepEqual(job.requires, ['orchestrator-decision']);
  assert.match(job.summary, /authorized agent codex is no longer eligible: not assigned in this project/);
  assert.equal(job.steps.local.proposed, null);
  assert.equal(s.assess.mock.callCount(), 1);
  assert.deepEqual(s.dispatched, []);
});

function changeProposal(s) {
  const job = s.store.get(s.job.id);
  job.steps.local.proposed = { agent: 'omp', model: 'other-model' };
  return s.store.put(job);
}

test('a changed agent is refused without updating the hold or recording a decision', async (t) => {
  const s = await hold(t);
  const before = changeProposal(s);
  s.record.mock.resetCalls();
  assert.deepEqual(s.assessor.decide({ ...s.decision, agent: 'codex' }), {
    ok: false, error: 'proposal_changed', detail: 'held for omp/other-model, authorize named codex'
  });
  assert.deepEqual(s.store.get(s.job.id), before);
  assert.equal(s.record.mock.callCount(), 0);
});

test('a proposal change during authorization is also refused', async (t) => {
  const s = await hold(t);
  const put = s.store.put.bind(s.store);
  const concurrent = createAssessmentStore({ file: s.store.file });
  let before;
  t.mock.method(s.store, 'put', (...args) => {
    before = changeProposal({ ...s, store: concurrent });
    return put(...args);
  });
  assert.deepEqual(s.assessor.decide({ ...s.decision, agent: 'codex' }), {
    ok: false, error: 'proposal_changed', detail: 'held for omp/other-model, authorize named codex'
  });
  assert.deepEqual(s.store.get(s.job.id), before);
});

test('a changed model is refused even when the agent matches', async (t) => {
  const s = await hold(t);
  const before = s.store.get(s.job.id);
  assert.deepEqual(s.assessor.decide({ ...s.decision, agent: 'codex', model: 'other-model' }), {
    ok: false, error: 'proposal_changed', detail: 'held for codex/test-model, authorize named codex/other-model'
  });
  assert.deepEqual(s.store.get(s.job.id), before);
});

test('authorize requires an agent in the assessor API', async (t) => {
  const s = await hold(t);
  const before = s.store.get(s.job.id);
  assert.match(s.assessor.decide(s.decision).error, /agent is required/);
  assert.deepEqual(s.store.get(s.job.id), before);
});

test('Hermes CLI displays the proposal, requires --agent and forwards --agent and --model', async (t) => {
  const s = await hold(t);
  const before = s.store.get(s.job.id);
  const cli = ['src/cli.mjs', 'hermes'];
  const list = s.run([...cli, 'state']);
  assert.ifError(list.error);
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /proposed: codex\/test-model/);

  const state = s.run([...cli, 'state', s.job.id]);
  assert.ifError(state.error);
  assert.equal(state.status, 0, state.stderr);
  assert.deepEqual(JSON.parse(state.stdout), before);
  const decide = [...cli, 'decide', s.job.id, '--decision', 'authorize', '--note', 'Use Codex'];
  for (const args of [[], ['--agent'], ['--agent', '--model', 'test-model']]) {
    const missing = s.run([...decide, ...args]);
    assert.ifError(missing.error);
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /--agent/);
    assert.deepEqual(s.store.get(s.job.id), before);
  }
  const stale = s.run([...decide, '--agent', 'codex', '--model', 'other-model']);
  assert.equal(stale.status, 1, stale.stderr);
  assert.match(stale.stdout, /proposal_changed.*held for codex\/test-model/);
  const ok = s.run([...decide, '--agent', 'codex', '--model', 'test-model']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(s.store.get(s.job.id).steps.jev.namedAgent, 'codex');
});

test('MCP assessment_decide exposes the agent and model and rejects a missing agent', async (t) => {
  const s = await hold(t);
  const before = s.store.get(s.job.id);
  const call = (method, params) => {
    const response = s.run(['mcp/capabilities.mjs'], JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n');
    assert.ifError(response.error);
    assert.equal(response.status, 0, response.stderr);
    return JSON.parse(response.stdout).result;
  };
  const tool = call('tools/list').tools.find(({ name }) => name === 'assessment_decide');
  assert.equal(tool.inputSchema.properties.agent?.type, 'string');
  assert.equal(tool.inputSchema.properties.model?.type, 'string');
  const decide = (args) => call('tools/call', { name: 'assessment_decide', arguments: { ...s.decision, ...args } });
  const missing = decide({});
  assert.equal(missing.isError, true);
  assert.match(JSON.parse(missing.content[0].text).error, /agent is required/);
  assert.deepEqual(s.store.get(s.job.id), before);
  const stale = decide({ agent: 'codex', model: 'other-model' });
  assert.equal(stale.isError, true);
  assert.equal(JSON.parse(stale.content[0].text).error, 'proposal_changed');
  const ok = decide({ agent: 'codex', model: 'test-model' });
  assert.equal(JSON.parse(ok.content[0].text).ok, true);
  assert.equal(s.store.get(s.job.id).steps.jev.namedAgent, 'codex');
});
