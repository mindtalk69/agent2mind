import test from 'node:test';
import assert from 'node:assert/strict';
import { advisoryReviewers, pickReviewers } from '../src/review-policy.mjs';

const lane = (agent, extra = {}) => ({
  agent,
  model: `${agent}-model`,
  capabilities: ['review'],
  enabled: true,
  ready: true,
  ...extra
});

test('moderate task picks one eligible reviewer and never the implementer', () => {
  const result = pickReviewers({
    task: { impact: 'moderate', capabilities: ['core'] },
    lanes: [lane('dsh'), lane('codebuddy')],
    implementer: 'dsh'
  });
  assert.deepEqual(result.reviewers.map((reviewer) => reviewer.agent), ['codebuddy']);
  assert.equal(result.shortfall, 0);
  assert.deepEqual(result.reasons, []);
});

test('the reviewer role is first when it is eligible', () => {
  const result = pickReviewers({
    task: { impact: 'moderate' },
    lanes: [lane('agy'), lane('codebuddy')],
    reviewerRole: 'codebuddy'
  });
  assert.equal(result.reviewers[0].agent, 'codebuddy');
  assert.match(result.reviewers[0].why, /reviewer role/);
});

test('an ineligible reviewer role falls back to the first eligible lane', () => {
  const result = pickReviewers({
    task: { impact: 'moderate' },
    lanes: [lane('codebuddy', { ready: false }), lane('agy')],
    reviewerRole: 'codebuddy'
  });
  assert.equal(result.reviewers[0].agent, 'agy');
});

test('high-impact tasks get two reviewers from different providers', () => {
  const result = pickReviewers({
    task: { impact: 'high', capabilities: ['core'] },
    lanes: [
      lane('codebuddy', { provider: 'tencent' }),
      lane('dsh', { provider: 'tencent' }),
      lane('agy', { provider: 'google' })
    ],
    implementer: 'codex'
  });
  assert.equal(result.reviewers.length, 2);
  assert.equal(result.shortfall, 0);
  assert.notEqual(result.reviewers[0].agent, result.reviewers[1].agent);
  assert.equal(result.reviewers[1].agent, 'agy');
  assert.equal(result.reviewers[1].why.includes('different provider'), true);
});

for (const [task, expected] of [
  [{ impact: 'routine', impactLevel: 'high' }, 2],
  [{ impact: 'routine', impactLevel: 'moderate' }, 1],
  [{ impact: 'high' }, 2]
]) test(`impact ${task.impact} with impactLevel ${task.impactLevel ?? 'unset'} picks ${expected} reviewer(s)`, () => {
  const result = pickReviewers({ task, lanes: [lane('dsh'), lane('codebuddy'), lane('agy')] });
  assert.equal(result.reviewers.length, expected);
});

test('security tasks get two reviewers even when impact is not high', () => {
  const result = pickReviewers({
    task: { impact: 'moderate', capabilities: ['core', 'security'] },
    lanes: [lane('dsh'), lane('codebuddy'), lane('agy')]
  });
  assert.equal(result.reviewers.length, 2);
  assert.equal(result.shortfall, 0);
});

test('disabled, not-ready and non-review lanes are skipped', () => {
  const result = pickReviewers({
    task: { impact: 'moderate' },
    lanes: [
      lane('off', { enabled: false }),
      lane('unready', { ready: false }),
      lane('core-only', { capabilities: ['core'] }),
      lane('codebuddy')
    ]
  });
  assert.deepEqual(result.reviewers.map((reviewer) => reviewer.agent), ['codebuddy']);
});

test('a shortfall is reported with a reason instead of hidden', () => {
  const result = pickReviewers({
    task: { impact: 'high' },
    lanes: [lane('codebuddy')]
  });
  assert.equal(result.reviewers.length, 1);
  assert.equal(result.shortfall, 1);
  assert.equal(result.reasons.length, 1);
  assert.match(result.reasons[0], /shortfall/);
});

test('unknown providers fall back to a different agent family', () => {
  const result = pickReviewers({
    task: { impact: 'high' },
    lanes: [
      lane('dsh', { model: 'deepseek-v4-pro' }),
      lane('deepseek-other', { model: 'deepseek-chat' }),
      lane('codebuddy', { model: 'hy3' })
    ]
  });
  assert.equal(result.reviewers.length, 2);
  assert.equal(result.reviewers[1].agent, 'codebuddy');
  assert.match(result.reviewers[1].why, /different agent family/);
});

test('minReviewers and highImpactReviewers override the default counts', () => {
  const two = pickReviewers({
    task: { impact: 'moderate' },
    lanes: [lane('dsh'), lane('codebuddy'), lane('agy')],
    minReviewers: 2
  });
  assert.equal(two.reviewers.length, 2);

  const three = pickReviewers({
    task: { impact: 'high' },
    lanes: [lane('dsh'), lane('codebuddy'), lane('agy')],
    highImpactReviewers: 3
  });
  assert.equal(three.reviewers.length, 3);

  const none = pickReviewers({
    task: { impact: 'moderate' },
    lanes: [lane('dsh')],
    minReviewers: 0
  });
  assert.deepEqual(none.reviewers, []);
  assert.equal(none.shortfall, 0);
});

test('the same agent is not selected twice and a duplicate does not hide a shortfall', () => {
  const result = pickReviewers({
    task: { impact: 'high' },
    lanes: [lane('codebuddy'), lane('codebuddy', { lane: 'second review lane' })]
  });
  assert.deepEqual(result.reviewers.map((reviewer) => reviewer.agent), ['codebuddy']);
  assert.equal(result.shortfall, 1);
});

test('malformed input never throws and still returns the result shape', () => {
  for (const input of [undefined, null, {}, { task: null, lanes: null }, { lanes: 'nope' }, { lanes: [null, 1, {}] }]) {
    let result;
    assert.doesNotThrow(() => { result = pickReviewers(input); });
    assert.deepEqual(result.reviewers, []);
    assert.equal(result.shortfall, 1);
    assert.equal(result.reasons.length, 1);
  }
});

test('advisory lanes never fill a blocking reviewer slot', () => {
  const pilot = lane('pilot', { advisory: true });
  const result = pickReviewers({ task: { impact: 'high' }, lanes: [pilot, lane('peer')], reviewerRole: 'pilot' });
  assert.deepEqual(result.reviewers.map(({ agent }) => agent), ['peer']);
  assert.equal(result.shortfall, 1);

  const advisoryOnly = pickReviewers({ lanes: [pilot] });
  assert.deepEqual(advisoryOnly.reviewers, []);
  assert.equal(advisoryOnly.shortfall, 1);
  assert.match(advisoryOnly.reasons[0], /0 eligible review lane/);
});

test('advisory selection deduplicates eligible reviewers and excludes the implementer', () => {
  const advisory = { advisory: true };
  const result = advisoryReviewers([
    lane('peer'), lane('pilot', advisory), lane('pilot', { ...advisory, model: 'duplicate' }),
    lane('implementer', advisory), lane('disabled', { ...advisory, enabled: false }),
    lane('unready', { ...advisory, ready: false }), lane('core', { ...advisory, capabilities: ['core'] }),
    lane('string-flag', { advisory: 'true' })
  ], { agent: 'implementer' });
  assert.deepEqual(result, [{ agent: 'pilot', model: 'pilot-model', why: 'advisory' }]);
});
