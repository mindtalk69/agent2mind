import test from 'node:test';
import assert from 'node:assert/strict';
import { orchestratorBlock, upsertOrchestrator, ORCHESTRATOR_START, ORCHESTRATOR_END } from '../src/orchestrator.mjs';

test('orchestrator contract names Claude, Opus/Sonnet, JEV, Hermes and fleet.json', () => {
  const block = orchestratorBlock();
  for (const needle of [ORCHESTRATOR_START, ORCHESTRATOR_END, 'Claude, the lead', '**Opus**', '**Sonnet**', 'JEV', 'Hermes', 'docs/agents/fleet.json', 'maxConcurrent', 'mcp__agent2mind__', 'model_feedback', 'gate-push', 'JEV: unavailable', 'dispatchable', 'assigned', 'onlyCoordinatorDispatches', 'projectRoot', 'assignmentSource', 'Artificial Analysis', 'docs/orchestration-policy.md', 'Where the lasting rules live', 'Backend scheduler', 'Individual task brief', 'Delegate first', 'Orchestrator implementing — exception', 'policy.delegation.maxDelegatedRecoveryAttempts', 'delegation.decision', 'Integration is a first-class task', 'node src/cli.mjs assign', 'delegation:  <prepare | delegate', 'Every assignment needs a JEV assessment', 'A failure returns to you, not to Hermes', 'You choose recovery', 'Awaiting Orchestrator', 'assessment:', 'recovery:', 'Plan-first preparation and dispatch', 'Production code changes remain delegation-first', 'Do not dispatch a draft or obsolete revision', 'src/plan.mjs', 'skills:']) {
    assert.ok(block.includes(needle), `missing ${needle}`);
  }
  assert.equal(block.includes('Ask Hermes for the recovery decision'), false);
});

test('upsert adds the contract once and replaces an existing block', () => {
  const once = upsertOrchestrator('# Project\n');
  assert.match(once, new RegExp(ORCHESTRATOR_START));
  const twice = upsertOrchestrator(once);
  assert.equal(twice, once);
  const old = `# Project\n\n${ORCHESTRATOR_START}\nold\n${ORCHESTRATOR_END}\n`;
  const replaced = upsertOrchestrator(old);
  assert.equal(replaced.includes('\nold\n'), false);
  assert.equal((replaced.match(new RegExp(ORCHESTRATOR_START, 'g')) || []).length, 1);
});
