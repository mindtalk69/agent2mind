// T17c: hardening from the independent reviews of T17a (round 2) and T17b (rounds 2 and 3).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isUntrusted, dispatchArgErrors } from '../src/mcp-guard.mjs';
import { normalizeTaskPackage, defaultDispatch } from '../src/assessment.mjs';
import { plan as planProviders } from '../src/provider-apply.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('T17b r3 S1: only an explicit local channel is trusted; unknown channels fail closed', () => {
  assert.equal(isUntrusted('local'), false);
  for (const c of ['mcp', 'coordination', 'legacy', undefined, null, '', 'Local', 'operator', 'trusted']) assert.equal(isUntrusted(c), true, String(c));
});

test('T17b r2 N2: option-looking base and bad timeout are rejected; normal values pass', () => {
  assert.deepEqual(dispatchArgErrors({ base: 'main', timeout: '45m' }), []);
  assert.deepEqual(dispatchArgErrors({ base: '34fdd2937cd07fa682fed97f3db64bfe0d9aad95' }), []);
  assert.deepEqual(dispatchArgErrors({ base: 'agent/codex/async-scan' }), []);
  for (const base of ['--attack-ref', '-x', 'a b', 'main..evil', 'x;rm', '']) {
    if (base === '') continue;
    assert.ok(dispatchArgErrors({ base }).length, base);
  }
  for (const timeout of ['--help', '45', '0m', '45 m', '1d']) assert.ok(dispatchArgErrors({ timeout }).length, timeout);
});

test('a package with an option-looking base goes to clarification, never to dispatch', () => {
  const { missing } = normalizeTaskPackage({ projectRoot: '/tmp/p', objective: 'x', taskType: 'core', base: '--attack-ref', timeout: '--help', authorization: { by: 'claude' } });
  assert.ok(missing.some((m) => /not a plain git ref/.test(m)), missing.join('; '));
  assert.ok(missing.some((m) => /not a duration/.test(m)), missing.join('; '));
});

test('defaultDispatch refuses invalid argv values without spawning', () => {
  const r = defaultDispatch({ task: { id: 't', projectRoot: '/tmp/none', brief: '/tmp/none/b.md', base: '--attack-ref' }, lane: { agent: 'codex' }, job: { id: 'j' } });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'invalid_dispatch_args');
});

test('T17a r2 S2: provider changes are rendered from and bound to the canonical home, not the symlink', () => {
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-realhome-'));
  const linkParent = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-link-'));
  const home = path.join(linkParent, 'home');
  fs.symlinkSync(real, home);
  const file = path.join(real, 'providers.json');
  fs.writeFileSync(file, JSON.stringify({ providers: [{ id: 'test-provider', kind: 'custom-openai', endpoint: 'http://127.0.0.1:1/v1' }],
    models: [{ id: 'model', providerId: 'test-provider', deployment: 'model', wireApi: 'responses' }],
    bindings: [{ agent: 'codex', target: 'local', mode: 'provider', providerId: 'test-provider', modelId: 'model' }] }));
  const target = { id: 'local', home, account: os.userInfo().username, appliesItself: true, providersPath: file, statePath: path.join(home, 'state') };
  const p = planProviders({ targets: [target], agents: ['codex'], file });
  const changes = p.targets[0].changes;
  assert.ok(changes.length > 0, JSON.stringify(p.findings));
  const canonical = fs.realpathSync(real);
  for (const c of changes) {
    assert.equal(c.homeBound, canonical);
    assert.ok(c.file.startsWith(canonical + path.sep), c.file);
  }
});

test('T17a r2 N1: agent-project refuses a relative operator dispatcher', () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-proj-'));
  fs.mkdirSync(path.join(project, 'docs', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(project, 'docs', 'agents', 'fleet.json'), JSON.stringify({ lanes: [{ agent: 'codex', lane: 'core', model: 'x', capabilities: ['core'] }] }));
  fs.writeFileSync(path.join(project, 'brief.md'), '# Task: x\n');
  for (const [args, env] of [[['--dispatcher', './dispatch'], {}], [[], { AGENT2MIND_DISPATCH: './dispatch' }]]) {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'agent-project'), '--project', project, '--agent', 'codex', '--brief', 'brief.md', ...args], { env: { ...process.env, AGENT2MIND_DISPATCH: '', ...env }, encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /must be an absolute path/);
  }
});
