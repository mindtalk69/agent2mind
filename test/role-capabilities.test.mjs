import test from 'node:test';
import assert from 'node:assert/strict';
import { roleCapabilities, CLAUDE_CODE_EFFORTS, HERMES_DEEPSEEK_EFFORTS } from '../src/role-capabilities.mjs';
import { ORCHESTRATOR_RUNTIMES, ORCHESTRATOR_MIN_CLASS, meetsOrchestratorClass } from '../src/role-capabilities.mjs';

test('orchestrator: Claude Code settings efforts (no max); non-Anthropic gets none', () => {
  const c = roleCapabilities('orchestrator', { provider: 'anthropic', model: 'claude-opus-5-5' });
  assert.deepEqual(c.effort, ['low', 'medium', 'high', 'xhigh']);
  assert.equal(c.fallback, 'models');
  const bad = roleCapabilities('orchestrator', { provider: 'azure-openai', model: 'gpt-6.1-sol' });
  assert.equal(bad.effort, null);
  assert.match(bad.effortReason, /Anthropic models only/);
});

test('hermes: deepseek-flash and v4+ think; v3 and other providers get a reason', () => {
  for (const model of ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-v4.1-flash']) {
    assert.deepEqual(roleCapabilities('hermes', { provider: 'deepseek', model }).effort, ['none', 'low', 'medium', 'high', 'max'], model);
  }
  const v3 = roleCapabilities('hermes', { provider: 'deepseek', model: 'deepseek-v3.2' });
  assert.equal(v3.effort, null);
  assert.match(v3.effortReason, /ignores effort/);
  const or = roleCapabilities('hermes', { provider: 'openrouter', model: 'google/gemini-3.1-flash-lite' });
  assert.equal(or.effort, null);
  assert.match(or.effortReason, /OpenRouter/);
  assert.equal(or.fallback, 'models');
});

test('decision and reviewer roles: no effort, with reasons; JEV fallback is fixed', () => {
  const jev = roleCapabilities('jev-decision', { provider: 'jev', model: 'jev-latest' });
  assert.deepEqual([jev.effort, jev.fallback], [null, 'fixed']);
  for (const id of ['ms-decision', 'reviewer']) {
    const c = roleCapabilities(id, {});
    assert.equal(c.effort, null, id);
    assert.ok(c.effortReason, `${id} has a reason`);
    assert.equal(c.fallback, 'models', id);
  }
});

test('returned lists are copies; the frozen sources cannot be mutated by a caller', () => {
  roleCapabilities('orchestrator', { provider: 'anthropic' }).effort.push('max');
  assert.deepEqual(roleCapabilities('orchestrator', { provider: 'anthropic' }).effort, [...CLAUDE_CODE_EFFORTS]);
  assert.ok(Object.isFrozen(HERMES_DEEPSEEK_EFFORTS));
});

test('hermes: deepseek effort needs a numeric version >= 4, not any deepseek-v prefix (RV N3)', () => {
  for (const model of ['deepseek-vl2', 'deepseek-v', 'deepseek-v2.5']) {
    assert.equal(roleCapabilities('hermes', { provider: 'deepseek', model }).effort, null, model);
  }
  assert.ok(roleCapabilities('hermes', { provider: 'deepseek', model: 'deepseek-v10' }).effort);
});

test('orchestrator profiles declare runtime providers and top-tier model classes', () => {
  assert.deepEqual(ORCHESTRATOR_RUNTIMES, {
    claude: ['anthropic', 'native'], codex: ['openai', 'azure-openai', 'native'], agy: ['gemini', 'native']
  });
  assert.ok(Object.isFrozen(ORCHESTRATOR_RUNTIMES));
  assert.ok(Object.values(ORCHESTRATOR_RUNTIMES).every(Object.isFrozen));
  assert.ok(Object.isFrozen(ORCHESTRATOR_MIN_CLASS));
  for (const [agent, model] of [
    ['claude', 'claude-opus-5-5'], ['codex', 'gpt-6.2-sol'], ['agy', 'gemini-4-hydrogen-high'], ['agy', 'gemini-4-pro-preview']
  ]) assert.equal(meetsOrchestratorClass(agent, model), true, model);
  for (const [agent, model] of [
    ['claude', 'claude-sonnet-5-5'], ['codex', 'gpt-6-luna'], ['codex', 'gpt-6-solo'], ['agy', 'gemini-4-flash'],
    ['agy', 'gemini-4-profile'], ['claude', ''], ['constructor', 'opus']
  ]) assert.equal(meetsOrchestratorClass(agent, model), false, model);
});
