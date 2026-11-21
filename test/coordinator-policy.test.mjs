import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveCoordinators, assignmentForTask, draftPlan, validatePlan,
  applyValidation, authorizePlan, dispatchGate
} from '../src/plan.mjs';
import { fleetJson, mergeFleet } from '../src/strategy.mjs';

const policy = { coordinators: ['hermes', 'jev'] };
const worker = (id) => ({ id, model: 'fixture-model', lane: 'core', capabilities: ['core'], ready: true });
const task = { id: 'T1', objective: 'Implement', taskType: 'core', capabilities: ['core'], files: ['src/example.mjs'], acceptance: ['works'], verify: 'npm test' };
const plan = () => draftPlan({ id: 'coordinator-policy', objective: 'Implement', tasks: [task] });

test('coordinator defaults and explicit worker opt-in', () => {
  for (const value of [undefined, null, {}, { coordinators: null }]) {
    const result = resolveCoordinators(value);
    assert.equal(result.error, null);
    assert.deepEqual([...result.coordinators], ['claude', 'hermes', 'jev']);
    assert.equal(assignmentForTask(task, [worker('claude')], { policy: value }).status, 'unassigned');
  }
  assert.equal(assignmentForTask(task, [worker('claude')], { policy }).agent, 'claude');
  assert.equal(assignmentForTask(task, [worker('claude')], { coordinators: new Set(['hermes', 'jev']) }).agent, 'claude');
});

test('invalid coordinator values block validation and retain unconditional exclusions', () => {
  for (const coordinators of ['claude', {}, false, [], ['hermes'], ['jev'], ['hermes', 'jev', ''], ['hermes', 'jev', 1], ['hermes', 'jev', 'Claude'], ['hermes', 'jev', ' claude '], ['hermes', 'jev', ,]]) {
    assert.ok(resolveCoordinators({ coordinators }).error, JSON.stringify(coordinators));
    const result = validatePlan(plan(), { workers: [worker('codex')], policy: { coordinators } });
    assert.equal(result.ok, false);
    assert.ok(result.blocking.some((f) => f.code === 'invalid-coordinators'));
    for (const id of ['hermes', 'jev']) {
      assert.equal(assignmentForTask(task, [worker(id)], { policy: { coordinators } }).status, 'unassigned');
      assert.ok(resolveCoordinators({ coordinators }).coordinators.has(id));
    }
  }
});

test('non-worker lanes are blocking even under default or valid policies', () => {
  for (const id of ['hermes', 'jev']) {
    for (const effectivePolicy of [{}, policy]) {
      for (const options of [{ workers: [worker(id)] }, { fleet: { lanes: [{ agent: id }] }, workers: [worker('codex')] }]) {
        const result = validatePlan(plan(), { ...options, policy: effectivePolicy });
        assert.ok(result.blocking.some((f) => f.code === 'invalid-coordinators'));
      }
      assert.equal(assignmentForTask(task, [worker(id)], { coordinators: new Set() }).status, 'unassigned');
    }
  }
});

test('validation uses project policy and explicit overrides; dispatch rechecks policy', () => {
  const workers = [worker('claude')];
  const draft = plan();
  const fleet = { policy, lanes: [{ agent: 'claude', model: 'fixture-model', capabilities: ['core'] }] };
  const validation = validatePlan(draft, { workers, fleet });
  assert.equal(validation.ok, true, JSON.stringify(validation.blocking));
  assert.equal(validation.assignments.T1.agent, 'claude');
  assert.equal(validatePlan(draft, { workers, fleet, policy: { coordinators: ['claude', 'hermes', 'jev'] } }).ok, false);
  assert.ok(validatePlan(draft, { workers, fleet: { ...fleet, policy: { coordinators: 'bad' } } }).blocking.some((f) => f.code === 'invalid-coordinators'));
  const authorized = authorizePlan(applyValidation(draft, validation), { by: 'fixture-lead' }).plan;
  assert.equal(dispatchGate(authorized, { taskId: 'T1', workers, policy }).ok, true);
  assert.equal(dispatchGate(authorized, { taskId: 'T1', workers }).ok, false);
  assert.equal(dispatchGate(authorized, { taskId: 'T1', workers, policy: { coordinators: [] } }).ok, false);
  assert.equal(dispatchGate(authorized, { taskId: 'T1', policy }).ok, true);
  assert.equal(dispatchGate(authorized, { taskId: 'T1' }).ok, false, 'cached assignments must honor the current coordinator policy');
  for (const id of ['hermes', 'jev']) {
    const tampered = structuredClone(authorized);
    tampered.tasks[0].assignment.agent = id;
    assert.equal(dispatchGate(tampered, { taskId: 'T1', policy }).ok, false);
  }
});

test('fleet generation and regeneration preserve coordinator policy and aligned exclusions', () => {
  const strategy = { agents: [], projects: { demo: { agents: [] } }, policy: { exclude: ['claude'] } };
  const scan = { agents: [], projects: [] };
  const generated = fleetJson(strategy, 'demo', scan);
  assert.equal(generated.policy.coordinators, undefined);
  assert.deepEqual(generated.policy.exclude, ['claude']);
  const global = fleetJson({ ...strategy, policy: { ...strategy.policy, ...policy } }, 'demo', scan);
  assert.deepEqual(global.policy.coordinators, policy.coordinators);
  assert.deepEqual(global.policy.exclude, policy.coordinators);
  const project = fleetJson({ ...strategy, projects: { demo: { agents: [], policy } } }, 'demo', scan);
  assert.deepEqual(project.policy.coordinators, policy.coordinators);
  const old = JSON.stringify({ lanes: [], policy: { ...policy, exclude: policy.coordinators } });
  const merged = mergeFleet(old, generated);
  assert.deepEqual(merged.policy.coordinators, policy.coordinators);
  assert.deepEqual(merged.policy.exclude, policy.coordinators);
  const override = mergeFleet(old, { ...generated, policy: { coordinators: ['claude', 'hermes', 'jev'] } });
  assert.deepEqual(override.policy.exclude, ['claude', 'hermes', 'jev']);
  assert.equal(fleetJson({ ...strategy, projects: { demo: { agents: [], policy: { coordinators: 'invalid' } } } }, 'demo', scan).policy.coordinators, 'invalid');
});
