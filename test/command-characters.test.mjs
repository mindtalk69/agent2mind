import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/command-characters.js';
import '../public/arch-model.js';

const command = globalThis.COMMAND_CHARACTERS;

test('freshness and observed evidence govern leadership poses', () => {
  assert.equal(command.poseFor('hermes', { active: true, state: 'running', coordination: { observed: false } }, true).pose, 'unknown');
  assert.equal(command.poseFor('jev', { active: true, observed: true }, false).pose, 'unknown');
  assert.equal(command.poseFor('jev', { active: true, observed: true, stateLabel: 'Checking' }, true).pose, 'checking');
  assert.equal(command.poseFor('hermes', { active: true, coordination: { observed: true }, stateLabel: 'Coordinating' }, true).pose, 'planning');
});

test('returned JEV findings do not imply approval', () => {
  const pose = command.poseFor('jev', { observed: true, active: false, state: 'completed', stateLabel: 'Escalate', tone: 'amber', detail: 'Scope needs review' }, true);
  assert.equal(pose.pose, 'attention');
  assert.equal(pose.label, 'Escalate');
  assert.equal(pose.detail, 'Scope needs review');
});

test('boss distinguishes planning, execution and human decisions using structured evidence', () => {
  assert.equal(command.poseFor('orchestrator', { observed: true, state: 'planning' }, true).pose, 'planning');
  assert.equal(command.poseFor('orchestrator', { observed: true, state: 'executing' }, true).pose, 'working');
  assert.equal(command.poseFor('orchestrator', { observed: true, state: 'awaiting_human' }, true).pose, 'attention');
  assert.equal(command.poseFor('orchestrator', { observed: true, state: 'unknown' }, true).pose, 'unknown');
});

test('reviewer pose follows the review queue, never busyness theatre', () => {
  assert.equal(command.poseFor('reviewer', { active: true }, false).pose, 'unknown', 'stale data never animates');
  assert.equal(command.poseFor('reviewer', { state: 'checking', active: true, detail: '2 results awaiting review' }, true).pose, 'checking');
  const checking = command.poseFor('reviewer', { state: 'checking', stateLabel: 'Reviewing', detail: '2 results awaiting review' }, true);
  assert.equal(checking.label, 'Reviewing', 'recorded label is kept');
  assert.equal(command.poseFor('reviewer', { state: 'idle', tone: 'idle' }, true).pose, 'idle', 'empty queue is an honest idle');
  assert.equal(command.poseFor('reviewer', { state: 'idle', tone: 'coral', detail: '1 failed' }, true).pose, 'attention', 'failed runs ask for a look first');
});

test('reviewer derivation reads the execution scope the run line reads', () => {
  const model = globalThis.ARCH_MODEL;
  const reviewOf = (scope) => model.deriveCoordination({ execution: { scope } }).reviewer;
  const busy = reviewOf({ awaitingReview: 2, failed: 0 });
  assert.equal(busy.state, 'checking');
  assert.equal(busy.active, true);
  assert.match(busy.detail, /2 results awaiting review/);
  assert.equal(busy.awaiting, 2, 'awaiting count rides along for the burst trigger');
  assert.equal(busy.failed, 0, 'failed count rides along for the burst trigger');
  const idle = reviewOf({ awaitingReview: 0, failed: 0 });
  assert.equal(idle.state, 'idle');
  assert.equal(idle.active, false);
  const failed = reviewOf({ awaitingReview: 0, failed: 1 });
  assert.equal(failed.tone, 'coral');
  assert.match(failed.detail, /failed/);
  const pose = command.poseFor('reviewer', busy, true);
  assert.equal(pose.pose, 'checking', 'derived state maps straight to the checking pose');
});

test('history and connection signals never create invented process captions', () => {
  assert.equal(command.captionFor({ kind: 'snapshot' }), '');
  assert.equal(command.captionFor({ kind: 'tool', label: 'run tests' }), 'Tool activity · run tests');
  assert.equal(command.captionFor({ kind: 'collab', from: 'jev' }), 'JEV returned a finding');
  assert.equal(command.captionFor({ kind: 'complete', agent: 'codex' }), 'codex completed work');
});

test('boss poses follow the stage keys the architecture model actually emits', () => {
  const model = globalThis.ARCH_MODEL;
  const stageOf = (planState, plan) => model.deriveStage(planState, plan);
  const pose = (stage) => command.poseFor('orchestrator', { stage, state: stage.key, detail: stage.label }, true);

  assert.equal(pose(stageOf(null)).pose, 'idle');
  assert.equal(pose(stageOf({ loading: true })).pose, 'planning');
  assert.equal(pose(stageOf({ applying: true })).pose, 'working');
  assert.equal(pose(stageOf({ deploying: true })).pose, 'working');
  assert.equal(pose(stageOf({ error: 'boom' })).pose, 'fault');
  assert.equal(pose(stageOf({ plan: {}, applied: false })).pose, 'attention');
  assert.equal(pose(stageOf({ applied: true })).pose, 'settled');
  assert.equal(pose(stageOf({ deployed: [{ ok: true }, { ok: false }] })).pose, 'fault');
  assert.equal(pose(stageOf({ deployed: [{ ok: true }, { skipped: true }] })).pose, 'attention');

  const recorded = (state, ageMs = 1000) => stageOf(null, { observed: true, state, ageMs });
  assert.equal(pose(recorded('executing')).pose, 'working');
  assert.equal(pose(recorded('executing', 60 * 60 * 1000)).pose, 'idle', 'a stale executing record is not work in progress');
  assert.equal(pose(recorded('blocked')).pose, 'fault');
  assert.equal(pose(recorded('needs-revision')).pose, 'fault');
  assert.equal(pose(recorded('planning')).pose, 'planning');

  const applying = pose(stageOf({ applying: true }));
  assert.equal(applying.detail, 'Applying lanes', 'the tooltip carries the stage label the chip shows');
  assert.equal(command.poseFor('orchestrator', { stage: stageOf({ applying: true }) }, false).pose, 'unknown');
});

test('a failed JEV check is a fault even when its label mentions escalation', () => {
  assert.equal(command.poseFor('jev', { observed: true, state: 'failed', stateLabel: 'Escalate — check failed', tone: 'coral' }, true).pose, 'fault');
  assert.equal(command.poseFor('jev', { observed: true, state: 'completed', stateLabel: 'Escalate', tone: 'coral' }, true).pose, 'attention');
  assert.equal(command.poseFor('jev', { observed: true, state: 'completed', stateLabel: 'Rejected', tone: 'coral' }, true).pose, 'fault');
});

test('the boss never looks calmer than the overall status its chip shows', () => {
  const observing = { key: 'observe', label: 'Observing', tone: 'cyan', active: false, error: false };
  const pose = (overall, stage = observing, fresh = true) => command.poseFor('orchestrator', { stage, state: stage.key, detail: stage.label, overall }, fresh);
  const failed = pose({ label: 'Attention', tone: 'coral', detail: '10 failed · 1 running' });
  assert.equal(failed.pose, 'fault');
  assert.equal(failed.detail, '10 failed · 1 running');
  assert.equal(pose({ label: 'Running', tone: 'cyan', detail: '2 running' }).pose, 'working');
  assert.equal(pose({ label: 'Waiting', tone: 'amber', detail: 'decision needed' }).pose, 'attention');
  assert.equal(pose({ label: 'Observing', tone: 'idle', detail: 'nothing running' }).pose, 'idle');
  assert.equal(pose({ label: 'Running', tone: 'cyan', detail: '' }, { key: 'blocked', label: 'Blocked', tone: 'coral', error: true }).pose, 'fault');
  assert.equal(pose({ label: 'Attention', tone: 'coral', detail: 'x' }, observing, false).pose, 'unknown', 'stale data stays unknown');
});
