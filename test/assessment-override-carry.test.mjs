import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

async function authorize(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-override-carry-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const writePolicy = t.mock.method(store, 'writePolicy');
  const agent = {
    id: 'codex', enabled: true, ready: true, dispatchable: true,
    currentModel: 'test-model', models: [{ id: 'test-model', available: true }]
  };
  const fleet = {
    ok: true, assignmentSource: 'local', hash: 'fleet', policy: { exclude: [] },
    lanes: ['codex', 'goose'].map((id) => ({ agent: id, lane: 'core', permissions: [] }))
  };
  const assess = t.mock.fn(async () => ({
    ok: true, outcome: 'escalate', via: 'jev', probability: 0.4
  }));
  const dispatched = [];
  const offline = async () => ({ ok: false, error: 'offline fixture' });
  const now = Date.now();
  const assessor = createTestAssessor({ readRoles: readPinnedRoles,
    store, cache: createEvidenceCache({ file: null }), now: () => now,
    config: { assessor: { advisoryRoutine: false } },
    readCaps: () => ({ generatedAt: new Date(now).toISOString(), agents: [agent] }),
    readFleet: () => fleet,
    readRegistrySnapshot: () => null, readEvents: () => [], readProviderCredits: () => ({}),
    record: () => ({}), inbox: () => {}, aa: offline, modelgrep: offline, ranking: offline,
    assess, dispatch: async ({ lane }) => {
      dispatched.push(`${lane.agent}/${lane.model}`);
      return { ok: true };
    }
  });
  const { job: submitted } = assessor.submit({
    id: 'override-carry', project: 'test', projectRoot: dir, objective: 'test override carry',
    deliverable: 'module', acceptance: ['tests pass'], files: ['src/test.mjs'], verify: 'npm test',
    taskType: 'core', routine: true, brief: path.join(dir, 'brief.md'),
    authorization: { by: 'claude', dispatch: true }
  });
  const { job: held } = await assessor.run(submitted.id);
  assert.equal(held.state, 'awaiting-orchestrator');
  assert.equal(assess.mock.callCount(), 1);
  const { agent: proposedAgent, model } = held.steps.local.proposed;
  const authorized = assessor.decide({
    assessmentId: held.id, decision: 'authorize', agent: proposedAgent, model, by: 'claude', note: 'Use the proposed worker'
  });
  assert.equal(authorized.job.state, 'queued');
  assert.equal(authorized.job.steps.jev.via, 'orchestrator-override');
  return { assessor, store, agent, fleet, assess, dispatched, writePolicy, authorized: authorized.job };
}

test('an override survives a capability key change for the same agent and model', async (t) => {
  const s = await authorize(t);
  s.agent.models.push({ id: 'other-model', available: true });

  const { job } = await s.assessor.run(s.authorized.id);
  assert.notEqual(job.steps.jev.key, s.authorized.steps.jev.key);
  assert.equal(job.run, s.authorized.run);
  assert.equal(job.state, 'dispatched');
  assert.deepEqual(s.dispatched, ['codex/test-model']);
  assert.equal(s.assess.mock.callCount(), 1);
  assert.equal(job.steps.jev.via, 'orchestrator-override');
  assert.equal(job.steps.jev.carriedFromKey, s.authorized.steps.jev.key);
  assert.equal(job.steps.jev.fleetHash, s.fleet.hash);
  assert.equal(s.authorized.steps.jev.fleetHash, s.fleet.hash);
  assert.equal(job.steps.jev.note, s.authorized.steps.jev.note);
  assert.equal(s.writePolicy.mock.callCount(), 0);
});

test('a fleet assignment change prompts a fresh JEV check for the same agent and model', async (t) => {
  const s = await authorize(t);
  s.fleet.hash = 'fleet-changed';

  const { job } = await s.assessor.run(s.authorized.id);
  assert.notEqual(job.steps.jev.key, s.authorized.steps.jev.key);
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.equal(job.steps.jev.via, 'jev');
  assert.equal(s.assess.mock.callCount(), 2);
  assert.deepEqual(s.assess.mock.calls[1].arguments[0].candidates, ['codex/test-model']);
  assert.deepEqual(s.dispatched, []);
});

test('a tick reassessment preserves the source key of an override', async (t) => {
  const s = await authorize(t);
  s.agent.capacity = { status: 'busy' };
  const { job: qualified } = await s.assessor.run(s.authorized.id);
  assert.equal(qualified.state, 'qualified');
  s.agent.capacity.status = 'idle';

  const report = await s.assessor.tick();
  assert.deepEqual(report.triggered, [{ id: s.authorized.id, reason: 'capacity freed' }]);
  const job = s.store.get(s.authorized.id);
  assert.equal(job.state, 'dispatched');
  assert.equal(job.steps.jev.via, 'orchestrator-override');
  assert.equal(job.steps.jev.carriedFromKey, s.authorized.steps.jev.key);
  assert.equal(job.steps.jev.fleetHash, s.fleet.hash);
  assert.equal(s.assess.mock.callCount(), 1);
});

test('a key change prompts a fresh JEV check for an override recorded without a fleet hash', async (t) => {
  const s = await authorize(t);
  const stored = s.store.get(s.authorized.id);
  delete stored.steps.jev.fleetHash;
  s.store.put(stored);
  s.agent.models.push({ id: 'other-model', available: true });

  const { job } = await s.assessor.run(s.authorized.id);
  assert.notEqual(job.steps.jev.key, s.authorized.steps.jev.key);
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.equal(job.steps.jev.via, 'jev');
  assert.equal(s.assess.mock.callCount(), 2);
  assert.deepEqual(s.dispatched, []);
});

for (const [name, changes, reason] of [
  ['the authorized agent becomes ineligible', { id: 'goose' }, 'not in the machine scan'],
  ['the authorized agent changes model',
    { currentModel: 'other-model', models: [{ id: 'other-model', available: true }] },
    'model changed from test-model to other-model']
]) {
  test(`a named override is held when ${name}`, async (t) => {
    const s = await authorize(t);
    Object.assign(s.agent, changes);

    const { job } = await s.assessor.run(s.authorized.id);
    assert.equal(job.state, 'awaiting-orchestrator');
    assert.deepEqual(job.steps.local.reasons, [`authorized agent codex is no longer eligible: ${reason}`]);
    assert.deepEqual(job.steps.jev, s.authorized.steps.jev);
    assert.equal(s.assess.mock.callCount(), 1);
    assert.deepEqual(s.dispatched, []);
  });
}
