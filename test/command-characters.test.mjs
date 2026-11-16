import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/command-characters.js';

const command = globalThis.COMMAND_CHARACTERS;

test('freshness and observed evidence govern leadership poses', () => {
  assert.equal(command.poseFor('hermes', { active: true, state: 'running', coordination: { observed: false } }, true).pose, 'unknown');
  assert.equal(command.poseFor('jev', { active: true, observed: true }, false).pose, 'unknown');
  assert.equal(command.poseFor('jev', { active: true, observed: true, stateLabel: 'Checking' }, true).pose, 'checking');
  assert.equal(command.poseFor('hermes', { active: true, coordination: { observed: true }, stateLabel: 'Coordinating' }, true).pose, 'planning');
});

test('returned JEV findings do not imply approval', () => {
  const pose = command.poseFor('jev', { observed: true, active: false, state: 'completed', stateLabel: 'Escalate', tone: 'amber', detail: 'Scope needs review' }, true);
  assert.equal(pose.pose, 'attention');
  assert.equal(pose.label, 'Escalate');
  assert.equal(pose.detail, 'Scope needs review');
});

test('boss distinguishes planning, execution and human decisions using structured evidence', () => {
  assert.equal(command.poseFor('orchestrator', { observed: true, state: 'planning' }, true).pose, 'planning');
  assert.equal(command.poseFor('orchestrator', { observed: true, state: 'executing' }, true).pose, 'working');
  assert.equal(command.poseFor('orchestrator', { observed: true, state: 'awaiting_human' }, true).pose, 'attention');
  assert.equal(command.poseFor('orchestrator', { observed: true, state: 'unknown' }, true).pose, 'unknown');
});

test('history and connection signals never create invented process captions', () => {
  assert.equal(command.captionFor({ kind: 'snapshot' }), '');
  assert.equal(command.captionFor({ kind: 'tool', label: 'run tests' }), 'Tool activity · run tests');
  assert.equal(command.captionFor({ kind: 'collab', from: 'jev' }), 'JEV returned a finding');
  assert.equal(command.captionFor({ kind: 'complete', agent: 'codex' }), 'codex completed work');
});
