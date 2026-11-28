import test from 'node:test';
import assert from 'node:assert/strict';
import { isCleanAccept, parseVerdict, validateVerdict, verdictPathFor } from '../src/review-verdict.mjs';

function validVerdict(overrides = {}) {
  return {
    verdict: 'accept',
    reviewer: 'agy/gemini-4-hydrogen-high',
    task: 'T25',
    base: 'a47bc56',
    head: '0123456789abcdef0123456789abcdef01234567',
    findings: [],
    checks: ['node --test test/review-verdict.test.mjs -> passed'],
    unverified: [],
    ...overrides
  };
}

test('valid accept passes validation and is a clean accept', () => {
  const verdict = validVerdict();
  assert.deepEqual(validateVerdict(verdict), { ok: true, errors: [] });
  assert.equal(isCleanAccept(verdict), true);
  assert.deepEqual(parseVerdict(JSON.stringify(verdict)), { ok: true, verdict, errors: [] });
});

test('valid reject requires and accepts a blocking finding', () => {
  const verdict = validVerdict({
    verdict: 'reject',
    findings: [{ id: 'B1', severity: 'blocking', file: 'src/review-verdict.mjs', line: 12, summary: 'Rejects an invalid verdict.' }]
  });
  assert.deepEqual(validateVerdict(verdict), { ok: true, errors: [] });
  assert.equal(isCleanAccept(verdict), false);
});

test('reject without a blocking finding is invalid', () => {
  const result = validateVerdict(validVerdict({ verdict: 'reject' }));
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes('reject verdict requires a blocking finding'));
});

test('accept with a blocking finding is invalid', () => {
  const result = validateVerdict(validVerdict({
    findings: [{ id: 'B1', severity: 'blocking', file: 'src/a.mjs', line: 1, summary: 'Must be fixed.' }]
  }));
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes('accept verdict cannot have a blocking finding'));
});

test('invalid verdict and finding severities are rejected', () => {
  const result = validateVerdict(validVerdict({
    verdict: 'maybe',
    findings: [{ id: 'N1', severity: 'minor', file: 'src/a.mjs', line: null, summary: 'Unexpected severity.' }]
  }));
  assert.ok(result.errors.includes('verdict must be accept or reject'));
  assert.ok(result.errors.includes('findings[0].severity must be blocking, should-fix, or note'));
});

test('duplicate finding ids are rejected', () => {
  const finding = { id: 'N1', severity: 'note', file: 'src/a.mjs', line: null, summary: 'A note.' };
  const result = validateVerdict(validVerdict({ findings: [finding, { ...finding }] }));
  assert.ok(result.errors.includes('findings[1].id must be unique'));
});

test('absolute and parent-traversal finding paths are rejected', () => {
  for (const file of ['/src/a.mjs', 'src/../a.mjs']) {
    const result = validateVerdict(validVerdict({
      findings: [{ id: 'N1', severity: 'note', file, line: null, summary: 'A note.' }]
    }));
    assert.ok(result.errors.includes('findings[0].file must be a relative path without .. segments'), file);
  }
});

test('base and head must be 7-40 hexadecimal characters', () => {
  const result = validateVerdict(validVerdict({ base: 'abc123', head: 'not-a-sha' }));
  assert.ok(result.errors.includes('base must be a 7-40 character git SHA'));
  assert.ok(result.errors.includes('head must be a 7-40 character git SHA'));
});

test('malformed JSON returns a parse error', () => {
  const result = parseVerdict('{not json');
  assert.equal(result.ok, false);
  assert.equal(result.verdict, null);
  assert.match(result.errors[0], /^invalid JSON:/);
});

test('the verdict filename replaces the review report extension', () => {
  assert.equal(verdictPathFor('tasks/reviews/security-review.md'), 'tasks/reviews/security-review.verdict.json');
  assert.equal(verdictPathFor('review'), 'review.verdict.json');
});

test('should-fix findings are allowed on a clean accept', () => {
  const verdict = validVerdict({
    findings: [{ id: 'S1', severity: 'should-fix', file: 'src/a.mjs', line: 4, summary: 'Consider simplifying this branch.' }]
  });
  assert.equal(validateVerdict(verdict).ok, true);
  assert.equal(isCleanAccept(verdict), true);
});
