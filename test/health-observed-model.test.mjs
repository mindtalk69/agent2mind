import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-health-'));
after(() => fs.rmSync(home, { recursive: true, force: true }));
process.env.AGENT2MIND_AGENT_HOME = home;
const { spendFromSessions } = await import('../src/health.mjs');

const workerModel = 'gpt-6.2-sol';
const reviewModel = 'codex-auto-review';
const workerAt = '2026-12-04T10:00:00Z';
const reviewAt = '2026-12-04T11:00:00Z';
const turn = (model, timestamp) => ({ type: 'turn_context', timestamp, payload: { model } });

function writeSession(t, directory, events) {
  const dir = path.join(home, ...directory);
  const file = path.join(dir, 'session.jsonl');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, events.map((event) => JSON.stringify(event)).join('\n') + '\n');
  t.after(() => fs.rmSync(file));
}

test('Codex counts review turns but observes the worker model and its timestamp', (t) => {
  writeSession(t, ['.codex', 'sessions'], [turn(workerModel, workerAt), turn(reviewModel, reviewAt)]);
  const { codex } = spendFromSessions().byAgent;
  assert.deepEqual(codex.models, { [workerModel]: 1, [reviewModel]: 1 });
  assert.equal(codex.lastModel, workerModel);
  assert.equal(codex.lastAt, workerAt);
});

test('Codex sessions with only review turns leave the observed model unknown', (t) => {
  writeSession(t, ['.codex', 'sessions'], [turn(reviewModel, reviewAt)]);
  const { codex } = spendFromSessions().byAgent;
  assert.deepEqual(codex.models, { [reviewModel]: 1 });
  assert.equal(codex.lastModel, null);
  assert.equal(codex.lastAt, null);
});

test('other agents still observe their latest model even if Codex treats its name as auxiliary', (t) => {
  writeSession(t, ['.pi', 'agent', 'sessions'], [{ model: workerModel, timestamp: workerAt }, { model: reviewModel, timestamp: reviewAt }]);
  const { pi } = spendFromSessions().byAgent;
  assert.deepEqual(pi.models, { [workerModel]: 1, [reviewModel]: 1 });
  assert.equal(pi.lastModel, reviewModel);
  assert.equal(pi.lastAt, reviewAt);
});
