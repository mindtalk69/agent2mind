// Strategies UI wiring: the bar mounts on the roles panel, talks only to
// the strategies + roles + state endpoints, and snapshots the SAVED global
// roles (never unsaved card edits). Source-text contract, same pattern as
// the assign-validation UI test; no browser on this host.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/strategies.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('strategies.js loads in node (DOM-guarded) and index.html includes it', async () => {
  await import('../public/strategies.js');
  assert.match(html, /<script src="\/strategies\.js" defer><\/script>/);
});

test('mounts on the roles center panel', () => {
  assert.match(js, /querySelector\('\.roles-center'\)/);
});

test('talks only to the documented endpoints', () => {
  for (const p of ['/api/strategies', '/api/strategies/assign', '/api/roles', '/api/roles/orchestrator-profiles', '/api/state']) {
    assert.ok(js.includes(p), `missing endpoint ${p}`);
  }
  assert.doesNotMatch(js, /\/api\/roles\/save/);
  assert.doesNotMatch(js, /\/api\/roles\/apply/);
});

test('snapshot posts the saved roles document shape, compare renders stored diff', () => {
  assert.match(js, /rolesDoc/);
  assert.match(js, /orchestratorProfiles/);
  assert.match(js, /\/diff\?from=/);
  assert.match(js, /c\.path/);
});

test('assign and clear flow with per-project picker', () => {
  assert.match(js, /strat-proj/);
  assert.match(js, /strategy: null/);
  assert.match(js, /back on the global roles/);
});

test('info-rich section: icons, meta line, role/policy detail, warnings', () => {
  assert.match(js, /ICONS/);
  assert.match(js, /aria-hidden="true"/);
  assert.match(js, /strat-count/);
  assert.match(js, /ROLE_LABELS/);
  assert.match(js, /policyChips/);
  assert.match(js, /provenance/);
  assert.match(js, /strat-warn/);
});

test('compare uses explicit from/to revision pickers', () => {
  assert.match(js, /strat-rev-a/);
  assert.match(js, /strat-rev-b/);
});
