import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore, JOB_STATES } from '../src/assessment.mjs';

function setup(t, state) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-decide-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const events = [];
  const assessor = createAssessor({ store, record: (e) => {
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
