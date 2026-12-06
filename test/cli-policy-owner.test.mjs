import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { orchestratorBlock, ORCHESTRATOR_START, ORCHESTRATOR_END } from '../src/orchestrator.mjs';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));

function applyPolicy(t, policy) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-cli-policy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const data = path.join(root, 'data');
  const projects = path.join(root, 'projects');
  const name = 'policy-fixture';
  const project = path.join(projects, name);
  const fleetDir = path.join(project, 'docs', 'agents');
  fs.mkdirSync(fleetDir, { recursive: true });
  fs.writeFileSync(path.join(fleetDir, 'fleet.json'), JSON.stringify({ lanes: [], policy }));
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'roles.json'), JSON.stringify({
    orchestratorProfiles: { 'gemini-lead': { agent: 'agy', model: 'fixture-model' } }
  }));
  // Project discovery still runs, while the fleet scan has no worker CLIs to probe.
  fs.writeFileSync(path.join(data, 'agents.json'), JSON.stringify({ agents: [] }));

  const result = spawnSync(process.execPath, [cli, 'policy', name, '--yes'], {
    cwd: project,
    encoding: 'utf8',
    env: {
      HOME: root,
      USERPROFILE: root,
      XDG_CONFIG_HOME: path.join(root, '.config'),
      PATH: root,
      AGENT2MIND_AGENT_HOME: root,
      AGENT2MIND_STATE: path.join(root, 'state'),
      AGENT2MIND_DATA: data,
      AGENT2MIND_PROJECT_ROOTS: projects,
      AGENT2MIND_DISPATCH: path.join(root, 'missing-dispatch')
    }
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return project;
}

function readContract(project, file) {
  const markdown = fs.readFileSync(path.join(project, file), 'utf8');
  const start = markdown.indexOf(ORCHESTRATOR_START);
  const end = markdown.indexOf(ORCHESTRATOR_END, start);
  assert.ok(start >= 0 && end > start, `${file} must contain the orchestrator contract`);
  return markdown.slice(start, end + ORCHESTRATOR_END.length);
}

test('policy creates GEMINI.md and names the agy owner in each contract', (t) => {
  const project = applyPolicy(t, { orchestrator: 'gemini-lead' });
  for (const file of ['GEMINI.md', 'AGENTS.md', 'CLAUDE.md']) {
    assert.match(readContract(project, file), /\*\*Owner of this project:\*\* profile `gemini-lead` — `agy`/, file);
  }
});

test('policy keeps the default contract and skips GEMINI.md without a configured owner', (t) => {
  const project = applyPolicy(t, {});
  assert.equal(fs.existsSync(path.join(project, 'GEMINI.md')), false);
  assert.equal(readContract(project, 'AGENTS.md'), orchestratorBlock());
});
