import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore, startAssessmentSupervisor } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const deferred = () => Promise.withResolvers();
const flush = () => new Promise((resolve) => setImmediate(resolve));
const recordCount = (store) => fs.readFileSync(store.file, 'utf8').trimEnd().split('\n').length;

function setup(t, { ceiling = null, files = null, advisoryRoutine } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-supervisor-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const agents = ['codex', 'pi', 'codebuddy'].map((id) => ({
    id, enabled: true, ready: true, dispatchable: true, currentModel: 'test-model',
    tasks: ['core'], models: [{ id: 'test-model', available: true }], capacity: { status: 'idle' }
  }));
  const dispatched = [];
  const assessor = createTestAssessor({ readRoles: readPinnedRoles,
    store, cache: createEvidenceCache({ file: null }),
    config: { assessor: { advisoryRoutine } },
    readCaps: () => ({ generatedAt: new Date().toISOString(), agents }),
    readFleet: () => ({ ok: true, assignmentSource: 'local', hash: 'fleet',
      policy: { exclude: [], maxConcurrentCeiling: ceiling },
      lanes: agents.map((a) => ({ agent: a.id, lane: 'core', model: a.currentModel, permissions: [] })) }),
    readEvents: () => [], readRegistryVersion: () => null, readRegistrySnapshot: () => null,
    readRunStatus: async () => null,
    record: () => ({}), inbox: () => {},
    aa: async () => ({ ok: false, error: 'test' }),
    modelgrep: async () => ({ ok: false, error: 'test' }),
    ranking: async () => ({ ok: false, error: 'test' }),
    assess: async () => ({ ok: true, outcome: 'accept' }),
    dispatch: async ({ job, lane }) => { dispatched.push({ id: job.id, agent: lane.agent }); return { ok: true }; }
  });
  const submit = (id) => assessor.submit({
    id, project: 'test', projectRoot: dir, objective: id, deliverable: 'module',
    acceptance: ['tests pass'], files: files ?? [`src/${id}.mjs`], verify: 'npm test',
    taskType: 'core', brief: path.join(dir, 'brief.md'), authorization: { by: 'claude', dispatch: true }
  }).job;
  return { store, assessor, agents, dispatched, submit };
}

test('one tick drains three queued jobs at capacity three, without duplicate dispatches', async (t) => {
  const s = setup(t);
  const jobs = ['one', 'two', 'three'].map(s.submit);
  const report = await s.assessor.tick();
  assert.equal(report.ran.length, 3);
  assert.deepEqual(new Set(s.dispatched.map((d) => d.id)), new Set(jobs.map((j) => j.id)));
  assert.equal(new Set(s.dispatched.map((d) => d.agent)).size, 3);
  assert.ok(jobs.every((j) => s.store.get(j.id).steps.local.maxConcurrent === 3));
  assert.deepEqual((await s.assessor.tick()).ran, []);
});

test('a supervisor cycle drains queued jobs with a fake runJob', async (t) => {
  const s = setup(t);
  const jobs = ['one', 'two', 'three'].map(s.submit);
  const started = [];
  s.assessor.run = async (id) => {
    const job = s.store.claim(id, 'fake');
    assert.ok(job, 'the job must be claimable');
    started.push(id);
    s.store.put({ ...job, state: 'dispatched', lease: null, steps: { local: { maxConcurrent: 3 } } });
    return { ok: true, job: s.store.get(id) };
  };
  const supervisor = startAssessmentSupervisor({ assessor: s.assessor, intervalMs: 60_000 });
  t.after(() => supervisor.stop());
  await supervisor.kick();
  assert.deepEqual(started, jobs.map((j) => j.id));
  await supervisor.kick();
  assert.equal(started.length, 3);
});

test('draining respects a project capacity ceiling', async (t) => {
  const s = setup(t, { ceiling: 1 });
  ['one', 'two', 'three'].forEach(s.submit);
  await s.assessor.tick();
  assert.equal(s.dispatched.length, 1);
  assert.equal(s.store.list().filter((j) => j.state === 'qualified' && j.requires.includes('capacity')).length, 2);
});

test('capacity reassessment waits for a shortlisted lane to become idle', async (t) => {
  const s = setup(t);
  for (const agent of s.agents) agent.capacity.status = 'busy';
  const job = s.submit('waiting');
  await s.assessor.tick();
  const qualified = s.store.get(job.id);
  assert.equal(qualified.state, 'qualified');
  assert.deepEqual(qualified.requires, ['capacity']);
  assert.equal(qualified.steps.local.activeCount, 0);
  assert.ok(qualified.steps.local.shortlist.every((lane) => lane.busy));
  const before = recordCount(s.store);
  const reports = [];
  const supervisor = startAssessmentSupervisor({
    assessor: s.assessor, intervalMs: 60_000, onReport: (report) => reports.push(report)
  });
  t.after(() => supervisor.stop());

  for (let i = 0; i < 3; i += 1) await supervisor.kick();
  assert.equal(recordCount(s.store), before);
  assert.deepEqual(reports, []);

  s.agents[0].capacity.status = 'idle';
  await supervisor.kick();
  assert.deepEqual(reports.flatMap((report) => report.triggered), [{ id: job.id, reason: 'capacity freed' }]);
  assert.equal(s.store.get(job.id).run, qualified.run + 1);
  assert.deepEqual(s.dispatched, [{ id: job.id, agent: s.agents[0].id }]);
});

test('capacity reassessment skips a qualified job when the capability snapshot is unavailable', async (t) => {
  const s = setup(t);
  for (const agent of s.agents) agent.capacity.status = 'busy';
  const job = s.submit('waiting');
  await s.assessor.tick();
  const qualified = s.store.get(job.id);
  assert.equal(qualified.state, 'qualified');
  assert.deepEqual(qualified.requires, ['capacity']);
  const before = recordCount(s.store);

  s.assessor.deps.readCaps = () => null;
  const ticks = [];
  for (let i = 0; i < 3; i += 1) ticks.push(await s.assessor.tick());
  assert.equal(recordCount(s.store), before);
  assert.deepEqual(ticks.flatMap(({ triggered }) => triggered), []);
  assert.deepEqual(s.store.get(job.id), qualified);
});

test('capacity reassessment waits for conflicting work to end even with idle lanes', async (t) => {
  const s = setup(t, { files: ['src/shared.mjs'] });
  const holder = s.submit('holder');
  const waiter = s.submit('waiter');
  await s.assessor.tick();

  const qualified = s.store.get(waiter.id);
  assert.equal(qualified.state, 'qualified');
  assert.deepEqual(qualified.requires, ['capacity']);
  assert.ok(qualified.steps.local.activeCount < qualified.steps.local.maxConcurrent);
  assert.ok(qualified.steps.local.shortlist.some((lane) => !lane.busy));
  assert.match(qualified.steps.local.queued.join(), /conflict with holder/);
  const before = recordCount(s.store);
  for (let i = 0; i < 3; i += 1) await s.assessor.tick();
  assert.equal(recordCount(s.store), before);

  assert.equal(s.assessor.decide({ assessmentId: holder.id, decision: 'accept', by: 'claude' }).ok, true);
  assert.deepEqual((await s.assessor.tick()).triggered, [{ id: waiter.id, reason: 'capacity freed' }]);
  assert.deepEqual((await s.assessor.tick()).triggered, []);
  assert.equal(s.store.get(waiter.id).run, qualified.run + 1);
  assert.deepEqual(s.dispatched.map(({ id }) => id), [holder.id, waiter.id]);
});

test('tick skips live leases and resumes expired leases once', async (t) => {
  const s = setup(t);
  const leased = s.submit('leased');
  s.store.claim(leased.id, 'another-runner', { now: Date.now(), leaseMs: 60_000 });
  const expired = s.submit('expired');
  s.store.claim(expired.id, 'dead-runner', { now: Date.now() - 120_000, leaseMs: 1000 });
  s.submit('queued');
  const report = await s.assessor.tick();
  assert.deepEqual(new Set(report.ran.map((j) => j.id)), new Set([expired.id, s.store.list().find((j) => j.taskId === 'queued').id]));
  assert.equal(s.store.get(leased.id).lease.owner, 'another-runner');
  assert.equal(s.store.get(expired.id).resumed, true);
  assert.equal(s.dispatched.length, 2);
});

test('explicit maxRuns still bounds a manual tick', async (t) => {
  const s = setup(t);
  ['one', 'two', 'three'].forEach(s.submit);
  assert.equal((await s.assessor.tick({ maxRuns: 1 })).ran.length, 1);
  assert.equal(s.dispatched.length, 1);
});

test('draining rechecks leases acquired after the runnable snapshot, even by the same owner', async (t) => {
  const s = setup(t);
  const first = s.submit('first');
  const leased = s.submit('leased-later');
  const started = [];
  s.assessor.run = async (id) => {
    started.push(id);
    if (id === first.id) s.store.claim(leased.id, s.assessor.deps.owner);
    const job = s.store.get(id);
    s.store.put({ ...job, state: 'dispatched', lease: null });
    return { ok: true, job: s.store.get(id) };
  };
  await s.assessor.tick();
  assert.deepEqual(started, [first.id]);
  assert.equal(s.store.get(leased.id).state, 'running');
});

test('timer requests during a running tick coalesce into one follow-up without overlap', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const gate = deferred();
  let calls = 0;
  let active = 0;
  let peak = 0;
  const supervisor = startAssessmentSupervisor({ intervalMs: 1000, assessor: { async tick() {
    calls += 1;
    peak = Math.max(peak, ++active);
    if (calls === 1) await gate.promise;
    active -= 1;
    return { triggered: [], ran: [] };
  } } });
  t.after(() => supervisor.stop());
  t.mock.timers.tick(3000);
  assert.equal(calls, 1);
  gate.resolve();
  await flush();
  assert.equal(calls, 2);
  assert.equal(peak, 1);
});

test('multiple kicks while running produce exactly one follow-up tick', async (t) => {
  const gate = deferred();
  let calls = 0;
  let active = 0;
  const supervisor = startAssessmentSupervisor({ intervalMs: 60_000, assessor: { async tick() {
    assert.equal(active++, 0, 'ticks must never overlap');
    calls += 1;
    if (calls === 1) await gate.promise;
    active -= 1;
    return { triggered: [], ran: [] };
  } } });
  t.after(() => supervisor.stop());
  const first = supervisor.kick();
  supervisor.kick();
  supervisor.kick();
  assert.equal(calls, 1);
  gate.resolve();
  await first;
  await flush();
  assert.equal(calls, 2);
});

test('stop discards pending kicks and prevents future ticks', async (t) => {
  const gate = deferred();
  let calls = 0;
  const supervisor = startAssessmentSupervisor({ assessor: { async tick() {
    calls += 1;
    await gate.promise;
    return { triggered: [], ran: [] };
  } } });
  t.after(() => supervisor.stop());
  const first = supervisor.kick();
  supervisor.kick();
  supervisor.stop();
  gate.resolve();
  await first;
  await supervisor.kick();
  assert.equal(calls, 1);
});

// Authorize a JEV escalation, then hold the job qualified until capacity changes.
async function qualifiedOverride(t) {
  const s = setup(t, { advisoryRoutine: false });
  const jev = { calls: 0 };
  s.assessor.deps.jev = async () => {
    jev.calls += 1;
    return { ok: true, outcome: 'escalate', probability: 0.4 };
  };
  const job = s.submit('overruled');
  await s.assessor.tick();
  assert.equal(s.store.get(job.id).state, 'awaiting-orchestrator');
  assert.equal(jev.calls, 1);
  const named = s.store.get(job.id).steps.local.proposed;
  assert.equal(s.assessor.decide({
    assessmentId: job.id, decision: 'authorize', agent: named.agent, model: named.model, by: 'claude', note: 'availability only'
  }).ok, true);
  for (const agent of s.agents) agent.capacity.status = 'busy';
  await s.assessor.tick();
  const qualified = s.store.get(job.id);
  assert.equal(qualified.state, 'qualified');
  assert.equal(qualified.steps.jev.via, 'orchestrator-override');
  assert.equal(jev.calls, 1);
  return { s, job, jev, named, qualified };
}

test('an orchestrator override survives a capacity reassessment of the same proposal', async (t) => {
  const { s, job, jev, named, qualified } = await qualifiedOverride(t);
  for (const agent of s.agents) agent.capacity.status = agent.id === named.agent ? 'idle' : 'busy';
  const report = await s.assessor.tick();
  const next = s.store.get(job.id);
  assert.deepEqual(report.triggered, [{ id: job.id, reason: 'capacity freed' }]);
  assert.equal(next.state, 'dispatched');
  assert.equal(next.steps.dispatch.agent, named.agent);
  assert.equal(next.steps.jev.via, 'orchestrator-override');
  assert.equal(next.steps.jev.carriedFromRun, qualified.run);
  assert.equal(next.steps.jev.overriddenBy, 'claude');
  assert.equal(next.steps.jev.note, 'availability only');
  assert.equal(jev.calls, 1);
});

test('an orchestrator override waits for the authorized agent when a different lane frees first', async (t) => {
  const { s, job, jev, named, qualified } = await qualifiedOverride(t);
  const other = s.agents.find((agent) => agent.id !== named.agent);
  other.capacity.status = 'idle';

  assert.deepEqual((await s.assessor.tick()).triggered, []);
  const waiting = s.store.get(job.id);
  assert.equal(waiting.state, 'qualified');
  assert.deepEqual(waiting.requires, ['capacity']);
  assert.equal(waiting.steps.local.proposed.agent, named.agent);
  assert.deepEqual(waiting.steps.jev, qualified.steps.jev);
  assert.equal(jev.calls, 1);
  assert.deepEqual(s.dispatched, []);

  s.agents.find((agent) => agent.id === named.agent).capacity.status = 'idle';
  assert.deepEqual((await s.assessor.tick()).triggered, [{ id: job.id, reason: 'capacity freed' }]);
  const next = s.store.get(job.id);
  assert.equal(next.state, 'dispatched');
  assert.deepEqual(s.dispatched, [{ id: job.id, agent: named.agent }]);
  assert.equal(next.steps.jev.via, 'orchestrator-override');
  assert.equal(next.steps.jev.carriedFromRun, qualified.run);
  assert.equal(jev.calls, 1);
});

test('an orchestrator override is not carried when the fleet assignment changed', async (t) => {
  const { s, job, jev, named } = await qualifiedOverride(t);
  const readFleet = s.assessor.deps.readFleet;
  s.assessor.deps.readFleet = () => ({ ...readFleet(), hash: 'fleet-changed' });
  for (const agent of s.agents) agent.capacity.status = agent.id === named.agent ? 'idle' : 'busy';
  const report = await s.assessor.tick();
  const next = s.store.get(job.id);
  assert.deepEqual(report.triggered, [{ id: job.id, reason: 'fleet assignment changed' }]);
  assert.equal(jev.calls, 2);
  assert.equal(next.state, 'awaiting-orchestrator');
  assert.notEqual(next.steps.jev.via, 'orchestrator-override');
  assert.equal(next.steps.jev.carriedFromRun, undefined);
});

test('authorize records the agent and model the override names', async (t) => {
  const { s, job } = await qualifiedOverride(t);
  const current = s.store.get(job.id);
  assert.equal(current.steps.jev.namedAgent, current.steps.local.proposed.agent);
  assert.equal(current.steps.jev.namedModel, current.steps.local.proposed.model);
});

test('an override survives two availability reassessments in a row', async (t) => {
  const { s, job, jev, named } = await qualifiedOverride(t);
  for (let i = 0; i < 2; i += 1) {
    const before = s.store.get(job.id);
    s.store.put({ ...before, reportedAt: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString() });
    const report = await s.assessor.tick();
    const next = s.store.get(job.id);
    assert.deepEqual(report.triggered, [{ id: job.id, reason: 'assessment expired' }]);
    assert.equal(next.state, 'qualified');
    assert.equal(next.steps.jev.via, 'orchestrator-override');
    assert.equal(next.steps.jev.carriedFromRun, before.run);
    assert.equal(next.steps.jev.overriddenBy, 'claude');
    assert.equal(next.steps.jev.note, 'availability only');
    assert.equal(jev.calls, 1);
  }
  const beforeDispatch = s.store.get(job.id);
  for (const agent of s.agents) agent.capacity.status = agent.id === named.agent ? 'idle' : 'busy';
  const report = await s.assessor.tick();
  const next = s.store.get(job.id);
  assert.deepEqual(report.triggered, [{ id: job.id, reason: 'capacity freed' }]);
  assert.equal(next.state, 'dispatched');
  assert.equal(next.steps.dispatch.agent, named.agent);
  assert.equal(next.steps.jev.via, 'orchestrator-override');
  assert.equal(next.steps.jev.carriedFromRun, beforeDispatch.run);
  assert.equal(next.steps.jev.overriddenBy, 'claude');
  assert.equal(next.steps.jev.note, 'availability only');
  assert.equal(jev.calls, 1);
});

test('an override recorded before namedAgent existed is still carried', async (t) => {
  const { s, job, jev, named } = await qualifiedOverride(t);
  const stored = s.store.get(job.id);
  const jevStep = { ...stored.steps.jev };
  delete jevStep.namedAgent;
  delete jevStep.namedModel;
  s.store.put({ ...stored, steps: { ...stored.steps, jev: jevStep } });
  for (const agent of s.agents) agent.capacity.status = agent.id === named.agent ? 'idle' : 'busy';
  await s.assessor.tick();
  const next = s.store.get(job.id);
  assert.equal(next.state, 'dispatched');
  assert.equal(next.steps.dispatch.agent, named.agent);
  assert.equal(next.steps.jev.via, 'orchestrator-override');
  assert.equal(jev.calls, 1);
});

test('project capacity ignores per-task recovery exclusions', async (t) => {
  const s = setup(t);
  const holder = s.submit('holder');
  await s.assessor.tick();
  assert.equal(s.dispatched.length, 1);
  const laneA = s.dispatched[0].agent;
  const laneB = s.agents.map((agent) => agent.id).find((id) => id !== laneA);
  const fix = s.assessor.submit({
    id: 'fix', project: 'test', projectRoot: holder.task.projectRoot, objective: 'fix', deliverable: 'module',
    acceptance: ['tests pass'], files: ['src/fix.mjs'], verify: 'npm test', taskType: 'core',
    brief: holder.task.brief, authorization: { by: 'claude', dispatch: true },
    recovery: {
      authorizedBy: 'claude', failedAttempt: holder.id,
      excludeAgents: s.agents.map((agent) => agent.id).filter((id) => id !== laneB)
    }
  }).job;
  await s.assessor.tick();
  const dispatched = s.store.get(fix.id);
  assert.equal(dispatched.state, 'dispatched');
  assert.equal(dispatched.steps.dispatch.agent, laneB);
  assert.equal(dispatched.steps.local.maxConcurrent, 3);
  assert.equal(dispatched.steps.local.activeCount, 1);
  assert.doesNotMatch(dispatched.summary, /effective maxConcurrent \(1\/1\)/);
});

test('a pending request survives a failed tick', async (t) => {
  const gate = deferred();
  let calls = 0;
  const supervisor = startAssessmentSupervisor({ assessor: { async tick() {
    if (++calls === 1) { await gate.promise; throw new Error('temporary failure'); }
    return { triggered: [], ran: [] };
  } } });
  t.after(() => supervisor.stop());
  const first = supervisor.kick();
  supervisor.kick();
  gate.resolve();
  await first;
  await flush();
  assert.equal(calls, 2);
});
