import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLane, selectLane } from '../src/lane.mjs';

const fleet = {
  runtime: { defaultLane: 'core implementation' },
  lanes: [
    { agent: 'codex', lane: 'core implementation', model: 'gpt-5', flags: '--model gpt-5' },
    { agent: 'pi', lane: 'tests & CI', model: 'pi-model', flags: '--model pi-model' }
  ]
};

const scan = [
  {
    id: 'codex', lane: 'core implementation', bin: 'codex', binPath: '/usr/bin/codex',
    ready: true, dispatchable: true, flag: '--model', flagVerified: true, flagsVar: 'CODEX_FLAGS',
    baseFlags: '--approve-for-me', model: { value: 'gpt-5' }, models: ['gpt-5'], advertised: ['gpt-5']
  },
  {
    id: 'pi', lane: 'tests & CI', bin: 'pi', binPath: null,
    ready: false, dispatchable: true, flag: '--model', flagVerified: false, flagsVar: 'PI_FLAGS',
    baseFlags: '', model: { value: 'pi-model' }, models: ['pi-model'], advertised: ['pi-model']
  }
];

test('a valid lane resolves its agent, model and flags', () => {
  const r = validateLane({ fleet, lane: 'core implementation', scan });
  assert.equal(r.ok, true);
  assert.equal(r.lane.agent, 'codex');
  assert.equal(r.envVar, 'CODEX_FLAGS');
  assert.match(r.flags, /--model gpt-5/);
  assert.equal(r.checks.ready, true);
  assert.equal(r.checks.modelAdvertised, true);
});

test('defaultLane is used when more than one lane exists', () => {
  const r = validateLane({ fleet, scan });
  assert.equal(r.ok, true);
  assert.equal(r.lane.agent, 'codex');
});

test('an unknown project-only agent is refused', () => {
  const r = validateLane({ fleet: { lanes: [{ agent: 'goose', lane: 'core', model: 'x', flags: '' }] }, lane: 'core', scan });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(' '), /not registered/);
});

test('an agent that is not ready is refused', () => {
  const r = validateLane({ fleet, lane: 'tests & CI', scan });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(' '), /not ready/);
});

test('a model the agent does not advertise is refused', () => {
  const r = validateLane({ fleet: { lanes: [{ agent: 'codex', lane: 'core', model: 'invented', flags: '' }] }, lane: 'core', scan });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(' '), /does not advertise/);
});

test('a missing model flag is appended from the lane model', () => {
  const r = validateLane({ fleet: { lanes: [{ agent: 'codex', lane: 'core', model: 'gpt-5', flags: '--approve-for-me' }] }, lane: 'core', scan });
  assert.equal(r.ok, true);
  assert.match(r.flags, /--approve-for-me --model gpt-5/);
});

test('an ambiguous fleet requires a lane selection', () => {
  const bad = { lanes: fleet.lanes };
  const r = validateLane({ fleet: bad, scan });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(' '), /pass --lane/);
  assert.equal(selectLane(bad, { lane: 'tests & CI' }).lane.agent, 'pi');
});
