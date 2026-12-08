import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveReviewerProfile, validateReviewerProfile } from '../src/reviewer-profile.mjs';
import { normalizeRoles } from '../src/role-config.mjs';

const dedicated = { mode: 'dedicated', agent: 'muse', model: 'review-one' };

test('an unconfigured reviewer profile is implicit lanes mode', () => {
  const expected = { ok: true, implicit: true, name: 'default', mode: 'lanes' };
  assert.deepEqual(resolveReviewerProfile({}, {}), expected);
  assert.deepEqual(resolveReviewerProfile({}, { reviewerProfiles: {} }), expected);
  assert.deepEqual(resolveReviewerProfile({ reviewer: 'default' }, {}), { ok: true, name: 'default', mode: 'lanes' });
});

test('the project can override the default reviewer profile', () => {
  const roles = { reviewerProfiles: { dedicated, standard: { mode: 'lanes' } }, defaultReviewerProfile: 'standard' };
  assert.deepEqual(resolveReviewerProfile({}, roles), { ok: true, name: 'standard', mode: 'lanes' });
  assert.deepEqual(resolveReviewerProfile({ reviewer: 'dedicated' }, roles), {
    ok: true, name: 'dedicated', ...dedicated, fallback: 'hold'
  });
});

test('an unknown project or default reviewer profile is an error', () => {
  const roles = { reviewerProfiles: { default: { mode: 'lanes' } } };
  const expected = { ok: false, error: 'unknown reviewer profile "missing"' };
  assert.deepEqual(resolveReviewerProfile({ reviewer: 'missing' }, roles), expected);
  assert.deepEqual(resolveReviewerProfile({}, { ...roles, defaultReviewerProfile: 'missing' }), expected);
  assert.deepEqual(resolveReviewerProfile({ reviewer: 'constructor' }, {}), {
    ok: false, error: 'unknown reviewer profile "constructor"'
  });
  assert.deepEqual(resolveReviewerProfile({ reviewer: { toString: null } }, roles), {
    ok: false, error: 'reviewer profile name must be a string'
  });
});

test('reviewer profile validation checks names and fields for each mode', () => {
  for (const [name, profile] of [
    ['Bad Name', dedicated],
    ['review', { ...dedicated, agent: 'hermes' }],
    ['review', { ...dedicated, agent: 'jev' }],
    ['review', { mode: 'dedicated', agent: 'muse' }],
    ['review', { ...dedicated, fallback: 'unknown' }],
    ['review', { mode: 'unknown' }],
    ['review', { mode: { toString: null } }],
    ['review', { mode: 'lanes', agent: 'muse' }]
  ]) assert.equal(validateReviewerProfile(name, profile).ok, false, JSON.stringify({ name, profile }));
  assert.equal(validateReviewerProfile('review', dedicated).ok, true);
  assert.equal(validateReviewerProfile('review', { ...dedicated, fallback: 'lanes' }).ok, true);
  assert.equal(validateReviewerProfile('review', { mode: 'lanes' }).ok, true);
});

test('role normalization preserves valid profiles and warns when dropping invalid profiles', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const roles = normalizeRoles({ reviewerProfiles: {
    dedicated, standard: { mode: 'lanes' }, invalid: { ...dedicated, agent: 'hermes' }
  }, defaultReviewerProfile: 'invalid' });
  assert.deepEqual(roles.reviewerProfiles, { dedicated: { ...dedicated, fallback: 'hold' }, standard: { mode: 'lanes' } });
  assert.equal(roles.defaultReviewerProfile, 'invalid');
  assert.deepEqual(resolveReviewerProfile({}, roles), { ok: false, error: 'invalid reviewer profile "invalid": dedicated agent must be a non-empty string other than hermes or jev' });
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /Ignoring invalid reviewer profile "invalid"/);
});

test('an invalid sole default reviewer profile holds review', (t) => {
  t.mock.method(console, 'warn', () => {});
  const roles = normalizeRoles({ reviewerProfiles: { default: { ...dedicated, model: '' } } });
  const errors = 'dedicated model must be a non-empty string';
  const expected = { ok: false, error: `invalid reviewer profile "default": ${errors}` };
  assert.deepEqual(resolveReviewerProfile({}, roles), expected);
  assert.deepEqual(roles.invalidReviewerProfiles, { default: errors });
  assert.deepEqual(resolveReviewerProfile({}, normalizeRoles(roles)), expected);
});

test('an invalid reviewer profile does not affect the valid project selection', (t) => {
  t.mock.method(console, 'warn', () => {});
  const roles = normalizeRoles({
    reviewerProfiles: { default: { ...dedicated, model: '' }, dedicated }
  });
  assert.deepEqual(resolveReviewerProfile({ reviewer: 'dedicated' }, roles), {
    ok: true, name: 'dedicated', ...dedicated, fallback: 'hold'
  });
});

test('normalizing a configuration without reviewer profiles preserves implicit lanes mode', () => {
  const roles = normalizeRoles({});
  assert.equal(Object.hasOwn(roles, 'invalidReviewerProfiles'), false);
  assert.deepEqual(resolveReviewerProfile({}, roles), { ok: true, implicit: true, name: 'default', mode: 'lanes' });
});
