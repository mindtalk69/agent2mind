import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore, gatherEvidence, interpretTask, localEligibility, readProjectFleet, taskRevision, normalizeTaskPackage } from '../src/assessment.mjs';
import { createEvidenceCache, aaCatalog, matchIdentity, requestedIdentity, modelgrepLookup, sameModelId } from '../src/model-evidence.mjs';
import { deriveCoordination } from '../src/coordination.mjs';
import { createPlanStore, draftPlan, validatePlan, applyValidation, authorizePlan, amendPlan } from '../src/plan.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

// All tests here are MOCKED: no network, no JEV key, no dispatcher.

const NOW = Date.parse('2026-11-11T15:00:00.000Z');

function fixture({ lanes = null, policy = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-asm-'));
  const root = path.join(dir, 'proj');
  fs.mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const fleet = {
    project: 'proj', policy: { exclude: ['claude'], maxConcurrentCeiling: null, ...policy },
    lanes: lanes || [
      { agent: 'codex', lane: 'core', model: 'gpt-5.6-sol', flags: '-c model_reasoning_effort=high' },
      { agent: 'pi', lane: 'tests', model: 'zlm-5.3-flash' }
    ]
  };
  fs.writeFileSync(path.join(root, 'docs', 'agents', 'fleet.json'), JSON.stringify(fleet));
  fs.writeFileSync(path.join(root, 'brief.md'), '# brief\n');
  return { dir, root, fleet, fleetFile: path.join(root, 'docs', 'agents', 'fleet.json') };
}

const agent = (id, model, extra = {}) => ({
  id, lane: 'x', enabled: true, ready: true, dispatchable: true, currentModel: model, flagVerified: true,
  tasks: ['core'], health: { score: 0.9, dispatches: 5 }, capacity: { status: 'idle', tokenHeadroom: 0.8 },
  models: [{ id: model, available: true, context: 200000 }], ...extra
});
const caps = (agents = null) => ({
  generatedAt: new Date(NOW - 30e3).toISOString(),
  policy: { rules: { core: ['codex', 'pi', 'muse'] } },
  agents: agents || [agent('codex', 'gpt-5.6-sol'), agent('pi', 'zlm-5.3-flash'), agent('muse', 'muse-wonder')]
});

const AA_ENTRIES = [
  { id: 'a1', slug: 'gpt-5-6-sol-high', name: 'GPT-5.6 Sol (High)', model_creator: { name: 'OpenAI' }, evaluations: { artificial_analysis_coding_index: 61.2 }, pricing: { price_1m_input_tokens: 2, price_1m_output_tokens: 8 } },
  { id: 'a2', slug: 'gpt-5-6-sol-low', name: 'GPT-5.6 Sol (Low)', evaluations: {} },
  { id: 'a3', slug: 'zlm-5-3-flash', name: 'ZLM 5.3 Flash (Medium)', evaluations: { artificial_analysis_coding_index: 40 } }
];
function fakeAaClient({ entries = AA_ENTRIES } = {}) {
  const calls = { n: 0, help: 0 };
  return {
    calls,
    async listTools() { return [{ name: 'artificial_analysis_help' }, { name: 'aa_language_models_free' }]; },
    async call(name) {
      if (name === 'artificial_analysis_help') { calls.help += 1; return '# help'; }
      calls.n += 1;
      return JSON.stringify({ tier: 'free', intelligence_index_version: 5, pagination: { has_more: false }, data: entries });
    }
  };
}
const mgOk = async (model, { now }) => ({ ok: true, fetchedAt: new Date(now).toISOString(), model: { id: `openai/${model}`, name: model, context_length: 400000, pricing: { prompt: 2 } } });
const mgDown = async () => ({ ok: false, error: 'modelgrep_unreachable' });
const jevAccept = async () => ({ ok: true, verdict: 'accept', probability: 0.82, confidence: 0.8 });

// Shape jevEvidence reads. One registered worker per lane, for project proj.
function registrySnapshot(lanes, version = 'abcabcabcabc') {
  return {
    version,
    models: {},
    workers: lanes.map((lane) => ({
      project: 'proj', worker: lane.agent, key: `proj/${lane.agent}`, lane: lane.lane,
      configured: { model: lane.model, reasoning: null, catalogFacts: 'all' },
      observed: { model: lane.model }, modelMatch: 'same',
      readiness: { modelAvailable: true, ready: true, dispatchable: true, caveats: [] },
      outcomes: { dispatches: null, score: null, scope: 'agent' }
    }))
  };
}

function setup(opts = {}) {
  const f = fixture(opts);
  const events = [];
  const store = createAssessmentStore({ file: path.join(f.dir, 'assessments.jsonl') });
  const planStore = opts.planStore || createPlanStore({ file: path.join(f.dir, 'plans.jsonl') });
  const cache = createEvidenceCache({ file: path.join(f.dir, 'cache.json') });
  const aaClient = fakeAaClient();
  const dispatched = [];
  const jevCalls = [];
  const assessor = createTestAssessor({
    store, planStore, cache, now: () => NOW,
    record: (e) => { const event = { ...e, id: `${events.length}`, at: new Date(NOW).toISOString() }; events.push(event); return { ok: true, event }; },
    readCaps: () => caps(),
    readRoles: opts.readRoles,
    readProviderCredits: opts.readProviderCredits,
    readRegistryVersion: opts.readRegistryVersion || (() => null),
    readRegistrySnapshot: opts.readRegistrySnapshot || (() => registrySnapshot(f.fleet.lanes)),
    readFleet: (root) => readProjectFleet(root),
    config: opts.config,
    readEvents: () => [],
    aa: opts.aa || (({ cache: c, now: n }) => aaCatalog({ client: aaClient, cache: c, now: n })),
    modelgrep: opts.modelgrep || mgOk,
    jev: async (args) => { jevCalls.push(args); return (opts.jev || jevAccept)(args); },
    dispatch: async ({ lane }) => { dispatched.push(lane.agent); return { ok: true, branch: `agent/${lane.agent}/t1` }; },
    inbox: opts.inbox || (() => {}),
    routingLog: opts.routingLog || (() => {}),
    crashAfter: opts.crashAfter || null,
    owner: 'runner-1'
  });
  const pkg = (extra = {}) => ({
    id: 't1', project: 'proj', projectRoot: f.root, objective: 'Add parser', deliverable: 'parser module with tests',
    acceptance: ['npm test green'], files: ['src/parser.mjs', 'test/parser.test.mjs'], verify: 'npm test',
    taskType: 'core', brief: path.join(f.root, 'brief.md'), routine: true,
    authorization: { by: 'claude', dispatch: true }, ...extra
  });
  const secondRunner = (overrides = {}) => createTestAssessor({
    store, cache, now: () => NOW + 10 * 60e3, owner: 'runner-2',
    record: (e) => { const event = { ...e, id: `r2-${events.length}`, at: new Date(NOW + 600e3).toISOString() }; events.push(event); return { ok: true, event }; },
    readCaps: () => ({ ...caps(), generatedAt: new Date(NOW + 9 * 60e3).toISOString() }),
    readRegistrySnapshot: () => registrySnapshot(f.fleet.lanes),
    readFleet: readProjectFleet, readEvents: () => [],
    aa: ({ cache: c, now: n }) => aaCatalog({ client: aaClient, cache: c, now: n }), modelgrep: mgOk,
    jev: jevAccept, dispatch: async ({ lane }) => { dispatched.push(lane.agent); return { ok: true }; }, inbox: () => {},
    ...overrides
  });
  return { f, events, store, planStore, cache, aaClient, dispatched, jevCalls, assessor, pkg, secondRunner, types: () => events.map((e) => e.type) };
}

test('end-to-end (mocked): one handoff → ack, shortlist, evidence, JEV, dispatch acknowledged, report', async () => {
  const s = setup();
  const sub = s.assessor.submit(s.pkg());
  assert.equal(sub.ok, true);
  const r = await s.assessor.run(sub.job.id);
  assert.equal(r.job.state, 'dispatched');
  assert.deepEqual(s.dispatched, ['codex']);
  const types = s.types();
  for (const want of ['objective.submitted', 'hermes.acknowledged', 'assessment.local.checked', 'evidence.requested', 'evidence.received', 'assignment.verified', 'assignment.authorized', 'dispatch.requested', 'dispatch.acknowledged', 'supervision.report']) {
    assert.ok(types.includes(want), `missing ${want}`);
  }
  assert.ok(types.indexOf('dispatch.acknowledged') > types.indexOf('assignment.authorized'));
  const local = r.job.steps.local;
  assert.equal(local.assignmentSource, 'local');
  assert.ok(local.excluded.some((x) => x.agent === 'muse' && x.reason === 'not assigned in this project'), 'unassigned muse must not be promoted');
  const aa = r.job.steps.evidence.records.find((e) => e.source === 'artificial-analysis' && e.requested.agent === 'codex');
  assert.equal(aa.status, 'matched');
  assert.equal(aa.matched.slug, 'gpt-5-6-sol-high');
  assert.ok(aa.sourceUrl && aa.fetchedAt);
  assert.match(r.job.summary, /Selected codex\/gpt-5\.6-sol \(high\)/);
  assert.match(r.job.summary, /JEV accept/);
  assert.match(r.job.summary, /acknowledged/);
  assert.equal(s.aaClient.calls.help, 1, 'help is read before data');
  const derived = deriveCoordination(s.events, { now: NOW });
  assert.equal(derived.assessments[0].assessmentId, r.job.id);
  assert.equal(derived.assessments[0].dispatch.status, 'acknowledged');
  assert.deepEqual(derived.assessments[0].pending, []);
});

test('fresh cache: a second assessment reuses evidence without another AA call', async () => {
  const s = setup();
  await s.assessor.run(s.assessor.submit(s.pkg({ authorization: { by: 'claude', dispatch: false } })).job.id);
  const before = s.aaClient.calls.n;
  const r = await s.assessor.run(s.assessor.submit(s.pkg({ id: 't2', files: ['src/other.mjs'], authorization: { by: 'claude', dispatch: false } })).job.id);
  assert.equal(s.aaClient.calls.n, before, 'no new AA data call');
  const aa = r.job.steps.evidence.records.find((e) => e.source === 'artificial-analysis');
  assert.equal(aa.cached, true);
  assert.equal(r.job.state, 'qualified');
  assert.equal(s.jevCalls.length, 1, 'routine + accepted → policy reuse');
  assert.equal(r.job.steps.jev.via, 'policy');
});

test('high-impact work never reuses a routine policy', async () => {
  const s = setup();
  await s.assessor.run(s.assessor.submit(s.pkg({ authorization: { by: 'claude', dispatch: false } })).job.id);
  await s.assessor.run(s.assessor.submit(s.pkg({ id: 't3', impact: 'high', authorization: { by: 'claude', dispatch: false } })).job.id);
  assert.equal(s.jevCalls.length, 2);
});

test('missing AA credentials: recorded as unavailable, no invented score, JEV told', async () => {
  const s = setup({ aa: async () => aaCatalog({ key: null, cache: createEvidenceCache({ file: null }) }) });
  const r = await s.assessor.run(s.assessor.submit(s.pkg()).job.id);
  const aa = r.job.steps.evidence.records.find((e) => e.source === 'artificial-analysis');
  assert.equal(aa.status, 'unavailable');
  assert.equal(aa.reason, 'no_credentials');
  assert.deepEqual(aa.metrics, []);
  assert.ok(r.job.steps.interpretation.uncertainties.some((u) => /artificial-analysis unavailable/.test(u)));
  assert.match(s.jevCalls[0].task, /artificial-analysis=unavailable/);
});

test('modelgrep unavailable: limitation recorded, assessment still uses AA', async () => {
  const s = setup({ modelgrep: mgDown });
  const r = await s.assessor.run(s.assessor.submit(s.pkg()).job.id);
  const mg = r.job.steps.evidence.records.find((e) => e.source === 'modelgrep');
  assert.equal(mg.status, 'unavailable');
  assert.ok(s.types().includes('evidence.received'));
  assert.equal(r.job.state, 'dispatched');
});

test('model-name mismatch: similar AA configurations are candidates, never a match', () => {
  const m = matchIdentity(requestedIdentity({ model: 'gpt-5.6-sol', reasoning: 'medium' }), AA_ENTRIES);
  assert.equal(m.status, 'unmatched');
  assert.ok(m.candidates.includes('gpt-5-6-sol-high'));
  assert.equal(matchIdentity(requestedIdentity({ model: 'gpt-5.6' }), AA_ENTRIES).status, 'unmatched', 'gpt-5.6 is not gpt-5.6-sol');
  assert.equal(matchIdentity(requestedIdentity({ model: 'zlm-5.3-flash' }), AA_ENTRIES).status, 'config-unverified');
  assert.equal(sameModelId('openai/gpt-5.6-sol', 'gpt-5.6-sol'), true);
  assert.equal(sameModelId('openai/gpt-5.6-sol-mini', 'gpt-5.6-sol'), false);
});

test('modelgrep never takes the first search row for a different name', async () => {
  const fetchImpl = async (url) => (String(url).includes('?q=')
    ? { ok: true, status: 200, json: async () => ({ data: [{ id: 'openai/gpt-5.6-sol-mini' }] }) }
    : { ok: false, status: 404, json: async () => ({}) });
  const r = await modelgrepLookup('gpt-5.6-sol', { fetchImpl });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'unmatched');
  assert.deepEqual(r.candidates, ['openai/gpt-5.6-sol-mini']);
});

test('a failed AA lookup backs off instead of refetching every assessment', async () => {
  const cache = createEvidenceCache({ file: null });
  let calls = 0;
  const client = { async listTools() { calls += 1; throw Object.assign(new Error('boom'), { code: 'http_503' }); } };
  assert.equal((await aaCatalog({ client, cache, now: NOW })).error, 'http_503');
  assert.equal((await aaCatalog({ client, cache, now: NOW + 60e3 })).error, 'backoff');
  assert.equal(calls, 1);
});

test('JEV unavailable: assignment is unverified and held, never dispatched', async () => {
  const s = setup({ jev: async () => ({ ok: false, error: 'no_api_key' }), config: { assessor: { advisoryRoutine: false } } });
  const r = await s.assessor.run(s.assessor.submit(s.pkg()).job.id);
  assert.equal(r.job.state, 'awaiting-orchestrator');
  assert.deepEqual(s.dispatched, []);
  assert.ok(!s.types().includes('assignment.authorized'));
  assert.ok(s.types().includes('assessment.blocked'));
  assert.match(r.job.summary, /unverified and held/);
});

test('JEV escalate is not acceptance and does not create a reusable policy', async () => {
  const s = setup({ jev: async () => ({ ok: true, verdict: 'escalate', probability: 0.4 }), config: { assessor: { advisoryRoutine: false } } });
  const r = await s.assessor.run(s.assessor.submit(s.pkg()).job.id);
  assert.equal(r.job.state, 'awaiting-orchestrator');
  assert.deepEqual(s.store.readPolicies().policies, {});
});

test('no eligible project lane: blocked with a reason; no external call, no JEV', async () => {
  const s = setup({ lanes: [] });
  const r = await s.assessor.run(s.assessor.submit(s.pkg()).job.id);
  assert.equal(r.job.state, 'blocked');
  assert.match(r.job.summary, /no lane is assigned/);
  assert.ok(!s.types().includes('evidence.requested'));
  assert.equal(s.jevCalls.length, 0);
});

test('duplicate submission of the same revision is not queued twice', () => {
  const s = setup();
  const a = s.assessor.submit(s.pkg());
  const b = s.assessor.submit(s.pkg());
  assert.equal(b.duplicate, true);
  assert.equal(a.job.id, b.job.id);
  assert.equal(s.store.list().filter((j) => j.taskId === 't1').length, 1);
  const changed = s.assessor.submit(s.pkg({ acceptance: ['npm test green', 'node --check'] }));
  assert.equal(changed.duplicate, false);
  assert.notEqual(changed.job.revision, a.job.revision);
  assert.equal(s.store.get(a.job.id).state, 'superseded');
});

test('unauthorized package is refused; incomplete package gets a clarification proposal', async () => {
  const s = setup();
  assert.equal(s.assessor.submit({ ...s.pkg(), authorization: {} }).error, 'not_authorized');
  const r = await s.assessor.run(s.assessor.submit(s.pkg({ acceptance: [] })).job.id);
  assert.equal(r.job.state, 'needs-clarification');
  assert.match(r.job.summary, /missing acceptance/);
});

test('restart during assessment: a new runner resumes after the lease without repeating finished stages', async () => {
  const s = setup({ crashAfter: 'evidence' });
  const id = s.assessor.submit(s.pkg()).job.id;
  await assert.rejects(() => s.assessor.run(id), /simulated crash/);
  assert.equal(s.store.get(id).state, 'running');
  assert.equal((await s.secondRunner({ now: () => NOW + 60e3 }).run(id)).ok, false, 'lease still held');
  const aaCalls = s.aaClient.calls.n;
  const tick = await s.secondRunner().tick();
  assert.equal(tick.ran[0].id, id);
  assert.equal(s.store.get(id).state, 'dispatched');
  assert.equal(s.aaClient.calls.n, aaCalls, 'evidence stage was not repeated');
  assert.equal(s.types().filter((x) => x === 'hermes.acknowledged').length, 1, 'ack not repeated');
});

test('restart between dispatch request and acknowledgment never dispatches twice', async () => {
  const s = setup({ crashAfter: 'dispatch' });
  const id = s.assessor.submit(s.pkg()).job.id;
  await assert.rejects(() => s.assessor.run(id), /simulated crash/);
  await s.secondRunner({ dispatch: async () => { throw new Error('must not dispatch'); } }).tick();
  assert.equal(s.store.get(id).state, 'dispatch-unknown');
  assert.deepEqual(s.dispatched, []);
});

test('failed worker: evidence preserved, recommendation sent, no replacement until the Orchestrator decides', async () => {
  const s = setup();
  const id = s.assessor.submit(s.pkg()).job.id;
  await s.assessor.run(id);
  assert.equal((await s.assessor.failure({ assessmentId: id, summary: 'tests failed' })).error, 'execution_not_confirmed_stopped');
  const f = await s.assessor.failure({ assessmentId: id, summary: 'npm test failed in parser.test.mjs', stopped: true, evidence: { log: 'tail' } });
  assert.equal(f.job.state, 'awaiting-orchestrator');
  assert.equal(f.recommendation.failureClass, 'task', 'a test failure is the task, not the agent');
  assert.equal(f.recommendation.route, 'orchestrator');
  assert.equal(f.recommendation.auto, false);
  assert.equal(s.store.get(id).failure.evidence.log, 'tail');
  assert.deepEqual(s.dispatched, ['codex'], 'Hermes did not replace the worker');
  const d = s.assessor.decide({ assessmentId: id, decision: 'reassign', by: 'claude' });
  assert.equal(d.ok, true);
  const r = await s.assessor.run(d.job.id);
  assert.equal(r.job.state, 'dispatched');
  assert.deepEqual(s.dispatched, ['codex', 'pi']);
  assert.ok(r.job.steps.local.ineligible.some((x) => x.agent === 'codex' && x.reasons.includes('excluded by the recovery decision')));
});

test('tick triggers reassessment only on real changes and makes no external call itself', async () => {
  const s = setup();
  await s.assessor.run(s.assessor.submit(s.pkg({ authorization: { by: 'claude', dispatch: false } })).job.id);
  const calls = s.aaClient.calls.n;
  const quiet = await s.assessor.tick();
  assert.deepEqual(quiet.triggered, []);
  assert.deepEqual(quiet.ran, []);
  assert.equal(s.aaClient.calls.n, calls);
  const fleet = JSON.parse(fs.readFileSync(s.f.fleetFile, 'utf8'));
  fleet.lanes.reverse();
  fs.writeFileSync(s.f.fleetFile, JSON.stringify(fleet));
  const changed = await s.assessor.tick();
  assert.equal(changed.triggered[0].reason, 'fleet assignment changed');
  assert.equal(s.aaClient.calls.n, calls, 'cached evidence reused');
});

test('tick picks up a task package delivered through the coordination log, once', async () => {
  const s = setup();
  // Coordination is an untrusted channel (S-B3): its project must be a real project under the roots.
  s.assessor.deps.projectRoots = [path.dirname(s.f.root)];
  s.assessor.deps.readEvents = () => [{ type: 'objective.submitted', id: 'e-1', correlationId: 'c-1', data: { taskPackage: s.pkg() } }];
  const tick = await s.assessor.tick();
  assert.equal(tick.triggered[0].reason, 'task received');
  assert.equal(tick.ran[0].state, 'dispatched');
  assert.equal(s.store.get(tick.ran[0].id).sourceEventId, 'e-1');
  assert.deepEqual((await s.assessor.tick()).triggered, []);
});

test('coordination replay leaves a cancelled assessment stopped across ticks', async (t) => {
  const s = setup();
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  s.assessor.deps.projectRoots = [path.dirname(s.f.root)];
  s.assessor.deps.readEvents = () => [{ type: 'objective.submitted', id: 'e-1', correlationId: 'c-1', data: { taskPackage: s.pkg() } }];
  const first = await s.assessor.tick();
  const id = first.ran[0].id;
  const cancelled = s.assessor.decide({ assessmentId: id, decision: 'cancel', by: 'claude' });
  assert.equal(cancelled.job.state, 'cancelled');
  const jevCalls = s.jevCalls.length;

  for (let i = 0; i < 3; i += 1) {
    const tick = await s.assessor.tick();
    assert.deepEqual(tick.triggered, []);
    assert.deepEqual(tick.ran, []);
  }
  assert.deepEqual(s.store.list().map((job) => [job.id, job.state, job.run]), [[id, 'cancelled', 1]]);
  assert.equal(s.jevCalls.length, jevCalls);
});

test('coordination replay leaves an accepted legacy assessment closed after a revision formula change', async (t) => {
  const s = setup();
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  s.assessor.deps.projectRoots = [path.dirname(s.f.root)];
  const pkg = s.pkg({ impact: 'low' });
  const event = { type: 'objective.submitted', id: 'e-1', correlationId: 'c-1', data: { taskPackage: pkg } };
  const { task } = normalizeTaskPackage({ ...pkg, correlationId: event.correlationId });
  const { impactLevel, ...legacyTask } = task; // Before low impact was included in the revision.
  assert.notEqual(taskRevision(legacyTask), taskRevision(task));
  const { job } = s.store.submit({ ...legacyTask, channel: 'coordination' });
  assert.equal((await s.assessor.run(job.id)).job.state, 'dispatched');
  assert.equal(s.assessor.decide({ assessmentId: job.id, decision: 'accept', by: 'claude' }).job.state, 'accepted');

  const store = createAssessmentStore({ file: s.store.file });
  const restarted = s.secondRunner({ store, projectRoots: [path.dirname(s.f.root)], readEvents: () => [event] });
  const tick = await restarted.tick();
  assert.deepEqual(tick.triggered, []);
  assert.deepEqual(tick.ran, []);
  assert.deepEqual(store.list().map((row) => [row.id, row.state, row.run]), [[job.id, 'accepted', 1]]);
});

test('an MCP submission after cancellation starts a new run of the same assessment', (t) => {
  const s = setup();
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  s.assessor.deps.projectRoots = [path.dirname(s.f.root)];
  const pkg = s.pkg();
  const { job: first } = s.assessor.submit(pkg, { channel: 'mcp' });
  assert.equal(s.assessor.decide({ assessmentId: first.id, decision: 'cancel', by: 'claude' }).job.state, 'cancelled');

  const second = s.assessor.submit(pkg, { channel: 'mcp' });
  assert.equal(second.duplicate, false);
  assert.equal(second.job.id, first.id);
  assert.equal(second.job.state, 'queued');
  assert.equal(second.job.run, 2);
});

test('coordination replay leaves a superseded legacy assessment closed', async (t) => {
  const s = setup();
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  const pkg = s.pkg();
  const { task } = normalizeTaskPackage({ ...pkg, correlationId: 'c-1' });
  const { job: legacy } = s.store.submit({ ...task, channel: 'coordination' });
  const { job: replacement } = s.assessor.submit(s.pkg({ objective: 'Add tokenizer' }));
  assert.equal(s.store.get(legacy.id).state, 'superseded');
  const before = fs.readFileSync(s.store.file, 'utf8');
  const deliveries = path.join(s.f.dir, 'assessment-deliveries.jsonl');
  fs.writeFileSync(deliveries, ''); // The legacy event was outside the initial backfill window.

  s.assessor.deps.projectRoots = [path.dirname(s.f.root)];
  s.assessor.deps.readEvents = () => [{ type: 'objective.submitted', id: 'e-1', correlationId: 'c-1', data: { taskPackage: pkg } }];
  assert.deepEqual((await s.assessor.tick({ maxRuns: 0 })).triggered, []);
  assert.equal(fs.readFileSync(s.store.file, 'utf8'), before);
  assert.equal(fs.readFileSync(deliveries, 'utf8'), '');
  assert.deepEqual(s.store.list().map((job) => [job.id, job.state, job.run]), [
    [legacy.id, 'superseded', 1], [replacement.id, 'queued', 1]
  ]);
});

test('coordination intake backfills a cancelled legacy job before a resubmission changes its correlation', async (t) => {
  const s = setup();
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  const pkg = s.pkg();
  const e1 = { type: 'objective.submitted', id: 'e-1', correlationId: 'c-1', data: { taskPackage: pkg } };
  const e2 = { ...e1, id: 'e-2', correlationId: 'c-2' };
  s.assessor.deps.projectRoots = [path.dirname(s.f.root)];
  const { job } = s.assessor.submit({ ...pkg, correlationId: e1.correlationId, fromCoordination: true });
  const { id } = job;
  assert.equal(s.assessor.decide({ assessmentId: id, decision: 'cancel', by: 'claude' }).job.state, 'cancelled');

  const deliveries = path.join(s.f.dir, 'assessment-deliveries.jsonl');
  assert.equal(fs.existsSync(deliveries), false);
  s.assessor.deps.readEvents = () => [e1];
  assert.deepEqual((await s.assessor.tick({ maxRuns: 0 })).triggered, []);
  assert.equal(fs.existsSync(deliveries), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(deliveries, 'utf8')), {
    eventId: e1.id, correlationId: e1.correlationId, taskId: pkg.id, jobId: id, at: new Date(NOW).toISOString(), backfill: true
  });

  s.assessor.deps.readEvents = () => [e1, e2];
  assert.deepEqual((await s.assessor.tick({ maxRuns: 0 })).triggered, [{ id, reason: 'task received' }]);
  assert.equal(s.store.get(id).correlationId, e2.correlationId);
  assert.equal(s.assessor.decide({ assessmentId: id, decision: 'cancel', by: 'claude' }).job.state, 'cancelled');

  for (let i = 0; i < 3; i += 1) {
    const tick = await s.assessor.tick();
    assert.deepEqual(tick.triggered, []);
    assert.deepEqual(tick.ran, []);
  }
  assert.deepEqual(s.store.list().map((row) => [row.id, row.state, row.run]), [[id, 'cancelled', 2]]);
});

test('coordination backfill precedes new deliveries and runs only once across restart', async (t) => {
  const s = setup();
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  const events = [1, 2, 3].map((n) => ({
    type: 'objective.submitted', id: `e-${n}`, correlationId: `c-${n}`, data: { taskPackage: s.pkg({ id: `t${n}` }) }
  }));
  const [first, missed, newEvent] = events;
  const projectRoots = [path.dirname(s.f.root)];
  s.assessor.deps.projectRoots = projectRoots;
  for (const e of [first, missed]) {
    const { job } = s.assessor.submit({ ...e.data.taskPackage, correlationId: e.correlationId, fromCoordination: true });
    assert.equal(s.assessor.decide({ assessmentId: job.id, decision: 'cancel', by: 'claude' }).job.state, 'cancelled');
  }
  s.assessor.deps.readEvents = () => [newEvent, first];
  assert.equal((await s.assessor.tick({ maxRuns: 0 })).triggered.length, 1);
  const deliveries = path.join(s.f.dir, 'assessment-deliveries.jsonl');
  const before = fs.readFileSync(deliveries, 'utf8');
  assert.deepEqual(before.trimEnd().split('\n').map((line) => {
    const { eventId, backfill } = JSON.parse(line);
    return [eventId, backfill];
  }), [['e-1', true], ['e-3', undefined]]);

  const store = createAssessmentStore({ file: s.store.file });
  const restarted = s.secondRunner({ store, projectRoots, readEvents: () => events });
  assert.deepEqual((await restarted.tick({ maxRuns: 0 })).triggered, []);
  assert.equal(fs.readFileSync(deliveries, 'utf8'), before);
  assert.equal(store.list().find((job) => job.taskId === 't2').state, 'cancelled');
});

test('a distinct coordination event can reuse the correlation of a job with a receipt', async (t) => {
  const s = setup();
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  const pkg = s.pkg();
  const e1 = { type: 'objective.submitted', id: 'e-1', correlationId: 'c-1', data: { taskPackage: pkg } };
  const e3 = { ...e1, id: 'e-3' };
  s.assessor.deps.projectRoots = [path.dirname(s.f.root)];
  const { job } = s.assessor.submit({ ...pkg, correlationId: e1.correlationId, fromCoordination: true });
  assert.equal(s.assessor.decide({ assessmentId: job.id, decision: 'cancel', by: 'claude' }).job.state, 'cancelled');

  // A backfilled job keeps its original snapshot, which has no source event ID.
  const deliveries = path.join(s.f.dir, 'assessment-deliveries.jsonl');
  fs.writeFileSync(deliveries, JSON.stringify({ eventId: e1.id, correlationId: e1.correlationId,
    taskId: pkg.id, jobId: job.id, at: new Date(NOW).toISOString(), backfill: true }) + '\n');
  s.assessor.deps.readEvents = () => [e1, e3];
  assert.deepEqual((await s.assessor.tick({ maxRuns: 0 })).triggered, [{ id: job.id, reason: 'task received' }]);
  assert.equal(s.store.get(job.id).run, 2);
  assert.equal(s.store.get(job.id).sourceEventId, e3.id);
  assert.deepEqual(fs.readFileSync(deliveries, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line).eventId), ['e-1', 'e-3']);
});

test('replays of both coordination submissions stay cancelled after job store compaction and restart', async (t) => {
  const s = setup();
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  const pkg = s.pkg();
  const events = [{ type: 'objective.submitted', id: 'e-1', correlationId: 'c-1', data: { taskPackage: pkg } }];
  s.assessor.deps.projectRoots = [path.dirname(s.f.root)];
  s.assessor.deps.readEvents = () => events;
  const first = await s.assessor.tick();
  const id = first.ran[0].id;
  assert.equal(s.assessor.decide({ assessmentId: id, decision: 'cancel', by: 'claude' }).job.state, 'cancelled');

  events.push({ type: 'objective.submitted', id: 'e-2', correlationId: 'c-2', data: { taskPackage: pkg } });
  const second = await s.assessor.tick();
  assert.deepEqual(second.triggered, [{ id, reason: 'task received' }]);
  assert.equal(s.store.get(id).correlationId, 'c-2');
  assert.equal(s.store.get(id).sourceEventId, 'e-2');
  assert.equal(s.store.get(id).run, 2);
  assert.equal(s.assessor.decide({ assessmentId: id, decision: 'cancel', by: 'claude' }).job.state, 'cancelled');

  const latest = new Map();
  for (const line of fs.readFileSync(s.store.file, 'utf8').trimEnd().split('\n')) {
    latest.set(JSON.parse(line).id, line);
  }
  fs.writeFileSync(s.store.file, [...latest.values()].join('\n') + '\n');

  const store = createAssessmentStore({ file: s.store.file });
  const restarted = s.secondRunner({ store, projectRoots: [path.dirname(s.f.root)], readEvents: () => events });
  for (let i = 0; i < 3; i += 1) {
    const tick = await restarted.tick();
    assert.deepEqual(tick.triggered, []);
    assert.deepEqual(tick.ran, []);
  }
  assert.deepEqual(store.list().map((job) => [job.id, job.state, job.run]), [[id, 'cancelled', 2]]);
});

test('a failed receipt append leaves no job and the next tick records the delivery once', async (t) => {
  const s = setup();
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  const e1 = { type: 'objective.submitted', id: 'e-1', correlationId: 'c-1', data: { taskPackage: s.pkg() } };
  const e2 = { ...e1, id: 'e-2', correlationId: 'c-2' };
  s.assessor.deps.projectRoots = [path.dirname(s.f.root)];
  s.assessor.deps.readEvents = () => [e1];
  const deliveries = path.join(s.f.dir, 'assessment-deliveries.jsonl');
  const appendFileSync = fs.appendFileSync;
  const failedAppend = t.mock.method(fs, 'appendFileSync', (file, ...args) => {
    if (file === deliveries) throw Object.assign(new Error('simulated receipt append failure'), { code: 'EIO' });
    return appendFileSync(file, ...args);
  });
  try {
    assert.deepEqual((await s.assessor.tick({ maxRuns: 0 })).triggered, []);
    assert.deepEqual(s.store.list(), []);
    assert.equal(fs.readFileSync(deliveries, 'utf8'), '');
  } finally {
    failedAppend.mock.restore();
  }

  const retry = await s.assessor.tick({ maxRuns: 0 });
  assert.equal(retry.triggered.length, 1);
  const { id } = retry.triggered[0];
  assert.deepEqual(s.store.list().map((job) => [job.id, job.state, job.run]), [[id, 'queued', 1]]);
  const receipt = JSON.parse(fs.readFileSync(deliveries, 'utf8'));
  assert.equal(receipt.eventId, e1.id);
  assert.equal(receipt.jobId, id);
  assert.equal(s.assessor.decide({ assessmentId: id, decision: 'cancel', by: 'claude' }).job.state, 'cancelled');

  s.assessor.deps.readEvents = () => [e1, e2];
  assert.deepEqual((await s.assessor.tick({ maxRuns: 0 })).triggered, [{ id, reason: 'task received' }]);
  assert.equal(s.store.get(id).correlationId, e2.correlationId);
  assert.equal(s.assessor.decide({ assessmentId: id, decision: 'cancel', by: 'claude' }).job.state, 'cancelled');

  s.assessor.deps.readEvents = () => [e1];
  assert.deepEqual((await s.assessor.tick({ maxRuns: 0 })).triggered, []);
  assert.deepEqual(s.store.list().map((job) => [job.id, job.state, job.run]), [[id, 'cancelled', 2]]);
});

test('a receipt for a missing job is a duplicate and intake continues past it', async (t) => {
  const s = setup();
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  const pkg = s.pkg();
  const event = { type: 'objective.submitted', id: 'e-1', correlationId: 'c-1', data: { taskPackage: pkg } };
  const { task } = normalizeTaskPackage({ ...pkg, correlationId: event.correlationId });
  const receipt = { eventId: event.id, correlationId: event.correlationId, taskId: task.id,
    jobId: `asm-${task.id}-${taskRevision(task)}`, at: new Date(NOW).toISOString() };
  fs.writeFileSync(path.join(s.f.dir, 'assessment-deliveries.jsonl'), JSON.stringify(receipt) + '\n');
  assert.deepEqual(s.store.submit(task, { sourceEventId: event.id }), { duplicate: true, job: null });

  let finishedReading = false;
  s.assessor.deps.projectRoots = [path.dirname(s.f.root)];
  s.assessor.deps.readEvents = function* () {
    yield event;
    finishedReading = true;
  };
  assert.deepEqual((await s.assessor.tick({ maxRuns: 0 })).triggered, []);
  assert.equal(finishedReading, true);
  assert.deepEqual(s.store.list(), []);
});

test('replaying a recorded delivery after a failed job store read appends no job snapshot', async (t) => {
  const s = setup();
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  const pkg = s.pkg();
  const e1 = { type: 'objective.submitted', id: 'e-1', correlationId: 'c-1', data: { taskPackage: pkg } };
  const e2 = { ...e1, id: 'e-2', correlationId: 'c-2' };
  const projectRoots = [path.dirname(s.f.root)];
  s.assessor.deps.projectRoots = projectRoots;
  s.assessor.deps.readEvents = () => [e1];
  const first = await s.assessor.tick({ maxRuns: 0 });
  const { id } = first.triggered[0];
  assert.equal(s.store.get(id).state, 'queued');

  const store = createAssessmentStore({ file: s.store.file });
  const other = s.secondRunner({ store, projectRoots, readEvents: () => [e2] });
  assert.deepEqual((await other.tick({ maxRuns: 0 })).triggered, []);
  assert.equal(other.decide({ assessmentId: id, decision: 'cancel', by: 'claude' }).job.state, 'cancelled');
  const before = fs.readFileSync(store.file, 'utf8');

  s.assessor.deps.readEvents = () => [e2];
  const openSync = fs.openSync;
  const failedRead = t.mock.method(fs, 'openSync', (file, flags, ...args) => {
    if (file === store.file && flags === 'r') throw Object.assign(new Error('simulated read failure'), { code: 'EIO' });
    return openSync(file, flags, ...args);
  });
  try {
    assert.deepEqual((await s.assessor.tick({ maxRuns: 0 })).triggered, []);
  } finally {
    failedRead.mock.restore();
  }

  assert.deepEqual(store.list().map((job) => [job.id, job.state, job.run]), [[id, 'cancelled', 1]]);
  assert.equal(fs.readFileSync(store.file, 'utf8'), before);
});

test('coordination replays across ticks append no extra receipt lines for a queued revision', async (t) => {
  const s = setup();
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  const events = [1, 2].map((n) => ({
    type: 'objective.submitted', id: `e-${n}`, correlationId: `c-${n}`, data: { taskPackage: s.pkg() }
  }));
  s.assessor.deps.projectRoots = [path.dirname(s.f.root)];
  s.assessor.deps.readEvents = () => events;
  const first = await s.assessor.tick({ maxRuns: 0 });
  assert.equal(first.triggered.length, 1);
  const { id } = first.triggered[0];
  const deliveries = path.join(s.f.dir, 'assessment-deliveries.jsonl');
  const before = fs.readFileSync(deliveries, 'utf8');
  assert.deepEqual(before.trimEnd().split('\n').map((line) => JSON.parse(line)), [1, 2].map((n) => ({
    eventId: `e-${n}`, correlationId: `c-${n}`, taskId: 't1', jobId: id, at: new Date(NOW).toISOString()
  })));
  assert.equal(fs.statSync(deliveries).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(s.store.file, 'utf8').trimEnd().split('\n').length, 1);
  assert.equal(s.assessor.decide({ assessmentId: id, decision: 'cancel', by: 'claude' }).job.state, 'cancelled');

  for (let i = 0; i < 3; i += 1) {
    assert.deepEqual((await s.assessor.tick()).triggered, []);
  }
  assert.equal(fs.readFileSync(deliveries, 'utf8'), before);
  assert.deepEqual(s.store.list().map((job) => [job.id, job.state, job.run]), [[id, 'cancelled', 1]]);
});

test('an in-place rewrite of the deliveries log reloads receipts before the old offset', async (t) => {
  const s = setup();
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  const e1 = { type: 'objective.submitted', id: 'e-1', correlationId: 'c-1', data: { taskPackage: s.pkg() } };
  const e9 = { ...e1, id: 'e-9', correlationId: 'c-9' };
  s.assessor.deps.projectRoots = [path.dirname(s.f.root)];
  s.assessor.deps.readEvents = () => [e1];
  const first = await s.assessor.tick({ maxRuns: 0 });
  const { id } = first.triggered[0];
  assert.equal(s.assessor.decide({ assessmentId: id, decision: 'cancel', by: 'claude' }).job.state, 'cancelled');
  assert.deepEqual((await s.assessor.tick({ maxRuns: 0 })).triggered, []); // Cache the original receipt.

  const deliveries = path.join(s.f.dir, 'assessment-deliveries.jsonl');
  const before = fs.statSync(deliveries);
  const original = fs.readFileSync(deliveries, 'utf8');
  const restored = JSON.stringify({ ...JSON.parse(original), eventId: e9.id, correlationId: e9.correlationId }) + '\n' + original;
  fs.writeFileSync(deliveries, restored);
  const after = fs.statSync(deliveries);
  assert.equal(after.ino, before.ino);
  assert.ok(after.size > before.size);

  s.assessor.deps.readEvents = () => [e9];
  assert.deepEqual((await s.assessor.tick({ maxRuns: 0 })).triggered, []);
  assert.deepEqual(s.store.list().map((job) => [job.id, job.state, job.run]), [[id, 'cancelled', 1]]);
  assert.equal(fs.readFileSync(deliveries, 'utf8'), restored);
});

test('an unreadable receipt file keeps known deliveries and defers new ones until it recovers', async (t) => {
  const s = setup();
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  s.assessor.deps.projectRoots = [path.dirname(s.f.root)];
  const submit = (n) => s.assessor.submit({ ...s.pkg(), correlationId: `c-${n}`, fromCoordination: true }, { sourceEventId: `e-${n}` });
  const { job } = submit(1);
  assert.equal(submit(2).duplicate, true);
  assert.equal(s.assessor.decide({ assessmentId: job.id, decision: 'cancel', by: 'claude' }).job.state, 'cancelled');
  const deliveries = path.join(s.f.dir, 'assessment-deliveries.jsonl');
  const before = fs.readFileSync(s.store.file, 'utf8');
  fs.renameSync(deliveries, `${deliveries}.backup`);
  fs.mkdirSync(deliveries);

  const replay = submit(2);
  assert.equal(replay.duplicate, true);
  assert.equal(replay.job.state, 'cancelled');
  assert.throws(() => submit(3), /cannot read assessment deliveries/);
  assert.equal(fs.readFileSync(s.store.file, 'utf8'), before);

  fs.rmdirSync(deliveries);
  fs.renameSync(`${deliveries}.backup`, deliveries);
  assert.equal(submit(3).job.run, 2);
});

test('localEligibility blocks a stale snapshot and a non-local assignment source', () => {
  const f = fixture();
  const fleet = readProjectFleet(f.root);
  const { task } = normalizeTaskPackage({ projectRoot: f.root, objective: 'x', taskType: 'core', authorization: { by: 'claude' } });
  assert.equal(localEligibility({ task, caps: { ...caps(), generatedAt: new Date(NOW - 3600e3).toISOString() }, fleet, now: NOW }).status, 'blocked');
  assert.equal(localEligibility({ task, caps: caps(), fleet: { ...fleet, assignmentSource: 'snapshot' }, now: NOW }).status, 'blocked');
  assert.ok(taskRevision(task));
});

for (const [name, laneConfig] of [
  ['declared effort', { effort: 'high', flags: '' }],
  ['reasoning flags without declared effort', { flags: '-c model_reasoning_effort=high' }],
  ['declared effort over conflicting flags', { effort: 'high', flags: '-c model_reasoning_effort=medium' }]
]) {
  test(`shortlist matches the high-reasoning AA entry using ${name}`, async (t) => {
    const model = 'gpt-6.2-sol';
    const f = fixture({ lanes: [{ agent: 'codex', lane: 'core', model, ...laneConfig }] });
    t.after(() => fs.rmSync(f.dir, { recursive: true, force: true }));
    const fleet = readProjectFleet(f.root);
    const { task } = normalizeTaskPackage({ projectRoot: f.root, objective: 'x', taskType: 'core', authorization: { by: 'claude' } });
    const local = localEligibility({ task, caps: caps([agent('codex', model)]), fleet, now: NOW });
    const { records } = await gatherEvidence(local.shortlist, {
      now: NOW,
      aa: async () => ({ ok: true, fetchedAt: new Date(NOW).toISOString(), entries: [
        { slug: 'gpt-6-2-sol', name: 'GPT-6.2 Sol (Medium)' },
        { slug: 'gpt-6-2-sol-high', name: 'GPT-6.2 Sol (High)' }
      ] }),
      modelgrep: mgOk
    });
    const aa = records.find((entry) => entry.source === 'artificial-analysis');
    assert.equal(aa.status, 'matched');
    assert.equal(aa.matched.slug, 'gpt-6-2-sol-high');
    assert.equal(local.shortlist[0].reasoning, 'high');
    assert.ok(!interpretTask(task, local, records).uncertainties.some((u) => /reasoning configuration is not declared/.test(u)));
  });
}

test('localEligibility excludes an exhausted lane and proposes the low-credit lane', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.dir, { recursive: true, force: true }));
  const fleet = readProjectFleet(f.root);
  const { task } = normalizeTaskPackage({ projectRoot: f.root, objective: 'x', taskType: 'core', authorization: { by: 'claude' } });
  const tokenSource = 'deepseek balance 2026-11-11T14:30:00.000Z';
  const snapshot = caps([
    agent('codex', 'gpt-5.6-sol', { capacity: { status: 'idle', tokenHeadroom: 'exhausted', tokenSource } }),
    agent('pi', 'zlm-5.3-flash', { capacity: { status: 'idle', tokenHeadroom: 'low' } })
  ]);
  const input = { task, caps: snapshot, fleet, now: NOW };
  const result = localEligibility(input);
  const reason = `capacity exhausted (${tokenSource})`;
  assert.deepEqual(result.ineligible.find((lane) => lane.agent === 'codex')?.reasons, [reason]);
  assert.equal(result.status, 'eligible');
  assert.equal(result.proposed.agent, 'pi');
  assert.equal(result.maxConcurrent, 1);

  const blocked = localEligibility({ ...input, fleet: { ...fleet, lanes: fleet.lanes.filter((lane) => lane.agent === 'codex') } });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.proposed, undefined);
  assert.deepEqual(blocked.ineligible[0].reasons, [reason]);
});

test('localEligibility reports the first reason for up to six ineligible lanes in a hold', (t) => {
  const f = fixture({ lanes: [
    { agent: 'codex', lane: 'core', model: 'gpt-5.6-sol' },
    { agent: 'pi', lane: 'tests', model: 'zlm-5.3-flash' },
    ...['dsh', 'kimi', 'grok', 'goose', 'muse'].map((agent) => ({ agent, lane: 'core' }))
  ] });
  t.after(() => fs.rmSync(f.dir, { recursive: true, force: true }));
  const fleet = readProjectFleet(f.root);
  const { task } = normalizeTaskPackage({ projectRoot: f.root, objective: 'x', taskType: 'core', authorization: { by: 'claude' } });
  const snapshot = caps([
    agent('codex', 'gpt-5.6-sol', { models: [{ id: 'gpt-5.6-sol', available: false }] }),
    agent('pi', 'zlm-5.3-flash', { enabled: false, capacity: { tokenHeadroom: 'exhausted', tokenSource: 'test balance' } })
  ]);
  const blocked = localEligibility({ task, caps: snapshot, fleet, now: NOW });
  assert.equal(blocked.status, 'blocked');
  assert.deepEqual(blocked.reasons, [
    'no assigned lane is eligible for this task', 'capacity exhausted for pi',
    'codex: model gpt-5.6-sol is not available', 'pi: disabled', 'dsh: not in the machine scan',
    'kimi: not in the machine scan', 'grok: not in the machine scan', 'goose: not in the machine scan'
  ]);
});

test('AA page parser strips the appended usage line and keeps the quota', async () => {
  const { parseAaPage, errorCode } = await import('../src/model-evidence.mjs');
  const r = parseAaPage('{"tier":"free","data":[]}\nArtificial Analysis API usage: tier=free; mcp_calls=97/100 remaining; resets=2026-11-12T15:33:40.000Z');
  assert.deepEqual(r.body, { tier: 'free', data: [] });
  assert.deepEqual(r.usage, { tier: 'free', remaining: 97, limit: 100, resetsAt: '2026-11-12T15:33:40.000Z' });
  const timeout = new DOMException('timed out', 'TimeoutError');
  assert.equal(errorCode(timeout), 'timeout', 'numeric DOMException code 23 is not a label');
});

test('AA paging stops before the quota reserve is spent', async () => {
  let pages = 0;
  const client = {
    async listTools() { return [{ name: 'aa_language_models_free' }]; },
    async call() { pages += 1; return `{"tier":"free","pagination":{"has_more":true},"data":[{"slug":"m${pages}"}]}\nArtificial Analysis API usage: tier=free; mcp_calls=10/100 remaining; resets=2026-11-12T00:00:00.000Z`; }
  };
  const r = await aaCatalog({ client, cache: createEvidenceCache({ file: null }), now: NOW });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'quota_low');
  assert.equal(pages, 1);
});

test('a truncated AA page is reported as truncated, not parsed', async () => {
  const { parseAaPage } = await import('../src/model-evidence.mjs');
  assert.throws(() => parseAaPage('{"data":[{"id":"34\n\n…truncated at 74899 of 95889 characters. Narrow the request with fields.\nArtificial Analysis API usage: tier=free; mcp_calls=95/100 remaining'), /truncated/);
});

test('parallel tasks distribute across idle eligible lanes instead of piling onto codex', async () => {
  const s = setup();
  const r1 = await s.assessor.run(s.assessor.submit(s.pkg({ id: 't1', files: ['src/a.mjs'] })).job.id);
  assert.equal(r1.job.state, 'dispatched');
  assert.equal(r1.job.steps.dispatch.agent, 'codex');

  // While t1 is active on codex, an independent task t2 on non-overlapping files
  // treats codex as busy and routes to the next idle eligible worker (pi).
  const r2 = await s.assessor.run(s.assessor.submit(s.pkg({ id: 't2', files: ['src/b.mjs'] })).job.id);
  assert.equal(r2.job.state, 'dispatched');
  assert.equal(r2.job.steps.dispatch.agent, 'pi');
  assert.deepEqual(s.dispatched, ['codex', 'pi']);
});

test('a fully-busy project queues on capacity without a JEV round-trip (no escalate)', async () => {
  const s = setup();
  await s.assessor.run(s.assessor.submit(s.pkg({ id: 't1', files: ['src/a.mjs'] })).job.id); // codex
  await s.assessor.run(s.assessor.submit(s.pkg({ id: 't2', files: ['src/b.mjs'] })).job.id); // pi
  assert.deepEqual(s.dispatched, ['codex', 'pi']);

  const jevBefore = s.jevCalls.length;
  const r3 = await s.assessor.run(s.assessor.submit(s.pkg({ id: 't3', files: ['src/c.mjs'] })).job.id);
  assert.equal(r3.job.state, 'qualified');
  assert.deepEqual(r3.job.requires, ['capacity']);
  assert.match(r3.job.summary, /queued/);
  assert.equal(s.jevCalls.length, jevBefore, 'JEV must not run for a queued task');
  assert.deepEqual(s.dispatched, ['codex', 'pi'], 'nothing new dispatched');
});


test('a plan-backed assessment cannot bypass the plan revision dispatch gate', async () => {
  const s = setup();
  const planTask = {
    id: 't1', objective: 'Add parser', taskType: 'core', capabilities: ['core'],
    files: ['src/parser.mjs', 'test/parser.test.mjs'], acceptance: ['npm test green'], verify: 'npm test', dependsOn: []
  };
  const draft = s.planStore.draft({
    id: 'plan-gate', project: 'proj', projectRoot: s.f.root,
    objective: 'Add parser', outcome: 'Parser is covered', scope: { authorizedBy: 'user' },
    tasks: [planTask]
  });
  const blocked = s.assessor.submit(s.pkg({ id: 't1', planId: draft.id, planRevision: 1, planTaskId: 't1' }));
  const blockedRun = await s.assessor.run(blocked.job.id);
  assert.equal(blockedRun.job.state, 'awaiting-orchestrator');
  assert.deepEqual(s.dispatched, []);
  assert.match(blockedRun.job.summary, /draft|validation/);

  const worker = { id: 'codex', ready: true, dispatchable: true, enabled: true, capabilities: ['core'], permissions: [], capacity: { status: 'idle' } };
  const validation = validatePlan(draft, { workers: [worker] });
  assert.equal(validation.ok, true);
  const authorized = authorizePlan(applyValidation(draft, validation), { by: 'claude' });
  assert.equal(authorized.ok, true);
  s.planStore.put(authorized.plan);

  const dispatched = s.assessor.submit(s.pkg({ id: 't2', planId: draft.id, planRevision: 1, planTaskId: 't1' }));
  const dispatchedRun = await s.assessor.run(dispatched.job.id);
  assert.equal(dispatchedRun.job.state, 'dispatched');
  assert.deepEqual(s.dispatched, ['codex']);
  const after = s.planStore.get(draft.id);
  assert.equal(after.state, 'executing');
  assert.equal(after.tasks[0].state, 'dispatched');
  assert.equal(after.tasks[0].attempt, 1);

  const amended = amendPlan(authorized.plan, {}, { affectedTaskIds: ['t1'], reason: 'new evidence' });
  assert.equal(amended.ok, true);
  s.planStore.put(amended.plan);
  const stale = s.assessor.submit(s.pkg({ id: 't3', planId: draft.id, planRevision: 1, planTaskId: 't1', files: ['src/other.mjs'] }));
  const staleRun = await s.assessor.run(stale.job.id);
  assert.equal(staleRun.job.state, 'awaiting-orchestrator');
  assert.deepEqual(s.dispatched, ['codex'], 'a stale plan revision must not launch a second worker');
  assert.match(staleRun.job.summary, /stale-revision/);
});

test('a new capability-registry snapshot re-assesses a qualified job; the same snapshot does not', async () => {
  let version = 'aaaaaaaaaaaa';
  const s = setup({ readRegistryVersion: () => version });
  const id = s.assessor.submit(s.pkg({ authorization: { by: 'claude', dispatch: false } })).job.id;
  await s.assessor.run(id);
  assert.equal(s.store.get(id).steps.local.registryVersion, 'aaaaaaaaaaaa');
  assert.deepEqual((await s.assessor.tick()).triggered, []);
  version = 'bbbbbbbbbbbb';
  const changed = await s.assessor.tick();
  assert.match(changed.triggered[0].reason, /capability evidence changed \(snapshot aaaaaaaaaaaa -> bbbbbbbbbbbb\)/);
});

test('no registry snapshot: nothing is recorded or invented', async () => {
  const s = setup({ readRegistrySnapshot: () => null, config: { assessor: { fallback: false } } });
  const id = s.assessor.submit(s.pkg({ authorization: { by: 'claude', dispatch: false } })).job.id;
  await s.assessor.run(id);
  assert.equal(s.store.get(id).steps.local.registryVersion, null);
  assert.deepEqual((await s.assessor.tick()).triggered, []);
});

test('JEV receives the real values from the snapshot, and the request names it', async () => {
  const snap = registrySnapshot([
    { agent: 'codex', lane: 'core', model: 'gpt-5.6-sol' },
    { agent: 'pi', lane: 'tests', model: 'zlm-5.3-flash' }
  ], 'cafecafecafe');
  const codex = snap.workers.find((w) => w.worker === 'codex');
  codex.configured.reasoning = 'high';
  codex.readiness.caveats = ['scan lag'];
  codex.outcomes = { dispatches: 4, score: 88, scope: 'lane' };
  const s = setup({ readRegistryVersion: () => 'cafecafecafe', readRegistrySnapshot: () => snap });
  await s.assessor.run(s.assessor.submit(s.pkg()).job.id);
  const call = s.jevCalls[0];
  assert.equal(call.evidence.capabilitySnapshot, 'cafecafecafe');
  assert.equal(call.coordination.capabilitySnapshot, 'cafecafecafe');
  const candidate = call.evidence.candidates.find((c) => c.worker === 'codex');
  assert.equal(candidate.registered, true);
  assert.equal(candidate.lane, 'core');
  assert.equal(candidate.configuredModel, 'gpt-5.6-sol');
  assert.equal(candidate.reasoning, 'high');
  assert.equal(candidate.observedModel, null);
  assert.equal(candidate.modelMatch, 'not-required');
  assert.equal(candidate.observedModelNote, 'last run used the configured model');
  assert.equal(candidate.canRunConfiguredModel, true);
  assert.equal(candidate.ready, true);
  assert.equal(candidate.dispatchable, true);
  assert.deepEqual(candidate.caveats, ['scan lag']);
  assert.equal(candidate.catalogFacts, 'all');
  assert.deepEqual(candidate.loggedOutcomes, { dispatches: 4, healthScore: 88, scope: 'lane' });

  const absent = setup({
    readRegistrySnapshot: () => registrySnapshot([], 'cafecafecafe'),
    config: { assessor: { fallback: false } }
  });
  const held = await absent.assessor.run(absent.assessor.submit(absent.pkg()).job.id);
  assert.equal(absent.jevCalls.length, 0);
  assert.equal(held.job.steps.jev.error, 'no_evidence');
});

test('a cached JEV approval is not reused after the capability snapshot changes', async () => {
  let version = 'aaaaaaaaaaaa';
  const s = setup({ readRegistryVersion: () => version });
  await s.assessor.run(s.assessor.submit(s.pkg({ id: 't1', authorization: { by: 'claude', dispatch: false } })).job.id);
  const first = s.jevCalls.length;
  await s.assessor.run(s.assessor.submit(s.pkg({ id: 't2', files: ['src/other.mjs'], authorization: { by: 'claude', dispatch: false } })).job.id);
  assert.equal(s.jevCalls.length, first, 'same snapshot: policy reused');
  version = 'bbbbbbbbbbbb';
  await s.assessor.run(s.assessor.submit(s.pkg({ id: 't3', files: ['src/third.mjs'], authorization: { by: 'claude', dispatch: false } })).job.id);
  assert.equal(s.jevCalls.length, first + 1, 'new snapshot: JEV asked again');
});

/* ---------- failure classification and pre-authorized recovery ---------- */

test('classifier: real log lines from this server map to the right class, first match wins', async () => {
  const { classifyFailure } = await import('../src/delegation.mjs');
  const c = (log, extra = {}) => classifyFailure({ log, ...extra }).class;
  assert.equal(c('ERROR: Reconnecting... 5/5\nERROR: rate limit exceeded: Your requests to gpt-6.1-sol for gpt-6.1-sol in eastus2 have exceeded token rate limit.'), 'rate_limit');
  const h = classifyFailure({ log: 'Provider said: HTTP 429: This request would exceed your account\'s rate limit. Please try again later.\nLimit resets at 01:50 (in 49m). usage limit resets in ~49 min' });
  assert.equal(h.class, 'rate_limit'); assert.equal(h.resetMinutes, 49);
  assert.equal(c('error (Connect): dns error: failed to lookup address information: Temporary failure in name resolution'), 'network');
  assert.equal(c('OpenRouter 402: requested max_tokens exceeds what this key affords'), 'credits');
  assert.equal(c('UNAUTHENTICATED: 401 please re-login'), 'auth');
  assert.equal(c('HTTP 401 Unauthorized'), 'auth');
  assert.equal(c('{"error":"Unauthorized"}'), 'auth');
  // A permission reviewer rejecting a tool call is a task/tooling failure, not a login problem.
  const rejected = 'This action was rejected due to unacceptable risk.\nReason: risks unauthorized disclosure of confidential source via an external connector; AGENTS.md prohibits external copying.';
  assert.equal(c(rejected, { exitCode: 1, commits: 0 }), 'task');
  assert.equal(c('Reason: unauthorized disclosure of source', { exitCode: 1 }), 'unknown');
  assert.equal(c('', { exitCode: 124, commits: 1 }), 'timeout');
  assert.equal(c('', { exitCode: 143 }), 'killed');
  assert.equal(c('ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL', { exitCode: 1 }), 'task');
  assert.equal(c('something odd', { exitCode: 1 }), 'unknown');
});

test('ladder: retry, continue, redirect or return, per class', async () => {
  const { recoveryForFailure: r } = await import('../src/delegation.mjs');
  assert.equal(r({ class: 'network' }).route, 'same');
  assert.equal(r({ class: 'network' }, { retriedSame: true }).route, 'other');
  assert.equal(r({ class: 'rate_limit', resetMinutes: 9 }).route, 'same');
  assert.equal(r({ class: 'rate_limit', resetMinutes: 49 }).route, 'other');
  assert.equal(r({ class: 'credits' }).route, 'other');
  assert.equal(r({ class: 'context' }).needs, 'larger-context');
  assert.equal(r({ class: 'auth' }).markUnavailable, true);
  assert.equal(r({ class: 'timeout', commits: 2 }).continueFromBranch, true);
  assert.equal(r({ class: 'timeout', commits: 0 }).route, 'other');
  assert.equal(r({ class: 'task' }).route, 'orchestrator');
  assert.equal(r({ class: 'unknown' }).route, 'orchestrator');
  assert.equal(r({ class: 'unknown', commits: 0 }, { unknown: 'reassign' }).route, 'other', 'project policy: unknown goes to another idle lane');
  assert.equal(r({ class: 'unknown', commits: 2 }, { unknown: 'reassign' }).route, 'orchestrator', 'partial work stays with the orchestrator');
  assert.equal(r({ class: 'task' }, { unknown: 'reassign' }).route, 'orchestrator');
  assert.equal(r({ class: 'killed' }, { unknown: 'reassign' }).route, 'orchestrator');
});

function withProjectRecovery(s, recovery) {
  const fleet = JSON.parse(fs.readFileSync(s.f.fleetFile, 'utf8'));
  fleet.policy.recovery = recovery;
  fs.writeFileSync(s.f.fleetFile, JSON.stringify(fleet));
}

test('project recovery policy: a payment failure is reassigned with no per-task pre-authorization, and the orchestrator is told', async () => {
  const inbox = []; const log = [];
  const s = setup({ inbox: (e) => inbox.push(e), routingLog: (root, line) => log.push(line) });
  withProjectRecovery(s, { maxAttempts: 2, unknown: 'reassign' });
  const id = s.assessor.submit(s.pkg()).job.id;
  await s.assessor.run(id);
  const f = await s.assessor.failure({ assessmentId: id, summary: 'worker stopped', log: 'HTTP 402 Payment Required', exitCode: 1, stopped: true });
  assert.equal(f.recommendation.auto, true);
  assert.equal(f.recovery.agent, 'pi');
  const note = inbox.find((e) => e.status === 'auto-recovered');
  assert.ok(note, 'an info report reaches the orchestrator inbox');
  assert.equal(note.severity, 'info');
  assert.match(note.detail, /reassigned codex -> pi .*credits.*project recovery policy/);
  assert.match(log[0], /codex->pi \| core \| .* \| auto-reassigned \| credits:/);
  const decision = s.events.find((e) => e.type === 'orchestrator.decision');
  assert.match(decision.actor, /^hermes \(pre-authorized by the project recovery policy/);
  assert.equal((await s.assessor.run(f.recovery.assessmentId)).job.state, 'dispatched');
  assert.deepEqual(s.dispatched, ['codex', 'pi']);
});

test('credit failure and auto-recovery reports reach the project owner', async (t) => {
  const inbox = [];
  const s = setup({
    lanes: [
      { agent: 'pi', lane: 'core', model: 'zlm-5.3-flash' },
      { agent: 'muse', lane: 'tests', model: 'muse-wonder' }
    ],
    policy: { orchestrator: 'gpt-lead', recovery: { maxAttempts: 1 } },
    readRoles: () => ({ orchestratorProfiles: { 'gpt-lead': { agent: 'codex', provider: 'openai', model: 'test-model' } } }),
    readProviderCredits: () => null,
    inbox: (e) => inbox.push(e)
  });
  t.after(() => fs.rmSync(s.f.dir, { recursive: true, force: true }));
  const id = s.assessor.submit(s.pkg({ authorization: { by: 'codex', dispatch: true } })).job.id;
  assert.equal((await s.assessor.run(id)).job.state, 'dispatched');
  const result = await s.assessor.failure({ assessmentId: id, log: 'HTTP 402 Payment Required', exitCode: 1, stopped: true });
  assert.equal(result.recommendation.auto, true);
  for (const status of ['provider-credit', 'auto-recovered']) {
    await t.test(status, () => {
      const report = inbox.find((e) => e.type === 'supervision.report' && e.status === status);
      assert.equal(report?.to, 'codex');
      assert.equal(report.data.ownerProfile, 'gpt-lead');
    });
  }
});

test('project recovery policy: an unknown failure with no commits goes to another idle lane; with commits it waits', async () => {
  const s = setup();
  withProjectRecovery(s, { maxAttempts: 2, unknown: 'reassign' });
  const id = s.assessor.submit(s.pkg()).job.id;
  await s.assessor.run(id);
  const f = await s.assessor.failure({ assessmentId: id, summary: 'exited', log: 'something odd', exitCode: 1, commits: 0, stopped: true });
  assert.equal(f.recommendation.failureClass, 'unknown');
  assert.equal(f.recovery.decision, 'reassign');
  const s2 = setup();
  withProjectRecovery(s2, { maxAttempts: 2, unknown: 'reassign' });
  const id2 = s2.assessor.submit(s2.pkg()).job.id;
  await s2.assessor.run(id2);
  const f2 = await s2.assessor.failure({ assessmentId: id2, summary: 'exited', log: 'something odd', exitCode: 1, commits: 3, stopped: true });
  assert.equal(f2.recommendation.auto, false);
  assert.equal(f2.job.state, 'awaiting-orchestrator');
});

test('a task that sets maxAttempts 0 overrides the project policy; an exhausted budget is reported high', async () => {
  const s = setup();
  withProjectRecovery(s, { maxAttempts: 2, unknown: 'reassign' });
  const id = s.assessor.submit(s.pkg({ authorization: { by: 'claude', dispatch: true, recovery: { maxAttempts: 0 } } })).job.id;
  await s.assessor.run(id);
  const f = await s.assessor.failure({ assessmentId: id, summary: 'x', log: '402 Payment Required', stopped: true });
  assert.equal(f.recommendation.auto, false);
  const s2 = setup();
  withProjectRecovery(s2, { maxAttempts: 1, unknown: 'reassign' });
  const first = s2.assessor.submit(s2.pkg()).job.id;
  await s2.assessor.run(first);
  const f1 = await s2.assessor.failure({ assessmentId: first, summary: 'x', log: '402 Payment Required', stopped: true });
  await s2.assessor.run(f1.recovery.assessmentId);
  const f2 = await s2.assessor.failure({ assessmentId: f1.recovery.assessmentId, summary: 'x', log: '402 Payment Required', stopped: true });
  assert.equal(f2.recommendation.auto, false);
  assert.match(f2.job.summary, /recovery budget used \(1\/1\)/);
});

test('pre-authorized: a credits failure is redirected by Hermes at once, failed agent excluded', async () => {
  const s = setup();
  const id = s.assessor.submit(s.pkg({ authorization: { by: 'claude', dispatch: true, recovery: { maxAttempts: 2 } } })).job.id;
  await s.assessor.run(id);
  const f = await s.assessor.failure({ assessmentId: id, summary: 'worker stopped', log: 'OpenRouter 402 Payment Required', exitCode: 1, stopped: true });
  assert.equal(f.recommendation.failureClass, 'credits');
  assert.equal(f.recommendation.auto, true);
  assert.equal(f.recovery.decision, 'reassign');
  const r = await s.assessor.run(f.recovery.assessmentId);
  assert.equal(r.job.state, 'dispatched');
  assert.deepEqual(s.dispatched, ['codex', 'pi']);
  assert.ok(s.types().includes('orchestrator.decision'), 'the automatic decision is recorded');
});

test('credits wait without pre-authorization and reassign with it at high impact; high-impact task failures wait', async () => {
  const s = setup();
  const id = s.assessor.submit(s.pkg()).job.id;
  await s.assessor.run(id);
  const f = await s.assessor.failure({ assessmentId: id, summary: 'x', log: '402 Payment Required', stopped: true });
  assert.equal(f.recommendation.auto, false);
  assert.equal(f.job.state, 'awaiting-orchestrator');
  assert.deepEqual(s.dispatched, ['codex']);

  const highImpact = { impact: 'high', routine: false, authorization: { by: 'claude', dispatch: true, recovery: { maxAttempts: 2 } } };
  const s2 = setup();
  const id2 = s2.assessor.submit(s2.pkg(highImpact)).job.id;
  await s2.assessor.run(id2);
  const f2 = await s2.assessor.failure({ assessmentId: id2, summary: 'x', log: 'API error (status 402 Payment Required): usage balance exhausted', stopped: true });
  assert.equal(f2.recommendation.auto, true);
  assert.equal(f2.recovery.decision, 'reassign');
  assert.equal((await s2.assessor.run(f2.recovery.assessmentId)).job.state, 'dispatched');
  assert.deepEqual(s2.dispatched, ['codex', 'pi']);

  const s3 = setup();
  const id3 = s3.assessor.submit(s3.pkg(highImpact)).job.id;
  await s3.assessor.run(id3);
  const f3 = await s3.assessor.failure({ assessmentId: id3, summary: 'Tests failed', exitCode: 1, stopped: true });
  assert.equal(f3.recommendation.failureClass, 'task');
  assert.equal(f3.recommendation.auto, false);
  assert.equal(f3.job.state, 'awaiting-orchestrator');
});

test('a short rate limit is retried on the same worker after the reset, by the tick', async () => {
  let now = NOW;
  const s = setup();
  const runner = createTestAssessor({ store: s.store, cache: s.cache, now: () => now, owner: 'r', record: (e) => { s.events.push(e); return { ok: true, event: e }; },
    readCaps: () => ({ ...caps(), generatedAt: new Date(now).toISOString() }), readRegistryVersion: () => null, readRegistrySnapshot: () => registrySnapshot(s.f.fleet.lanes), readFleet: readProjectFleet, readEvents: () => [],
    aa: async () => ({ ok: false, error: 'no_credentials' }), modelgrep: mgOk, jev: jevAccept, dispatch: async ({ lane }) => { s.dispatched.push(lane.agent); return { ok: true }; }, inbox: () => {} });
  const id = runner.submit(s.pkg({ authorization: { by: 'claude', dispatch: true, recovery: { maxAttempts: 2 } } })).job.id;
  await runner.run(id);
  const f = await runner.failure({ assessmentId: id, summary: 'x', log: 'HTTP 429 rate limit; resets in ~5 min', stopped: true });
  assert.equal(f.job.state, 'awaiting-retry');
  assert.deepEqual((await runner.tick()).triggered, [], 'not before the reset');
  now += 7 * 60e3;
  const t = await runner.tick();
  assert.match(t.triggered[0].reason, /scheduled rate_limit recovery/);
});

test('orchestrator can overrule a JEV escalation for one task; recorded as an override, never cached', async () => {
  const s = setup({ jev: async () => ({ ok: true, verdict: 'escalate', probability: 0.5 }), config: { assessor: { advisoryRoutine: false } } });
  const id = s.assessor.submit(s.pkg()).job.id;
  const held = await s.assessor.run(id);
  assert.equal(held.job.state, 'awaiting-orchestrator');
  const override = { assessmentId: id, decision: 'authorize', agent: held.job.steps.local.proposed.agent, by: 'claude' };
  assert.equal(s.assessor.decide({ ...override, by: 'hermes (pre-authorized by claude)', note: 'x' }).ok, false);
  assert.equal(s.assessor.decide(override).error, 'a note is required to overrule JEV');
  const d = s.assessor.decide({ ...override, note: 'low-risk report task; chosen reviewer' });
  assert.equal(d.ok, true);
  const r = await s.assessor.run(id);
  assert.equal(r.job.state, 'dispatched');
  assert.equal(r.job.steps.jev.via, 'orchestrator-override');
  assert.equal(r.job.steps.jev.jevOutcome, 'escalate');
  assert.match(r.job.summary, /JEV escalate p=0\.5, overruled by claude/);
  assert.doesNotMatch(r.job.summary, /JEV accept/);
  assert.equal(Object.keys(s.store.readPolicies().policies || {}).length, 0, 'an override never becomes a reusable policy');
  assert.equal(s.assessor.decide({ ...override, note: 'again' }).ok, false);
});
