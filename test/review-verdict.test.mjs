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

test('unknown verdicts are rejected', () => {
  const result = validateVerdict(validVerdict({
    verdict: 'approve'
  }));
  assert.equal(result.errors[0], 'verdict must be accept or reject');
});

test('unknown finding severities are rejected', () => {
  const result = validateVerdict(validVerdict({
    findings: [{ id: 'N1', severity: 'minor', file: 'src/a.mjs', line: null, summary: 'Unexpected severity.' }]
  }));
  assert.equal(result.errors[0], 'findings[0].severity must be blocking, should-fix, or note');
});

test('required top-level fields are rejected when missing', () => {
  const cases = [
    ['verdict', 'verdict must be accept or reject'],
    ['reviewer', 'reviewer must be an agent/model string'],
    ['task', 'task must be a non-empty string'],
    ['base', 'base must be a 7-40 character git SHA'],
    ['head', 'head must be a 7-40 character git SHA'],
    ['findings', 'findings must be an array']
  ];
  for (const [field, expected] of cases) {
    const verdict = validVerdict();
    delete verdict[field];
    assert.equal(validateVerdict(verdict).errors[0], expected);
  }
});

test('findings must be an array', () => {
  assert.equal(validateVerdict(validVerdict({ findings: null })).errors[0], 'findings must be an array');
});

test('findings require an id and summary', () => {
  const finding = { id: 'N1', severity: 'note', file: 'src/a.mjs', line: null, summary: 'A note.' };
  for (const [override, expected] of [
    [{ id: undefined }, 'findings[0].id must be a non-empty string'],
    [{ summary: undefined }, 'findings[0].summary must be a non-empty single line']
  ]) {
    assert.equal(validateVerdict(validVerdict({ findings: [{ ...finding, ...override }] })).errors[0], expected);
  }
});

test('finding lines must be integers or null', () => {
  const finding = { id: 'N1', severity: 'note', file: 'src/a.mjs', line: 1.5, summary: 'A note.' };
  assert.equal(validateVerdict(validVerdict({ findings: [finding] })).errors[0], 'findings[0].line must be an integer or null');
});

test('finding file must be a string', () => {
  const finding = { id: 'N1', severity: 'note', file: null, line: null, summary: 'A note.' };
  assert.equal(validateVerdict(validVerdict({ findings: [finding] })).errors[0], 'findings[0].file must be a relative path without .. segments');
});

test('checks and unverified must be arrays of non-empty strings', () => {
  for (const [field, value, expected] of [
    ['checks', null, 'checks must be an array'],
    ['checks', [1], 'checks must contain only non-empty strings'],
    ['unverified', null, 'unverified must be an array'],
    ['unverified', [1], 'unverified must contain only non-empty strings']
  ]) {
    assert.equal(validateVerdict(validVerdict({ [field]: value })).errors[0], expected);
  }
});

test('duplicate finding ids are rejected', () => {
  const finding = { id: 'N1', severity: 'note', file: 'src/a.mjs', line: null, summary: 'A note.' };
  const result = validateVerdict(validVerdict({ findings: [finding, { ...finding }] }));
  assert.ok(result.errors.includes('findings[1].id must be unique'));
});

test('absolute and parent-traversal finding paths are rejected', () => {
  for (const file of ['/src/a.mjs', 'a/../b']) {
    const result = validateVerdict(validVerdict({
      findings: [{ id: 'N1', severity: 'note', file, line: null, summary: 'A note.' }]
    }));
    assert.ok(result.errors.includes('findings[0].file must be a relative path without .. segments'), file);
  }
});

test('finding paths may start with two dots when that is part of the filename', () => {
  const finding = { id: 'N1', severity: 'note', file: '..notes.md', line: null, summary: 'A note.' };
  assert.deepEqual(validateVerdict(validVerdict({ findings: [finding] })), { ok: true, errors: [] });
});

test('reviewer requires non-empty agent and model parts', () => {
  for (const reviewer of ['/', 'agent/', '/model']) {
    assert.equal(validateVerdict(validVerdict({ reviewer })).errors[0], 'reviewer must be an agent/model string');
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
