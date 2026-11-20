import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../public/agent-character.js';
import '../public/character-art.js';
import '../public/arch-model.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
const art = fs.readFileSync(path.join(ROOT, 'public', 'character-art.js'), 'utf8');
const AM = globalThis.ARCH_MODEL;
const AC = globalThis.AGENT_CHARACTER;

test('working agents infer their specialty act from lane and agent id', () => {
  const pose = (o) => AC.poseFor({ known: true, state: 'running', activeCount: 1, ...o });
  assert.equal(pose({ lane: 'core implementation' }).activity, 'implementation');
  assert.equal(pose({ lane: 'UI & frontend', agentId: 'agy' }).activity, 'implementation');
  assert.equal(pose({ agentId: 'codex' }).activity, 'implementation');
  assert.equal(pose({ agentId: 'cline' }).activity, 'implementation');
  assert.equal(pose({ agentId: 'qwen' }).activity, 'implementation');
  assert.equal(pose({ lane: 'tests & CI', agentId: 'pi' }).activity, 'testing');
  assert.equal(pose({ lane: 'perf & refactor', agentId: 'grok' }).activity, 'review');
  assert.equal(pose({ agentId: 'codebuddy' }).activity, 'review');
  assert.equal(pose({ agentId: 'kimi' }).activity, 'review');
  assert.equal(pose({ lane: 'docs & migration', agentId: 'muse' }).activity, 'documentation');
  assert.equal(pose({ lane: 'API & integration', agentId: 'opencode' }).activity, 'integration');
  assert.equal(pose({ agentId: 'goose' }).activity, 'integration');
  assert.equal(pose({ lane: 'research tail', agentId: 'dsh' }).activity, 'research');
  assert.equal(pose({ lane: 'tail scan' }).activity, 'research');
  // An explicit declared category still wins over inference.
  assert.equal(pose({ lane: 'tests & CI', category: 'review' }).activity, 'review');
  // No signal at all keeps the neutral fallback.
  assert.equal(pose({}).activity, 'neutral');
  assert.equal(pose({ lane: '', agentId: '' }).activity, 'neutral');
  // Inference never leaks outside working base.
  assert.equal(AC.poseFor({ known: true, state: 'waiting', activeCount: 1, lane: 'tests & CI' }).activity, null);
});

test('activity inference reads whole words, not fragments of them', () => {
  const infer = (taskText) => AC.inferActivity({ taskText });
  assert.equal(infer('build the release notes'), null);
  assert.equal(infer('quick triage of the queue'), null);
  assert.equal(infer('write a decision record'), null);
  assert.equal(infer('detail the error handling'), null);
  assert.equal(infer('add a UI for the plan'), 'implementation');
  assert.equal(infer('run CI and verify the fix'), 'testing');
  assert.equal(infer('tail the log and scan for secrets'), 'research');
  assert.equal(infer('update the docs'), 'documentation');
});

test('the simulator coordinators get the matrix layer and a working state, like the live panels', () => {
  const body = (name, next) => app.slice(app.indexOf('function ' + name), app.indexOf('function ' + next));
  const html = body('simOrchestratorHtml', 'simGateHtml');
  // Orchestrator, Hermes and JEV each carry the mount the CSS reads (a direct child of the panel).
  assert.equal((html.match(/\$\{matrix\}/g) || []).length, 3);
  assert.match(html, /const matrix = '<div class="panel-matrix-bg" data-panel-matrix aria-hidden="true"><\/div>'/);
  assert.match(html, /\$\{working\.orchestrator \? 'is-active' : ''\}/);
  assert.match(html, /data-arch-orchestrator data-activity="\$\{working\.orchestrator \? 'working' : 'idle'\}"/);
  assert.match(html, /data-arch-hermes data-activity="\$\{working\.hermes \? 'working'/);
  assert.match(html, /data-arch-jev data-activity="\$\{working\.jev \? 'working'/);
  // One rule for who is working, shared by the first render and every tick.
  assert.match(app, /function simWorking\(\)/);
  assert.match(body('execPaintSimPanels', 'renderSimMap'), /simWorking\(\)[\s\S]*simPaintMatrix\(\)/);
  assert.match(body('renderSimMap', 'execOutputPre'), /simPaintMatrix\(\)/);
  // Painted by the live painter, with the live token builders.
  const paint = body('simPaintMatrix', 'simHermesActivity');
  for (const fn of ['archMatrixTokensForOrchestrator', 'archMatrixTokensForHermes', 'archMatrixTokensForJev', 'execPaintPanelMatrix']) {
    assert.ok(paint.includes(fn), fn);
  }
});

test('panels inject a full-panel matrix background with live tokens and sig caching', () => {
  assert.match(app, /function archPanelMatrixHtml\(tokens\)/);
  assert.match(app, /function archMatrixTokensForAgent\(card, status, primary\)/);
  assert.match(app, /function archMatrixTokensForOrchestrator\(model\)/);
  assert.match(app, /function archMatrixTokensForHermes\(hermes\)/);
  assert.match(app, /function archMatrixTokensForJev\(jev\)/);
  assert.match(app, /function execPaintPanelMatrix\(panel, tokens\)/);
  assert.match(app, /<div class="panel-matrix-bg" data-panel-matrix/);
  assert.match(app, /data-matrix-sig/);
  assert.match(app, /matrixSig/);
  // Worker tokens carry live work: output, tool, label, id, lane, model.
  assert.match(app, /execLastLine\(primary\.output\)/);
  assert.match(app, /TOOL:\/\//);
  assert.match(app, /LIVE_DISPATCH/);
  // Orchestrator / Hermes / JEV token builders carry their own live vocabulary.
  assert.match(app, /ORCH:\/\/COMMAND/);
  assert.match(app, /HERMES:\/\/COORD/);
  assert.match(app, /JEV:\/\/PARTNER/);
  assert.match(app, /VERIFY_CLAIMS/);
  assert.match(app, /LANE_VERIFY/);
  assert.match(app, /PROB_CHECK/);
  // Agent cards and the orchestrator paint the background; live patches reuse the sig.
  assert.match(app, /archMatrixTokensForAgent\(card, status, status\.primary\)/);
  assert.match(app, /execPaintPanelMatrix\(el, archMatrixTokensForAgent\(card, status, primary\)\)/);
  assert.match(app, /execPaintPanelMatrix\(panel, tokens\)/);
});

test('matrix stylesheet frames the rain behind content and falls at staggered tempos', () => {
  assert.match(css, /\.panel-matrix-bg\{[^}]*position:absolute/);
  assert.match(css, /\.panel-matrix-bg\{[^}]*inset:0/);
  assert.match(css, /\.panel-matrix-bg\{[^}]*z-index:0/);
  assert.match(css, /\.panel-matrix-bg\{[^}]*mask-composite:intersect/);
  assert.match(css, /\.matrix-col\{[^}]*top:-110%/);
  assert.match(css, /\.matrix-col\{[^}]*font:600 6\.8px/);
  assert.match(css, /\.matrix-lead\{[^}]*color:#fff/);
  assert.match(css, /@keyframes panelMatrixFall/);
  assert.match(css, /\.agent-panel\[data-activity="working"\] > \.panel-matrix-bg/);
  assert.match(css, /\.orchestrator-panel\.is-active > \.panel-matrix-bg/);
  assert.match(css, /\.coord-panel\[data-activity="working"\] > \.panel-matrix-bg/);
  // Character view keeps a real panel frame so the rain fills the whole box.
  assert.match(css, /\.agent-panel\[data-view="character"\]\{[^}]*background-color:color-mix/);
  assert.match(css, /\.agent-panel\[data-view="character"\]\{[^}]*border:1px solid/);
  assert.doesNotMatch(css, /\.agent-panel\[data-view="character"\]\{\s*background-color:transparent!important/);
});

test('busy character tempo and surrounding impact animations are wired', () => {
  assert.match(css, /calc\(0\.32s \* var\(--char-var-dur/);
  assert.match(css, /calc\(0\.4s \* var\(--char-var-dur/);
  assert.match(css, /calc\(0\.38s \* var\(--char-var-dur/);
  assert.match(css, /data-char-activity="neutral"[\s\S]{0,400}?animation:charImplTypingL/);
  assert.match(css, /data-char-activity="neutral"[\s\S]{0,400}?animation:charCodeFlicker/);
  assert.match(css, /data-char-activity="neutral"[\s\S]{0,400}?animation:charKeysMarch/);
  for (const kf of ['charFxShock', 'charFxRingSpinA', 'charFxRingSpinB', 'charFxSparkPop', 'charFxLaserSweep', 'charPlatformShock', 'coordSonar']) {
    assert.match(css, new RegExp(`@keyframes ${kf}\\b`), kf);
  }
  assert.match(css, /\.char-fx-shockwave\{[^}]*animation:charFxShock 1s/);
  assert.match(css, /coordSonar 2\.2s/);
  assert.match(css, /coordSonar 1\.8s/);
  for (const cls of ['char-fx-rings', 'char-fx-shockwave', 'char-fx-sparks', 'char-fx-laser']) {
    assert.match(art, new RegExp(`class="${cls}"`), cls);
  }
  assert.match(art, /cx="48" cy="63" rx="24" ry="5"/);
  assert.match(art, /cx="48" cy="63" rx="35" ry="7\.5"/);
});

test('orchestrator, hermes and jev stay active while any worker runs', () => {
  assert.ok(typeof AM.hasActiveWorkFor === 'function');
  assert.equal(AM.hasActiveWorkFor({ execution: { scope: { running: 1, active: 0 } }, availability: { running: 0 }, cards: [] }), true);
  assert.equal(AM.hasActiveWorkFor({ execution: { scope: { running: 0, active: 2 } }, availability: { running: 0 }, cards: [] }), true);
  assert.equal(AM.hasActiveWorkFor({ execution: { scope: { running: 0, active: 0 } }, availability: { running: 1 }, cards: [] }), true);
  assert.equal(AM.hasActiveWorkFor({ execution: null, availability: { running: 0 }, cards: [{ state: 'running' }] }), true);
  assert.equal(AM.hasActiveWorkFor({ execution: { scope: { running: 0, active: 0 } }, availability: { running: 0 }, cards: [{ state: 'idle' }] }), false);
  const cards = [{ id: 'codex', lane: 'core implementation', model: 'm1', state: 'running', stateLabel: 'Running', tone: 'cyan', taskIds: [], planned: false, latest: null }];
  const orch = AM.deriveOrchestrator({ cards, availability: AM.deriveAvailability(cards), execution: { scope: { running: 1, active: 1, total: 1 } } });
  assert.equal(orch.active, true);
  assert.equal(orch.coordination.hermes.active, true);
  // JEV with an observed check follows live work; an unobserved JEV never invents activity.
  const observed = AM.deriveJev({ coordination: { observed: true, jev: { observed: true, state: 'completed', stateLabel: 'Accepted', active: false } }, execution: { scope: { running: 1, active: 0 } }, cards });
  assert.equal(observed.active, true);
  const silent = AM.deriveJev({ coordination: null, cards });
  assert.equal(silent.active, false);
  assert.match(app, /hasActiveWork/);
  assert.match(app, /data-activity="\$\{orchestrator\.active \? 'working' : 'idle'\}"/);
  assert.doesNotMatch(app, /data-arch-jev data-expand-root="jev" data-activity="idle"/);
});
