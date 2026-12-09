// Strategy store: validation gate, immutable revisions, assignment, resolution.
// Hermetic: fake providers (no models listed, so any well-formed id passes),
// tmp strategies dir via AGENT2MIND_STRATEGIES.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const providers = [{ id: 'anthropic' }, { id: 'openrouter' }, { id: 'azure-openai' }];
const ctx = { providers, agents: [] };

const OLD_ENV = process.env.AGENT2MIND_STRATEGIES;
let dir;
test.before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-strat-'));
  process.env.AGENT2MIND_STRATEGIES = dir;
});
test.after(() => {
  if (OLD_ENV === undefined) delete process.env.AGENT2MIND_STRATEGIES;
  else process.env.AGENT2MIND_STRATEGIES = OLD_ENV;
  fs.rmSync(dir, { recursive: true, force: true });
});

const S = await import('../src/strategy-store.mjs');
const RC = await import('../src/role-config.mjs');

const goodRoles = () => ({
  orchestrator: { provider: 'anthropic', model: 'claude-opus-4-5' },
  hermes: { provider: 'openrouter', model: 'google/gemini-3.1-flash-lite' },
  'jev-decision': { provider: 'azure-openai', model: 'jev-latest' },
  reviewer: { provider: 'openrouter', model: 'some/model' }
});
const goodPolicy = () => ({
  decision: { primary: 'jev-decision', highImpactHoldOnEscalate: true },
  execution: { maxDirectExecutionMinutes: 30, maxDirectExecutionCostUsd: 5 },
  validation: { reviewerPolicy: 'mandatory', reverifyDays: 14 }
});

test('validateStrategyInput: accepts a complete valid strategy', () => {
  const v = S.validateStrategyInput({ roles: goodRoles(), policy: goodPolicy() }, ctx);
  assert.equal(v.ok, true, v.errors.join('; '));
});

test('validateStrategyInput: fails closed on bad policy and missing roles', () => {
  const v = S.validateStrategyInput({
    roles: { orchestrator: { provider: 'anthropic', model: '' } },
    policy: { decision: { primary: 'nope' }, execution: {}, validation: {} }
  }, ctx);
  assert.equal(v.ok, false);
  assert.match(v.errors.join('; '), /requires a provider and a model/);
  assert.match(v.errors.join('; '), /decision\.primary/);
  assert.match(v.errors.join('; '), /maxDirectExecutionMinutes/);
  assert.match(v.errors.join('; '), /reviewerPolicy/);
});

test('validateStrategyInput: refuses unregistered providers', () => {
  const roles = goodRoles();
  roles.hermes.provider = 'unregistered-xyz';
  const v = S.validateStrategyInput({ roles, policy: goodPolicy() }, ctx);
  assert.equal(v.ok, false);
  assert.match(v.errors.join('; '), /not registered/);
});

test('saveStrategyRevision: creates rev-1, then rev-2 on change', () => {
  const r1 = S.saveStrategyRevision('t-store', { roles: goodRoles(), policy: goodPolicy(), description: 'first' }, ctx);
  assert.equal(r1.ok, true, (r1.errors || []).join('; '));
  assert.equal(r1.revision, 1);
  assert.ok(fs.existsSync(path.join(dir, 't-store', 'rev-1.json')));
  const roles2 = goodRoles();
  roles2.hermes.model = 'other/model';
  const r2 = S.saveStrategyRevision('t-store', { roles: roles2, policy: goodPolicy(), description: 'first' }, ctx);
  assert.equal(r2.revision, 2);
  // rev-1 is untouched: immutability.
  const rev1 = S.loadStrategyRevision('t-store', 1);
  assert.equal(rev1.roles.roles.hermes.model, 'google/gemini-3.1-flash-lite');
});

test('saveStrategyRevision: invalid input saves nothing', () => {
  const before = S.listRevisions('t-bad');
  const r = S.saveStrategyRevision('t-bad', { roles: {}, policy: {} }, ctx);
  assert.equal(r.ok, false);
  assert.deepEqual(S.listRevisions('t-bad'), before);
});

test('createStrategy: refuses duplicate names and bad names', () => {
  const bad = S.createStrategy('Bad Name!', {}, ctx);
  assert.equal(bad.ok, false);
  const dup = S.createStrategy('t-store', {}, ctx);
  assert.equal(dup.ok, false);
  assert.match(dup.errors.join('; '), /already exists/);
});

test('diffRevisions: reports the changed model only', () => {
  const d = S.diffRevisions('t-store', 1, 2);
  assert.equal(d.ok, true);
  assert.deepEqual(d.changes.map((c) => c.path), ['roles.hermes.model']);
  assert.equal(d.changes[0].from, 'google/gemini-3.1-flash-lite');
  assert.equal(d.changes[0].to, 'other/model');
});

test('assignStrategy: unknown project, missing revision, superseded revision', () => {
  const unknown = S.assignStrategy('proj-a', { strategy: 'nope', revision: 1 }, { knownProjects: ['proj-a'] });
  assert.equal(unknown.ok, false);
  const missing = S.assignStrategy('proj-a', { strategy: 't-store', revision: 9 }, { knownProjects: ['proj-a'] });
  assert.equal(missing.ok, false);
  const stale = S.assignStrategy('proj-a', { strategy: 't-store', revision: 1 }, { knownProjects: ['proj-a'] });
  assert.equal(stale.ok, false);
  assert.match(stale.errors.join('; '), /superseded/);
  const badProj = S.assignStrategy('ghost', { strategy: 't-store', revision: 2 }, { knownProjects: ['proj-a'] });
  assert.equal(badProj.ok, false);
});

test('assignStrategy + readRolesForProject: bound resolves, unbound falls back', () => {
  const a = S.assignStrategy('proj-a', { strategy: 't-store', revision: 2 }, { knownProjects: ['proj-a'] });
  assert.equal(a.ok, true);
  const bound = S.readRolesForProject('proj-a');
  assert.deepEqual(S.strategySourceForProject('proj-a'), { strategy: 't-store', revision: 2 });
  assert.equal(bound.roles.hermes.model, 'other/model');
  const free = S.readRolesForProject('unbound-proj');
  assert.equal(S.strategySourceForProject('unbound-proj'), 'global');
  assert.ok(free.roles && typeof free.roles === 'object');
  const cleared = S.assignStrategy('proj-a', { strategy: null });
  assert.equal(cleared.ok, true);
  assert.equal(S.strategySourceForProject('proj-a'), 'global');
});

test('snapshotGlobalAsRevision: verbatim snapshot with provenance, once only', () => {
  const s = S.snapshotGlobalAsRevision('snap', { description: 'test snapshot', providers, agents: [] });
  assert.equal(s.ok, true, (s.errors || []).join('; '));
  assert.equal(s.revision, 1);
  assert.ok(Array.isArray(s.warnings));
  const rev = S.loadStrategyRevision('snap', 1);
  assert.equal(rev.provenance.migratedFrom, 'data/roles.json');
  assert.ok(Array.isArray(rev.provenance.warnings));
  const dup = S.snapshotGlobalAsRevision('snap', { providers, agents: [] });
  assert.equal(dup.ok, false);
});

test('loadStrategyRevision: missing and corrupt read as null', () => {
  assert.equal(S.loadStrategyRevision('t-store', 99), null);
  fs.writeFileSync(path.join(dir, 't-store', 'rev-3.json'), 'not json{');
  assert.equal(S.loadStrategyRevision('t-store', 3), null);
});

test('readRolesForProject: unbound project matches loadRoles exactly (B1)', () => {
  const rolesPath = path.join(dir, 'roles-b1.json');
  fs.writeFileSync(rolesPath, JSON.stringify({
    version: 1,
    roles: { reviewer: { provider: 'openrouter', model: 'x/y', reviewerPolicy: 'mandatory' } }
  }));
  const prev = process.env.AGENT2MIND_ROLES;
  process.env.AGENT2MIND_ROLES = rolesPath;
  try {
    const r = S.readRolesForProject('no-such-project');
    // B1: the roles document itself, the same shape as loadRoles() — no envelope.
    assert.ok(!('source' in r));
    const g = RC.loadRoles();
    assert.deepEqual(RC.roleConfig(r.roles || r, 'reviewer'), RC.roleConfig(g.roles || g, 'reviewer'));
    assert.equal(RC.roleConfig(r.roles || r, 'reviewer').reviewerPolicy, 'mandatory');
    assert.equal(S.strategySourceForProject('no-such-project'), 'global');
    assert.equal(S.strategySourceForProject(''), 'global');
    assert.equal(S.strategySourceForProject(null), 'global');
  } finally {
    if (prev === undefined) delete process.env.AGENT2MIND_ROLES;
    else process.env.AGENT2MIND_ROLES = prev;
  }
});

test('strategySourceForProject: malformed bindings resolve to global without throwing (S1)', () => {
  const bdir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-strat-evil-'));
  try {
    fs.writeFileSync(path.join(bdir, 'index.json'),
      JSON.stringify({ strategies: {}, assignments: { 'proj-evil': {}, 'proj-bad': { strategy: '../x', revision: 1 } } }));
    assert.equal(S.strategySourceForProject('proj-evil', { dir: bdir }), 'global');
    assert.equal(S.strategySourceForProject('proj-bad', { dir: bdir }), 'global');
    assert.equal(S.strategySourceForProject('proj-missing', { dir: bdir }), 'global');
    assert.ok(S.readRolesForProject('proj-evil', { dir: bdir }));
  } finally {
    fs.rmSync(bdir, { recursive: true, force: true });
  }
});

test('loadStrategyRevision: invalid names and revisions read as null (S1)', () => {
  assert.equal(S.loadStrategyRevision('../outside', 1), null);
  assert.equal(S.loadStrategyRevision('..', 1), null);
  assert.equal(S.loadStrategyRevision('', 1), null);
  assert.equal(S.loadStrategyRevision('t-store', 0), null);
  assert.equal(S.loadStrategyRevision('t-store', -2), null);
  assert.equal(S.loadStrategyRevision('t-store', 1.5), null);
  assert.equal(S.loadStrategyRevision('t-store', 'x'), null);
  assert.equal(S.loadStrategyRevision('t-store', NaN), null);
  assert.deepEqual(S.loadStrategyRevision('t-store', '1'), S.loadStrategyRevision('t-store', 1));
  assert.equal(S.diffRevisions('../outside', 1, 2).ok, false);
});

test('saveStrategyRevision: malformed fallback rejects the save (S2)', () => {
  const roles = goodRoles();
  roles.hermes.fallback = [{ provider: 'openrouter', model: 'bad model' }];
  const before = S.listRevisions('t-fallback');
  const idxBefore = S.loadStrategyIndex();
  const r = S.saveStrategyRevision('t-fallback', { roles, policy: goodPolicy(), description: 'bad fallback' }, ctx);
  assert.equal(r.ok, false);
  assert.match(r.errors.join('; '), /fallback/);
  assert.deepEqual(S.listRevisions('t-fallback'), before);
  assert.deepEqual(S.loadStrategyIndex(), idxBefore);
});

test('saveStrategyRevision: pre-created rev file is never replaced (B3)', () => {
  const r1 = S.saveStrategyRevision('t-noclobber', { roles: goodRoles(), policy: goodPolicy() }, ctx);
  assert.equal(r1.ok, true);
  assert.equal(r1.revision, 1);
  const sentinel = JSON.stringify({ sentinel: true }) + '\n';
  fs.writeFileSync(path.join(dir, 't-noclobber', 'rev-2.json'), sentinel);
  const roles2 = goodRoles();
  roles2.hermes.model = 'other/model';
  const r = S.saveStrategyRevision('t-noclobber', { roles: roles2, policy: goodPolicy() }, ctx);
  assert.equal(r.ok, true);
  assert.equal(r.revision, 3);
  assert.equal(fs.readFileSync(path.join(dir, 't-noclobber', 'rev-2.json'), 'utf8'), sentinel);
  assert.equal(S.loadStrategyRevision('t-noclobber', 1).roles.roles.hermes.model, 'google/gemini-3.1-flash-lite');
});

test('writeRevision: concurrent publishers get distinct revisions (B3)', async () => {
  const { execFile } = await import('node:child_process');
  const K = 6;
  const bdir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-strat-race-'));
  const child = path.join(bdir, 'publish-child.mjs');
  fs.writeFileSync(child, `
import fs from 'node:fs';
import path from 'node:path';
import { saveStrategyRevision } from ${JSON.stringify(new URL('../src/strategy-store.mjs', import.meta.url).href)};
const dir = process.env.A2M_BARRIER_DIR, k = Number(process.env.A2M_K);
fs.writeFileSync(path.join(dir, 'ready-' + process.pid), '');
const t0 = Date.now();
while (fs.readdirSync(dir).filter((n) => n.startsWith('ready-')).length < k) {
  if (Date.now() - t0 > 30000) { console.error('barrier timeout'); process.exit(2); }
  await new Promise((r) => setTimeout(r, 10));
}
const r = saveStrategyRevision('t-race', {
  roles: {
    orchestrator: { provider: 'anthropic', model: 'claude-opus-4-5' },
    hermes: { provider: 'openrouter', model: 'google/gemini-3.1-flash-lite' },
    'jev-decision': { provider: 'azure-openai', model: 'jev-latest' },
    reviewer: { provider: 'openrouter', model: 'some/model' }
  },
  policy: {
    decision: { primary: 'jev-decision', highImpactHoldOnEscalate: true },
    execution: { maxDirectExecutionMinutes: 30, maxDirectExecutionCostUsd: 5 },
    validation: { reviewerPolicy: 'mandatory', reverifyDays: 14 }
  }
}, { providers: [{ id: 'anthropic' }, { id: 'openrouter' }, { id: 'azure-openai' }], agents: [], dir });
if (!r.ok) { console.error((r.errors || []).join('; ')); process.exit(1); }
console.log(String(r.revision));
`);
  try {
    const runs = Array.from({ length: K }, () => new Promise((resolve, reject) => {
      execFile(process.execPath, [child], {
        env: { ...process.env, AGENT2MIND_STRATEGIES: bdir, A2M_BARRIER_DIR: bdir, A2M_K: String(K) },
        timeout: 60000
      }, (err, stdout, stderr) => {
        if (err) reject(new Error(`publisher failed: ${stderr || err.message}`));
        else resolve(stdout.trim());
      });
    }));
    const revs = (await Promise.all(runs)).map(Number);
    assert.deepEqual([...revs].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);
    for (const n of revs) {
      const rev = S.loadStrategyRevision('t-race', n, { dir: bdir });
      assert.equal(rev && rev.revision, n);
    }
  } finally {
    fs.rmSync(bdir, { recursive: true, force: true });
  }
});

test('readRolesForProject: strategy reviewerPolicy overrides the stored role (B4)', () => {
  const roles = goodRoles();
  roles.reviewer = { provider: 'openrouter', model: 'some/model', reviewerPolicy: 'disabled' };
  const s = S.saveStrategyRevision('t-pol', { roles, policy: goodPolicy() }, ctx);
  assert.equal(s.ok, true, (s.errors || []).join('; '));
  const a = S.assignStrategy('proj-pol', { strategy: 't-pol', revision: 1 });
  assert.equal(a.ok, true, (a.errors || []).join('; '));
  try {
    const r = S.readRolesForProject('proj-pol');
    assert.equal(RC.roleConfig(r.roles || r, 'reviewer').reviewerPolicy, 'mandatory');
    assert.deepEqual(S.strategySourceForProject('proj-pol'), { strategy: 't-pol', revision: 1 });
    // The stored revision is untouched: the override happens at resolution.
    assert.equal(S.loadStrategyRevision('t-pol', 1).roles.roles.reviewer.reviewerPolicy, 'disabled');
  } finally {
    S.assignStrategy('proj-pol', { strategy: null });
  }
});

test('diffRevisions: profile-only changes are reported (S5)', () => {
  const doc1 = { roles: goodRoles(), decisionProfiles: { main: { provider: 'jev', fallback: [] } } };
  const doc2 = { roles: goodRoles(), decisionProfiles: { main: { provider: 'jev', fallback: ['mai-decision'] } } };
  const s1 = S.saveStrategyRevision('t-prof', { roles: doc1, policy: goodPolicy(), description: 'same' }, ctx);
  assert.equal(s1.ok, true, (s1.errors || []).join('; '));
  const s2 = S.saveStrategyRevision('t-prof', { roles: doc2, policy: goodPolicy(), description: 'same' }, ctx);
  assert.equal(s2.ok, true, (s2.errors || []).join('; '));
  const d = S.diffRevisions('t-prof', 1, 2);
  assert.equal(d.ok, true);
  assert.deepEqual(d.changes.map((c) => c.path), ['roles.decisionProfiles.main.fallback']);
  assert.deepEqual(d.changes[0].from, []);
  assert.deepEqual(d.changes[0].to, ['mai-decision']);
  const roles3 = goodRoles();
  roles3.reviewer = { ...roles3.reviewer, reviewerPolicy: 'advisory' };
  const s3 = S.saveStrategyRevision('t-prof', { roles: { roles: roles3, decisionProfiles: doc2.decisionProfiles }, policy: goodPolicy(), description: 'same' }, ctx);
  assert.equal(s3.ok, true, (s3.errors || []).join('; '));
  const d2 = S.diffRevisions('t-prof', 2, 3);
  assert.equal(d2.ok, true);
  assert.ok(d2.changes.some((c) => c.path === 'roles.reviewer.reviewerPolicy'), 'reviewerPolicy change reported');
});

test('assignStrategy backs up index.json before replacing it (Backup)', () => {
  const bdir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-idxbak-'));
  try {
    const s = S.saveStrategyRevision('t-bak', { roles: goodRoles(), policy: goodPolicy() },
      { providers, agents: [], dir: bdir });
    assert.equal(s.ok, true, (s.errors || []).join('; '));
    // First creation writes no backup: there was no prior file to back up.
    assert.deepEqual(fs.readdirSync(bdir).filter((n) => n.startsWith('index.json.agent2mind.bak.')), []);
    const a1 = S.assignStrategy('proj-bak', { strategy: 't-bak', revision: 1 }, { dir: bdir });
    assert.equal(a1.ok, true, (a1.errors || []).join('; '));
    const before = fs.readFileSync(path.join(bdir, 'index.json'), 'utf8');
    const a2 = S.assignStrategy('proj-bak2', { strategy: 't-bak', revision: 1 }, { dir: bdir });
    assert.equal(a2.ok, true, (a2.errors || []).join('; '));
    assert.ok(a2.backup, 'second replace returns a backup path');
    assert.ok(fs.existsSync(a2.backup), 'returned backup path exists');
    assert.equal(fs.statSync(a2.backup).mode & 0o777, 0o600);
    assert.equal(fs.readFileSync(a2.backup, 'utf8'), before);
  } finally {
    fs.rmSync(bdir, { recursive: true, force: true });
  }
});

test('balanced rev-1 matches the committed roles source verbatim (B2)', () => {
  const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/balanced-source-roles.json', import.meta.url), 'utf8'));
  const rev = JSON.parse(fs.readFileSync(new URL('../data/strategies/balanced/rev-1.json', import.meta.url), 'utf8'));
  assert.deepEqual(rev.roles, RC.normalizeRoles(fixture));
  assert.equal(rev.name, 'balanced');
  assert.equal(rev.revision, 1);
  assert.equal(rev.provenance.migratedFrom, 'data/roles.json');
});

test('saveStrategyRevision: malformed fallback on an unset optional role rejects the save (pi S1)', () => {
  const roles = goodRoles();
  roles['ms-decision'] = { fallback: [{ provider: 'openrouter', model: 'bad model' }] };
  const before = S.listRevisions('t-unset-fallback');
  const idxBefore = S.loadStrategyIndex();
  const r = S.saveStrategyRevision('t-unset-fallback', { roles, policy: goodPolicy() }, ctx);
  assert.equal(r.ok, false);
  assert.match(r.errors.join('; '), /fallback/);
  assert.deepEqual(S.listRevisions('t-unset-fallback'), before);
  assert.deepEqual(S.loadStrategyIndex(), idxBefore);
  // A truly unset optional role still configures nothing and saves fine.
  const clean = goodRoles();
  clean['ms-decision'] = {};
  const okSave = S.saveStrategyRevision('t-unset-fallback', { roles: clean, policy: goodPolicy() }, ctx);
  assert.equal(okSave.ok, true, (okSave.errors || []).join('; '));
});

test('readRolesForProject: disabled policy wins over a mandatory stored role (B4 reverse)', () => {
  // The revision policy always wins over the stored role, in both directions:
  // the policy is applied after loading the stored roles, so the strategy's
  // explicit review choice overrides whatever the snapshotted role says.
  const roles = goodRoles();
  roles.reviewer = { provider: 'openrouter', model: 'some/model', reviewerPolicy: 'mandatory' };
  const policy = {
    decision: { primary: 'jev-decision', highImpactHoldOnEscalate: true },
    execution: { maxDirectExecutionMinutes: 30, maxDirectExecutionCostUsd: 5 },
    validation: { reviewerPolicy: 'disabled', reverifyDays: 14 }
  };
  const s = S.saveStrategyRevision('t-pol-rev', { roles, policy }, ctx);
  assert.equal(s.ok, true, (s.errors || []).join('; '));
  const a = S.assignStrategy('proj-pol-rev', { strategy: 't-pol-rev', revision: 1 });
  assert.equal(a.ok, true, (a.errors || []).join('; '));
  try {
    const r = S.readRolesForProject('proj-pol-rev');
    assert.equal(RC.roleConfig(r.roles || r, 'reviewer').reviewerPolicy, 'disabled');
    assert.deepEqual(S.strategySourceForProject('proj-pol-rev'), { strategy: 't-pol-rev', revision: 1 });
    // The stored revision is untouched: the override happens at resolution.
    assert.equal(S.loadStrategyRevision('t-pol-rev', 1).roles.roles.reviewer.reviewerPolicy, 'mandatory');
  } finally {
    S.assignStrategy('proj-pol-rev', { strategy: null });
  }
});
