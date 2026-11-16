import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../public/arch-motion.js';

const MO = globalThis.ARCH_MOTION;
const ROOT = path.resolve(import.meta.dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');

test('packet duration stays within 1000–1500ms and grows with length', () => {
  assert.equal(MO.packetDuration(0), 1000);
  assert.equal(MO.packetDuration(-5), 1000);
  assert.equal(MO.packetDuration(NaN), 1000);
  assert.equal(MO.packetDuration(80), 1000);
  const mid = MO.packetDuration(400);
  assert.ok(mid > 1000 && mid < 1500, `mid=${mid}`);
  assert.equal(MO.packetDuration(5000), 1500);
  assert.ok(MO.packetDuration(600) >= MO.packetDuration(300));
});

test('activity mapping covers every execution state without fake progress', () => {
  assert.equal(MO.activityForTask('running', 'connected'), 'working');
  assert.equal(MO.activityForTask('assigned', 'connected'), 'queued');
  assert.equal(MO.activityForTask('queued', 'connected'), 'queued');
  assert.equal(MO.activityForTask('waiting', 'connected'), 'waiting');
  assert.equal(MO.activityForTask('cancelling', 'connected'), 'cancelling');
  assert.equal(MO.activityForTask('completed', 'connected'), 'completed');
  assert.equal(MO.activityForTask('failed', 'connected'), 'failed');
  assert.equal(MO.activityForTask('cancelled', 'connected'), 'cancelled');
  assert.equal(MO.activityForTask(null, 'connected'), 'idle');
  assert.equal(MO.activityForTask(undefined, 'connected'), 'idle');
  assert.equal(MO.activityForTask('bogus', 'connected'), 'idle');
});

test('disconnected backends report unknown instead of endless working', () => {
  for (const conn of ['disconnected', 'unavailable']) {
    for (const active of ['assigned', 'running', 'waiting', 'cancelling']) {
      assert.equal(MO.activityForTask(active, conn), 'unknown', `${active}/${conn}`);
    }
    // Terminal states stay truthful even when disconnected.
    assert.equal(MO.activityForTask('completed', conn), 'completed');
    assert.equal(MO.activityForTask('failed', conn), 'failed');
    assert.equal(MO.activityForTask('cancelled', conn), 'cancelled');
  }
  assert.equal(MO.ACTIVITY_LABELS.unknown, 'State unknown');
});

test('compact packet labels stay short with full text left to the timeline', () => {
  assert.equal(MO.labelForFx({ kind: 'objective' }), 'Objective');
  assert.equal(MO.labelForFx({ kind: 'orchestrator-dispatch', to: 'hermes' }), 'Objective');
  assert.equal(MO.labelForFx({ kind: 'orchestrator-dispatch', to: 'jev' }), 'Context');
  assert.equal(MO.labelForFx({ kind: 'collab', from: 'hermes' }), 'Routing check');
  assert.equal(MO.labelForFx({ kind: 'collab', from: 'jev' }), 'Decision');
  assert.equal(MO.labelForFx({ kind: 'assign', agent: 'x' }), 'Assigning task');
  assert.equal(MO.labelForFx({ kind: 'assign', agent: 'x', retry: true }), 'Reassigning');
  assert.equal(MO.labelForFx({ kind: 'return', agent: 'x' }), 'Result');
  assert.equal(MO.labelForFx({ kind: 'handoff' }), 'Handoff');
  assert.equal(MO.labelForFx({ kind: 'output' }), '');
  assert.equal(MO.labelForFx(null), '');
});

test('burst keys distinguish directions and agents', () => {
  assert.equal(MO.coalesceKey({ kind: 'collab', from: 'hermes', to: 'jev' }), 'collab:hermes>jev');
  assert.equal(MO.coalesceKey({ kind: 'collab', from: 'jev', to: 'hermes' }), 'collab:jev>hermes');
  assert.notEqual(
    MO.coalesceKey({ kind: 'collab', from: 'hermes', to: 'jev' }),
    MO.coalesceKey({ kind: 'collab', from: 'jev', to: 'hermes' })
  );
  assert.equal(MO.coalesceKey({ kind: 'assign', agent: 'sim-a' }), 'assign:sim-a');
  assert.equal(MO.coalesceKey({ kind: 'return', agent: 'sim-a' }), 'return:sim-a');
  assert.equal(MO.coalesceKey({ kind: 'orchestrator-dispatch', to: 'jev' }), 'orch:jev');
});

test('motion budgets are restrained', () => {
  assert.equal(MO.PACKET_MIN_MS, 1000);
  assert.equal(MO.PACKET_MAX_MS, 1500);
  assert.ok(MO.SENDER_MS >= 250 && MO.SENDER_MS <= 400);
  assert.ok(MO.RECIPIENT_MS >= 500 && MO.RECIPIENT_MS <= 800);
  assert.ok(MO.SETTLE_MS >= 900 && MO.SETTLE_MS <= 1300);
  assert.equal(MO.MAX_PACKETS_TOTAL, 12);
  assert.equal(MO.MAX_PACKETS_PER_EDGE, 2);
});

test('sender and recipient identity colors are accepted without a DOM', () => {
  const c = MO.createController();
  c.send({ fromEl: null, toEl: null, pathEl: null, label: 'Result', color: '#B69AFF', ackColor: '#79ADFF' });
  c.senderPulse(null, '#B69AFF');
  c.recipientAck(null, '#79ADFF');
  c.clear();
});

test('dispatch, result and collab sequences carry sender and recipient accents', () => {
  // Hermes dispatches in violet; the worker acknowledges in its own accent.
  assert.match(app, /color: kind === 'dispatch' \? hermesColor : agentColor/);
  assert.match(app, /ackColor: agentColor/);
  assert.match(app, /hermes\.querySelector\('\.coord-port'\)/);
  // Hermes–JEV messages use the sender accent with a recipient-colored ack.
  assert.match(app, /color: fromJev \? coordAccent\('jev'\) : coordAccent\('hermes'\)/);
  assert.match(app, /ackColor: fromJev \? coordAccent\('hermes'\) : coordAccent\('jev'\)/);
  // Orchestrator dispatch travels in blue and lands in the recipient accent.
  assert.match(app, /color: orchAccent\(\)/);
  assert.match(app, /ackColor: coordAccent\(fx\.to === 'jev' \? 'jev' : 'hermes'\)/);
  // Results return in the worker accent.
  assert.match(app, /color: inward \? workerAccent\(agent\) : coordAccent\('hermes'\)/);
});

test('one managed timeline per working panel with visibility reconciliation', () => {
  for (const fn of ['panelFxStart', 'panelFxStop', 'panelFxSync', 'panelFxSyncAll', 'panelFxClear', 'panelFxSetPaused', 'execReconcileFx']) {
    assert.match(app, new RegExp('function ' + fn + '\\('), fn + ' exists');
  }
  assert.match(app, /el\.dataset\.activity === 'working' && panelFxAllowed/);
  assert.match(app, /new ResizeObserver/);
  assert.match(app, /visibilitychange/);
  assert.match(app, /root\.dataset\.fxDensity = 'calm'/);
  // Output-only strip updates keep the badge node (and its pulse phase).
  assert.match(app, /function execStripSignature\(summary, conn\)/);
  assert.match(app, /out\.textContent = lastLine/);
});

test('anime.js stays on decorative fleet polish and never touches panel activity', () => {
  const animeUses = [...app.matchAll(/anime\(\{[^}]*targets:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.ok(animeUses.length > 0, 'anime is still used for fleet polish');
  for (const target of animeUses) assert.match(target, /\.spark/);
  assert.doesNotMatch(app, /MotionPathPlugin|ScrollTrigger|Draggable/);
});

test('gsap detection requires core timeline support, never plugins', () => {
  assert.equal(typeof MO.hasGsap, 'function');
  // In node there is no window.gsap, so the controller must fall back to CSS.
  assert.equal(MO.hasGsap(), false);
  assert.equal(typeof MO.createController, 'function');
  const c = MO.createController();
  for (const k of ['send', 'settle', 'senderPulse', 'recipientAck', 'cancelFor', 'clear']) {
    assert.equal(typeof c[k], 'function', k);
  }
  // No-ops without a DOM must not throw.
  c.send({ fromEl: null, toEl: null, pathEl: null, label: 'Result' });
  c.settle(null, true);
  c.clear();
});
