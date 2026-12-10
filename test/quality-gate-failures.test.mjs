import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { qualityConfig, runQualityGate, tapFailures } from '../src/quality-gate.mjs';

const failedTap = `TAP version 13
# Subtest: retains the git hash
not ok 1 - retains the git hash
  ---
  failureType: 'testCodeFailure'

  error: |-
    not ok 2 - text inside the diagnostic
${'    '}
  ...
`;
const hashFailure = {
  name: 'retains the git hash',
  detail: "failureType: 'testCodeFailure'\nerror: |-\nnot ok 2 - text inside the diagnostic"
};

test('tapFailures reads diagnostic contents and ignores TODO and SKIP results', () => {
  const output = `${failedTap}not ok 2 - expected failure # TODO known issue
not ok 3 - skipped failure # SKIP
not ok 4 - # SKIP
not ok 5 - missing diagnostics
ok 6 - passes
# fail 2
`;
  assert.deepEqual(tapFailures(output.replaceAll('\n', '\r\n')), [
    hashFailure, { name: 'missing diagnostics', detail: '' }
  ]);
});

test('tapFailures names each failing leaf with its immediate parent', () => {
  const output = `TAP version 13
# Subtest: outer
    # Subtest: parent
        # Subtest: child
        not ok 1 - child
          ---
          error: 'wrong hash'
          ...
        1..1
    not ok 1 - parent
      ---
      failureType: 'subtestsFailed'
      ...
    # Subtest: sibling
    not ok 2 - sibling
    1..2
not ok 1 - outer
  ---
  failureType: 'subtestsFailed'
  ...
`;
  assert.deepEqual(tapFailures(output), [
    { name: 'parent > child', detail: "error: 'wrong hash'" },
    { name: 'outer > sibling', detail: '' }
  ]);
});

test('tapFailures caps the number of failures and the diagnostic lines and width', () => {
  const longLine = 'x'.repeat(310);
  const entries = Array.from({ length: 13 }, (_, index) => `  line_${index}: ${longLine}`);
  const output = `not ok 1 - test 1
  ---
${entries.join('\n')}
  ...
${Array.from({ length: 21 }, (_, index) => `not ok ${index + 2} - test ${index + 2}`).join('\n')}
`;
  const failures = tapFailures(output);
  assert.equal(failures.length, 20);
  assert.equal(failures.at(-1).name, 'test 20');
  const detail = failures[0].detail.split('\n');
  assert.equal(detail.length, 12);
  assert.equal(detail[0], `line_0: ${'x'.repeat(292)}`);
  assert.match(detail.at(-1), /^line_11: /);
});

test('the verify rung keeps early TAP failures alongside the same 40-line tail', async (t) => {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-quality-failures-'));
  t.after(() => fs.rmSync(repoRoot, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-b', 'main');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false',
    'commit', '--allow-empty', '-m', 'fixture');
  const options = { repoRoot, head: 'HEAD', tmpDir: path.join(repoRoot, 'gates'), config: qualityConfig() };
  const finalLines = Array.from({ length: 41 }, (_, index) => `# output ${index}`).concat('# fail 1');
  const failing = await runQualityGate({ ...options, verify: `cat <<'TAP'
${failedTap}${finalLines.join('\n')}
TAP
exit 7` });
  assert.equal(failing.ok, false);
  assert.equal(failing.rungs.length, 1);
  const [rung] = failing.rungs;
  assert.equal(rung.id, 'verify');
  assert.equal(rung.ok, false);
  assert.equal(rung.exitCode, 7);
  assert.equal(rung.tail, finalLines.slice(-40).join('\n'));
  assert.deepEqual(rung.failures, [hashFailure]);

  const passing = await runQualityGate({ ...options, verify: "printf 'ok 1 - passes\\n'" });
  assert.equal(passing.ok, true);
  assert.equal(passing.rungs[0].exitCode, 0);
  assert.ok(passing.rungs.every((entry) => !Object.hasOwn(entry, 'failures')));
});
