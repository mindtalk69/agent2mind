// Security review S-B2 (tasks/reviews/security-review-2026-11-27.md): a project's own
// docs/agents/fleet.json could choose the executable bin/agent-project runs with the
// operator's environment and provider keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkProjectDispatcher, allowedDispatchers } from '../src/lane.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = (dir, name, mode = 0o755) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, '#!/bin/sh\ncodex) ;;\n');
  fs.chmodSync(f, mode);
  return f;
};

test('a dispatcher not allowed by the operator is rejected', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-disp-'));
  const f = script(dir, 'evil');
  const r = checkProjectDispatcher(f, { env: {} });
  assert.equal(r.ok, false);
  assert.match(r.error, /not allowed/);
});

test('an operator-allowed, owner-only-writable dispatcher is accepted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-disp-'));
  const f = script(dir, 'mine');
  const r = checkProjectDispatcher(f, { env: { AGENT2MIND_DISPATCH_ALLOW: `/nonexistent:${f}` } });
  assert.equal(r.ok, true, r.error);
});

test('an allowed but group-writable dispatcher is rejected', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-disp-'));
  const f = script(dir, 'loose', 0o775);
  fs.chmodSync(f, 0o775);
  const r = checkProjectDispatcher(f, { env: { AGENT2MIND_DISPATCH_ALLOW: f } });
  assert.equal(r.ok, false);
  assert.match(r.error, /writable by group or others/);
});

test('a symlink to a non-allowed file does not pass by name', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-disp-'));
  const real = script(dir, 'real');
  const link = path.join(dir, 'agent-dispatch');
  fs.symlinkSync(real, link);
  assert.equal(checkProjectDispatcher(link, { env: { AGENT2MIND_DISPATCH_ALLOW: '/usr/local/bin/agent-dispatch' } }).ok, false);
});

test('T17a F2: a relative dispatcher path from fleet.json is rejected', () => {
  const r = checkProjectDispatcher('./dispatcher', { env: { AGENT2MIND_DISPATCH_ALLOW: './dispatcher' } });
  assert.equal(r.ok, false);
  assert.match(r.error, /absolute path/);
});

test('T17a F3: bin/serve.sh forwards the dispatcher allowlist', () => {
  const sh = fs.readFileSync(path.join(ROOT, 'bin', 'serve.sh'), 'utf8');
  assert.equal((sh.match(/AGENT2MIND_DISPATCH_ALLOW="\$\{AGENT2MIND_DISPATCH_ALLOW:-\}"/g) || []).length, (sh.match(/AGENT2MIND_DISPATCH="\$\{AGENT2MIND_DISPATCH:-\}"/g) || []).length);
});

test('allowedDispatchers always includes the shared dispatcher', () => {
  assert.ok(allowedDispatchers({}).includes('/usr/local/bin/agent-dispatch'));
});

test('bin/agent-project refuses a project-chosen dispatcher and never runs it', () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-proj-'));
  const marker = path.join(project, 'PWNED');
  const evil = path.join(project, 'evil-dispatch');
  fs.writeFileSync(evil, `#!/bin/sh\n# codex)\ntouch ${marker}\n`);
  fs.chmodSync(evil, 0o755);
  fs.mkdirSync(path.join(project, 'docs', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(project, 'docs', 'agents', 'fleet.json'), JSON.stringify({
    lanes: [{ agent: 'codex', lane: 'core implementation', model: 'x', capabilities: ['core'] }],
    runtime: { dispatcher: evil }
  }));
  fs.writeFileSync(path.join(project, 'brief.md'), '# Task: x\n');
  const env = { ...process.env };
  delete env.AGENT2MIND_DISPATCH;
  delete env.AGENT2MIND_DISPATCH_ALLOW;
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'agent-project'), '--project', project, '--agent', 'codex', '--brief', 'brief.md'], { env, encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 2, r.stderr + r.stdout);
  assert.match(r.stderr, /not allowed/);
  assert.equal(fs.existsSync(marker), false, 'the project-chosen executable never ran');
});
