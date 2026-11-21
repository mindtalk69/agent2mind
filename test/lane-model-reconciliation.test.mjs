import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mergeFleet, applyPlan } from '../src/strategy.mjs';
import { assignmentForTask, draftPlan, validatePlan } from '../src/plan.mjs';

const now = Date.parse('2026-11-21T12:00:00Z');
const verifiedAt = '2026-11-20T12:00:00Z';
const lane = { agent: 'codex', lane: 'core', model: 'old', verifiedAt, verified: '2026-11-20', capabilities: ['core'] };
const generated = (model) => ({ lanes: [{ ...lane, model, verified: '2026-11-21' }] });
const worker = { id: 'codex', lane: 'core', model: 'old', liveModel: 'old', verifiedAt, capabilities: ['core'], ready: true, dispatchable: true };
const task = (impact) => ({ id: 'T1', objective: 'Implement', files: ['src/example.mjs'], acceptance: ['works'], verify: 'npm test', capabilities: ['core'], impact, assessment: { outcome: 'accept' } });
const plan = (impact) => draftPlan({ id: 'reconciliation', objective: 'Safe assignment', tasks: [task(impact)] }, { now });

function temp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-reconciliation-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('Apply clears verification for changed pins and repeated Apply cannot reverify them', (t) => {
  const file = path.join(temp(t), 'fleet.json');
  const before = JSON.stringify({ lanes: [lane] });
  fs.writeFileSync(file, before);
  const merged = mergeFleet(before, generated('new'));
  const result = applyPlan({ changes: [{ file, before, after: JSON.stringify(merged) }] }, { confirm: true });
  assert.equal(result.applied, true);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).lanes[0];
  assert.equal(saved.model, 'new');
  assert.equal(saved.verifiedAt, undefined);
  assert.equal(saved.verified, null);
  assert.match(saved.staleReason, /model changed from old to new; reverify required/);
  const repeated = mergeFleet(JSON.stringify({ lanes: [saved] }), generated('new')).lanes[0];
  assert.equal(repeated.verifiedAt, undefined);
  assert.equal(repeated.verified, null);
  assert.equal(repeated.staleReason, saved.staleReason);
  assert.equal(assignmentForTask(task('high'), [{ ...worker, ...repeated, verifiedAt: repeated.verifiedAt, liveModel: 'new' }], { now }).status, 'unassigned');
});

test('unchanged pins preserve verification and clear stale reasons only after re-verification', () => {
  const previous = { ...lane, staleReason: 'old reason' };
  const merged = mergeFleet(JSON.stringify({ lanes: [previous] }), generated('old')).lanes[0];
  assert.equal(merged.verifiedAt, verifiedAt);
  assert.equal(merged.verified, '2026-11-20');
  assert.equal(merged.staleReason, undefined);
});

test('fleet pins do not hide live drift: high impact blocks, routine assigns or queues', () => {
  const fleet = { lanes: [{ ...lane, model: 'pinned' }] };
  for (const live of [{ liveModel: 'observed' }, { liveModel: undefined, capacity: { liveModel: 'observed' } }]) {
    const observed = { ...worker, ...live };
    const before = structuredClone(observed);
    const high = validatePlan(plan('high'), { workers: [observed], fleet, now });
    assert.equal(high.assignments.T1.status, 'unassigned');
    assert.match(high.blocking.find((f) => f.code === 'no-eligible-lane').detail, /core.*pinned.*differs.*observed/);
    for (const busy of [false, true]) {
      const routine = validatePlan(plan('routine'), { workers: [{ ...observed, busy }], fleet, now });
      assert.equal(routine.ok, true);
      assert.equal(routine.assignments.T1.status, busy ? 'queued' : 'assigned');
      assert.match(routine.advisory.find((f) => f.code === 'lane-stale').detail, /core.*pinned.*differs.*observed/);
    }
    assert.deepEqual(observed, before);
  }
  const unknown = { ...worker, liveModel: undefined };
  const high = validatePlan(plan('high'), { workers: [unknown], fleet, now });
  assert.equal(high.assignments.T1.status, 'unassigned');
  assert.match(high.blocking.find((f) => f.code === 'no-eligible-lane').detail, /live model is unknown/);
});

test('plan reports Apply staleness even when the live model already matches the new pin', () => {
  const staleReason = 'model changed from old to new; reverify required';
  const fleet = { lanes: [{ ...lane, model: 'new', verifiedAt: undefined, verified: null, staleReason }] };
  const observed = { ...worker, liveModel: 'new' };
  const high = validatePlan(plan('high'), { workers: [observed], fleet, now });
  assert.equal(high.assignments.T1.status, 'unassigned');
  assert.match(high.blocking.find((f) => f.code === 'no-eligible-lane').detail, /model changed from old to new; reverify required/);
  const routine = validatePlan(plan('routine'), { workers: [observed], fleet, now });
  assert.equal(routine.ok, true);
  assert.match(routine.advisory.find((f) => f.code === 'lane-stale').detail, /model changed from old to new; reverify required/);
});

test('lane CLI exposes mismatch and staleness, then clears saved reason on reverify', (t) => {
  const root = temp(t);
  fs.mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  fs.mkdirSync(path.join(root, '.codex'));
  fs.mkdirSync(path.join(root, 'bin'));
  fs.writeFileSync(path.join(root, 'bin', 'codex'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(root, '.codex', 'config.toml'), 'model = "observed"\nmodel_provider = "fixture"\n');
  const file = path.join(root, 'docs', 'agents', 'fleet.json');
  const original = JSON.stringify({ lanes: [{ ...lane, staleReason: 'model changed; reverify required' }] });
  fs.writeFileSync(file, original);
  const env = { ...process.env, AGENT2MIND_AGENT_HOME: root, AGENT2MIND_STATE: path.join(root, 'state'), AGENT2MIND_PROJECT_ROOTS: path.join(root, 'projects'), AGENT2MIND_DISPATCH: path.join(root, 'missing-dispatch'), PATH: path.join(root, 'bin') + path.delimiter + process.env.PATH };
  const run = (...flags) => {
    const result = spawnSync(process.execPath, ['src/cli.mjs', 'lane', root, '--lane', 'core', ...flags], { env, encoding: 'utf8' });
    assert.ok([0, 2].includes(result.status), result.stderr);
    return flags.includes('--json') ? JSON.parse(result.stdout) : result.stdout;
  };
  const view = run('--json');
  assert.equal(view.model, 'old');
  assert.equal(view.freshness.verifiedAt, verifiedAt);
  assert.equal(view.freshness.liveModel, 'observed');
  assert.equal(view.modelMismatch, true);
  assert.match(view.staleReason, /configured model old differs from live model observed/);
  const text = run();
  assert.match(text, /modelMismatch: true/);
  assert.match(text, /staleReason: .*configured model old differs from live model observed/);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  const verified = run('--json', '--reverify');
  assert.equal(verified.modelMismatch, false);
  assert.equal(verified.staleReason, null);
  assert.equal(verified.freshness.stale, false);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).lanes[0];
  assert.equal(saved.model, 'observed');
  assert.ok(Number.isFinite(Date.parse(saved.verifiedAt)));
  assert.equal(saved.staleReason, undefined);
  assert.equal(fs.readFileSync(verified.verificationBackup, 'utf8'), original);
});
