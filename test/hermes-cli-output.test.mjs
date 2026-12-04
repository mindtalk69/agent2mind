import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessmentStore } from '../src/assessment.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-hermes-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'assessments.jsonl');
  const env = { ...process.env, AGENT2MIND_STATE: dir, AGENT2MIND_DATA: dir, AGENT2MIND_ASSESSMENTS: file };
  return { file, env };
}

async function runHermes(env, ...args) {
  const child = spawn(process.execPath, ['src/cli.mjs', 'hermes', ...args], {
    cwd: new URL('..', import.meta.url), env, stdio: ['ignore', 'pipe', 'pipe']
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const [code] = await once(child, 'close');
  return { code, stdout, stderr };
}

test('hermes state writes a complete 300 KiB summary to piped stdout', async (t) => {
  const { file, env } = fixture(t);
  const summaryLength = 300 * 1024;
  const id = 'large-assessment';
  createAssessmentStore({ file }).put({ id, summary: 'x'.repeat(summaryLength) });

  const { code, stdout, stderr } = await runHermes(env, 'state', id);
  assert.equal(code, 0, stderr);
  assert.equal(JSON.parse(stdout).summary.length, summaryLength);
});

test('hermes state reports an unknown assessment and exits 1', async (t) => {
  const { env } = fixture(t);
  const { code, stdout, stderr } = await runHermes(env, 'state', 'missing-assessment');
  assert.equal(code, 1, stderr);
  assert.match(stdout, /unknown assessment/);
});

test('hermes help prints usage and exits 0', async (t) => {
  const { env } = fixture(t);
  const { code, stdout, stderr } = await runHermes(env, 'help');
  assert.equal(code, 0, stderr);
  assert.match(stdout, /^usage: node src\/cli\.mjs hermes <command>/);
});

test('hermes CLI has one process.exit call for the shared helper', () => {
  const source = fs.readFileSync(new URL('../src/hermes-cli.mjs', import.meta.url), 'utf8');
  assert.equal([...source.matchAll(/\bprocess\.exit\s*\(/g)].length, 1);
});
