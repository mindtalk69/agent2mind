import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { approveProposal, rejectProposal } from '../src/a2a-approval.mjs';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { appendCoordinationInbox, readCoordinationInbox, recordCoordination } from '../src/coordination.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const roles = { orchestratorProfiles: { 'gpt-lead': { agent: 'codex', provider: 'openai', model: 'test-model' } } };
const gptFleet = JSON.stringify({ policy: { orchestrator: 'gpt-lead' } });

function setup(t, fleet = gptFleet) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-orchestrator-routing-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const projectRoot = path.join(dir, 'alpha');
  const fleetDir = path.join(projectRoot, 'docs', 'agents');
  fs.mkdirSync(fleetDir, { recursive: true });
  fs.writeFileSync(path.join(fleetDir, 'fleet.json'), fleet);
  const file = path.join(dir, 'inbox.jsonl');
  const log = path.join(dir, 'coordination.jsonl');
  const events = [];
  const store = createAssessmentStore({ file: path.join(dir, 'assessments.jsonl') });
  const record = (e) => {
    const result = recordCoordination(e, { file: log, shared: log });
    if (result.ok) events.push(result.event);
    return result;
  };
  const assessor = createTestAssessor({
    store, record, readRoles: () => roles, inbox: (e) => appendCoordinationInbox(e, { file }),
    projectRoots: [dir], readEvents: () => [], readRegistrySnapshot: () => null,
    readCaps: () => ({ generatedAt: new Date().toISOString(), agents: [] })
  });
  return { dir, projectRoot, file, events, record, assessor, store };
}

async function hold({ assessor, projectRoot }) {
  const submitted = assessor.submit({
    id: 't5', project: 'alpha', projectRoot, objective: 'Test escalation routing', deliverable: 'module',
    acceptance: ['tests pass'], files: ['src/test.mjs'], verify: 'npm test', taskType: 'core',
    authorization: { by: 'claude', dispatch: false }
  }, { channel: 'local' });
  assert.equal(submitted.ok, true, submitted.detail);
  const result = await assessor.run(submitted.job.id);
  assert.equal(result.ok, true, result.error);
  assert.ok(result.job.requires.includes('orchestrator-decision'));
  return result.job.id;
}

for (const [label, fleet, agent, profile] of [
  ['a selected profile', gptFleet, 'codex', 'gpt-lead'],
  ['no profile', '{}', 'claude', 'default'],
  ['an unreadable fleet', 'invalid JSON', 'claude', 'default']
]) {
  test(`assessment holds and default decisions use the owner with ${label}`, async (t) => {
    const fixture = setup(t, fleet);
    const assessmentId = await hold(fixture);
    const [report] = readCoordinationInbox({ file: fixture.file }).events;
    const blocked = fixture.events.find((e) => e.type === 'assessment.blocked');
    for (const event of [report, blocked]) {
      assert.equal(event.to, agent);
      assert.equal(event.data.ownerProfile, profile);
    }
    const result = fixture.assessor.decide({ assessmentId, decision: 'cancel' });
    assert.equal(result.job.state, 'cancelled');
    const decision = fixture.events.find((e) => e.type === 'orchestrator.decision');
    assert.equal(decision.actor, agent);
    assert.equal(decision.from, agent);
    assert.equal(decision.data.byMismatch, undefined);
  });
}

async function progress({ assessor, projectRoot }) {
  const submitted = assessor.submit({
    id: 't5-progress', project: 'alpha', projectRoot, objective: 'Test progress routing',
    acceptance: ['tests pass'], files: ['src/test.mjs'], verify: 'npm test', taskType: 'core',
    authorization: { by: 'claude', dispatch: false }
  }, { channel: 'local' });
  assert.equal(submitted.ok, true, submitted.detail);
  const result = await assessor.run(submitted.job.id);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.job.state, 'needs-clarification');
  assert.ok(!result.job.requires.includes('orchestrator-decision'));
  return result.job;
}

test('a non-hold report in a gpt-lead project is addressed to the owner', async (t) => {
  const fixture = setup(t);
  await progress(fixture);
  const [report] = readCoordinationInbox({ file: fixture.file }).events;
  assert.equal(report.type, 'supervision.report');
  assert.equal(report.to, 'codex');
  assert.equal(report.data.ownerProfile, 'gpt-lead');
  const blocked = fixture.events.find((e) => e.type === 'assessment.blocked');
  assert.equal(blocked.to, 'codex');
  assert.equal(blocked.data.ownerProfile, 'gpt-lead');
});

test('a non-hold report with no profile is addressed to claude', async (t) => {
  const fixture = setup(t, '{}');
  await progress(fixture);
  const [report] = readCoordinationInbox({ file: fixture.file }).events;
  assert.equal(report.type, 'supervision.report');
  assert.equal(report.to, 'claude');
  assert.equal(report.data.ownerProfile, 'default');
});

test('the owner inbox filter includes progress reports for the owner only', async (t) => {
  const fixture = setup(t);
  await progress(fixture);
  const ids = ({ events }) => events.map((e) => e.id);
  const mine = readCoordinationInbox({ file: fixture.file, owner: 'codex' });
  assert.equal(mine.events.length, 1);
  assert.equal(mine.events[0].type, 'supervision.report');
  assert.deepEqual(ids(readCoordinationInbox({ file: fixture.file })), ids(mine));
  assert.deepEqual(ids(readCoordinationInbox({ file: fixture.file, owner: 'claude' })), []);
});

for (const by of ['claude', 'hermes (review gate)', 'CODEX', 'human', 'Human']) {
  test(`decisions by ${by} preserve attribution and only warn on owner mismatch`, async (t) => {
    const fixture = setup(t);
    const assessmentId = await hold(fixture);
    const note = by === 'claude' ? 'Decision context. '.repeat(100) : '';
    const result = fixture.assessor.decide({ assessmentId, decision: 'cancel', by, note });
    assert.equal(result.job.state, 'cancelled');
    const decision = fixture.events.find((e) => e.type === 'orchestrator.decision');
    assert.equal(decision.actor, by);
    if (by === 'claude') {
      assert.deepEqual(decision.data.byMismatch, { by: 'claude', owner: 'codex', profile: 'gpt-lead' });
      assert.match(decision.detail, / \(by-mismatch: owner is codex\)$/);
    } else {
      assert.equal(decision.data.byMismatch, undefined);
      assert.doesNotMatch(decision.detail, /by-mismatch/);
    }
  });
}

test('the inbox filters by recipient before limiting results and shares unaddressed and Hermes entries', (t) => {
  const { dir, file } = setup(t);
  for (const [id, to] of [['mine', 'codex'], ['shared', ''], ['hermes', 'hermes'], ['other', 'claude']]) {
    assert.equal(appendCoordinationInbox({ id, type: 'supervision.report', to }, { file }), true);
  }
  const ids = ({ events }) => events.map((e) => e.id);
  assert.deepEqual(ids(readCoordinationInbox({ file, limit: 3, owner: 'codex' })), ['hermes', 'shared', 'mine']);
  assert.deepEqual(ids(readCoordinationInbox({ file })), ['other', 'hermes', 'shared', 'mine']);

  const input = path.join(dir, 'mcp-input');
  const output = path.join(dir, 'mcp-output');
  fs.writeFileSync(input, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
    name: 'coordination_inbox', arguments: { limit: 3 }
  } }) + '\n');
  const stdio = [fs.openSync(input, 'r'), fs.openSync(output, 'w'), 'inherit'];
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../mcp/capabilities.mjs', import.meta.url))], {
    env: { ...process.env, AGENT2MIND_COORDINATION_INBOX: file, A2M_ORCHESTRATOR_AGENT: 'codex' }, stdio, timeout: 10000
  });
  fs.closeSync(stdio[0]);
  fs.closeSync(stdio[1]);
  assert.ifError(result.error);
  assert.equal(result.status, 0);
  const response = JSON.parse(fs.readFileSync(output, 'utf8')).result;
  assert.deepEqual(ids(JSON.parse(response.content[0].text)), ['hermes', 'shared', 'mine']);
});

test('proposal decisions default to the tenant owner and preserve an explicit decider', (t) => {
  const { dir, projectRoot, assessor, store, record, events } = setup(t);
  const rolesFile = path.join(dir, 'roles.json');
  fs.writeFileSync(rolesFile, JSON.stringify(roles));
  const previousRolesFile = process.env.AGENT2MIND_ROLES;
  process.env.AGENT2MIND_ROLES = rolesFile;
  t.after(() => {
    if (previousRolesFile === undefined) delete process.env.AGENT2MIND_ROLES;
    else process.env.AGENT2MIND_ROLES = previousRolesFile;
  });
  const journal = path.join(dir, 'a2a', 'proposals.jsonl');
  fs.mkdirSync(path.dirname(journal));
  const at = '2026-12-06T00:00:00.000Z';
  const brief = path.join(projectRoot, 'brief.md');
  fs.writeFileSync(brief, '# Task: Add coverage\n\nFiles:\n- test/example.test.mjs\n\n## Acceptance criteria\n- [ ] Tests pass\n\n## How to verify\n```sh\nnpm test\n```\n');
  const ids = [1, 2, 3, 4].map((n) => `a2a-00000000-0000-4000-8000-00000000000${n}`);
  const [approval, rejection, explicit, unreadable] = ids;
  fs.writeFileSync(journal, ids.map((taskId) => JSON.stringify({
    schema: 1, taskId, project: 'alpha', caller: 'alice', state: 'proposed', createdAt: at, updatedAt: at
  })).join('\n') + '\n');
  const options = { stateDir: dir, projectRoots: [dir], note: 'Reviewed', record, now: () => new Date(at) };
  const result = approveProposal({ ...options, taskId: approval, brief, assessor });
  assert.equal(result.ok, true, result.error);
  assert.equal(store.get(result.assessmentId).task.authorization.by, 'codex');
  assert.equal(rejectProposal({ ...options, taskId: rejection }).ok, true);
  assert.equal(rejectProposal({ ...options, taskId: explicit, by: 'Human' }).ok, true);
  fs.writeFileSync(path.join(projectRoot, 'docs', 'agents', 'fleet.json'), 'invalid JSON');
  assert.equal(rejectProposal({ ...options, taskId: unreadable }).ok, true);
  assert.deepEqual(events.filter((e) => e.type === 'objective.proposal.decided').map((e) => e.actor), ['codex', 'codex', 'Human', 'claude']);
});
