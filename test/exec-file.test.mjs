import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import test from 'node:test';
import { promisify } from 'node:util';
import { execFileAsync, GRACE_MS } from '../src/exec-file.mjs';

const execFileNative = promisify(execFile);

test('retains the git hash when the event loop stalls past the timeout', async () => {
  const args = ['rev-parse', '--verify', 'HEAD^{commit}'];
  const options = { encoding: 'utf8', timeout: 1000 };
  const native = execFileNative('git', args, options);
  const buffered = execFileAsync('git', args, options);

  const deadline = performance.now() + 1500;
  while (performance.now() < deadline) { /* Stall the loop before it can read the hash. */ }

  const [nativeResult, result] = await Promise.all([native, buffered]);
  const expected = await execFileNative('git', args);
  // Node can destroy the output pipes before reading them when the timeout fires late.
  assert.ok(nativeResult.stdout === '' || nativeResult.stdout === expected.stdout);
  assert.deepEqual(result, expected);
});

test('bounds the wait when a descendant holds the output pipes open', async () => {
  const descendantHoldMs = 8000;
  const script = `
    const { spawn } = require('node:child_process');
    spawn(process.execPath, ['-e', 'setTimeout(() => {}, ${descendantHoldMs})'], {
      stdio: ['ignore', 'inherit', 'inherit']
    }).unref();
    require('node:fs').writeSync(1, 'parent-output');
    process.exitCode = 7;
  `;
  const timeout = 2000;
  const start = performance.now();
  await assert.rejects(execFileAsync(process.execPath, ['-e', script], { timeout }), {
    code: 7, killed: true, signal: null, stdout: /parent-output/
  });
  const elapsed = performance.now() - start;
  assert.ok(elapsed < timeout + GRACE_MS + 1500, `settled after ${elapsed.toFixed(0)} ms`);
  assert.ok(elapsed < descendantHoldMs, `waited ${elapsed.toFixed(0)} ms for the descendant's pipes`);
});

test('reports the signal when the child outlives its timeout', async () => {
  const script = 'setTimeout(() => {}, 5000)';
  await assert.rejects(execFileAsync(process.execPath, ['-e', script], { timeout: 200 }), {
    code: null, killed: true, signal: 'SIGTERM', cmd: `${process.execPath} -e ${script}`
  });
});

test('includes both output streams in a nonzero exit error', async () => {
  const script = "const { writeSync } = require('node:fs'); writeSync(1, 'out'); writeSync(2, 'err'); process.exitCode = 7;";
  await assert.rejects(execFileAsync(process.execPath, ['-e', script]), {
    code: 7, killed: false, signal: null, stdout: 'out', stderr: 'err'
  });
});

test('reports a missing executable', async () => {
  await assert.rejects(execFileAsync('./no-such-executable-for-exec-file-test'), {
    code: 'ENOENT', stdout: '', stderr: ''
  });
});

test('rejects output that exceeds maxBuffer on either stream', async () => {
  for (const [stream, fd] of [['stdout', 1], ['stderr', 2]]) {
    await assert.rejects(
      execFileAsync(process.execPath, ['-e', `require('node:fs').writeSync(${fd}, 'abcdef')`], { maxBuffer: 3 }),
      { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', [stream]: 'abc' }
    );
  }
});

test('returns Buffers and applies maxBuffer separately to each stream', async () => {
  const script = "const { writeSync } = require('node:fs'); writeSync(1, Buffer.from([255])); writeSync(2, Buffer.from([254]));";
  const output = await execFileAsync(process.execPath, ['-e', script], { encoding: 'buffer', maxBuffer: 1 });
  assert.deepEqual(output, { stdout: Buffer.from([255]), stderr: Buffer.from([254]) });
});
