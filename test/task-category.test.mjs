import test from 'node:test';
import assert from 'node:assert/strict';
import { categoryFor, normalizeDispatchTask, normalizeOrcaTask } from '../src/live-state.mjs';
import { parseBriefType } from '../src/runs.mjs';

test('categoryFor maps declared types and nothing else', () => {
  for (const t of ['ui', 'api', 'core', 'perf', 'tail', 'migration']) assert.equal(categoryFor(t), 'implementation');
  assert.equal(categoryFor('research'), 'research');
  assert.equal(categoryFor('tests'), 'testing');
  assert.equal(categoryFor(' TESTS '), 'testing');
  assert.equal(categoryFor('review'), 'review');
  assert.equal(categoryFor('docs'), 'documentation');
  assert.equal(categoryFor('integration'), 'integration');
  for (const t of [null, undefined, '', 'fix the tests', 'unknown']) assert.equal(categoryFor(t), null);
});

test('parseBriefType reads only an explicit Type: line', () => {
  assert.equal(parseBriefType('# Brief\nType: tests\nFiles: a.js'), 'tests');
  assert.equal(parseBriefType('**Type:** docs'), 'docs');
  assert.equal(parseBriefType('Write tests for the type checker'), null);
  assert.equal(parseBriefType(''), null);
});

test('a dispatch run without a Type line has no category', () => {
  const t = normalizeDispatchTask({ id: 'p/x@1', project: 'p', worktree: 'x', state: 'running', agent: 'pi' });
  assert.equal(t.category, null);
  assert.equal(t.categorySource, null);
  const u = normalizeDispatchTask({ id: 'p/y@1', project: 'p', worktree: 'y', state: 'running', agent: 'pi', taskType: 'docs' });
  assert.equal(u.category, 'documentation');
  assert.equal(u.categorySource, 'brief');
});

test('an Orca task maps taskType when declared', () => {
  const plain = normalizeOrcaTask({ id: 'T1', status: 'dispatched' }, { runId: 'R1' });
  assert.equal(plain.category, null);
  assert.equal(plain.categorySource, null);
  const typed = normalizeOrcaTask({ id: 'T2', status: 'dispatched', taskType: 'tests' }, { runId: 'R1' });
  assert.equal(typed.taskType, 'tests');
  assert.equal(typed.category, 'testing');
  assert.equal(typed.categorySource, 'orca');
});
