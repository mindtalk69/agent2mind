import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore, JOB_STATES } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

function setup(t, state) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-decide-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const events = [];
  const assessor = createTestAssessor({ readRoles: readPinnedRoles, store, record: (e) => {
    events.push({ ...e, persistedState: store.get(e.data.assessmentId).state }); return {};
  } });
  store.put({ id: 'asm-test', taskId: 'test', state, steps: {}, lease: null,
    task: { id: 'test', objective: 'test', projectRoot: dir } });
  const decide = (extra = {}) => assessor.decide({ assessmentId: 'asm-test', decision: 'accept', ...extra });
  return { store, assessor, events, decide };
}

for (const state of JOB_STATES.filter((s) => !['dispatched', 'verifying', 'accepted'].includes(s))) {
  test(`accept rejects ${state}, even with explicit authority and a review reference`, (t) => {
    const s = setup(t, state);
    const before = s.store.get('asm-test');
    const result = s.decide({ by: 'claude', note: 'review:r1 accept' });
    assert.equal(result.ok, false);
    assert.match(result.error, /state|accept/i);
    assert.deepEqual(s.store.get('asm-test'), before);
    assert.equal(s.events.length, 0);
  });
}

for (const state of ['dispatched', 'verifying']) {
  test(`accept from ${state} requires a review verdict or explicit non-Hermes authority`, (t) => {
    const s = setup(t, state);
    for (const args of [{}, { by: 'hermes' }, { by: 'Hermes (pre-authorized)' }, { by: ' ' },
      { by: 'hermes', note: 'review:r1 reject' }, { by: 'hermes', note: 'review: accept' }]) {
      assert.equal(s.decide(args).ok, false, JSON.stringify(args));
    }
    assert.equal(s.store.get('asm-test').state, state);
    assert.equal(s.events.length, 0);
    assert.equal(s.decide({ by: 'hermes', note: 'review:r1 accept' }).ok, true);
    assert.equal(s.store.get('asm-test').acceptedBy, 'hermes');
    assert.equal(s.store.get('asm-test').reviewRef, 'review:r1');
    assert.equal(s.events.length, 1);
    assert.equal(s.events[0].persistedState, 'accepted', 'persist acceptance before emitting');
    assert.match(s.events[0].detail, /review:r1 accept/);
  });

  test(`an explicit orchestrator can accept ${state} without a review reference`, (t) => {
    const s = setup(t, state);
    assert.equal(s.decide({ by: 'claude', note: 'operator override' }).ok, true);
    assert.equal(s.store.get('asm-test').state, 'accepted');
    assert.equal(s.store.get('asm-test').acceptedBy, 'claude');
    assert.equal(s.store.get('asm-test').reviewRef, null);
    assert.equal(s.events.length, 1);
  });
}

test('accept is idempotent and preserves the accepted timestamp without a second save or event', (t) => {
  const s = setup(t, 'dispatched');
  assert.equal(s.decide({ by: 'claude' }).ok, true);
  const before = s.store.get('asm-test');
  s.store.put = () => { throw new Error('must not save twice'); };
  const again = s.decide();
  assert.equal(again.ok, true);
  assert.deepEqual(again.job, before);
  assert.equal(s.events.length, 1);
});

test('accept persists the matched verdict reference from a longer note', (t) => {
  const s = setup(t, 'verifying');
  const result = s.decide({ by: 'claude', note: 'review:old reject; reviewer verdict: review:task-7 accept after verification' });
  assert.equal(result.ok, true);
  assert.equal(s.store.get('asm-test').reviewRef, 'review:task-7');
  assert.equal(s.store.get('asm-test').acceptedBy, 'claude');
});

test('a failed acceptance save does not emit a decision event', (t) => {
  const s = setup(t, 'dispatched');
  s.store.put = () => { throw new Error('disk full'); };
  assert.throws(() => s.decide({ by: 'claude' }), /disk full/);
  assert.equal(s.events.length, 0);
  assert.equal(s.store.get('asm-test').state, 'dispatched');
});

function setupRun(t, { onRecord, authorizeDispatch = true, ...overrides } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-decide-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'jobs.jsonl');
  const store = createAssessmentStore({ file });
  const decisionAssessor = createTestAssessor({ readRoles: readPinnedRoles, store: createAssessmentStore({ file }), record: () => ({}) });
  const agent = { id: 'codex', enabled: true, ready: true, dispatchable: true,
    currentModel: 'test-model', models: [{ id: 'test-model', available: true }] };
  const events = [];
  const inbox = [];
  const dispatches = [];
  const assessor = createTestAssessor({ readRoles: readPinnedRoles,
    store, cache: createEvidenceCache({ file: null }),
    readCaps: () => ({ generatedAt: new Date().toISOString(), agents: [agent] }),
    readFleet: () => ({ ok: true, assignmentSource: 'local', policy: { exclude: [] },
      lanes: [{ agent: agent.id, lane: 'core', model: agent.currentModel }] }),
    readRegistrySnapshot: () => null, readEvents: () => [],
    record: (e) => {
      const event = { ...e, persistedState: store.get(e.data.assessmentId).state };
      events.push(event);
      onRecord?.(event, decisionAssessor);
      return { event };
    },
    inbox: (event) => inbox.push(event),
    aa: async () => ({ ok: false, error: 'test' }),
    modelgrep: async () => ({ ok: false, error: 'test' }),
    ranking: async () => ({ ok: false, error: 'test' }),
    assess: async () => ({ ok: true, outcome: 'accept' }),
    dispatch: async ({ job }) => { dispatches.push(job.id); return { ok: true }; },
    ...overrides
  });
  const { job } = assessor.submit({
    id: 'test', project: 'test', projectRoot: dir, objective: 'test assessment', deliverable: 'module',
    acceptance: ['tests pass'], files: ['src/test.mjs'], verify: 'npm test', taskType: 'core',
    brief: path.join(dir, 'brief.md'), authorization: { by: 'claude', dispatch: authorizeDispatch }
  });
  const decide = (decision) => decisionAssessor.decide({ assessmentId: job.id, decision });
  return { assessor, store, job, decide, events, inbox, dispatches };
}

function pauseCall(result) {
  const entered = Promise.withResolvers();
  const pending = Promise.withResolvers();
  return {
    entered: entered.promise,
    call: () => { entered.resolve(); return pending.promise; },
    resume: () => pending.resolve(result)
  };
}

async function withPausedRun({ assessor, job }, pause, check) {
  const run = assessor.run(job.id);
  try {
    await Promise.race([
      pause.entered,
      run.then(() => assert.fail('the run completed before reaching the paused step'))
    ]);
    await check(run);
  } finally {
    pause.resume();
    await run;
  }
}

for (const [decision, state] of [['cancel', 'cancelled'], ['reassign', 'superseded']]) {
  test(`an in-flight assessment stays ${state} after JEV returns`, async (t) => {
    const jev = pauseCall({ ok: true, outcome: 'accept' });
    const s = setupRun(t, { assess: jev.call });
    await withPausedRun(s, jev, async (run) => {
      assert.equal(s.decide(decision).ok, true);
      const terminal = s.store.get(s.job.id);
      assert.equal(terminal.state, state);
      const bytes = fs.statSync(s.store.file).size;

      jev.resume();
      assert.deepEqual((await run).job, terminal);
      assert.deepEqual(s.store.get(s.job.id), terminal);
      assert.equal(fs.statSync(s.store.file).size, bytes);
      assert.deepEqual(s.dispatches, []);
    });
  });
}

test('a cancel after JEV accepts prevents the dispatch call', async (t) => {
  let cancelled;
  const s = setupRun(t, {
    onRecord: (event, decisions) => {
      if (event.type !== 'dispatch.requested') return;
      cancelled = decisions.decide({ assessmentId: event.data.assessmentId, decision: 'cancel' }).job;
    }
  });
  const { job } = await s.assessor.run(s.job.id);
  assert.equal(cancelled.steps.jev.outcome, 'accept');
  assert.equal(job.state, 'cancelled');
  assert.deepEqual(s.store.get(s.job.id), job);
  assert.deepEqual(s.dispatches, []);
});

test('a terminal guard dropping a run-scoped report leaves no report event or inbox entry', async (t) => {
  const s = setupRun(t, {
    authorizeDispatch: false,
    onRecord: (event, decisions) => {
      if (event.type === 'assignment.verified') {
        decisions.decide({ assessmentId: event.data.assessmentId, decision: 'cancel' });
      }
    }
  });
  const { job } = await s.assessor.run(s.job.id);
  assert.equal(job.state, 'cancelled');
  assert.deepEqual(s.events.filter((event) => event.type === 'supervision.report'), []);
  assert.deepEqual(s.inbox, []);
});

test('a successful run-scoped report sees the persisted state', async (t) => {
  const s = setupRun(t, { authorizeDispatch: false });
  assert.equal((await s.assessor.run(s.job.id)).job.state, 'qualified');
  const reports = s.events.filter((event) => event.type === 'supervision.report');
  assert.equal(reports.length, 1);
  assert.equal(reports[0].persistedState, 'qualified');
  assert.deepEqual(s.inbox, reports);
});

test('a dispatch acknowledged after cancellation records the branch and reports it once without ingesting completion', async (t) => {
  const branch = 'agent/codex/launched-branch';
  const dispatch = pauseCall({ ok: true, branch });
  const polled = [];
  const s = setupRun(t, {
    dispatch: dispatch.call,
    readRunStatus: async (_root, branch) => {
      polled.push(branch);
      return { state: 'done', exit: 0, commits: 1 };
    }
  });
  await withPausedRun(s, dispatch, async (run) => {
    assert.equal(s.decide('cancel').ok, true);
    const cancelled = s.store.get(s.job.id);
    assert.equal(cancelled.steps.dispatch.status, 'requested');
    const before = fs.readFileSync(s.store.file, 'utf8').trimEnd().split('\n').length;

    dispatch.resume();
    const { job } = await run;
    assert.equal(job.state, 'cancelled');
    assert.equal(job.steps.dispatch.status, 'acknowledged-after-cancel');
    assert.equal(job.steps.dispatch.branch, branch);
    assert.deepEqual(s.store.get(s.job.id), job);
    // One record for acknowledgeDispatchAfterCancel and one for recordCancelStop.
    assert.equal(fs.readFileSync(s.store.file, 'utf8').trimEnd().split('\n').length, before + 2);

    await s.assessor.tick();
    assert.deepEqual(polled, []);
    assert.deepEqual(s.store.get(s.job.id), job);
    const reports = s.events.filter((event) => event.type === 'supervision.report');
    assert.equal(reports.length, 1);
    assert.equal(reports[0].to, 'claude');
    assert.deepEqual(reports[0].requires, ['orchestrator-decision']);
    assert.ok(reports[0].detail.includes(branch));
    assert.deepEqual(s.inbox, reports);
  });
});

test('a dispatch acknowledged after reassignment reports the superseded run once', async (t) => {
  const branch = 'agent/codex/superseded-branch';
  const dispatch = pauseCall({ ok: true, branch });
  const s = setupRun(t, { dispatch: dispatch.call });
  await withPausedRun(s, dispatch, async (run) => {
    const replacement = s.decide('reassign');
    assert.equal(replacement.ok, true);
    assert.notEqual(replacement.job.id, s.job.id);

    dispatch.resume();
    const { job } = await run;
    assert.equal(job.state, 'superseded');
    assert.equal(job.steps.dispatch.status, 'acknowledged-after-cancel');
    assert.equal(job.steps.dispatch.branch, branch);
    assert.deepEqual(s.store.get(s.job.id), job);
    const reports = s.events.filter((event) => event.type === 'supervision.report');
    assert.equal(reports.length, 1);
    assert.equal(reports[0].to, 'claude');
    assert.equal(reports[0].data.state, 'superseded');
    assert.equal(reports[0].data.branch, branch);
    assert.deepEqual(reports[0].requires, ['orchestrator-decision']);
    assert.deepEqual(s.inbox, reports);
  });
});

test('a cancel after dispatch acknowledgment reports the orphan once without ingesting completion', async (t) => {
  const branch = 'agent/codex/acknowledged-branch';
  const polled = [];
  let cancelled;
  const s = setupRun(t, {
    dispatch: async () => ({ ok: true, branch }),
    onRecord: (event, decisions) => {
      if (event.type !== 'dispatch.acknowledged') return;
      cancelled = decisions.decide({ assessmentId: event.data.assessmentId, decision: 'cancel' }).job;
    },
    readRunStatus: async (_root, branch) => {
      polled.push(branch);
      return { state: 'done', exit: 0, commits: 1 };
    }
  });
  const { job } = await s.assessor.run(s.job.id);
  assert.equal(cancelled.steps.dispatch.status, 'acknowledged');
  assert.equal(job.state, 'cancelled');
  assert.equal(job.steps.dispatch.status, 'acknowledged-after-cancel');
  assert.equal(job.steps.dispatch.branch, branch);

  await s.assessor.tick();
  assert.deepEqual(polled, []);
  assert.deepEqual(s.store.get(s.job.id), job);
  const reports = s.events.filter((event) => event.type === 'supervision.report');
  assert.equal(reports.length, 1);
  assert.equal(reports[0].to, 'claude');
  assert.equal(reports[0].data.state, 'cancelled');
  assert.equal(reports[0].data.branch, branch);
  assert.deepEqual(reports[0].requires, ['orchestrator-decision']);
  assert.deepEqual(s.inbox, reports);
});

test('reassessing a cancelled in-flight dispatch leaves the new run untouched', async (t) => {
  for (const state of ['queued', 'cancelled']) {
    await t.test(`the replacement run is ${state} when the old dispatch returns`, async (t) => {
      const branch = 'agent/codex/old-run';
      const oldDispatch = pauseCall({ ok: true, branch });
      const newDispatch = pauseCall({ ok: true, branch: 'agent/codex/new-run' });
      const s = setupRun(t, { dispatch: ({ job }) => job.run === 1 ? oldDispatch.call() : newDispatch.call() });
      await withPausedRun(s, oldDispatch, async (run) => {
        assert.equal(s.decide('cancel').ok, true);
        const reassessment = s.decide('reassess');
        assert.equal(reassessment.ok, true);
        assert.equal(reassessment.job.id, s.job.id);
        assert.equal(reassessment.job.run, s.job.run + 1);

        const checkOldRun = async () => {
          const replacement = s.store.get(s.job.id);
          assert.equal(replacement.state, state);
          const bytes = fs.statSync(s.store.file).size;
          const eventCount = s.events.length;

          oldDispatch.resume();
          const stopped = await run;
          assert.equal(stopped.ok, true);
          assert.equal(stopped.job.run, replacement.run);
          assert.deepEqual(stopped.job, replacement);
          assert.deepEqual(s.store.get(s.job.id), replacement);
          assert.equal(fs.statSync(s.store.file).size, bytes);
          const reports = s.events.slice(eventCount);
          assert.equal(reports.length, 1);
          const [report] = reports;
          assert.equal(report.type, 'supervision.report');
          assert.equal(report.to, 'claude');
          assert.deepEqual(report.requires, ['orchestrator-decision']);
          assert.equal(report.data.branch, branch);
          assert.equal(report.data.run, s.job.run);
          assert.equal(report.data.currentRun, replacement.run);
          assert.ok(report.detail.includes(branch));
          assert.ok(report.detail.includes(`for run ${s.job.run} `));
          assert.ok(report.detail.includes(`now run ${replacement.run}`));
          assert.deepEqual(s.inbox, reports);
        };

        if (state === 'queued') {
          await checkOldRun();
        } else {
          await withPausedRun({ assessor: s.assessor, job: reassessment.job }, newDispatch, async () => {
            assert.equal(s.decide('cancel').ok, true);
            assert.equal(s.store.get(s.job.id).steps.dispatch.status, 'requested');
            await checkOldRun();
          });
        }
      });
    });
  }
});

test('completion polling ignores the orphaned branch after the new run dispatches', async (t) => {
  const oldDispatch = pauseCall({});
  const branches = [];
  const polled = [];
  const s = setupRun(t, {
    dispatch: undefined,
    execDispatch: async (bin, args) => {
      if (bin === 'systemd-run' && args.at(-1) === 'true') return { stdout: '' };
      branches.push(args[args.indexOf('--branch') + 1]);
      return branches.length === 1 ? oldDispatch.call() : {};
    },
    readRunStatus: async (_root, branch) => {
      polled.push(branch);
      return branch === branches[0] ? { state: 'done', exit: 0, commits: 1 } : null;
    }
  });
  await withPausedRun(s, oldDispatch, async (run) => {
    assert.equal(s.decide('cancel').ok, true);
    assert.equal(s.decide('reassess').ok, true);
    assert.equal((await s.assessor.run(s.job.id)).job.state, 'dispatched');
    const replacement = s.store.get(s.job.id);

    oldDispatch.resume();
    await run;
    await s.assessor.tick();

    assert.deepEqual(polled, [replacement.steps.dispatch.branch]);
    assert.deepEqual(s.store.get(s.job.id), replacement);
  });
});
