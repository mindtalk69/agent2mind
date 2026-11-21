import test from 'node:test';
import assert from 'node:assert/strict';
import { laneFreshness } from '../src/capacity.mjs';
import { assignmentForTask, validatePlan, draftPlan, dispatchGate } from '../src/plan.mjs';

const now = Date.parse('2026-11-21T12:00:00Z');
const worker = { id: 'codex', lane: 'core', capabilities: ['core'], model: 'configured', liveModel: 'configured', verifiedAt: new Date(now - 86400000).toISOString(), ready: true, dispatchable: true };
const task = { id: 'T1', objective: 'Implement', files: ['src/a.mjs'], acceptance: ['works'], verify: 'npm test', capabilities: ['core'], impact: 'high', assessment: { outcome: 'accept' } };
const plan = (impact = 'high') => draftPlan({ id: 'freshness', objective: 'Safe assignment', tasks: [{ ...task, impact }] }, { now });

test('same model with fresh verification is eligible', () => {
  assert.equal(laneFreshness(worker, { liveModel: worker.liveModel, now }).stale, false);
  assert.equal(assignmentForTask(task, [worker], { now }).status, 'assigned');
});

test('changed model blocks high impact and names lane and reason', () => {
  const changed = { ...worker, liveModel: 'replacement' };
  const result = validatePlan(plan(), { workers: [changed], now });
  const finding = result.blocking.find((f) => f.code === 'no-eligible-lane');
  assert.match(finding.detail, /lane "core".*configured.*replacement/);
  assert.equal(assignmentForTask(task, [changed], { now }).status, 'unassigned');
});

test('missing, invalid, future and expired verification are stale', () => {
  for (const verifiedAt of [undefined, 'invalid', new Date(now + 1).toISOString(), new Date(now - 15 * 86400000).toISOString()]) {
    assert.equal(laneFreshness({ ...worker, verifiedAt }, { liveModel: worker.liveModel, now }).stale, true);
  }
  assert.equal(laneFreshness(worker, { now }).stale, true, 'unknown live model is stale');
});

test('freshness window defaults to 14 days and accepts policy override', () => {
  const old = { ...worker, verifiedAt: new Date(now - 15 * 86400000).toISOString() };
  assert.equal(assignmentForTask(task, [old], { now }).status, 'unassigned');
  assert.equal(assignmentForTask(task, [old], { now: new Date(now).toISOString() }).status, 'unassigned');
  assert.equal(validatePlan(plan(), { workers: [old], policy: { freshnessDays: 30 }, now }).assignments.T1.status, 'assigned');
  assert.equal(laneFreshness(old, { liveModel: old.liveModel, freshnessDays: -1, now }).stale, true);
});

test('routine stale lanes produce advisory and remain assignable without mutation', () => {
  const stale = { ...worker, verifiedAt: undefined };
  const before = { ...stale };
  const result = validatePlan(plan('routine'), { workers: [stale], now });
  assert.equal(result.ok, true);
  assert.equal(result.assignments.T1.status, 'assigned');
  assert.match(result.advisory.find((f) => f.code === 'lane-stale').detail, /core.*verifiedAt is missing/);
  assert.deepEqual(stale, before);
});

test('fleet metadata feeds eligibility and dispatch rechecks live changes', () => {
  const fleet = { lanes: [{ agent: worker.id, lane: worker.lane, capabilities: ['core'], model: worker.model }], policy: { freshnessDays: 14 } };
  assert.equal(validatePlan(plan(), { workers: [worker], fleet, now }).assignments.T1.status, 'unassigned');
  const authorized = { ...plan(), state: 'authorized', authorization: { by: 'lead', revision: 1 }, assessments: [{ outcome: 'accept', source: 'jev', revision: 1 }] };
  const result = dispatchGate(authorized, { taskId: 'T1', workers: [{ ...worker, liveModel: 'new' }], at: now });
  assert.equal(result.ok, false);
  assert.match(result.blockers[0].detail, /core.*differs/);
});

test('lane CLI reads without writes and explicitly reverifies with a private backup', async (t) => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-freshness-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  fs.mkdirSync(path.join(root, '.codex'));
  fs.mkdirSync(path.join(root, 'bin'));
  fs.writeFileSync(path.join(root, 'bin', 'codex'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(root, '.codex', 'config.toml'), 'model = "observed-model"\nmodel_provider = "fixture"\n');
  const file = path.join(root, 'docs', 'agents', 'fleet.json');
  const original = JSON.stringify({ lanes: [{ agent: 'codex', lane: 'core', capabilities: ['core'], model: 'old-model' }] });
  fs.writeFileSync(file, original);
  const env = { ...process.env, AGENT2MIND_AGENT_HOME: root, AGENT2MIND_STATE: path.join(root, 'state'), AGENT2MIND_PROJECT_ROOTS: path.join(root, 'projects'), AGENT2MIND_DISPATCH: path.join(root, 'missing-dispatch'), PATH: path.join(root, 'bin') + path.delimiter + process.env.PATH };
  const run = (...flags) => {
    const result = spawnSync(process.execPath, ['src/cli.mjs', 'lane', root, '--lane', 'core', '--json', ...flags], { env, encoding: 'utf8' });
    assert.ok([0, 2].includes(result.status), result.stderr);
    return JSON.parse(result.stdout);
  };
  const read = run();
  assert.equal(read.freshness.liveModel, 'observed-model');
  assert.equal(read.freshness.stale, true);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  const verified = run('--reverify');
  assert.equal(verified.freshness.stale, false);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).lanes[0];
  assert.equal(saved.model, 'observed-model');
  assert.ok(Number.isFinite(Date.parse(saved.verifiedAt)));
  assert.equal(fs.readFileSync(verified.verificationBackup, 'utf8'), original);
  assert.equal(fs.statSync(verified.verificationBackup).mode & 0o777, 0o600);
});
