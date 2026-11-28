import test from 'node:test';
import assert from 'node:assert/strict';
import { assignProjectAgents } from '../src/projects.mjs';

const scan = {
  projects: [{ name: 'alpha' }, { name: 'beta' }],
  agents: [
    { id: 'codex', bin: 'codex', ready: true, dispatchable: true, models: ['gpt-5'], advertised: ['gpt-5'] },
    { id: 'pi', bin: 'pi', ready: true, dispatchable: true, models: ['pi-model'], advertised: ['pi-model'] },
    { id: 'goose', bin: 'goose', ready: false, dispatchable: true, models: [], advertised: [] }
  ]
};
const base = () => ({
  agents: [
    { id: 'codex', model: 'gpt-5' },
    { id: 'pi', model: 'pi-model' }
  ],
  projects: {
    alpha: { apply: true, agents: ['codex'], lanes: { codex: { model: 'gpt-5' } } },
    beta: { apply: false, agents: [] }
  }
});

test('assign adds the agent and lane model to each selected project', () => {
  const r = assignProjectAgents(base(), { projects: ['alpha', 'beta'], agent: 'pi', scan });
  assert.equal(r.ok, true);
  assert.deepEqual(r.updated, ['alpha', 'beta']);
  assert.deepEqual(r.strategy.projects.alpha.agents, ['codex', 'pi']);
  assert.deepEqual(r.strategy.projects.beta.agents, ['pi']);
  assert.equal(r.strategy.projects.beta.lanes.pi.model, 'pi-model');
  assert.equal(r.strategy.projects.alpha.apply, true);
});

test('remove takes the agent and its lane override out of every selected project', () => {
  const r = assignProjectAgents(base(), { projects: ['alpha'], agent: 'codex', action: 'remove', scan });
  assert.equal(r.ok, true);
  assert.deepEqual(r.strategy.projects.alpha.agents, []);
  assert.equal('codex' in r.strategy.projects.alpha.lanes, false);
});

test('an unknown or unready agent is refused and the strategy is unchanged', () => {
  const s = base();
  const unknown = assignProjectAgents(s, { projects: ['alpha'], agent: 'nope', scan });
  assert.equal(unknown.ok, false);
  assert.match(unknown.errors.join(' '), /not registered/);
  assert.deepEqual(s.projects.alpha.agents, ['codex']);
  const unready = assignProjectAgents(s, { projects: ['alpha'], agent: 'goose', scan });
  assert.equal(unready.ok, false);
  assert.match(unready.errors.join(' '), /not ready/);
});

test('a project-only agent can be removed even when it is not registered', () => {
  const s = base();
  s.projects.alpha.agents.push('goose');
  const r = assignProjectAgents(s, { projects: ['alpha'], agent: 'goose', action: 'remove', scan });
  assert.equal(r.ok, true);
  assert.deepEqual(r.strategy.projects.alpha.agents, ['codex']);
});

test('an unadvertised model is refused', () => {
  const r = assignProjectAgents(base(), { projects: ['alpha'], agent: 'codex', model: 'invented', scan });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(' '), /does not advertise/);
});


test('a ready agent with no shared branch can be assigned for a private dispatcher', () => {
  const privateScan = {
    projects: [{ name: 'alpha' }],
    agents: [{ id: 'goose', bin: 'goose', ready: true, dispatchable: false, models: [], advertised: [], headless: { command: 'goose run' } }]
  };
  const r = assignProjectAgents({ agents: [], projects: { alpha: { apply: true, agents: [] } } }, { projects: ['alpha'], agent: 'goose', scan: privateScan });
  assert.equal(r.ok, true);
  assert.match(r.warnings.join(' '), /private copy/);
  assert.deepEqual(r.strategy.projects.alpha.agents, ['goose']);
});

test('T12: remove records the agent in removed; assigning it again clears the record', () => {
  const r = assignProjectAgents(base(), { projects: ['alpha'], agent: 'codex', action: 'remove', scan });
  assert.equal(r.ok, true);
  assert.deepEqual(r.strategy.projects.alpha.removed, ['codex']);
  assert.deepEqual(r.strategy.projects.alpha.agents, []);
  const back = assignProjectAgents(r.strategy, { projects: ['alpha'], agent: 'codex', scan });
  assert.equal(back.ok, true);
  assert.equal(back.strategy.projects.alpha.removed, undefined);
  assert.deepEqual(back.strategy.projects.alpha.agents, ['codex']);
});
