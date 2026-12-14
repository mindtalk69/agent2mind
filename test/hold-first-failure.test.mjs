import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const state = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-hold-first-failure-'));
after(() => fs.rmSync(state, { recursive: true, force: true }));
process.env.AGENT2MIND_AGENT_HOME = state;
process.env.AGENT2MIND_STATE = state;
process.env.AGENT2MIND_DATA = state;
const { createAssessor, createAssessmentStore } = await import('../src/assessment.mjs');

for (const { label, failures, reason } of [
  { label: 'the first test name and remaining count', failures: [
    { name: 'retains the git hash', detail: 'hash mismatch' },
    { name: 'removes the worktree', detail: 'worktree still exists' }
  ], reason: 'retains the git hash (+1 more)' },
  { label: 'the last tail line when no failures are recorded', reason: '# duration_ms 32832.16' }
]) {
  test(`a failed verify rung reports ${label}`, async () => {
    const projectRoot = fs.mkdtempSync(path.join(state, 'fixture-'));
    const store = createAssessmentStore({ file: path.join(projectRoot, 'jobs.jsonl') });
    const assessor = createTestAssessor({
      store,
      runQualityGate: () => assert.fail('the saved gate result should be reused'),
      readRoles: () => ({ reviewer: { reviewerPolicy: 'mandatory' } }),
      readFleet: () => ({ ok: true, assignmentSource: 'local', lanes: [] }),
      readCaps: () => ({ agents: [] }), readEvents: () => [], readRegistrySnapshot: () => null,
      record: () => {}, inbox: () => {}, routingLog: () => {}
    });
    const { job } = assessor.submit({ id: 'Q3', project: 'fixture', projectRoot, taskType: 'core', base: 'main',
      objective: 'Exercise the gate', deliverable: 'worker.txt', files: ['worker.txt'], acceptance: ['Pass'],
      verify: 'npm test', authorization: { by: 'human', dispatch: true } });
    const rung = { id: 'verify', ok: false, exitCode: 1, tail: '# fail 2\r\n  # duration_ms 32832.16\r\n',
      ...(failures && { failures }) };
    store.put({ ...job, state: 'verifying', steps: {
      dispatch: { agent: 'codex', branch: 'worker' },
      qualityGate: { status: 'failed', ok: false, rungs: [rung] }
    } });

    await assessor.tick({ maxRuns: 0 });

    const held = store.get(job.id);
    assert.equal(held.state, 'awaiting-orchestrator');
    assert.deepEqual(held.requires, ['orchestrator-decision']);
    assert.equal(held.summary, `Hermes held Q3: quality gate failed: verify: ${reason}`);
  });
}
