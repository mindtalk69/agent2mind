import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { briefCommitted } from '../src/brief-precheck.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';

function tempRepo(t, parent = os.tmpdir()) {
  const projectRoot = fs.mkdtempSync(path.join(parent, 'a2m-brief-committed-'));
  t.after(() => fs.rmSync(projectRoot, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', projectRoot, ...args], { stdio: 'pipe' });
  const write = (file, contents) => {
    const target = path.join(projectRoot, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  };
  git('init', '--quiet');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Test');
  write('tasks/brief.md', '# Brief\n');
  git('add', '--', '.');
  git('commit', '--quiet', '-m', 'base');
  return { projectRoot, git, write };
}

function task(projectRoot, overrides = {}) {
  return {
    id: 'brief-committed', project: 'test', projectRoot, objective: 'Verify brief',
    deliverable: 'Evidence', acceptance: ['Tests pass'], files: ['src/a.mjs'],
    verify: 'node --test', taskType: 'core', brief: 'tasks/brief.md',
    authorization: { by: 'claude', dispatch: true }, ...overrides
  };
}

function assessor(projectRoot, dispatched, { agents = ['codex'], record = () => ({}) } = {}) {
  const store = createAssessmentStore({ file: path.join(projectRoot, 'jobs.jsonl') });
  return { store, assessor: createAssessor({
    store,
    readRoles: readPinnedRoles,
    readCaps: () => ({ generatedAt: new Date().toISOString(), agents: agents.map((id) => ({
      id, enabled: true, ready: true, dispatchable: true, currentModel: 'test-model',
      models: [{ id: 'test-model', available: true }]
    })) }),
    readFleet: () => ({ ok: true, assignmentSource: 'local', policy: { exclude: [] },
      lanes: agents.map((agent) => ({ agent, lane: 'core', model: 'test-model' })) }),
    readRegistrySnapshot: () => null,
    readEvents: () => [], record,
    aa: async () => ({ ok: false, error: 'offline' }),
    modelgrep: async () => ({ ok: false, error: 'offline' }),
    jev: async () => ({ ok: true, outcome: 'accept', probability: 0.9, provider: 'jev', model: 'test' }),
    dispatch: (input) => { dispatched.push(input); return { ok: true, ref: 'run', branch: 'test' }; }
  }) };
}

test('accepts a brief committed at its base', async (t) => {
  const { projectRoot, git } = tempRepo(t);
  const base = git('rev-parse', 'HEAD').toString().trim();
  assert.deepEqual(await briefCommitted({ projectRoot, brief: 'tasks/brief.md', base }), { ok: true });
});

test('blocks a working-tree-only brief before dispatch', async (t) => {
  const { projectRoot, git, write } = tempRepo(t);
  write('tasks/new-brief.md', '# Uncommitted\n');
  const base = git('rev-parse', 'HEAD').toString().trim();
  const dispatched = [];
  const { assessor: a, store } = assessor(projectRoot, dispatched);
  const submitted = a.submit(task(projectRoot, { brief: 'tasks/new-brief.md', base }), { channel: 'local' });
  await a.tick(submitted.job.id);
  const result = store.get(submitted.job.id);
  assert.equal(result.state, 'blocked');
  assert.match(result.summary, new RegExp(`brief tasks/new-brief\\.md is not committed at ${base}:`));
  assert.equal(dispatched.length, 0);
});

test('dispatches a synthetic generated review brief outside projectRoot', async (t) => {
  const { projectRoot, git } = tempRepo(t);
  const base = git('rev-parse', 'HEAD').toString().trim();
  const dispatched = [];
  const { assessor: a, store } = assessor(projectRoot, dispatched);
  const brief = path.join(os.tmpdir(), `a2m-review-brief-${Date.now()}-${Math.random()}.md`);
  t.after(() => fs.rmSync(brief, { force: true }));
  fs.writeFileSync(brief, '# Generated review brief\n', { mode: 0o600 });
  const submitted = a.submit(task(projectRoot, {
    id: 'generated-review', taskType: 'review', brief, base
  }), { channel: 'local', generatedBrief: true });
  await a.tick(submitted.job.id);
  assert.equal(store.get(submitted.job.id).state, 'dispatched', JSON.stringify(store.get(submitted.job.id)));
  assert.equal(store.get(submitted.job.id).task.generatedBrief, true);
  assert.equal(fs.statSync(brief).mode & 0o777, 0o600);
  assert.equal(dispatched.length, 1);
});

test('the gate-review lifecycle dispatches producer-written briefs with the real guard', async (t) => {
  for (const decision of ['retry', 'reassign']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-brief-review-gate-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const { projectRoot, git, write } = tempRepo(t, dir);
    const base = git('rev-parse', 'HEAD').toString().trim();
    write('src/a.mjs', 'export const result = true;\n');
    git('add', '--', 'src/a.mjs');
    const tree = git('write-tree').toString().trim();
    const head = git('commit-tree', tree, '-p', base, '-m', 'implementation').toString().trim();
    const implementationBranch = 'agent/codex/example';
    git('branch', implementationBranch, head);

    const lanes = [
      { agent: 'codex', model: 'implementation', provider: 'openai', capabilities: ['core'] },
      { agent: 'muse', model: 'review-one', provider: 'meta', capabilities: ['review'] },
      { agent: 'dsh', model: 'review-two', provider: 'deepseek', capabilities: ['review'] }
    ];
    const fleetPath = 'docs/agents/fleet.json';
    write(fleetPath, JSON.stringify({ lanes }));
    const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
    const dispatches = [];
    const statuses = new Map();
    let busyAgent;
    const a = createAssessor({
      store, briefCommitted, cache: createEvidenceCache({ file: null }),
      readRoles: () => ({ roles: { reviewer: { provider: 'deepseek', model: 'review-two', reviewerPolicy: 'mandatory' } } }),
      readCaps: () => ({ generatedAt: new Date().toISOString(), agents: lanes.map(({ agent, model }) => ({
        id: agent, enabled: true, ready: true, dispatchable: true, currentModel: model,
        models: [{ id: model, available: true }], capacity: { status: agent === busyAgent ? 'busy' : 'idle' }
      })) }),
      readRegistrySnapshot: () => null, readEvents: () => [], record: () => ({}), inbox: () => {}, routingLog: () => {},
      aa: async () => ({ ok: false, error: 'offline' }), modelgrep: async () => ({ ok: false, error: 'offline' }),
      ranking: async () => ({ ok: false, error: 'offline' }), assess: async () => ({ ok: true, outcome: 'accept' }),
      readRunStatus: async (_root, branch) => statuses.get(branch),
      dispatch: ({ task, lane }) => {
        const branch = `agent/${lane.agent}/${task.id}-${dispatches.length + 1}`;
        dispatches.push({ brief: task.brief, agent: lane.agent });
        return { ok: true, branch };
      }
    });

    // Start from the completed implementation, as in review-gate.test.mjs.
    const submitted = a.submit(task(projectRoot, { base }));
    assert.equal(submitted.ok, true, submitted.error);
    const implementation = store.put({ ...submitted.job, state: 'verifying', steps: {
      dispatch: { branch: implementationBranch, agent: 'codex', model: 'implementation', status: 'acknowledged' }
    } });
    const firstTick = await a.tick();
    const [reviewId] = store.get(implementation.id).steps.reviewGate.jobs;
    assert.deepEqual(firstTick.triggered, [{ id: reviewId, reason: 'review gate' }]);
    const review = store.get(reviewId);
    const { brief, reviewOf } = review.task;
    assert.ok(path.isAbsolute(brief));
    assert.ok(path.relative(fs.realpathSync(projectRoot), fs.realpathSync(brief)).startsWith(`..${path.sep}`));
    assert.equal(fs.statSync(brief).mode & 0o777, 0o600);
    assert.equal(reviewOf.assessmentId, implementation.id);
    assert.equal(reviewOf.run, implementation.run);
    assert.equal(reviewOf.base, base);
    assert.equal(reviewOf.head, head);
    assert.equal(reviewOf.agent, 'dsh');
    assert.equal(review.state, 'dispatched', review.summary);
    assert.equal(review.task.generatedBrief, true);
    assert.deepEqual(dispatches, [{ brief, agent: reviewOf.agent }]);

    const reassess = a.decide({ assessmentId: reviewId, decision: 'reassess', by: 'claude' });
    assert.equal(reassess.ok, true, reassess.error);
    await a.tick();
    const reassessed = store.get(reassess.job.id);
    assert.equal(reassessed.run, review.run + 1);
    assert.equal(reassessed.state, 'dispatched', reassessed.summary);
    assert.equal(reassessed.task.generatedBrief, true);
    assert.deepEqual(reassessed.task.reviewOf, reviewOf);
    assert.equal(dispatches.length, 2);

    statuses.set(reassessed.steps.dispatch.branch, { state: 'failed', exit: 1, commits: 0 });
    await a.tick();
    const held = store.get(implementation.id);
    assert.equal(held.state, 'awaiting-orchestrator', held.summary);
    assert.equal(held.steps.reviewGate.failureHold, reassessed.id);
    const replacement = a.decide({ assessmentId: reassessed.id, decision, by: 'claude' });
    assert.equal(replacement.ok, true, replacement.error);
    const resumed = store.get(implementation.id);
    assert.equal(resumed.state, 'verifying');
    assert.deepEqual(resumed.steps.reviewGate.jobs, [replacement.job.id]);
    assert.equal(resumed.steps.reviewGate.replaced[0].failed, reassessed.id);
    const replacementAgent = decision === 'retry' ? 'dsh' : 'muse';
    await a.tick();
    const replaced = store.get(replacement.job.id);
    assert.equal(replaced.state, 'dispatched', replaced.summary);
    assert.equal(replaced.task.reviewOf.assessmentId, implementation.id);
    assert.equal(replaced.task.reviewOf.run, implementation.run);
    assert.equal(replaced.task.reviewOf.agent, replacementAgent);
    assert.equal(replaced.task.generatedBrief, true);
    assert.equal(dispatches.length, 3);
    assert.deepEqual(dispatches.at(-1), { brief: replaced.task.brief, agent: replacementAgent });

    // A busy reviewer leaves the next assessment qualified until the fleet changes.
    busyAgent = replacementAgent;
    const queuedReassess = a.decide({ assessmentId: replaced.id, decision: 'reassess', by: 'claude' });
    assert.equal(queuedReassess.ok, true, queuedReassess.error);
    await a.tick();
    const queued = store.get(queuedReassess.job.id);
    assert.equal(queued.state, 'qualified', queued.summary);
    assert.deepEqual(queued.requires, ['capacity']);
    assert.equal(dispatches.length, 3);

    write(fleetPath, JSON.stringify({ lanes, policy: { maxConcurrentCeiling: 2 } }));
    busyAgent = undefined;
    const fleetTick = await a.tick();
    assert.deepEqual(fleetTick.triggered, [{ id: queued.id, reason: 'fleet assignment changed' }]);
    const dispatched = store.get(queued.id);
    assert.equal(dispatched.run, queued.run + 1);
    assert.equal(dispatched.state, 'dispatched', dispatched.summary);
    assert.equal(dispatched.task.generatedBrief, true);
    assert.deepEqual(dispatched.task.reviewOf, replaced.task.reviewOf);
    assert.equal(dispatches.length, 4);
    assert.deepEqual(dispatches.at(-1), { brief: replaced.task.brief, agent: replacementAgent });
  }
});

for (const [name, input, options] of [
  ['local', {}, { channel: 'local' }],
  ['package-declared local', { channel: 'local' }, {}],
  ['omitted channel', {}, {}],
  ['coordination declaring local', { channel: 'local', fromCoordination: true }, {}],
  ['MCP declaring local', { channel: 'local' }, { channel: 'mcp' }]
]) {
  test(`a ${name} core package cannot bypass the brief guard with generatedBrief`, async (t) => {
    const { projectRoot, git, write } = tempRepo(t);
    const base = git('rev-parse', 'HEAD').toString().trim();
    const dispatched = [];
    const { assessor: a, store } = assessor(projectRoot, dispatched);
    a.deps.projectRoots = [path.dirname(projectRoot)];
    fs.mkdirSync(path.join(projectRoot, 'docs', 'agents'), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, 'docs', 'agents', 'fleet.json'), '{}');
    write('tasks/uncommitted-core.md', '# Submitted core brief\n');
    const submitted = a.submit(task(projectRoot, {
      id: `submitted-core-${name}`, brief: 'tasks/uncommitted-core.md', base, generatedBrief: true, ...input
    }), options);
    assert.equal(submitted.ok, true, JSON.stringify(submitted));
    await a.tick(submitted.job.id);
    const result = store.get(submitted.job.id);
    assert.equal(result.task.generatedBrief, undefined);
    assert.equal(result.state, 'blocked');
    assert.match(result.summary, /brief .* is not committed at .*:/);
    assert.equal(dispatched.length, 0);
  });
}

test('decide keeps synthetic generated review provenance through reassess, retry, and reassign', async (t) => {
  for (const decision of ['reassess', 'retry', 'reassign']) {
    const { projectRoot, git } = tempRepo(t);
    const base = git('rev-parse', 'HEAD').toString().trim();
    const dispatched = [];
    const { assessor: a, store } = assessor(projectRoot, dispatched, { agents: ['codex', 'pi'] });
    const brief = path.join(os.tmpdir(), `a2m-review-brief-${decision}-${Date.now()}-${Math.random()}.md`);
    fs.writeFileSync(brief, '# Generated review brief\n', { mode: 0o600 });
    const original = a.submit(task(projectRoot, { id: `genuine-review-${decision}`, taskType: 'review', brief, base }),
      { channel: 'local', generatedBrief: true });
    await a.tick(original.job.id);
    const before = fs.readFileSync(brief, 'utf8');
    const replacement = a.decide({ assessmentId: original.job.id, decision, by: 'claude', note: 'probe' });
    assert.equal(replacement.ok, true, replacement.error);
    await a.tick(replacement.job.id);
    const result = store.get(replacement.job.id);
    assert.equal(result.state, 'dispatched', JSON.stringify(result));
    assert.equal(result.task.generatedBrief, true);
    assert.equal(fs.readFileSync(brief, 'utf8'), before, 'decide leaves the generated brief untouched');
    assert.equal(dispatched.length, 2);
    fs.rmSync(brief, { force: true });
  }
});

test('decide cannot restore forged generatedBrief provenance', async (t) => {
  for (const decision of ['reassess', 'retry', 'reassign']) {
    const { projectRoot, git, write } = tempRepo(t);
    const base = git('rev-parse', 'HEAD').toString().trim();
    const dispatched = [];
    const { assessor: a, store } = assessor(projectRoot, dispatched);
    write(`tasks/uncommitted-core-${decision}.md`, '# Forged core brief\n');
    const original = a.submit(task(projectRoot, {
      id: `forged-core-${decision}`, brief: `tasks/uncommitted-core-${decision}.md`, base, generatedBrief: true
    }), { channel: 'local' });
    await a.tick(original.job.id);
    assert.equal(store.get(original.job.id).state, 'blocked');
    const replacement = a.decide({ assessmentId: original.job.id, decision, by: 'claude', note: 'probe' });
    assert.equal(replacement.ok, true, replacement.error);
    await a.tick(replacement.job.id);
    const result = store.get(replacement.job.id);
    assert.equal(result.state, 'blocked', JSON.stringify(result));
    assert.equal(result.task.generatedBrief, undefined);
    assert.equal(dispatched.length, 0);
  }
});

test('fleet reassessment keeps synthetic generated-review provenance and rejects a forged marker', async (t) => {
  const { projectRoot, git, write } = tempRepo(t);
  const base = git('rev-parse', 'HEAD').toString().trim();
  const dispatched = [];
  const events = [];
  let fleetHash = 'fleet-before';
  const { assessor: a, store } = assessor(projectRoot, dispatched, {
    record: (event) => { events.push(event.type); return {}; }
  });
  a.deps.projectRoots = [path.dirname(projectRoot)];
  fs.mkdirSync(path.join(projectRoot, 'docs', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'docs', 'agents', 'fleet.json'), '{}');
  a.deps.readFleet = () => ({ ok: true, assignmentSource: 'local', hash: fleetHash, policy: { exclude: [] },
    lanes: [{ agent: 'codex', lane: 'core', model: 'test-model' }] });
  const reviewBrief = path.join(os.tmpdir(), `a2m-tick-review-${Date.now()}-${Math.random()}.md`);
  t.after(() => fs.rmSync(reviewBrief, { force: true }));
  fs.writeFileSync(reviewBrief, '# Generated review brief\n', { mode: 0o600 });
  const review = a.submit(task(projectRoot, {
    id: 'tick-generated-review', taskType: 'review', brief: reviewBrief, base
  }), { channel: 'local', generatedBrief: true });
  assert.equal(review.ok, true, JSON.stringify(review));
  assert.equal(review.job.task.channel, 'local');
  assert.equal((await a.run(review.job.id)).job.state, 'dispatched');
  const qualified = store.get(review.job.id);
  qualified.state = 'qualified';
  qualified.lease = null;
  store.put(qualified);
  fleetHash = 'fleet-after';
  events.length = 0;
  const reviewTick = await a.tick();
  assert.deepEqual(reviewTick.triggered, [{ id: review.job.id, reason: 'fleet assignment changed' }]);
  assert.equal(store.get(review.job.id).state, 'dispatched');
  assert.equal(store.get(review.job.id).task.generatedBrief, true);
  assert.equal(events.includes('objective.submitted'), false, 'tick reassessment does not emit objective.submitted');

  write('tasks/tick-forged-core.md', '# Forged core brief\n');
  fleetHash = 'fleet-forged-before';
  const forged = a.submit(task(projectRoot, {
    id: 'tick-forged-core', brief: 'tasks/tick-forged-core.md', base, generatedBrief: true
  }), { channel: 'local' });
  assert.equal(forged.ok, true, JSON.stringify(forged));
  assert.equal((await a.run(forged.job.id)).job.state, 'blocked');
  assert.equal(store.get(forged.job.id).task.generatedBrief, undefined);
  fleetHash = 'fleet-forged-after';
  const forgedTick = await a.tick();
  assert.deepEqual(forgedTick.triggered, []);
  assert.equal(store.get(forged.job.id).state, 'blocked');
  assert.equal(dispatched.length, 2);
});

test('refuses a brief modified after HEAD when no base is given', async (t) => {
  const { projectRoot, write } = tempRepo(t);
  write('tasks/brief.md', '# Modified\n');
  const result = await briefCommitted({ projectRoot, brief: 'tasks/brief.md' });
  assert.equal(result.ok, false);
});

test('refuses a path escaping projectRoot', async (t) => {
  const { projectRoot } = tempRepo(t);
  const result = await briefCommitted({ projectRoot, brief: '../outside.md' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'brief is outside projectRoot');
});

test('refuses a symlink escaping projectRoot', async (t) => {
  const { projectRoot } = tempRepo(t);
  const outside = path.join(os.tmpdir(), `a2m-outside-${Date.now()}-${Math.random()}.md`);
  fs.writeFileSync(outside, '# Outside\n');
  t.after(() => fs.rmSync(outside, { force: true }));
  fs.symlinkSync(outside, path.join(projectRoot, 'tasks', 'link.md'));
  const result = await briefCommitted({ projectRoot, brief: 'tasks/link.md' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'brief is outside projectRoot');
});
