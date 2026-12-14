import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import '../public/arch-fx.js';

const FX = globalThis.ARCH_FX;
const read = (file) => fs.readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');

test('a state shift needs two painted states that differ', () => {
  assert.equal(FX.isStateShift('running', 'completed'), true);
  assert.equal(FX.isStateShift('', 'running'), true, 'idle (no task) to running is news');
  assert.equal(FX.isStateShift('running', 'running'), false);
  assert.equal(FX.isStateShift(undefined, 'running'), false, 'a panel that was not painted before is not news');
  assert.equal(FX.isStateShift('running', null), false);
});

test('every ripple color is a theme token and unknown states stay silent', () => {
  for (const token of Object.values(FX.STATE_TOKENS)) assert.match(token, /^--status-[a-z]+-fg$/);
  assert.equal(FX.tokenForState('failed'), '--status-failed-fg');
  assert.equal(FX.tokenForState('completed'), '--status-completed-fg');
  assert.equal(FX.tokenForState('unknown'), null);
  assert.equal(FX.tokenForState(''), null);
  const css = read('tokens.css') + '\n' + read('style.css');
  for (const token of new Set(Object.values(FX.STATE_TOKENS))) assert.ok(css.includes(token + ':'), token + ' is defined in the theme');
});

test('highlights are rate limited per element', () => {
  assert.equal(FX.shouldFlash(undefined, 1000), true);
  assert.equal(FX.shouldFlash(1000, 1000 + FX.FLASH_GAP_MS - 1), false);
  assert.equal(FX.shouldFlash(1000, 1000 + FX.FLASH_GAP_MS), true);
});

test('ambient pace follows real work and stops when the source is not connected', () => {
  assert.equal(FX.energyFor(0, 'connected') > 0, true);
  assert.equal(FX.energyFor(3, 'connected') > FX.energyFor(1, 'connected'), true);
  assert.equal(FX.energyFor(50, 'connected'), FX.energyFor(6, 'connected'), 'pace is capped');
  assert.equal(FX.energyFor(4, 'reconnecting') < FX.energyFor(4, 'connected'), true);
  for (const conn of ['disconnected', 'unavailable', 'stale']) {
    assert.equal(FX.energyFor(5, conn), 0, conn + ' must not look like activity');
  }
});

test('field density and ripple size stay bounded', () => {
  assert.equal(FX.particleCount(0, 0, false), 12);
  assert.equal(FX.particleCount(4000, 3000, false), 72);
  assert.equal(FX.particleCount(4000, 3000, true), 36);
  assert.equal(FX.rippleReach(2000, 300, false), 130);
  assert.equal(FX.rippleReach(2000, 300, true), 190);
  assert.equal(FX.rippleReach(10, 10, false), 40);
});

test('class transitions are detected only on entry', () => {
  assert.equal(FX.gained('agent-panel', 'agent-panel is-receiving', 'is-receiving'), true);
  assert.equal(FX.gained('agent-panel is-receiving', 'agent-panel is-receiving', 'is-receiving'), false);
  assert.equal(FX.gained('', 'is-receiving-later', 'is-receiving'), false);
});

test('the effects layer is loaded and never writes map text or state', () => {
  assert.match(read('index.html'), /<script src="\/arch-fx\.js" defer><\/script>/);
  const src = read('arch-fx.js');
  assert.doesNotMatch(src, /\.textContent\s*=|\.innerHTML\s*=|dataset\.execState\s*=|dataset\.activity\s*=/);
  const css = read('tokens.css') + '\n' + read('style.css');
  assert.match(css, /\.arch-root\[data-motion="off"\] \.map-fx\{display:none\}/);
  assert.match(css, /prefers-reduced-motion: reduce\)\{\s*body:not\(\.motion-forced\) \.map-fx\{display:none\}/);
});

// Regression: a copied block read an undefined `raw` in execCollab, so every
// Hermes <-> JEV exchange threw and dropped the rest of that frame's effects.
test('execCollab does not read the coordination summary it never loads', () => {
  const app = read('app.js');
  const start = app.indexOf('function execCollab(fx) {');
  assert.ok(start > 0);
  const body = app.slice(start, app.indexOf('\nfunction ', start + 10));
  assert.doesNotMatch(body, /\braw\b/);
});

// Regression: the page-level status pill kept "Connecting…" after the first
// live snapshot because only the simulator path refreshed it.
test('the live summary refreshes the page-level status pill', () => {
  const app = read('app.js');
  const start = app.indexOf('function execPaintOrchestratorSummary() {');
  const body = app.slice(start, app.indexOf('\nfunction ', start + 10));
  assert.match(body, /archSetStatus\(\$\('#arch-overall'\), overall\)/);
});
