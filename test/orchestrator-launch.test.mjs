import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { orchestratorLaunchCommand } from '../src/role-apply.mjs';

test('prints the launch command for each orchestrator runtime', () => {
  const dir = '/projects/demo';
  assert.equal(orchestratorLaunchCommand({ agent: 'claude', model: 'opus' }, dir),
    'cd /projects/demo && A2M_ORCHESTRATOR_AGENT=claude claude');
  assert.equal(orchestratorLaunchCommand({ agent: 'codex', model: 'gpt-model' }, dir),
    'cd /projects/demo && A2M_ORCHESTRATOR_AGENT=codex codex -m gpt-model');
  assert.equal(orchestratorLaunchCommand({ agent: 'agy', model: 'gemini-model' }, dir),
    'cd /projects/demo && A2M_ORCHESTRATOR_AGENT=agy agy --model gemini-model');
});

test('shell-quotes project paths and model arguments that need it', () => {
  assert.equal(orchestratorLaunchCommand({ agent: 'codex', model: 'gpt-$variant' }, '/projects/space here'),
    "cd '/projects/space here' && A2M_ORCHESTRATOR_AGENT=codex codex -m 'gpt-$variant'");
});

test('orchestrator CLI prints the profile and command and reports lookup errors', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-launch-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'test project');
  const fleetDir = path.join(dir, 'docs', 'agents');
  const roles = path.join(root, 'roles.json');
  fs.mkdirSync(fleetDir, { recursive: true });
  fs.writeFileSync(roles, JSON.stringify({ orchestratorProfiles: { lead: { agent: 'codex', model: 'gpt-model' } } }));
  const saveFleet = (orchestrator) => fs.writeFileSync(path.join(fleetDir, 'fleet.json'), JSON.stringify({ lanes: [], policy: { orchestrator } }));
  const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
  const run = (name) => {
    const result = spawnSync(process.execPath, [cli, 'orchestrator', name], {
      encoding: 'utf8', env: { ...process.env, AGENT2MIND_PROJECT_ROOTS: root, AGENT2MIND_ROLES: roles }
    });
    assert.ifError(result.error);
    return result;
  };

  saveFleet('lead');
  const launch = run('test project');
  assert.equal(launch.status, 0, launch.stderr);
  assert.equal(launch.stdout.trim(), `Profile: lead\ncd '${dir}' && A2M_ORCHESTRATOR_AGENT=codex codex -m gpt-model`);

  const missingProject = run('missing');
  assert.equal(missingProject.status, 2);
  assert.match(missingProject.stderr, /unknown project: missing/);

  saveFleet('missing');
  const missingProfile = run('test project');
  assert.equal(missingProfile.status, 2);
  assert.match(missingProfile.stderr, /unknown orchestrator profile "missing"/);
});
