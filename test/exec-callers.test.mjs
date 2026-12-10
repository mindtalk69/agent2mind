import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { orcaExec } from '../src/orca-monitor.mjs';

function fakeOrca(t, script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-orca-exec-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'orca.cjs');
  fs.writeFileSync(bin, `#!${process.execPath}\nconst { writeSync } = require('node:fs');\n${script}\n`, { mode: 0o755 });
  return bin;
}

test('orcaExec parses successful JSON after the event loop stalls past the timeout', async (t) => {
  const bin = fakeOrca(t, 'writeSync(1, JSON.stringify({ ok: true, result: process.argv.slice(2) }));');
  const result = orcaExec(bin, ['status'], 1000);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);

  assert.deepEqual(await result, {
    ok: true, json: { ok: true, result: ['status', '--json'] }, error: null
  });
});

test('orcaExec uses the JSON error code when the command exits nonzero', async (t) => {
  const json = { ok: false, error: { code: 'not_running', message: 'Runtime unavailable' } };
  const bin = fakeOrca(t, `writeSync(1, JSON.stringify(${JSON.stringify(json)}));
writeSync(2, 'Command failed');
process.exitCode = 7;`);

  assert.deepEqual(await orcaExec(bin, ['status']), { ok: false, json, error: 'not_running' });
});

test('orcaExec returns the redacted end of stderr when stdout is not JSON', async (t) => {
  const suffix = ' TOKEN=fake-test-token-1234';
  const bin = fakeOrca(t, `writeSync(1, 'not JSON');
writeSync(2, 'x'.repeat(400) + ${JSON.stringify(suffix + '\n')});
process.exitCode = 7;`);

  assert.deepEqual(await orcaExec(bin, ['status']), {
    ok: false, json: null, error: 'x'.repeat(300 - suffix.length) + ' TOKEN=…1234'
  });
});
