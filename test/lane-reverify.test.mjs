import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as lanes from '../src/lane.mjs';

const pin = 'mai-code-2';
const agent = 'copilot';
const changedAt = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000).toISOString();
const recent = new Date(Date.parse(changedAt) + 1000).toISOString();
const older = new Date(Date.parse(changedAt) - 1000).toISOString();

test('pinRunEvidence picks the newest matching run, including one at the cutoff', () => {
  const lane = { agent, model: pin };
  const match = { branch: 'matching', at: recent, used: pin };
  const atCutoff = { agent, branch: 'at-cutoff', at: changedAt, used: pin };
  assert.deepEqual(lanes.pinRunEvidence(lane, [
    atCutoff,
    { agent: 'codex', branch: 'other-agent', at: recent, used: pin },
    { agent, branch: 'other-model', at: recent, used: 'fusion' },
    { agent, ...match },
    { agent, branch: 'older', at: older, used: pin }
  ], { flagsChangedAt: changedAt }), match);
  assert.deepEqual(lanes.pinRunEvidence(lane, [atCutoff], { flagsChangedAt: changedAt }), {
    branch: 'at-cutoff', at: changedAt, used: pin
  });
  assert.equal(lanes.pinRunEvidence(lane, [{ agent, ...match, at: older }], { flagsChangedAt: changedAt }), null);
  assert.deepEqual(lanes.pinRunEvidence(lane, [{ agent, ...match }]), match);
});

function fixture(t, { flags = `--model ${pin}`, at, advertised = 'fusion', model = pin } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-reverify-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const put = (file, contents, options) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents, options);
  };
  const projects = path.join(home, 'projects');
  const project = path.join(projects, 'fixture');
  const worktree = path.join(projects, '.worktrees', 'fixture', 'agent-copilot-fixture');
  const state = path.join(home, 'state');
  const data = path.join(home, 'data');
  const bin = path.join(home, 'bin');
  put(path.join(bin, agent), `#!/bin/sh\nprintf '%s\\n' '${advertised}'\n`, { mode: 0o755 });
  put(path.join(data, 'agents.json'), JSON.stringify({ agents: [{
    id: agent, bin: agent, flag: '--model', flagVerified: true, modelsCmd: ['models']
  }] }));
  const envFile = path.join(state, 'env.sh');
  put(envFile, 'export COPILOT_FLAGS="--model fusion"\n');
  const flagMtime = new Date(changedAt);
  fs.utimesSync(envFile, flagMtime, flagMtime);
  const file = path.join(project, 'docs', 'agents', 'fleet.json');
  const original = JSON.stringify({ project: 'fixture', updated: older, lanes: [{
    agent, lane: 'core', model, flags, capabilities: ['core'], staleReason: 'reverify required'
  }] });
  put(file, original);
  if (at) {
    put(path.join(home, '.copilot', 'session-state', 'fixture', 'events.jsonl'), [
      { type: 'session.start', data: { selectedModel: pin, startTime: at, context: { cwd: worktree } } },
      { type: 'session.shutdown', data: { accountingSnapshot: {
        modelMetrics: { [pin]: { requests: { count: 3 } } }
      } } }
    ].map((line) => JSON.stringify(line)).join('\n'));
  }
  const env = {
    ...process.env, AGENT2MIND_AGENT_HOME: home, AGENT2MIND_PROJECT_ROOTS: projects,
    AGENT2MIND_STATE: state, AGENT2MIND_DATA: data, AGENT2MIND_DISPATCH: path.join(home, 'missing-dispatch'),
    PATH: bin + path.delimiter + process.env.PATH
  };
  const run = (...args) => {
    const stdout = path.join(home, 'stdout');
    const stderr = path.join(home, 'stderr');
    const out = fs.openSync(stdout, 'w');
    const err = fs.openSync(stderr, 'w');
    let status;
    try {
      ({ status } = spawnSync(process.execPath,
        ['src/cli.mjs', 'lane', project, '--lane', 'core', '--agent', agent, '--reverify', ...args],
        { env, stdio: ['ignore', out, err] }));
    } finally {
      fs.closeSync(out);
      fs.closeSync(err);
    }
    return { status, stdout: fs.readFileSync(stdout, 'utf8'), stderr: fs.readFileSync(stderr, 'utf8') };
  };
  const saved = () => JSON.parse(fs.readFileSync(file, 'utf8')).lanes[0];
  const backups = () => fs.readdirSync(path.dirname(file)).filter((name) => name.startsWith('fleet.json.agent2mind.bak.'));
  return { file, original, run, saved, backups };
}

test('reverify keeps an unadvertised pin backed by a run after the flag change', (t) => {
  const f = fixture(t, { at: recent });
  const startedAt = Date.now();
  const result = f.run();
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.ok(result.stdout.includes(`verified from run evidence: agent-copilot-fixture ${recent} used ${pin}`));
  assert.match(result.stdout, /freshness: fresh/);
  const saved = f.saved();
  assert.equal(saved.model, pin);
  assert.equal(saved.verifiedBy, `run agent-copilot-fixture ${recent}`);
  assert.ok(Date.parse(saved.verifiedAt) >= startedAt);
  assert.equal(saved.staleReason, undefined);
  assert.equal(f.backups().length, 1);
  assert.equal(fs.readFileSync(path.join(path.dirname(f.file), f.backups()[0]), 'utf8'), f.original);
});

test('reverify refuses an unadvertised pin when the matching run predates the flag change', (t) => {
  const f = fixture(t, { flags: `-m ${pin}`, at: older });
  const result = f.run();
  assert.equal(result.status, 2);
  assert.ok(result.stderr.split('\n').includes(`lane: cannot reverify: ${agent} does not list ${pin} and no run since ${changedAt} used it`));
  assert.equal(fs.readFileSync(f.file, 'utf8'), f.original);
  assert.deepEqual(f.backups(), []);
});

test('reverify still saves the configured model when the flags do not pass the pin', (t) => {
  const f = fixture(t, { flags: '--model fusion', at: recent });
  const result = f.run('--json');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stdout).model, 'fusion');
  assert.equal(f.saved().model, 'fusion');
  assert.equal(f.saved().verifiedBy, undefined);
});

test('reverify still accepts an advertised pin without run evidence', (t) => {
  const f = fixture(t, { advertised: pin });
  const result = f.run('--json');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stdout).model, pin);
  assert.equal(f.saved().model, pin);
  assert.equal(f.saved().verifiedBy, undefined);
});

test('reverify still saves the configured model when there is no pin', (t) => {
  const f = fixture(t, { model: null });
  const result = f.run('--json');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stdout).model, 'fusion');
  assert.equal(f.saved().model, 'fusion');
  assert.equal(f.saved().verifiedBy, undefined);
});
