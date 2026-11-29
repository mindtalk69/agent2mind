import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePlan } from '../src/plan.mjs';

// PRD T8: validatePlan carries the task-type lint (src/task-type-lint.mjs) as Hermes findings.
const base = { id: 'p', revision: 1, objective: 'o', outcome: 'x', stopping: ['s'], state: 'draft' };
const task = (o) => ({ objective: 'x', files: ['src/a.mjs'], acceptance: ['a'], verify: 'npm test', ...o });

test('validatePlan blocks an unknown task type and flags a file/type mismatch as advisory', () => {
  const r = validatePlan({ ...base, tasks: [
    task({ id: 'A', taskType: 'deploy' }),
    task({ id: 'B', capabilities: ['ui'], files: ['public/app.js'] }),
    task({ id: 'C', taskType: 'core', files: ['public/x.css'] })
  ] });
  const unknown = r.blocking.filter((f) => f.code === 'task-type-unknown');
  assert.deepEqual(unknown.map((f) => f.taskId), ['A']);
  const mismatch = r.advisory.filter((f) => f.code === 'task-type-mismatch');
  assert.deepEqual(mismatch.map((f) => f.taskId), ['C']);
  assert.equal(mismatch[0].severity, 'advisory');
  assert.ok(!r.blocking.some((f) => f.code === 'task-type-mismatch'), 'a mismatch never blocks');
});

test('a capabilities-only task (normalized empty taskType) gets no task-type finding', () => {
  const r = validatePlan({ ...base, tasks: [task({ id: 'A', capabilities: ['tests'], files: ['test/a.test.mjs'] })] });
  assert.ok(!r.findings.some((f) => /^task-type-/.test(f.code)), JSON.stringify(r.findings));
});
