import test from 'node:test';
import assert from 'node:assert/strict';
import { FILE_RULES, lintTaskTypes } from '../src/task-type-lint.mjs';
import { normalizePlan } from '../src/plan.mjs';

const task = (id, taskType, files, capabilities = []) => ({
  id, taskType, files, capabilities
});

test('exports the file type rules', () => {
  assert.ok(Array.isArray(FILE_RULES));
  assert.ok(FILE_RULES.some((rule) => rule.type === 'ui'));
});

test('unknown task types and capabilities are blocking', () => {
  const findings = lintTaskTypes([
    task('bad-type', 'deploy', ['src/thing.mjs']),
    task('bad-capability', 'core', ['src/thing.mjs'], ['infra'])
  ]);

  assert.deepEqual(findings.map(({ code, severity }) => ({ code, severity })), [
    { code: 'task-type-unknown', severity: 'blocking' },
    { code: 'task-type-unknown', severity: 'blocking' }
  ]);
  assert.match(findings[0].detail, /deploy.*known types:.*core/);
  assert.match(findings[1].detail, /infra.*known types:.*core/);
});

test('reports all unknown types on one task in a single blocking finding', () => {
  const findings = lintTaskTypes([task('bad-types', 'deploy', ['src/thing.mjs'], ['infra'])]);
  assert.deepEqual(findings.map(({ code, severity, taskId }) => ({ code, severity, taskId })), [
    { code: 'task-type-unknown', severity: 'blocking', taskId: 'bad-types' }
  ]);
  assert.match(findings[0].detail, /deploy.*infra.*known types:/);
});

test('security is a known task type', () => {
  assert.deepEqual(lintTaskTypes([
    task('security', 'security', ['src/auth.mjs'], ['security'])
  ]), []);
});

test('ui-only files typed core produce an advisory mismatch', () => {
  const findings = lintTaskTypes([task('dashboard', 'core', ['public/index.html', 'styles/app.css'])]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].code, 'task-type-mismatch');
  assert.equal(findings[0].severity, 'advisory');
  assert.equal(findings[0].detail, 'dashboard touches only ui files but is typed core');
});

test('ui-only files typed ui have no mismatch', () => {
  assert.deepEqual(lintTaskTypes([task('dashboard', 'ui', ['public/app.js', 'app.css'])]), []);
});

test('review tasks can write Markdown reports without a type mismatch', () => {
  assert.deepEqual(lintTaskTypes([
    task('review-type', 'review', ['tasks/reviews/report.md']),
    task('review-capability', 'core', ['tasks/reviews/other-report.md'], ['review'])
  ]), []);
});

test('mixed files imply no task type', () => {
  assert.deepEqual(lintTaskTypes([
    task('mixed', 'core', ['public/index.html', 'docs/guide.md'])
  ]), []);
});

test('test-only files typed tests have no mismatch', () => {
  assert.deepEqual(lintTaskTypes([
    task('tests', 'core', ['test/thing.test.mjs', 'test/helper.mjs'], ['tests'])
  ]), []);
  assert.equal(
    lintTaskTypes([task('tests', 'core', ['test/thing.test.mjs'])])[0].code,
    'task-type-mismatch'
  );
});

test('three core-only tasks produce one concentration finding', () => {
  const findings = lintTaskTypes(['a', 'b', 'c'].map((id) => task(id, 'core', [`src/${id}.mjs`])));
  assert.deepEqual(findings.map((finding) => finding.code), ['task-type-concentration']);
  assert.equal(findings[0].taskId, null);
  assert.match(findings[0].detail, /classify|surface/i);
});

test('two core-only tasks do not trigger concentration', () => {
  assert.deepEqual(lintTaskTypes([
    task('a', 'core', ['src/a.mjs']),
    task('b', 'core', ['src/b.mjs'])
  ]), []);
});

test('empty and malformed input returns no findings', () => {
  assert.deepEqual(lintTaskTypes(), []);
  assert.deepEqual(lintTaskTypes(null), []);
  assert.deepEqual(lintTaskTypes([]), []);
  assert.deepEqual(lintTaskTypes([null, 'missing-files', 42]), []);
});

test('normalized capabilities-only task has no unknown task type', () => {
  const plan = normalizePlan({
    tasks: [{ id: 'tests', capabilities: ['tests'] }]
  });
  assert.deepEqual(lintTaskTypes(plan.tasks), []);
});

test('unknown task type is checked without files', () => {
  const findings = lintTaskTypes([{ id: 'deploy', taskType: 'deploy' }]);
  assert.deepEqual(findings.map(({ code, severity }) => ({ code, severity })), [
    { code: 'task-type-unknown', severity: 'blocking' }
  ]);
});

test('empty task type and capabilities produce no unknown finding', () => {
  assert.deepEqual(lintTaskTypes([{
    id: 'empty',
    taskType: '',
    capabilities: []
  }]), []);
});
