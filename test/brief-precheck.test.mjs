import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { relatedTests } from '../src/brief-precheck.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const source = 'src/a.mjs';
const testFile = 'test/a.test.mjs';
const staticImport = `import { a } from '../${source}';`;

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-brief-precheck-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function repo(t, testText = staticImport) {
  const projectRoot = tempDir(t);
  const git = (...args) => execFileSync('git', ['-C', projectRoot, ...args], { stdio: 'pipe' });
  const write = (file, contents) => {
    const target = path.join(projectRoot, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  };
  git('init', '--quiet');
  write(source, 'export const a = 1;');
  write(testFile, testText);
  git('add', '--', '.');
  return { projectRoot, git, write };
}

function scan(projectRoot, options = {}) {
  return relatedTests({ projectRoot, files: [source], ...options });
}

test('lists a tracked test that imports a changed source outside Files', (t) => {
  const { projectRoot } = repo(t);
  assert.deepEqual(scan(projectRoot), {
    ok: true,
    tests: [{ file: testFile, imports: [source], inFiles: false, mentionedInBrief: false }],
    outside: [testFile]
  });
});

test('marks a related test already in Files', (t) => {
  const { projectRoot } = repo(t);
  const result = scan(projectRoot, { files: [source, testFile] });
  assert.equal(result.tests[0].inFiles, true);
  assert.deepEqual(result.outside, []);
});

test('marks a related test mentioned in the brief', (t) => {
  const { projectRoot, write } = repo(t);
  write('tasks/brief.md', `Update \`${testFile}\` for the new behavior.`);
  const result = scan(projectRoot, { brief: 'tasks/brief.md' });
  assert.equal(result.tests[0].mentionedInBrief, true);
  assert.deepEqual(result.outside, []);
});

test('matches the full resolved path', (t) => {
  const { projectRoot } = repo(t, "import { ab } from '../src/ab.mjs';");
  assert.deepEqual(scan(projectRoot), { ok: true, tests: [], outside: [] });
});

for (const [form, statement] of [
  ['extensionless', "import { a } from '../src/a';"],
  ['require', "require('../src/a.mjs');"],
  ['dynamic', "await import('../src/a.mjs');"]
]) {
  test(`matches the ${form} import form`, (t) => {
    const { projectRoot } = repo(t, statement);
    assert.deepEqual(scan(projectRoot).outside, [testFile]);
  });
}

test('ignores untracked tests', (t) => {
  const { projectRoot, write } = repo(t);
  write('test/untracked.test.mjs', staticImport);
  assert.deepEqual(scan(projectRoot).outside, [testFile]);
});

test('ignores import text in comments and strings', (t) => {
  const { projectRoot } = repo(t, `// ${staticImport}\n/* ${staticImport} */\nconst text = "${staticImport}";`);
  assert.deepEqual(scan(projectRoot), { ok: true, tests: [], outside: [] });
});

test('matches a multiline import with an inline comment', (t) => {
  const { projectRoot } = repo(t, `import /* why a is needed */ {
    a
  } from '../src/a.mjs';`);
  assert.deepEqual(scan(projectRoot).outside, [testFile]);
});

test('ignores test files and unsupported extensions in Files', (t) => {
  const { projectRoot, git, write } = repo(t);
  const imports = [testFile, 'src/b.css', 'src/c.json', 'docs/d.md'];
  write('test/other.test.mjs', imports.map((file) => `await import('../${file}');`).join('\n'));
  git('add', '--', '.');
  assert.deepEqual(scan(projectRoot, { files: imports }), { ok: true, tests: [], outside: [] });
});

test('skips tracked test files over one MiB', (t) => {
  const { projectRoot } = repo(t, `${staticImport}\n${' '.repeat(1024 * 1024)}`);
  assert.deepEqual(scan(projectRoot), { ok: true, tests: [], outside: [] });
});

test('checks at most the first 2000 tracked test candidates', (t) => {
  const { projectRoot, git, write } = repo(t);
  for (let index = 0; index < 1999; index++) write(`test/fixture-${index}.mjs`, '');
  write('test/z.test.mjs', staticImport);
  git('add', '--', '.');
  assert.deepEqual(scan(projectRoot).outside, [testFile]);
});

test('returns a failure for a non-git directory', (t) => {
  const result = scan(tempDir(t));
  assert.equal(result.ok, false);
  assert.ok(result.error);
});

function submission(projectRoot) {
  const store = createAssessmentStore({ file: path.join(projectRoot, 'jobs.jsonl') });
  const events = [];
  const assessor = createTestAssessor({ readRoles: readPinnedRoles, store, record: (event) => { events.push(event); return {}; } });
  const pkg = {
    id: 'brief-precheck', project: 'test', projectRoot, objective: 'Update a', deliverable: 'Updated module',
    acceptance: ['Tests pass'], files: [source], verify: 'npm test', taskType: 'core',
    brief: 'brief.md', authorization: { by: 'claude', dispatch: true }
  };
  return { assessor, store, events, pkg };
}

test('submit returns and records the advisory without persisting it on the job', (t) => {
  const { projectRoot, write } = repo(t);
  const { assessor, store, events, pkg } = submission(projectRoot);
  const result = assessor.submit(pkg, { channel: 'local' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.precheck.outside, [testFile]);
  const stored = store.get(result.job.id);
  assert.equal(Object.hasOwn(stored, 'precheck'), false);
  assert.equal(Object.hasOwn(stored.task, 'precheck'), false);
  assert.deepEqual(events.find((event) => event.type === 'objective.submitted').data.precheck, { outside: [testFile] });

  write(pkg.brief, testFile);
  const again = assessor.submit(pkg, { channel: 'local' });
  assert.equal(again.duplicate, true);
  assert.equal(again.job.revision, stored.revision);
  assert.deepEqual(again.precheck.outside, []);
  assert.equal(events.length, 1);
});

test('a failed pre-check leaves the submission queued', (t) => {
  const { assessor, store, pkg } = submission(tempDir(t));
  const result = assessor.submit(pkg, { channel: 'local' });
  assert.equal(result.ok, true);
  assert.equal(result.precheck.ok, false);
  assert.ok(result.precheck.error);
  assert.equal(store.get(result.job.id).state, 'queued');
});

test('a review package gets no pre-check', (t) => {
  const { assessor, events, pkg } = submission(repo(t).projectRoot);
  const reviewOf = { assessmentId: 'asm-parent', run: 1, agent: 'codex' };
  const result = assessor.submit({ ...pkg, reviewOf }, { channel: 'local' });
  assert.equal(result.ok, true);
  assert.equal(Object.hasOwn(result, 'precheck'), false);
  assert.equal(Object.hasOwn(events.find((event) => event.type === 'objective.submitted').data, 'precheck'), false);
});

test('a reassessment gets no pre-check', (t) => {
  const { assessor, pkg } = submission(repo(t).projectRoot);
  const result = assessor.submit(pkg, { channel: 'local', reassess: true });
  assert.equal(result.ok, true);
  assert.equal(Object.hasOwn(result, 'precheck'), false);
});

test('CLI submit prints the advisory after the job line and includes it in JSON', (t) => {
  const { projectRoot, write } = repo(t);
  const { pkg } = submission(projectRoot);
  write('package.json', JSON.stringify(pkg));
  const task = path.join(projectRoot, 'package.json');
  const run = (...args) => execFileSync(process.execPath, [
    'src/cli.mjs', 'hermes', 'submit', '--task', task, '--no-run', ...args
  ], { env: { ...process.env, AGENT2MIND_STATE: path.join(projectRoot, 'state') }, encoding: 'utf8' });
  const lines = run().trimEnd().split('\n');
  assert.match(lines[0], /^asm-brief-precheck-\S+\s+queued/);
  assert.equal(lines[1], `pre-check: 1 existing test(s) import changed files but are not in Files: or the brief: ${testFile}`);
  assert.deepEqual(JSON.parse(run('--json')).precheck.outside, [testFile]);
});
