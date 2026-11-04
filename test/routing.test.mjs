import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePlan, loadRoutingPolicy } from '../src/routing.mjs';

const scan = {
  agents: [
    { id: 'codex', ready: true, models: ['gpt-6.1-sol'] },
    { id: 'agy', ready: true, models: ['gemini-4-argon-medium'] },
    { id: 'hermes', ready: true, models: [] }
  ],
  projects: [{ name: 'demo' }]
};
const strategy = { projects: { demo: { apply: true } } };
const plan = (agents) => ({ agents, rationale: 'test' });

test('routing policy loads and validates an allowed worker plan', () => {
  assert.ok(loadRoutingPolicy());
  const out = validatePlan(plan([{ id: 'codex', model: 'gpt-6.1-sol', fallback: [] }]), scan, strategy, 'demo');
  assert.equal(out.ok, true);
  assert.equal(out.autoDispatch.allowed, false);
});

test('routing rejects coordinators, wrong models and task-type mismatches', () => {
  const coord = validatePlan(plan([{ id: 'hermes', model: 'x' }]), scan, strategy, 'demo');
  assert.equal(coord.ok, false);
  assert.match(coord.errors.join(' '), /coordinator/);

  const model = validatePlan(plan([{ id: 'codex', model: 'nope' }]), scan, strategy, 'demo');
  assert.equal(model.ok, false);
  assert.match(model.errors.join(' '), /model not available/);

  const task = validatePlan(plan([{ id: 'codex', model: 'gpt-6.1-sol' }]), scan, strategy, 'demo', { taskType: 'docs' });
  assert.equal(task.ok, false);
  assert.match(task.errors.join(' '), /not allowed for task type docs/);

  const ui = validatePlan(plan([{ id: 'agy', model: 'gemini-4-argon-medium' }]), scan, strategy, 'demo', { taskType: 'ui' });
  assert.equal(ui.ok, true);
});

test('routing rejects a discovered CLI with no dispatcher branch', () => {
  const withKimi = {
    ...scan,
    agents: [...scan.agents, { id: 'kimi', ready: true, models: ['kimi-x'], dispatchable: false }]
  };
  const out = validatePlan(plan([{ id: 'kimi', model: 'kimi-x' }]), withKimi, strategy, 'demo');
  assert.equal(out.ok, false);
  assert.match(out.errors.join(' '), /no dispatcher branch/);
});
