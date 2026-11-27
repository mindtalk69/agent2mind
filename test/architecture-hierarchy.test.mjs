import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');

function section(startMarker, endMarker) {
  const start = app.indexOf(startMarker);
  assert.notEqual(start, -1, `${startMarker} exists`);
  const end = app.indexOf(endMarker, start);
  assert.notEqual(end, -1, `${endMarker} follows ${startMarker}`);
  return app.slice(start, end);
}

const orchestrator = section('function archOrchestratorHtml(model) {', 'function archGateHtml(model) {');

test('the Orchestrator is a parent container with three independently selectable roles', () => {
  assert.match(orchestrator, /class="orchestrator-panel/);
  assert.match(orchestrator, /data-arch-hermes/);
  assert.match(orchestrator, /data-arch-jev/);
  assert.match(orchestrator, /data-arch-reviewer/);
  assert.match(app, /data-inspect="hermes"/);
  assert.match(app, /data-inspect="jev"/);
  assert.match(app, /data-inspect="reviewer"/);
  assert.match(orchestrator, /data-expand="hermes"/);
  assert.match(orchestrator, /data-expand="jev"/);
  assert.match(orchestrator, /data-expand="reviewer"/);
  assert.match(orchestrator, /data-inspect="orchestrator"/);
  assert.match(orchestrator, /Agent Coordinator/);
  assert.match(orchestrator, /Orchestration Partner/);
  assert.match(orchestrator, /Independent verification/);
  assert.match(orchestrator, /reviewer-papers/, 'reviewer carries its paper-throw backdrop');
  assert.match(orchestrator, /data-panel-matrix/, 'reviewer keeps the shared matrix layer');
  assert.match(orchestrator, /reviewer-burst/, 'a failure burst layer exists for failed reviews');
  assert.match(orchestrator, /reviewerFailedSeen/, 'the burst fires on arrival and re-tosses periodically, never on every repaint');
  assert.match(orchestrator, /is-still/, 'reduced motion gets a static stack instead of the burst');
  assert.match(orchestrator, /is-looping/, 'an active reviewer loops the toss until the task completes');
  assert.match(orchestrator, /REVIEW_BURST_EVERY/, 'a periodic reminder re-tosses while failures remain');
});

test('failure burst sheets glide, tumble, rock and settle in about four seconds', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
  for (const name of ['burstGlide', 'burstTumble', 'burstRock']) {
    assert.match(css, new RegExp(`@keyframes ${name}`), `${name} choreography exists`);
  }
  assert.match(css, /\.reviewer-burst\{[^}]*overflow:hidden/, 'burst clips to the card');
  assert.match(css, /\.reviewer-burst\{[^}]*pointer-events:none/, 'burst never intercepts clicks');
  assert.match(css, /\.reviewer-burst\{[^}]*z-index:0/, 'burst paints behind panel content');
  const burst = css.match(/\.reviewer-burst i\{(?:[^{}]|\{[^{}]*\})*\}/);
  assert.ok(burst && /animation-fill-mode:both/.test(burst[0]), 'sheets hold their settled end state');
});

test('Hermes is the only visible agent dispatch point and owns task assignment', () => {
  assert.match(app, /const hermes = world\.querySelector\('\[data-arch-hermes\]'\)/);
  assert.match(app, /const orX = h\.left \+ h\.width \/ 2/);
  assert.match(app, /const from = dispatch \? 'Hermes' : card\.id/);
  assert.match(app, /task assignment/i);
  assert.doesNotMatch(orchestrator, /data-select-jev[^>]*data-select-agent/);
  assert.doesNotMatch(app, /data-edge-kind="jev"/);
});

test('the JEV collaboration link is static at rest and moves only for a pulse, live work or a live exchange', () => {
  assert.match(orchestrator, /data-collaboration-live="false"/);
  assert.match(orchestrator, /No live Hermes–JEV exchange is recorded/);
  assert.match(orchestrator, /Never an approval for every task|Not an approval for every task/);
  assert.doesNotMatch(orchestrator, /jev[^`]*data-select-agent/i);
  // The link never animates at rest. Motion is allowed only under the one-shot pulse
  // class a recorded collaboration event sets (see execCollab), while workers are
  // working (data-activity="working", by design), or for a live exchange
  // (data-collaboration-live="true"). `animation: none` is always fine.
  for (const m of css.matchAll(/([^{}]*\.collab-link[^{}]*)\{([^}]*)\}/g)) {
    if (/animation:(?!\s*none)/.test(m[2])) {
      assert.match(m[1], /\.collab-link\.pulse-(left|right)|\.collab-link\[data-activity="working"\]|\.collab-link\[data-collaboration-live="true"\]/, m[1].trim());
    }
  }
  assert.match(app, /else if \(fx\.kind === 'collab'\) execCollab/);
});

test('the plan model is clearly a planning control, not an orchestrator assignment', () => {
  assert.match(app, /plan model/);
  assert.match(app, /planning only · does not replace Hermes or JEV/);
  assert.doesNotMatch(app, /assign as orchestrator/i);
  assert.doesNotMatch(app, /orchestration model/i);
  assert.match(app, /aria-label="Planning model for layout generation; does not change Hermes or JEV"/);
});
