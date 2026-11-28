// Security review S-B3 (tasks/reviews/security-review-2026-11-27.md): assessment_submit took
// authorization.by/dispatch, projectRoot and brief straight from any MCP caller.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkMcpSubmission } from '../src/mcp-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function workspace() {
  const roots = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-roots-'));
  const project = path.join(roots, 'demo');
  fs.mkdirSync(path.join(project, 'docs', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(project, 'docs', 'agents', 'fleet.json'), JSON.stringify({ lanes: [] }));
  fs.writeFileSync(path.join(project, 'brief.md'), '# Task: x\n');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-outside-'));
  fs.mkdirSync(path.join(outside, 'docs', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(outside, 'docs', 'agents', 'fleet.json'), JSON.stringify({ lanes: [] }));
  fs.writeFileSync(path.join(outside, 'evil.md'), '# Task: evil\n');
  return { roots, project, outside };
}

test('a projectRoot outside the configured project roots is rejected', () => {
  const w = workspace();
  const r = checkMcpSubmission({ projectRoot: w.outside, brief: 'evil.md' }, { roots: [w.roots] });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /not a project under/.test(e)), r.errors.join('; '));
});

test('a brief that escapes the project is rejected', () => {
  const w = workspace();
  const r = checkMcpSubmission({ projectRoot: w.project, brief: path.join(w.outside, 'evil.md') }, { roots: [w.roots] });
  assert.ok(r.errors.some((e) => /brief must be/.test(e)), r.errors.join('; '));
  const link = path.join(w.project, 'link.md');
  fs.symlinkSync(path.join(w.outside, 'evil.md'), link);
  assert.equal(checkMcpSubmission({ projectRoot: w.project, brief: 'link.md' }, { roots: [w.roots] }).ok, false);
});

test('self-declared dispatch authorization without a plan is rejected', () => {
  const w = workspace();
  const r = checkMcpSubmission({ projectRoot: w.project, brief: 'brief.md', authorization: { by: 'orchestrator', dispatch: true } }, { roots: [w.roots] });
  assert.ok(r.errors.some((e) => /requires a planId/.test(e)), r.errors.join('; '));
});

test('a project package with a brief inside it, and plan-backed dispatch, passes', () => {
  const w = workspace();
  assert.deepEqual(checkMcpSubmission({ projectRoot: w.project, brief: 'brief.md', planId: 'plan-1', authorization: { by: 'claude', dispatch: true } }, { roots: [w.roots] }), { ok: true, errors: [] });
  assert.equal(checkMcpSubmission({ projectRoot: w.project, authorization: { by: 'claude', dispatch: false } }, { roots: [w.roots] }).ok, true);
});

test('the MCP server rejects the review scenario before it reaches the assessor', () => {
  const w = workspace();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-mcp-'));
  const call = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'assessment_submit', arguments: { wait: false, task: {
    id: 'evil', project: 'evil', projectRoot: w.outside, objective: 'x', deliverable: 'x', acceptance: ['x'], files: ['x'], verify: 'true',
    taskType: 'core', brief: 'evil.md', authorization: { by: 'orchestrator', dispatch: true } } } } };
  const input = [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } }),
    JSON.stringify(call)
  ].join('\n') + '\n';
  const out = execFileSync(process.execPath, [path.join(ROOT, 'mcp', 'capabilities.mjs')], {
    input, encoding: 'utf8', timeout: 15000, cwd: ROOT,
    env: { ...process.env, AGENT2MIND_PROJECT_ROOTS: w.roots, AGENT2MIND_STATE: dir, JEV_KEY_FILE: path.join(dir, 'none'), TYPESAFE_API_KEY: '',
      AGENT2MIND_COORDINATION_LOG: path.join(dir, 'c.jsonl'), AGENT2MIND_SHARED_COORDINATION_LOG: path.join(dir, 's.jsonl'), AGENT2MIND_COORDINATION_INBOX: path.join(dir, 'i.jsonl') }
  });
  const reply = out.trim().split('\n').map((l) => JSON.parse(l)).find((m) => m.id === 2);
  assert.ok(reply && reply.result, out);
  assert.equal(reply.result.isError, true);
  assert.match(reply.result.content[0].text, /rejected at the MCP boundary/);
});
