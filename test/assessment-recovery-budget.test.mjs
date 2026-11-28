import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { planRecovery } from '../src/delegation.mjs';

function setup(t, maxAttempts = 2, taskRecovery = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-recovery-budget-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const events = [];
  let now = Date.now();
  const assessor = createAssessor({
    store, now: () => now, readEvents: () => [],
    readFleet: () => ({ ok: true, policy: { recovery: { maxAttempts, unknown: 'reassign' } } }),
    readRegistrySnapshot: () => null, readRegistryVersion: () => null, readCaps: () => ({ agents: [] }),
    assess: async () => ({ ok: true, outcome: 'accept' }),
    record: (e) => { events.push(e); return {}; }, inbox: () => {}, routingLog: () => {}
  });
  const initial = assessor.submit({
    id: 'task', project: 'test', projectRoot: dir, taskType: 'core', capabilities: ['core'],
    authorization: { by: 'claude', dispatch: true, ...(taskRecovery ? { recovery: taskRecovery } : {}) }
  }).job;
  const dispatch = (id, agent = 'codex') => {
    const job = store.get(id);
    store.put({ ...job, state: 'dispatched', steps: {
      dispatch: { agent, status: 'acknowledged' },
      local: { shortlist: ['codex', 'pi', 'codebuddy'].map((a) => ({ agent: a, model: 'test', busy: false })) }
    } });
  };
  dispatch(initial.id);
  const fail = async (id, log = 'network ECONNRESET') => {
    const result = await assessor.failure({ assessmentId: id, stopped: true, log, commits: 0 });
    if (result.job?.state === 'awaiting-retry') {
      now = Date.parse(result.job.failure.scheduled.at);
      await assessor.tick({ maxRuns: 0 });
      const next = store.list().find((job) => job.task.recovery?.failedAttempt === id);
      return { ...result, recovery: { assessmentId: next.id, decision: 'retry', agent: result.recommendation.agent } };
    }
    return result;
  };
  return { store, assessor, initial, dispatch, fail, events };
}

test('maxAttempts 2 allows two automatic recoveries; the third failure returns to the orchestrator', async (t) => {
  const s = setup(t);
  const first = await s.fail(s.initial.id);
  assert.equal(first.recommendation.auto, true);
  assert.equal(first.recovery.decision, 'retry');
  s.dispatch(first.recovery.assessmentId);
  const second = await s.fail(first.recovery.assessmentId);
  assert.equal(second.recommendation.auto, true, 'the second automatic recovery is still within budget');
  assert.equal(second.recovery.decision, 'reassign');
  assert.equal(second.recovery.agent, 'pi');
  s.dispatch(second.recovery.assessmentId, 'pi');
  const third = await s.fail(second.recovery.assessmentId);
  assert.equal(third.recommendation.auto, false);
  assert.equal(third.job.state, 'awaiting-orchestrator');
  assert.match(third.job.summary, /recovery budget used \(2\/2\)/);
  assert.equal(s.store.list().length, 3, 'no fourth execution is queued');
  assert.equal(s.events.filter((e) => e.data?.autoRecovery).length, 2);
});

for (const budget of [0, 1]) {
  test(`maxAttempts ${budget} permits exactly ${budget} automatic recoveries`, async (t) => {
    const s = setup(t, budget);
    let id = s.initial.id;
    for (let i = 0; i < budget; i += 1) {
      const result = await s.fail(id);
      assert.equal(result.recommendation.auto, true);
      id = result.recovery.assessmentId;
      s.dispatch(id);
    }
    const exhausted = await s.fail(id);
    assert.equal(exhausted.recommendation.auto, false);
    assert.equal(exhausted.job.state, 'awaiting-orchestrator');
  });
}

test('an explicit task budget overrides the project budget in both recovery gates', async (t) => {
  const s = setup(t, 0, { maxAttempts: 2 });
  const first = await s.fail(s.initial.id);
  assert.equal(first.recommendation.auto, true);
  s.dispatch(first.recovery.assessmentId);
  assert.equal((await s.fail(first.recovery.assessmentId)).recommendation.auto, true);
});

test('unknown failures without commits use the configured reassignment policy', async (t) => {
  const s = setup(t);
  const first = await s.fail(s.initial.id, 'unexpected exit');
  assert.equal(first.recommendation.auto, true);
  assert.equal(first.recovery.decision, 'reassign');
});

test('high-impact failures still require the orchestrator within an unused budget', async (t) => {
  const s = setup(t);
  const job = s.store.get(s.initial.id);
  s.store.put({ ...job, task: { ...job.task, impact: 'high' } });
  const failure = await s.fail(s.initial.id);
  assert.equal(failure.recommendation.auto, false);
  assert.equal(failure.job.state, 'awaiting-orchestrator');
});

test('planRecovery counts recoveries already used and keeps its public exhaustion boundary', () => {
  const workers = [{ id: 'pi', ready: true, dispatchable: true, capabilities: ['core'] }];
  for (const attempts of [0, 1, 2]) {
    const result = planRecovery({ task: { capabilities: ['core'] }, workers,
      policy: { maxDelegatedRecoveryAttempts: 2 }, evidence: { attempts } });
    assert.equal(result.action, attempts < 2 ? 'reassign' : 'blocked');
    assert.equal(result.attempts, attempts);
  }
});
