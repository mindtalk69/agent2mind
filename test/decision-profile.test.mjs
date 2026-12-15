import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionProfiles, resolveDecisionProfile, validateDecisionProfile } from '../src/decision-profile.mjs';

test('decision profile validates optional JEV registry provider IDs and model names', () => {
  const validate = (options) => validateDecisionProfile('registry-jev', { provider: 'jev', options });
  assert.equal(validate({ provider: 'sumopod', model: 'jev-1.14.0' }).ok, true);
  assert.equal(validate({ provider: 'a'.repeat(32), model: 'org/JEV:variant_1.0' }).ok, true);
  assert.equal(validate({ provider: 'a', model: 'm'.repeat(64) }).ok, true);
  for (const provider of ['', 'SumoPod', 'sumo/pod', 'sumo pod', 'a'.repeat(33), 1, null]) {
    assert.match(validate({ provider }).errors.join(' '), /options\.provider/, JSON.stringify(provider));
  }
  for (const model of ['', 'jev 1', 'jev<script>', 'm'.repeat(65), 1, null]) {
    assert.match(validate({ model }).errors.join(' '), /options\.model/, JSON.stringify(model));
  }
});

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
