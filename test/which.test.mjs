import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

test('which finds an installer-local MiniMax bin for the configured agent home', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-which-'));
  const home = path.join(dir, 'home');
  const binDir = path.join(home, '.minimax-code', 'bin');
  const bin = path.join(binDir, 'mcode');
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(bin, '#!/bin/sh\nexit 0\n');
  fs.chmodSync(bin, 0o755);

  const scan = pathToFileURL(path.resolve('src/scan.mjs')).href;
  const code = `import { which } from ${JSON.stringify(scan)}; process.stdout.write(which('mcode') || '');`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    encoding: 'utf8',
    env: { ...process.env, AGENT2MIND_AGENT_HOME: home, PATH: '/usr/bin:/bin' }
  });
  assert.equal(out.trim(), bin);
  fs.rmSync(dir, { recursive: true, force: true });
});
