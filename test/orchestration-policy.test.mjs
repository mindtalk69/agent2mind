import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { orchestratorBlock, upsertOrchestrator } from '../src/orchestrator.mjs';
import { policyPointer } from '../src/policy.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const promptFile = read('docs/hermes-supervisor-instructions.txt');
// Instruction entries only: `# supersedes:` directives deliberately quote old lines.
const prompt = promptFile.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
const policy = read('docs/orchestration-policy.md');
const block = orchestratorBlock();
const pointer = policyPointer();
const instructions = prompt
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'));

test('the canonical policy records plan-first preparation, validation and dispatch', () => {
  for (const needle of [
    'Plan-first preparation and dispatch',
    'Preparation is not implementation',
    'Write a reviewable plan before dispatch',
    'Plan lifecycle',
    'Hermes validates executability',
    'JEV checks the relevant decisions',
    'The Orchestrator finalizes the plan',
    'Hermes dispatches the authorized revision',
    'Learning and failure during execution',
    'Backend enforcement',
    'clarifying → planning → draft → validating',
    'Skills assist, the policy authorizes',
    'draft plans, cancelled plans and obsolete revisions cannot dispatch',
    'required JEV checks cannot be silently skipped',
    'duplicate authorization cannot duplicate execution',
    'preserved and cited by revision'
  ]) {
    assert.ok(policy.includes(needle), `policy missing ${needle}`);
  }
});

test('the generated pointer and contract carry the plan-first flow without duplicating implementation', () => {
  for (const text of [pointer, block]) {
    assert.ok(text.includes('Plan-first preparation and dispatch'));
    assert.ok(text.includes('Orchestrator prepares') || text.includes('Orchestrator owns preparation'));
    assert.ok(text.includes('Hermes'));
    assert.ok(text.includes('JEV'));
    assert.ok(text.toLowerCase().includes('do not require a direct-implementation exception') || text.toLowerCase().includes('do **not** require a'));
  }
  assert.ok(pointer.includes('Draft plans') || pointer.includes('Draft plans and obsolete revisions must not dispatch'));
  assert.ok(pointer.includes('failure returns to the Orchestrator'));
});

test('the Hermes prompt carries the Orchestrator-owned decision flow', () => {
  for (const needle of [
    'who is the last resort',
    'authorization.recovery.maxAttempts',
    'Never retry or redirect a task failure',
    'Hermes verifies suitability with JEV',
    'structured decision package',
    'Record an assignment assessment',
    'JEV assessment reference',
    'Do not dispatch an uncertain assignment',
    'Awaiting Orchestrator decision',
    'never broaden permissions, and never weaken acceptance criteria',
    'Escalate to the human',
    'silence is not approval',
    'Preserve task identity',
    'Awaiting assignment verification',
    'Hermes recommends',
    'Orchestrator authorized',
    'Human approved',
    'delegation-first'
  ]) {
    assert.ok(prompt.includes(needle), `prompt missing ${needle}`);
  }
});

test('the Hermes prompt removes the old independent-recovery rules', () => {
  for (const forbidden of [
    'choose a supported replacement',
    'Hermes owns recovery',
    'Hermes assigns ready tasks and owns recovery',
    'recover or escalate within the existing bounded recovery policy',
    'When progress stalls'
  ]) {
    assert.equal(prompt.includes(forbidden), false, `prompt still contains ${forbidden}`);
  }
  assert.match(promptFile, /^# supersedes: When progress stalls$/m, 'the old stall-recovery line is removed from live profiles');
});

test('the Hermes prompt keeps the operational supervision rules', () => {
  for (const needle of [
    'Reconcile the fleet on a configurable cadence',
    'Supervise task lifecycle continuously',
    'For every unfinished task track',
    'Deduplicate follow-ups',
    'Validate fleet.json at startup',
    'Treat fleet configuration as data',
    'Separate declared capabilities',
    'Maintain a structured overview',
    'Push immediately for unrecoverable failure',
    'Historical recovered failures',
    'Recommend next work'
  ]) {
    assert.ok(prompt.includes(needle), `prompt dropped supervision rule: ${needle}`);
  }
  assert.match(prompt, /If progress stalls[\s\S]*without recovering or replacing the worker on your own/);
});

test('the prompt is injectable as one instruction per line', () => {
  assert.ok(instructions.length >= 30, `expected at least 30 instructions, got ${instructions.length}`);
  assert.equal(new Set(instructions).size, instructions.length, 'instruction lines must be unique');
  for (const line of instructions) {
    assert.equal(line.startsWith('-'), false, `injector expects one instruction per line, not a list item: ${line}`);
    assert.ok(line.length > 40, `instruction is too short to be a rule: ${line}`);
  }
});

test('the canonical policy routes failure to the Orchestrator before recovery', () => {
  for (const needle of [
    'Failure returns to the Orchestrator',
    'Hermes must not independently retry the failed task',
    'Assignment assessment record',
    'Human-in-the-loop escalation',
    'Resume through the same assignment path',
    'Awaiting assignment verification',
    'Verification checklist'
  ]) {
    assert.ok(policy.includes(needle), `policy missing ${needle}`);
  }
  for (const forbidden of [
    'Hermes promptly evaluates recovery',
    'Hermes owns the recovery process',
    'assigns a suitable replacement when authorized'
  ]) {
    assert.equal(policy.includes(forbidden), false, `policy still contains ${forbidden}`);
  }
});

test('the generated contract and pointer use the same decision rules', () => {
  for (const needle of [
    'Every assignment needs a JEV assessment',
    'A failure returns to you, not to Hermes',
    'You choose recovery',
    'Awaiting Orchestrator',
    'assessment:',
    'recovery:'
  ]) {
    assert.ok(block.includes(needle), `orchestrator contract missing ${needle}`);
  }
  assert.equal(block.includes('Ask Hermes for the recovery decision'), false);
  assert.ok(pointer.includes('failure returns to the Orchestrator'));
  assert.equal(pointer.includes('owns recovery'), false);
  assert.equal(pointer.includes('Hermes assigns ready tasks and owns recovery'), false);
});

test('root AGENTS.md and CLAUDE.md carry the current contract without the old rule', () => {
  for (const file of ['AGENTS.md', 'CLAUDE.md']) {
    const raw = read(file);
    assert.equal(upsertOrchestrator(raw), raw, `${file} is not on the current contract`);
    assert.equal(raw.includes('Ask Hermes for the recovery decision'), false, `${file} still has the old rule`);
  }
});

test('capability-based implementation and independent review span the policy chain', () => {
  for (const needle of [
    'Capability-based implementation and independent review',
    'Classify the work and match capability first',
    'benchmark version',
    'separate reviewer session and task',
    'Scale review effort to the work',
    'evidence-based brief',
    'approval for an old revision',
    'false-positive findings',
    'retains final acceptance'
  ]) {
    assert.ok(policy.includes(needle), `policy missing ${needle}`);
  }
  for (const needle of [
    'incorrect-result impact',
    'before comparing relevant outcomes',
    'Reserve a separate reviewer session',
    "implementer's self-check is not independent review",
    'reviewer:'
  ]) {
    assert.ok(block.includes(needle), `orchestrator contract missing ${needle}`);
  }
  for (const needle of [
    'benchmark version',
    'separate reviewer session and task',
    'exact base and head revisions',
    'obtain review of the new revision',
    'false-positive findings'
  ]) {
    assert.ok(prompt.includes(needle), `Hermes prompt missing ${needle}`);
  }
  assert.ok(pointer.includes('independent review'));
  const brief = read('tasks/TEMPLATE.md');
  for (const needle of ['Incorrect-result impact', 'Independent reviewer', 'exact base revision', 'Review evidence']) {
    assert.ok(brief.includes(needle), `brief template missing ${needle}`);
  }
});

test('HERMES.md documents the supersession and additive injection', () => {
  const hermes = read('docs/HERMES.md');
  for (const needle of [
    'supersedes',
    'injector only adds lines',
    'remove the superseded',
    'return a confirmed failure to the Orchestrator'
  ]) {
    assert.ok(hermes.includes(needle), `HERMES.md missing ${needle}`);
  }
});
