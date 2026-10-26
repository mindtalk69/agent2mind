import test from 'node:test';
import assert from 'node:assert/strict';
import { projectFacts, heuristicPlan, normalizePlan, CONTROLLERS, DEFAULT_CONTROLLER } from '../src/planner.mjs';

const scan = {
  agents: [
    { id: 'codex', lane: 'core', ready: true, models: ['gpt-6.1-sol', 'gpt-6-sol'], model: { value: 'gpt-6.1-sol' } },
    { id: 'agy', lane: 'UI', ready: true, models: ['gemini-4-argon-medium', 'gemini-3.7-flash-high'], model: { value: 'gemini-4-argon-medium' } },
    { id: 'grok', lane: 'perf', ready: true, models: ['grok-4.7', 'grok-4.6'], model: { value: 'grok-4.7' } },
    { id: 'claude', lane: 'lead', ready: true, models: [], model: { value: null } },
    { id: 'hermes', lane: 'context', ready: true, models: [], model: { value: null } }
  ]
};
const strategy = {
  policy: { maxConcurrent: 3 },
  projects: { demo: { apply: true, agents: [], lanes: {} } }
};
const project = { name: 'demo', stack: 'node', dispatches: 2, lastDispatch: '2026-10-26', agentsUsed: ['codex'], failures: {} };

test('projectFacts excludes the coordinator agents', () => {
  const facts = projectFacts(project, strategy, scan);
  assert.deepEqual(facts.candidates.map((c) => c.id).sort(), ['agy', 'codex', 'grok']);
  assert.equal(facts.candidates.find((c) => c.id === 'agy').effortFlag, '--effort');
});

test('heuristic plan keeps same-provider fallback models', () => {
  const plan = heuristicPlan(projectFacts(project, strategy, scan));
  const codex = plan.agents.find((a) => a.id === 'codex');
  assert.equal(codex.model, 'gpt-6.1-sol');
  assert.deepEqual(codex.fallback, ['gpt-6-sol']);
});

test('normalizePlan rejects coordinators and fills fallbacks', () => {
  const facts = projectFacts(project, strategy, scan);
  const plan = normalizePlan({ rationale: 'x', agents: [
    { id: 'hermes', model: 'nope' },
    { id: 'codex', model: 'gpt-6.1-sol', fallback: ['gpt-6-sol'], effort: 'high' },
    { id: 'agy', model: 'gemini-4-argon-medium', fallback: ['gemini-3.7-flash-high'], effort: 'high' }
  ] }, facts, 'claude');
  assert.deepEqual(plan.agents.map((a) => a.id), ['codex', 'agy']);
  assert.deepEqual(plan.agents[0].fallback, ['gpt-6-sol']);
  assert.equal(plan.agents[0].effort, '');
  assert.equal(plan.agents[1].effort, 'high');
});

test('the controller defaults to Opus 5.5 with Fable as fallback', () => {
  assert.equal(DEFAULT_CONTROLLER, 'opus');
  assert.equal(CONTROLLERS.opus.label, 'Opus 5.5');
  assert.equal(CONTROLLERS.opus.fallback, 'fable');
  assert.equal(CONTROLLERS.fable.fallback, 'opus');
});
