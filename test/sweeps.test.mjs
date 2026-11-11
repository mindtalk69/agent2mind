import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planSweeps, sweepPrompt, sweepShellScript, sweepSummary, shellQuote } from '../src/sweeps.mjs';

function project(name, dir) { return { name, dir }; }
function temp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-sweep-')); }

test('a project-local sweep brief produces one named cron command', () => {
  const root = temp();
  const dir = path.join(root, 'alpha');
  fs.mkdirSync(path.join(dir, 'docs/agents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs/agents/SWEEP.md'), '# Alpha sweep\n');
  const plan = planSweeps([project('alpha', dir)], { briefRoot: path.join(root, 'external') });
  assert.equal(plan.ready, 1);
  const row = plan.projects[0];
  assert.equal(row.status, 'ready');
  assert.equal(row.cronName, 'alpha-sweep');
  assert.equal(row.brief, path.join(dir, 'docs/agents/SWEEP.md'));
  assert.match(row.command, /^hermes cron create --name alpha-sweep/);
  assert.match(row.command, /--workdir /);
  assert.match(row.command, /--deliver local/);
  assert.match(row.command, /every|20m/);
  assert.match(row.command, /Read /);
  assert.match(row.command, /coordination_record/);
  assert.match(row.stop, /hermes cron pause alpha-sweep/);
});

test('the external brief layout remains a fallback for another project', () => {
  const root = temp();
  const external = path.join(root, 'briefs');
  fs.mkdirSync(path.join(external, 'beta'), { recursive: true });
  fs.writeFileSync(path.join(external, 'beta', 'sweep.md'), '# Beta sweep\n');
  const dir = path.join(root, 'beta');
  fs.mkdirSync(dir, { recursive: true });
  const plan = planSweeps([project('beta', dir)], { briefRoot: external });
  assert.equal(plan.projects[0].status, 'ready');
  assert.equal(plan.projects[0].brief, path.join(external, 'beta', 'sweep.md'));
});

test('a project without a readable brief is reported, not silently scheduled', () => {
  const root = temp();
  const dir = path.join(root, 'gamma');
  fs.mkdirSync(dir, { recursive: true });
  const plan = planSweeps([project('gamma', dir)], { briefRoot: path.join(root, 'none') });
  assert.equal(plan.ready, 0);
  assert.equal(plan.missing, 1);
  const row = plan.projects[0];
  assert.equal(row.status, 'missing-brief');
  assert.equal(row.command, null);
  assert.match(row.reason, /docs\/agents\/SWEEP.md/);
});

test('the shell script contains the ready jobs and skips missing briefs', () => {
  const root = temp();
  const one = path.join(root, 'one');
  const two = path.join(root, 'two');
  fs.mkdirSync(path.join(one, 'docs/agents'), { recursive: true });
  fs.mkdirSync(two, { recursive: true });
  fs.writeFileSync(path.join(one, 'docs/agents/SWEEP.md'), '# one\n');
  const plan = planSweeps([project('one', one), project('two', two)], { briefRoot: path.join(root, 'none') });
  const script = sweepShellScript(plan);
  assert.match(script, /^#!\/bin\/sh/);
  assert.match(script, /hermes cron create --name one-sweep/);
  assert.match(script, /# skipped two:/);
  const summary = sweepSummary(plan);
  assert.deepEqual(summary.ready, ['one']);
  assert.equal(summary.missing[0].project, 'two');
});

test('names and prompts are stable and shell-quoted', () => {
  assert.equal(shellQuote('simple'), 'simple');
  assert.equal(shellQuote("a b'c"), "'a b'\\''c'");
  assert.match(sweepPrompt('/tmp/brief.md'), /Read \/tmp\/brief\.md and carry out one sweep exactly as it says/);
  const root = temp();
  const dir = path.join(root, 'My Project');
  fs.mkdirSync(path.join(dir, 'docs/agents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs/agents/SWEEP.md'), '# sweep\n');
  const plan = planSweeps([project('My Project', dir)], { briefRoot: path.join(root, 'none') });
  assert.equal(plan.projects[0].cronName, 'my-project-sweep');
  assert.match(plan.projects[0].command, /--name my-project-sweep/);
});
