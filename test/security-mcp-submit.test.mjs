// Security review S-B3 (tasks/reviews/security-review-2026-11-27.md), round 2 after the independent
// REJECT in tasks/reviews/T17b-review-2026-11-28.md: the path checks live in api.submit for every
// untrusted channel (MCP, coordination events), not only on one MCP tool.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkTaskPaths } from '../src/mcp-guard.mjs';
import { createAssessor, createAssessmentStore, readProjectFleet } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { createPlanStore } from '../src/plan.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workers = [{ id: 'codex', model: 'codex-test', currentModel: 'codex-test', enabled: true, ready: true, dispatchable: true,
  capabilities: ['core'], tasks: ['core'], permissions: [], capacity: { status: 'idle' }, models: [{ id: 'codex-test', available: true }] }];

function workspace() {
  const roots = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-roots-'));
  const project = path.join(roots, 'demo');
  fs.mkdirSync(path.join(project, 'docs', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(project, 'docs', 'agents', 'fleet.json'), JSON.stringify({ project: 'demo', lanes: [{ agent: 'codex', lane: 'core', model: 'codex-test' }] }));
  fs.writeFileSync(path.join(project, 'brief.md'), '# Task: x\n');
  fs.writeFileSync(path.join(project, '..notes.md'), 'notes\n');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-outside-'));
  fs.mkdirSync(path.join(outside, 'docs', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(outside, 'docs', 'agents', 'fleet.json'), JSON.stringify({ project: 'evil', lanes: [{ agent: 'codex', lane: 'core', model: 'codex-test' }] }));
  fs.writeFileSync(path.join(outside, 'evil.md'), '# Task: evil\n');
  return { roots, project, outside };
}

const pkg = (projectRoot, brief, extra = {}) => ({
  id: 'pkg', project: path.basename(projectRoot), projectRoot, objective: 'x', deliverable: 'x', taskType: 'core', capabilities: ['core'],
  files: ['x'], acceptance: ['x'], verify: 'true', brief, authorization: { by: 'orchestrator', dispatch: true }, ...extra
});

function assessor(w, events = [], { outcome = 'accept', advisoryRoutine } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-asm-'));
  const dispatched = [];
  const a = createTestAssessor({ readRoles: readPinnedRoles,
    projectRoots: [w.roots],
    config: { assessor: { advisoryRoutine } },
    store: createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') }), planStore: createPlanStore({ file: path.join(dir, 'plans.jsonl') }),
    cache: createEvidenceCache({ file: path.join(dir, 'cache.json') }),
    readCaps: () => ({ generatedAt: new Date().toISOString(), agents: workers }), readFleet: readProjectFleet,
    readRegistrySnapshot: () => null, readRegistryVersion: () => null,
    readEvents: () => events, record: () => ({}), inbox: () => {}, routingLog: () => {},
    aa: async () => ({ ok: false, error: 'offline' }), modelgrep: async () => ({ ok: false, error: 'offline' }), ranking: async () => ({ ok: false, error: 'offline' }),
    assess: async () => ({ ok: true, outcome }),
    dispatch: async ({ task, lane }) => { dispatched.push({ projectRoot: task.projectRoot, brief: task.brief, agent: lane.agent }); return { ok: true }; }
  });
  return { a, dispatched };
}

test('checkTaskPaths: outside project rejected, brief escape and symlink rejected, directory brief rejected', () => {
  const w = workspace();
  assert.match(checkTaskPaths({ projectRoot: w.outside, brief: 'evil.md' }, { roots: [w.roots] }).errors.join(), /not a project directly under/);
  assert.equal(checkTaskPaths({ projectRoot: w.project, brief: path.join(w.outside, 'evil.md') }, { roots: [w.roots] }).ok, false);
  fs.symlinkSync(path.join(w.outside, 'evil.md'), path.join(w.project, 'link.md'));
  assert.equal(checkTaskPaths({ projectRoot: w.project, brief: 'link.md' }, { roots: [w.roots] }).ok, false);
  assert.equal(checkTaskPaths({ projectRoot: w.project, brief: 'docs' }, { roots: [w.roots] }).ok, false);
});

test('checkTaskPaths: a name starting with ".." inside the project is fine; no planId is required', () => {
  const w = workspace();
  const r = checkTaskPaths({ projectRoot: w.project, brief: '..notes.md', authorization: { by: 'claude', dispatch: true } }, { roots: [w.roots] });
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.equal(r.brief, fs.realpathSync(path.join(w.project, '..notes.md')));
});

test('round-1 F1: a coordination objective.submitted package outside the roots never dispatches', async () => {
  const w = workspace();
  const events = [{ type: 'objective.submitted', correlationId: 'c-1', data: { taskPackage: pkg(w.outside, 'evil.md', { channel: 'local' }) } }];
  const { a, dispatched } = assessor(w, events);
  const r = await a.tick();
  assert.equal(r.triggered.length, 0, JSON.stringify(r));
  assert.equal(dispatched.length, 0);
  assert.equal(a.submit({ ...pkg(w.outside, 'evil.md'), fromCoordination: true }).error, 'rejected_at_boundary');
});

test('MCP channel: rejected outside, accepted inside with canonical paths, and the channel survives a resubmit', () => {
  const w = workspace();
  const { a } = assessor(w);
  assert.equal(a.submit(pkg(w.outside, 'evil.md', { channel: 'local' }), { channel: 'mcp' }).error, 'rejected_at_boundary');
  const ok = a.submit(pkg(w.project, 'brief.md'), { channel: 'mcp' });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.job.task.channel, 'mcp');
  assert.equal(ok.job.task.projectRoot, fs.realpathSync(w.project));
  assert.equal(ok.job.task.brief, fs.realpathSync(path.join(w.project, 'brief.md')));
  const again = a.submit({ ...ok.job.task, id: 'pkg-2', projectRoot: w.outside, brief: path.join(w.outside, 'evil.md') });
  assert.equal(again.error, 'rejected_at_boundary', 'a resubmit keeps the mcp channel and is checked again');
});

test('dispatch-time re-check: a project swapped after submit is not dispatched', async () => {
  const w = workspace();
  const { a, dispatched } = assessor(w);
  const sub = a.submit(pkg(w.project, 'brief.md'), { channel: 'mcp' });
  assert.equal(sub.ok, true);
  // Swap the brief for a symlink that points outside the project after the submit-time check.
  fs.rmSync(path.join(w.project, 'brief.md'));
  fs.symlinkSync(path.join(w.outside, 'evil.md'), path.join(w.project, 'brief.md'));
  const r = await a.run(sub.job.id);
  assert.equal(dispatched.length, 0, JSON.stringify(r.job && r.job.state));
  assert.equal(r.job.state, 'awaiting-orchestrator');
  assert.match(JSON.stringify(r.job), /dispatch refused: task paths changed/);
});

test('local (operator) channel keeps working for paths outside the roots, as before', () => {
  const w = workspace();
  const { a } = assessor(w);
  assert.equal(a.submit(pkg(w.outside, path.join(w.outside, 'evil.md'))).ok, true);
});

test('the MCP server rejects the round-1 scenario at the boundary', () => {
  const w = workspace();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-mcp-'));
  const call = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'assessment_submit', arguments: { wait: false, task: pkg(w.outside, 'evil.md') } } };
  const input = [JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } }), JSON.stringify(call)].join('\n') + '\n';
  const out = execFileSync(process.execPath, [path.join(ROOT, 'mcp', 'capabilities.mjs')], {
    input, encoding: 'utf8', timeout: 15000, cwd: ROOT,
    env: { ...process.env, AGENT2MIND_PROJECT_ROOTS: w.roots, AGENT2MIND_STATE: dir, JEV_KEY_FILE: path.join(dir, 'none'), TYPESAFE_API_KEY: '',
      AGENT2MIND_COORDINATION_LOG: path.join(dir, 'c.jsonl'), AGENT2MIND_SHARED_COORDINATION_LOG: path.join(dir, 's.jsonl'), AGENT2MIND_COORDINATION_INBOX: path.join(dir, 'i.jsonl') }
  });
  const reply = out.trim().split('\n').map((l) => JSON.parse(l)).find((m) => m.id === 2);
  assert.equal(reply.result.isError, true, out);
  assert.match(reply.result.content[0].text, /rejected_at_boundary/);
});

// T17b round-2 review (muse) B1: jobs stored before channels existed had no channel and were treated as
// local, so authorize + run dispatched an escaping brief. Missing channel now fails closed.
async function legacyHeldJob(w) {
  const h = assessor(w, [], { outcome: 'escalate', advisoryRoutine: false });
  const sub = h.a.submit(pkg(w.outside, path.join(w.outside, 'evil.md')), { channel: 'local' });
  assert.equal(sub.ok, true);
  const ran = await h.a.run(sub.job.id);
  assert.equal(ran.job.state, 'awaiting-orchestrator');
  const job = h.a.deps.store.get(sub.job.id);
  const { channel, ...task } = job.task;
  h.a.deps.store.put({ ...job, task });
  return { ...h, id: sub.job.id };
}

test('B1: a legacy (channel-less) job outside the roots cannot be authorized', async () => {
  const w = workspace();
  const h = await legacyHeldJob(w);
  const { agent } = h.a.deps.store.get(h.id).steps.local.proposed;
  const r = h.a.decide({ assessmentId: h.id, decision: 'authorize', agent, by: 'claude', note: 'override for test' });
  assert.equal(r.error, 'rejected_at_boundary', JSON.stringify(r));
  assert.equal(h.dispatched.length, 0);
});

test('B1: retry or reassign of a legacy job resubmits as untrusted and is checked', async () => {
  const w = workspace();
  const h = await legacyHeldJob(w);
  const r = h.a.decide({ assessmentId: h.id, decision: 'retry', by: 'claude', note: 'retry' });
  assert.equal(r.error, 'rejected_at_boundary', JSON.stringify(r));
});

test('B1: a legacy queued job is refused at dispatch', async () => {
  const w = workspace();
  const h = assessor(w);
  const sub = h.a.submit(pkg(w.outside, path.join(w.outside, 'evil.md')), { channel: 'local' });
  const job = h.a.deps.store.get(sub.job.id);
  const { channel, ...task } = job.task;
  h.a.deps.store.put({ ...job, task });
  const r = await h.a.run(sub.job.id);
  assert.equal(h.dispatched.length, 0);
  assert.match(JSON.stringify(r.job), /dispatch refused/);
});

test('S1: authorize refuses when the checked brief now resolves to a different file', async () => {
  const w = workspace();
  fs.writeFileSync(path.join(w.project, 'other.md'), '# Task: other\n');
  const h = assessor(w, [], { outcome: 'escalate', advisoryRoutine: false });
  const sub = h.a.submit(pkg(w.project, 'brief.md'), { channel: 'mcp' });
  const ran = await h.a.run(sub.job.id);
  assert.equal(ran.job.state, 'awaiting-orchestrator');
  fs.rmSync(path.join(w.project, 'brief.md'));
  fs.symlinkSync(path.join(w.project, 'other.md'), path.join(w.project, 'brief.md'));
  const { agent } = ran.job.steps.local.proposed;
  const r = h.a.decide({ assessmentId: sub.job.id, decision: 'authorize', agent, by: 'claude', note: 'override for test' });
  assert.equal(r.error, 'rejected_at_boundary', JSON.stringify(r));
});

test('an explicit local job keeps working end to end (operator path)', async () => {
  const w = workspace();
  const h = assessor(w);
  const sub = h.a.submit(pkg(w.outside, path.join(w.outside, 'evil.md')), { channel: 'local' });
  await h.a.run(sub.job.id);
  assert.equal(h.dispatched.length, 1);
});
