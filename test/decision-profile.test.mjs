import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionProfiles, resolveDecisionProfile, validateDecisionProfile } from '../src/decision-profile.mjs';

test('decision profile defaults to JEV with MS Decision fallback', () => {
  assert.deepEqual(decisionProfiles({}), { default: { provider: 'jev', fallback: ['mai-decision'] } });
  assert.deepEqual(resolveDecisionProfile({}, {}), {
    ok: true, implicit: true, name: 'default', provider: 'jev', fallback: ['mai-decision'], options: {}
  });
});

test('unconfigured decision profile remains implicit', () => {
  assert.deepEqual(resolveDecisionProfile({}, {}), {
    ok: true, implicit: true, name: 'default', provider: 'jev', fallback: ['mai-decision'], options: {}
  });
  assert.equal(resolveDecisionProfile({ decision: 'default' }, {}).implicit, undefined);
  assert.equal(resolveDecisionProfile({}, { decisionProfiles: { custom: { provider: 'jev' } } }).implicit, undefined);
});

test('a configured default decision profile is not treated as implicit', () => {
  assert.deepEqual(resolveDecisionProfile({}, { defaultDecisionProfile: 'custom' }), {
    ok: false, error: 'unknown decision profile "custom"'
  });
});

test('project policy chooses named decision profile', () => {
  const roles = { decisionProfiles: { microsoft: { provider: 'mai-decision', fallback: ['h2o-lightning'] } } };
  assert.deepEqual(resolveDecisionProfile({ decision: 'microsoft' }, roles), {
    ok: true, name: 'microsoft', provider: 'mai-decision', fallback: ['h2o-lightning'], options: {}
  });
});

test('unknown named profile is an error', () => {
  assert.deepEqual(resolveDecisionProfile({ decision: 'missing' }, {}), {
    ok: false, error: 'unknown decision profile "missing"'
  });
});

test('decision profile validation refuses invalid name, provider, duplicates, and too many fallbacks', () => {
  assert.equal(validateDecisionProfile('Bad Name', { provider: 'jev' }).ok, false);
  assert.equal(validateDecisionProfile('bad-provider', { provider: 'bogus' }).ok, false);
  assert.equal(validateDecisionProfile('duplicate', { provider: 'jev', fallback: ['mai-decision', 'mai-decision'] }).ok, false);
  assert.equal(validateDecisionProfile('too-many', { provider: 'jev', fallback: ['mai-decision', 'h2o-lightning', 'mai-decision', 'h2o-lightning'] }).ok, false);
});
