import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { injectInstructions } from '../src/hermes-instructions.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'tools', 'hermes-instructions.mjs');

const FIXTURE = [
  'model: "x"',
  'agent:',
  '  default: "anthropic/claude"',
  '  coding_instructions:',
  '    - "existing rule"',
  '  timeout: 30',
  'other: true',
  ''
].join('\n');

test('instructions are inserted after the last entry, inside agent.coding_instructions', () => {
  const out = injectInstructions(FIXTURE, ['rule one', 'rule two']);
  assert.deepEqual(out.added, ['rule one', 'rule two']);
  const lines = out.text.split('\n');
  assert.deepEqual(lines.slice(3, 8), [
    '  coding_instructions:',
    '    - "existing rule"',
    '    - "rule one"',
    '    - "rule two"',
    '  timeout: 30'
  ]);
  // The next top-level key stays put and is not swallowed.
  assert.equal(out.text.split('\n')[8], 'other: true');
});

test('duplicate instructions are skipped and a re-run is a no-op', () => {
  const first = injectInstructions(FIXTURE, ['rule one']);
  const second = injectInstructions(first.text, ['rule one']);
  assert.deepEqual(second.added, []);
  assert.equal(second.text, first.text);
  assert.equal(second.skipped, 1);
});

test('an unexpected profile shape refuses instead of guessing', () => {
  assert.throws(() => injectInstructions('model: x\n', ['r']), /agent:/);
  assert.throws(() => injectInstructions('agent:\n  default: x\n', ['r']), /coding_instructions/);
});

test('--create-key inserts the list inside agent: when the profile has no key', () => {
  const raw = 'agent:\n  default: x\nother: true\n';
  assert.throws(() => injectInstructions(raw, ['r']), /create-key/);
  const out = injectInstructions(raw, ['r'], { createKey: true });
  assert.equal(out.created, true);
  assert.deepEqual(out.text.split('\n').slice(0, 5), [
    'agent:', '  default: x', '  coding_instructions:', '    - "r"', 'other: true'
  ]);
});

test('the CLI dry-runs by default and writes with a 600 backup on --apply', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-hermes-'));
  const config = path.join(dir, 'config.yaml');
  const file = path.join(dir, 'instructions.txt');
  fs.writeFileSync(config, FIXTURE, { mode: 0o600 });
  fs.writeFileSync(file, '# comment\nrule one\n\nrule two\n');

  const dry = spawnSync(process.execPath, [CLI, '--config', config, '--file', file], { encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(fs.readFileSync(config, 'utf8'), FIXTURE, 'dry run does not write');

  const apply = spawnSync(process.execPath, [CLI, '--config', config, '--file', file, '--apply'], { encoding: 'utf8' });
  assert.equal(apply.status, 0, apply.stderr);
  const written = fs.readFileSync(config, 'utf8');
  assert.match(written, /rule one/);
  assert.match(written, /rule two/);
  const backups = fs.readdirSync(dir).filter((n) => n.includes('.agent2mind.bak.'));
  assert.equal(backups.length, 1);
  assert.equal(fs.statSync(path.join(dir, backups[0])).mode & 0o777, 0o600);

  const again = spawnSync(process.execPath, [CLI, '--config', config, '--file', file, '--apply'], { encoding: 'utf8' });
  assert.equal(again.status, 0);
  assert.match(again.stdout, /already up to date/);
});

test('superseded instructions are removed in the same write, listed ones are kept', async () => {
  const { injectInstructions, parseInstructionFile, readInstructionLines } = await import('../src/hermes-instructions.mjs');
  const raw = ['agent:', '  coding_instructions:', '    - "Before assigning any task to a worker, call mcp_agent2mind_recommend_model with the task type."', '    - "Context7 is docs only."', 'other: 1', ''].join('\n');
  const file = parseInstructionFile('# supersedes: Before assigning any task\n# a comment\nNew rule one.\nContext7 is docs only.\n');
  assert.deepEqual(file.supersedes, ['Before assigning any task']);
  const r = injectInstructions(raw, file.entries, { remove: file.supersedes });
  assert.equal(r.removed.length, 1);
  assert.deepEqual(readInstructionLines(r.text), ['Context7 is docs only.', 'New rule one.']);
  assert.match(r.text, /^other: 1$/m);
  const again = injectInstructions(r.text, file.entries, { remove: file.supersedes });
  assert.equal(again.added.length + again.removed.length, 0, 'idempotent');
});

test('canonical instructions file supersedes the old recommend-first and optional-JEV lines', async () => {
  const fs = await import('node:fs');
  const { parseInstructionFile } = await import('../src/hermes-instructions.mjs');
  const { entries, supersedes } = parseInstructionFile(fs.readFileSync(new URL('../docs/hermes-supervisor-instructions.txt', import.meta.url), 'utf8'));
  assert.ok(supersedes.some((p) => p.startsWith('Before assigning any task to a worker, call mcp_agent2mind_recommend_model')));
  assert.ok(entries.some((e) => e.includes('mcp_agent2mind_assessment_submit')));
  assert.ok(entries.some((e) => /artificial_analysis_help/.test(e)));
  for (const p of supersedes) assert.ok(!entries.some((e) => e.startsWith(p)), `entry still starts with superseded prefix: ${p}`);
});
