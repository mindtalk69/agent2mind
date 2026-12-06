import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { orchestratorBlock, projectOwnerInfo, upsertOrchestrator, ORCHESTRATOR_START, ORCHESTRATOR_END } from '../src/orchestrator.mjs';
import { renderAgents, renderGemini, scanProject } from '../src/context.mjs';

test('orchestrator contract names the lead role, model classes, JEV, Hermes and fleet.json', () => {
  const block = orchestratorBlock();
  for (const needle of [ORCHESTRATOR_START, ORCHESTRATOR_END, 'the orchestrator, the lead', '**high**', '**standard**', 'model:       high | standard', 'JEV', 'Hermes', 'docs/agents/fleet.json', 'maxConcurrent', 'mcp__agent2mind__', 'model_feedback', 'gate-push', 'JEV: unavailable', 'dispatchable', 'assigned', 'onlyCoordinatorDispatches', 'projectRoot', 'assignmentSource', 'Artificial Analysis', 'docs/orchestration-policy.md', 'Where the lasting rules live', 'Backend scheduler', 'Individual task brief', 'Delegate first', 'Orchestrator implementing — exception', 'policy.delegation.maxDelegatedRecoveryAttempts', 'delegation.decision', 'Integration is a first-class task', 'node src/cli.mjs assign', 'delegation:  <prepare | delegate', 'Every assignment needs a JEV assessment', 'A failure returns to you, not to Hermes', 'You choose recovery', 'Awaiting Orchestrator', 'assessment:', 'recovery:', 'Plan-first preparation and dispatch', 'Production code changes remain delegation-first', 'Do not dispatch a draft or obsolete revision', 'src/plan.mjs', 'skills:']) {
    assert.ok(block.includes(needle), `missing ${needle}`);
  }
  for (const needle of ['Claude, the lead', '**Opus**', '**Sonnet**']) {
    assert.ok(!block.includes(needle), `unexpected ${needle}`);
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

const gptOwner = {
  ok: true, profile: 'gpt-lead', agent: 'codex', model: 'fixture-model',
  coordinators: ['codex', 'hermes', 'jev']
};

test('no valid owner preserves the legacy contract byte for byte', () => {
  // SHA-256 snapshot of the full contract before adding project ownership.
  const legacy = 'e4e69589f2f4983aa30124eb4dc8b73f600374332ab8b5cf126960f35bc1e852';
  for (const block of [orchestratorBlock(), orchestratorBlock(null), orchestratorBlock({ ok: false })]) {
    assert.equal(createHash('sha256').update(block).digest('hex'), legacy);
  }
});

test('the contract names the project owner and its derived coordinators', () => {
  const block = orchestratorBlock(gptOwner);
  assert.equal(block.split('\n')[3], '**Owner of this project:** profile `gpt-lead` — `codex` / `fixture-model`. Escalations for this project go to this owner only.');
  assert.ok(block.includes('`policy.coordinators` (this project: `[codex, hermes, jev]`)'));
  assert.ok(!block.includes("(default `['claude', 'hermes', 'jev']`)"));
});

test('project owner info resolves the configured profile and its coordinators', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-owner-contract-'));
  const file = path.join(dir, 'roles.json');
  const original = process.env.AGENT2MIND_ROLES;
  t.after(() => {
    if (original === undefined) delete process.env.AGENT2MIND_ROLES;
    else process.env.AGENT2MIND_ROLES = original;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.writeFileSync(file, JSON.stringify({
    orchestratorProfiles: { 'gpt-lead': { agent: 'codex', provider: 'openai', model: 'fixture-model' } }
  }));
  process.env.AGENT2MIND_ROLES = file;
  assert.deepEqual(projectOwnerInfo({ orchestrator: 'gpt-lead' }), {
    ...gptOwner, provider: 'openai', error: null
  });
});

test('upsert replaces the legacy contract with the project owner block', () => {
  const raw = `# Project\n\n${orchestratorBlock()}\n\nLocal instructions.\n`;
  const refreshed = upsertOrchestrator(raw, gptOwner);
  assert.equal(refreshed, `# Project\n\n${orchestratorBlock(gptOwner)}\n\nLocal instructions.\n`);
  assert.ok(refreshed.includes('**Owner of this project:** profile `gpt-lead`'));
});

test('renderGemini mirrors the same project contract as renderAgents', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-gemini-contract-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const facts = scanProject(dir);
  const owner = {
    ok: true, profile: 'gemini-lead', agent: 'agy', model: 'fixture-model',
    coordinators: ['agy', 'hermes', 'jev']
  };
  const agents = renderAgents(facts, { owner });
  const gemini = renderGemini(facts, { owner });
  const contract = orchestratorBlock(owner);
  assert.ok(gemini.startsWith(`# GEMINI.md — ${facts.name}\n`));
  assert.ok(gemini.includes('agy reads AGENTS.md and GEMINI.md'));
  assert.ok(contract.includes('**Owner of this project:** profile `gemini-lead`'));
  assert.ok(agents.includes(contract));
  assert.ok(gemini.includes(contract));
});
