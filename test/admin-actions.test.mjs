import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminActions, ADMIN_ACTIONS } from '../src/admin-actions.mjs';

function setup({ spawnImpl } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-admin-'));
  const hermesHome = path.join(dir, '.hermes');
  fs.mkdirSync(hermesHome);
  const config = path.join(hermesHome, 'config.yaml');
  fs.writeFileSync(config, ['model: x', 'agent:', '  coding_instructions:', '    - "Old rule to drop."', '    - "Keep me."', 'mcp_servers: {}', ''].join('\n'), { mode: 0o600 });
  const instructions = path.join(dir, 'instr.txt');
  fs.writeFileSync(instructions, '# supersedes: Old rule\nKeep me.\nNew rule.\n');
  const calls = [];
  let now = Date.parse('2026-11-12T04:00:00.000Z');
  const admin = createAdminActions({
    account: { user: 'orca', uid: 999, home: dir, hermesHome },
    instructionsFile: instructions,
    log: path.join(dir, 'admin.jsonl'),
    spawnImpl: spawnImpl || ((cmd, args, opts) => { calls.push({ cmd, args, env: opts.env }); return { status: 0, stdout: 'ActiveState=active\nActiveEnterTimestamp=now', stderr: '' }; }),
    audit: () => ({ instructions: { policyLinesPresent: 1, policyLines: 2, entries: 2 }, agent2mindMcp: { hasAssessmentTools: false, registered: null }, facts: { credentialConfigured: { value: true, source: 'x' }, mcpConnected: { value: false }, evidenceToolCalled: { value: false, calls: 0 }, evidenceUsedInAssessment: { value: false, records: 0, from: 'x' } }, account: { user: 'orca', uid: 999, hermesHome }, gateways: [], config: { readable: true, hasArtificialAnalysis: true, hasAgent2mind: true } }),
    now: () => now
  });
  return { dir, config, instructions, admin, calls, advance: (ms) => { now += ms; } };
}

test('only allowlisted action ids run; unknown ids are refused', () => {
  const s = setup();
  const r = s.admin.run('rm -rf /');
  assert.equal(r.ok, false);
  assert.equal(r.error, 'unknown_action');
  assert.deepEqual(r.allowed, ADMIN_ACTIONS.map((a) => a.id));
});

test('writes need confirmation; apply needs a matching, fresh preview', () => {
  const s = setup();
  assert.equal(s.admin.run('hermes-instructions-apply', { confirm: false }).error, 'confirmation_required');
  assert.equal(s.admin.run('hermes-instructions-apply', { confirm: true, previewToken: 'forged' }).error, 'preview_required');
  const p = s.admin.run('hermes-instructions-preview');
  assert.equal(p.ok, true);
  assert.match(p.output, /\+ New rule\./);
  assert.match(p.output, /- Old rule to drop\./);
  fs.appendFileSync(s.config, '# edited\n');
  assert.equal(s.admin.run('hermes-instructions-apply', { confirm: true, previewToken: p.previewToken }).error, 'preview_stale');
  const p2 = s.admin.run('hermes-instructions-preview');
  const a = s.admin.run('hermes-instructions-apply', { confirm: true, previewToken: p2.previewToken });
  assert.equal(a.ok, true, a.summary);
  const after = fs.readFileSync(s.config, 'utf8');
  assert.match(after, /"New rule\."/);
  assert.doesNotMatch(after, /Old rule to drop/);
  assert.match(after, /^mcp_servers: \{\}$/m, 'unrelated settings preserved');
  assert.ok(fs.existsSync(a.backup));
  assert.equal(fs.statSync(a.backup).mode & 0o777, 0o600);
  assert.equal(s.admin.run('hermes-instructions-apply', { confirm: true, previewToken: p2.previewToken }).error, 'preview_required', 'token is single-use');
  assert.equal(s.admin.run('hermes-instructions-preview').upToDate, true);
});

test('a preview expires after 15 minutes', () => {
  const s = setup();
  const p = s.admin.run('hermes-instructions-preview');
  s.advance(16 * 60 * 1000);
  assert.equal(s.admin.run('hermes-instructions-apply', { confirm: true, previewToken: p.previewToken }).error, 'preview_required');
});

test('gateway restart uses the account\'s own user manager, never sudo', () => {
  const s = setup();
  const r = s.admin.run('hermes-gateway-restart', { confirm: true });
  assert.equal(r.ok, true);
  const restart = s.calls.find((c) => c.args.includes('restart'));
  assert.equal(restart.cmd, 'systemctl');
  assert.deepEqual(restart.args, ['--user', 'restart', 'hermes-gateway.service']);
  assert.equal(restart.env.XDG_RUNTIME_DIR, '/run/user/999');
  assert.ok(!s.calls.some((c) => c.cmd === 'sudo'));
});

test('a failed restart is reported, not hidden', () => {
  const s = setup({ spawnImpl: (cmd, args) => (args.includes('restart') ? { status: 5, stdout: '', stderr: 'Failed to connect to bus: No medium found' } : { status: 0, stdout: '' }) });
  const r = s.admin.run('hermes-gateway-restart', { confirm: true });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'restart_failed');
  assert.match(r.summary, /Failed to connect to bus/);
});

test('every run is logged and the audit returns text, not raw data', () => {
  const s = setup();
  const r = s.admin.run('hermes-runtime');
  assert.equal(r.ok, true);
  assert.equal(r.data, undefined);
  assert.match(r.output, /credential configured/);
  const rows = fs.readFileSync(path.join(s.dir, 'admin.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(rows[0].action, 'hermes-runtime');
  assert.equal(rows[0].account, 'orca');
  assert.equal(s.admin.list().find((a) => a.id === 'hermes-runtime').last.ok, true);
});
