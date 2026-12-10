import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const art = fs.readFileSync(path.join(ROOT, 'public', 'character-art.js'), 'utf8');
const characterController = fs.readFileSync(path.join(ROOT, 'public', 'agent-character.js'), 'utf8');
const compactCss = fs.readFileSync(path.join(ROOT, 'public', 'compact-panel.css'), 'utf8');

test('panel headers derive from current runs, never the stale availability guess', () => {
  assert.match(app, /function panelExecStatus\(card, summary\)/);
  assert.match(app, /label: \(EM && EM\.LABELS\[primary\.state\]\)/);
  assert.match(app, /AVAILABILITY_WORTH_SHOWING\.has\(card\.state\)/);
  assert.match(app, /state: 'unknown', label: 'State unknown'/);
  assert.match(app, /agent-avail/);
  assert.match(app, /agent-active-count/);
  // History is always labeled; waiting badges carry a pause glyph.
  assert.match(app, /exec-history-tag.*Last result/);
  assert.match(app, /Last result · /);
  assert.match(app, /function execPauseGlyph\(\)/);
});

test('cards render in model order without re-sorting on status changes', () => {
  assert.match(app, /model\.cards\.map\(\(card, index\) => archAgentCard\(card, index\)\)\.join\(''\)/);
  const live = app.indexOf('function renderArchMap(');
  assert.notEqual(live, -1);
  assert.doesNotMatch(app.slice(live, live + 900), /\.sort\(/);
  const sim = app.indexOf('function renderSimMap(');
  assert.notEqual(sim, -1);
  assert.doesNotMatch(app.slice(sim, sim + 900), /\.sort\(/);
});

test('coordination panels are painted from recorded handoffs, not dashboard guesses', () => {
  assert.match(app, /function execPaintCoordination\(\)/);
  assert.match(app, /AM\.deriveCoordination\(/);
  assert.match(app, /LIVE\.coordinationFor\(store/);
  assert.match(app, /function execCoordinationSummary\(project\)/);
  assert.match(app, /not observed/);
  assert.match(app, /data-arch-hermes/);
  assert.match(app, /#arch-jev-latest/);
});

test('leadership cast renders role-specific portraits and evidence-bound poses', () => {
  assert.match(html, /command-characters\.js/);
  assert.match(app, /function archCommandPortrait\(role/);
  // One function feeds both the first render and the live repaint, so a
  // portrait cannot start out claiming a pose the records do not support.
  assert.match(app, /function archCommandPoses\(model\)/);
  assert.match(app, /lib\.poseFor\('orchestrator', \{ stage,[^}]*overall: archOverall\(model\)/);
  assert.match(app, /archCommandPortrait\('orchestrator', poses && poses\.orchestrator\)/);
  assert.doesNotMatch(app, /archCommandPortrait\('\w+', \w+\.active \?/);
  assert.match(app, /archCommandPortrait\('orchestrator'/);
  assert.match(app, /archCommandPortrait\('hermes'/);
  assert.match(app, /archCommandPortrait\('jev'/);
  assert.match(app, /function execPaintCommandCharacters\(/);
  assert.match(app, /COMMAND_CHARACTERS\.captionFor/);
});

test('Orca compact surface keeps characters and essential operational text visible', () => {
  assert.match(html, /compact-panel\.css/);
  assert.match(compactCss, /body\.a2m-orca/);
  assert.match(compactCss, /\.agent-panel\[data-view="character"\]/);
  assert.match(compactCss, /\.agent-task/);
  assert.match(compactCss, /\.agent-model/);
  assert.match(compactCss, /\.command-portrait/);
  // The portraits belong to the dashboard, not to the plugin: their base
  // style must not depend on the class only the Orca bridge sets.
  assert.match(css, /^\.coord-mark\.command-portrait\{/m);
  assert.match(css, /^\.process-caption\{/m);
  assert.match(compactCss, /@media\(max-width:640px\)/);
  assert.doesNotMatch(compactCss, /\.state-chip\{[^}]*display:none/);
});

test('JEV shows the latest real exchange or an explicit not-observed state', () => {
  assert.match(app, /function jevLatestInner\(\)/);
  assert.match(app, /EM\.latestCollabEvent\(store\.events\)/);
  assert.match(app, /Not observed — no JEV check is recorded in this view/);
  assert.match(app, /id="arch-jev-latest"/);
  assert.match(app, /function execPaintJevLatest\(\)/);
  assert.doesNotMatch(app, /jev-collab-note/);
});

test('the orchestrator container stays quiet while events pulse briefly', () => {
  assert.doesNotMatch(css, /\.orchestrator-panel:before/);
  assert.doesNotMatch(css, /\.orchestrator-panel:after/);
  assert.match(css, /\.orchestrator-panel\{[^}]*border:1px solid var\(--line\)/);
});

test('the review gate labels metric scope and separates returned from reviewed', () => {
  assert.match(app, /accept\/escalate: all-time log/);
  assert.match(app, /id="arch-gate-returned"/);
  assert.match(app, /function execPaintGate\(\)/);
  assert.match(app, /gate-stat attention/);
  assert.match(css, /\.gate-stat\.attention\{/);
});

test('inspection filters never touch execution state', () => {
  assert.match(html, /data-arch-active-only/);
  assert.match(html, /data-arch-inactive/);
  assert.match(html, /id="arch-filter-note"/);
  assert.match(app, /function archApplyActiveFilter\(\)/);
  assert.match(app, /data-arch-filter-clear/);
  assert.match(css, /\.arch-root\[data-active-only="true"\] \.agent-panel:not\(\[data-activity="working"\]\)\{display:none\}/);
  assert.match(css, /\.arch-root\[data-hide-inactive="true"\] \.edge-group:not\(/);
});

test('the project picker opens on one click with search and keyboard control', () => {
  assert.match(html, /id="arch-project-trigger"/);
  assert.match(html, /aria-haspopup="listbox"/);
  assert.match(html, /id="arch-project-options" role="listbox"/);
  assert.match(html, /id="arch-project-search"/);
  assert.match(app, /function archPickerOpen\(\)/);
  assert.match(app, /function archPickerChoose\(value\)/);
  assert.match(app, /data-arch-pick/);
  assert.match(app, /aria-activedescendant/);
  assert.match(css, /\.ctx-picker-drop\[hidden\]\{display:none\}/);
  assert.match(css, /\.ctx-opt\.is-current \.ctx-opt-name/);
});

test('hover and keyboard focus emphasize a component’s own paths', () => {
  assert.match(app, /initArchHover\(\)/);
  assert.match(app, /root\.addEventListener\('focusin'/);
  assert.match(app, /root\.dataset\.focusAgent/);
  assert.match(css, /\.arch-root\[data-focus-agent\] \.edge-group:not\(\.is-hover\):not\(\.is-active\)\{opacity:\.32\}/);
});

test('the orchestration map viewport scrolls on the themed rail', () => {
  const start = css.indexOf('.map-viewport{');
  assert.notEqual(start, -1, '.map-viewport block exists');
  const body = css.slice(start, css.indexOf('}', start));
  assert.match(body, /overflow:auto/);
  assert.match(body, /scrollbar-color:var\(--scroll-thumb\) var\(--scroll-track\)/);
  assert.match(body, /touch-action:pan-x pan-y/);
  assert.match(css, /\.map-viewport::-webkit-scrollbar/);
  assert.match(css, /\.map-viewport::-webkit-scrollbar-thumb:hover/);
});

test('plain wheel scrolls the map while ctrl/meta wheel zooms', () => {
  const start = app.indexOf("canvas.addEventListener('wheel'");
  assert.notEqual(start, -1, 'wheel handler exists');
  const body = app.slice(start, start + 600);
  assert.match(body, /if \(!e\.ctrlKey && !e\.metaKey\)/);
  assert.match(body, /zoomArch\(archClamp\(factor/);
  assert.match(app, /e\.pointerType === 'touch'/);
  assert.match(html, /Scroll to move · Ctrl\+scroll to zoom/);
});

test('fit and reset clear native scroll so the transform stays truthful', () => {
  const fit = app.indexOf('function fitArchView(');
  assert.notEqual(fit, -1, 'fitArchView exists');
  assert.match(app.slice(fit, fit + 800), /viewport\.scrollLeft = 0/);
  const reset = app.indexOf('function resetArchView(');
  assert.notEqual(reset, -1, 'resetArchView exists');
  assert.match(app.slice(reset, reset + 400), /readableArchView\(true\)/);
  const read = app.indexOf('function readableArchView(');
  assert.notEqual(read, -1, 'readableArchView exists');
  assert.match(app.slice(read, read + 1000), /viewport\.scrollTop = 0/);
  const focus = app.indexOf('function focusArchSelection(');
  assert.notEqual(focus, -1, 'focusArchSelection exists');
  assert.match(app.slice(focus, focus + 1100), /viewport\.scrollTop = 0/);
  const zoom = app.indexOf('function zoomArch(');
  assert.notEqual(zoom, -1, 'zoomArch exists');
  assert.match(app.slice(zoom, zoom + 1200), /viewport\.scrollLeft/);
});

test('the details toggle docks and undocks the drawer without touching the map', () => {
  assert.match(html, /data-arch-inspector-toggle/);
  assert.match(html, /aria-controls="arch-inspector"/);
  assert.match(html, /data-arch-inspector-toggle[^>]*aria-expanded="/);
  assert.match(css, /\.arch-root\[data-inspector="collapsed"\] \.cmd-grid\{grid-template-columns:minmax\(0,1fr\);grid-template-areas:"map" "activity"\}/);
  assert.match(css, /\.arch-root\[data-inspector="collapsed"\] \.inspector/);
  assert.match(app, /function archToggleInspector\(/);
  assert.match(app, /function archSyncInspector\(\)/);
  assert.match(app, /\[data-arch-inspector-toggle\]/);
  assert.match(app, /localStorage\.setItem\('a2m-inspector'/);
  assert.match(app, /localStorage\.getItem\('a2m-inspector'\)/);
});

test('the coordination container is a compact summary with expand and details controls', () => {
  assert.match(app, /data-expand-root="orch"/);
  assert.match(app, /data-expand="hermes"/);
  assert.match(app, /data-expand="jev"/);
  assert.match(app, /data-inspect="hermes"/);
  assert.match(app, /data-collapse-all/);
  assert.match(app, /function archToggleExpand\(kind\)/);
  assert.match(app, /function archCollapseAll\(\)/);
  assert.match(app, /ARCH_UI\.expanded/);
});

test('the inspector is a docked column that reserves layout width', () => {
  assert.match(html, /class="map-main"/);
  assert.match(css, /\.map-main\{[^}]*min-width:0/);
  assert.match(app, /function archEnsureSelectedVisible\(/);
  assert.match(app, /function archOpenDrawer\(/);
  assert.match(app, /function archCloseDrawer\(/);
});

test('selection never opens the inspector; details actions do', () => {
  assert.match(app, /data-close-drawer/);
  assert.match(app, /data-inspect-agent/);
  assert.match(app, /data-inspect="orchestrator"/);
  assert.match(css, /\.inspector-sec/);
});

test('fit-all overviews hide low-priority metadata but keep state', () => {
  assert.match(css, /\.map-world\[data-zoom-tier="overview"\] \.agent-model/);
  assert.match(css, /\.map-world\[data-zoom-tier="overview"\] \.agent-latest/);
});

test('readable view keeps its name and tooltip', () => {
  assert.match(html, /Readable view/);
  assert.match(html, /data-arch-read/);
});

test('every map view button pairs its label with an icon and a styled tooltip', () => {
  for (const [attr, label] of [['data-arch-read', 'Readable view'], ['data-arch-fit', 'Fit all'], ['data-arch-focus', 'Focus'], ['data-arch-reset', 'Reset']]) {
    const at = html.indexOf(attr);
    assert.notEqual(at, -1, attr + ' exists');
    const button = html.slice(html.lastIndexOf('<button', at), html.indexOf('</button>', at));
    assert.match(button, /<svg class="tool-icon"/, attr + ' has an icon');
    assert.match(button, /data-tip="/, attr + ' uses the styled, theme-aware tooltip');
    assert.doesNotMatch(button, / title="/, attr + ' has no native title competing with it');
    assert.match(button, new RegExp(label), attr + ' keeps its label');
  }
});

test('the panel toggle is reachable from the keyboard', () => {
  assert.match(app, /e\.key === 'i' \|\| e\.key === 'I'/);
  assert.match(html, /I to toggle the details drawer/);
});

test('the orchestration map expands to full screen and back', () => {
  assert.match(html, /data-arch-fullscreen/);
  assert.match(html, /aria-pressed="false"/);
  assert.match(html, /F for full screen/);
  assert.match(css, /\.map-card:fullscreen/);
  assert.match(css, /\.map-card::backdrop\{background:var\(--map-bg\)\}/);
  assert.match(css, /\.map-card\.is-fallback-full\{position:fixed/);
  assert.match(css, /\.tool-btn\[data-arch-fullscreen\]\[aria-pressed="true"\]/);
  assert.match(app, /function archToggleFullscreen\(\)/);
  assert.match(app, /function archSyncFullscreen\(\)/);
  assert.match(app, /function archExitFallbackFullscreen\(\)/);
  assert.match(app, /\[data-arch-fullscreen\]/);
  assert.match(app, /requestFullscreen/);
  assert.match(app, /document\.exitFullscreen/);
  assert.match(app, /fullscreenchange/);
  assert.match(app, /e\.key === 'f' \|\| e\.key === 'F'/);
});

test('tab clicks never match the themed body or rebuild the map by accident', () => {
  assert.doesNotMatch(app, /closest\('\[data-tab\]'\)/);
  assert.match(app, /closest\('#tabs > \[data-tab\]'\)/);
});

test('the simulator is a labelled, shareable mode reachable from a down Live view', () => {
  assert.match(html, /data-exec-mode="sim"[^>]*>Simulator</);
  assert.match(html, /aria-label="Simulator controls"/);
  assert.match(html, /Try the simulator/);
  assert.match(app, /function syncExecHash\(\)/);
  assert.match(app, /#architecture\/simulator/);
  assert.ok(app.includes('setExecMode(nextMode, { hash: false })'));
});

test('the failed-task count drills into its agents and the project record', () => {
  assert.match(app, /data-exec-failures/);
  assert.match(app, /function execFailedTasks\(\)/);
  assert.match(app, /function execFailureRow\(/);
  assert.match(app, /function execFailuresInspector\(/);
  assert.match(app, /kind: 'failures'/);
  assert.match(app, /function archProjectRecord\(/);
  assert.match(app, /Recorded on this project/);
  assert.match(css, /\.exec-fail-link\{/);
  assert.match(css, /\.exec-failure\{/);
});

test('edge liveness and capacity task lines follow the run summary, not the capacity guess', () => {
  assert.match(app, /function execCapacitySuperseded\(card, summary, status\)/);
  assert.match(app, /function execIdleLine\(card\)/);
  assert.match(app, /const superseded = execCapacitySuperseded\(card, summary, status\)/);
  assert.match(app, /task = superseded \? execIdleLine\(card\)/);
  assert.match(app, /card\.progress && !superseded/);
  assert.match(app, /const edgeSummary = EM \? execSummaryFor\(id\) : null/);
  assert.match(app, /const live = edgePrimary/);
});

test('the map hint reads as themed UI and dismisses with a restore path', () => {
  assert.match(html, /id="arch-pan-hint"/);
  assert.match(html, /data-arch-hint-close/);
  assert.match(html, /data-arch-hint/);
  assert.match(css, /\.map-hint\{[^}]*color:var\(--ink\)/);
  assert.match(css, /\.map-hint-close\{[^}]*pointer-events:auto/);
  assert.match(css, /\.arch-root\[data-hint="hidden"\] \.map-hint\{display:none\}/);
  assert.match(app, /a2m-map-hint/);
  assert.match(app, /function archSyncHint\(\)/);
  assert.match(app, /data-arch-hint-close/);
});

test('the hint and corner marks overlay the viewport instead of scrolling with it', () => {
  assert.match(css, /\.map-frame\{position:relative/);
  assert.match(css, /\.map-card:fullscreen \.map-frame/);
  const frame = html.indexOf('class="map-frame"');
  const viewport = html.indexOf('<div class="map-viewport"');
  const hint = html.indexOf('id="arch-pan-hint"');
  const corner = html.indexOf('map-corner tl');
  assert.ok(frame !== -1 && viewport !== -1 && hint !== -1 && corner !== -1);
  assert.ok(frame < viewport && viewport < hint && viewport < corner);
  // The viewport closes (world close + viewport close) before the overlays start.
  assert.equal((html.slice(viewport, hint).match(/<\/div>/g) || []).length, 2);
  assert.equal((html.slice(viewport, corner).match(/<\/div>/g) || []).length, 3);
});

test('agent panel includes character toggle and stage while reusing card nameplate and details button', () => {
  assert.match(html, /<script src="\/agent-identity\.js" defer><\/script>\s*<script src="\/character-art\.js" defer><\/script>\s*<script src="\/agent-character\.js" defer><\/script>/);
  const start = app.indexOf('function archAgentCard(');
  assert.notEqual(start, -1);
  const fnBody = app.slice(start, app.indexOf('\nfunction ', start + 1));
  assert.match(fnBody, /data-view="\$\{/);
  assert.match(fnBody, /data-char-archetype="\$\{/);
  assert.match(fnBody, /data-char-toggle="\$\{esc\(card\.id\)\}"/);
  assert.match(fnBody, /class="char-stage"[^>]*aria-hidden="true"/);
  assert.equal((fnBody.match(/class="agent-details"/g) || []).length, 1);
  assert.equal((fnBody.match(/class="state-chip /g) || []).length, 1);
  assert.match(app, /function archApplyCharacter\(el, status, primaryTask/);
});

test('global character control, mascot disclaimer and declared task category in inspector', () => {
  assert.match(html, /<button[^>]*data-arch-char-toggle[^>]*aria-pressed="false"/);
  assert.match(html, /<button[^>]*data-arch-char-toggle[^>]*data-tip="Characters/, 'Characters uses the styled, theme-aware tooltip');
  assert.doesNotMatch(html, /<button[^>]*data-arch-char-toggle[^>]* title="/, 'no native title competing with it');
  assert.match(html, /id="arch-char-perf-note" hidden/);
  assert.match(html, /Applies to agents added later, until you change one individually\./);
  assert.match(app, /Original illustration · not an official provider mascot/);
  assert.match(app, /Category: \$\{esc\(task\.category\)\}\$\{task\.categorySource \? ' \(' \+ esc\(task\.categorySource\) \+ '\)' : ''\}/);
  assert.match(app, /Category: not declared/);
});

test('stylesheet includes reduced-motion, static-motion and overview zoom rules for character stage', () => {
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.char-stage[\s\S]*?animation:\s*none/);
  assert.match(css, /\[data-char-motion="static"\][\s\S]*?\.char-stage[\s\S]*?animation:\s*none/);
  assert.match(css, /\[data-zoom-tier="overview"\][\s\S]*?\.char-stage/);
});

test('character working loops multiply a unitless duration factor, never two time values', () => {
  // calc(1.8s * 1s) is invalid CSS and drops the whole declaration, which
  // silently froze every working-state loop. The factor must stay unitless.
  const defs = [...css.matchAll(/--char-var-dur:([^;}]+)/g)].map((m) => m[1].trim());
  assert.ok(defs.length >= 4, `expected base + 3 variant --char-var-dur definitions, saw ${defs.length}`);
  for (const v of defs) assert.match(v, /^\d+(\.\d+)?$/, `unitless factor, saw "${v}"`);
  assert.match(css, /calc\(1s \* var\(--char-var-dur/);
  assert.match(css, /calc\(0\.5s \* var\(--char-var-dur/);
  assert.match(css, /calc\(0\.32s \* var\(--char-var-dur/);
  assert.match(css, /calc\(0\.4s \* var\(--char-var-dur/);
  assert.match(css, /calc\(0\.38s \* var\(--char-var-dur/);
});

test('animated accessory groups carry no transform attribute that CSS motion would override', () => {
  // A CSS transform animation on the same element replaces the SVG transform
  // attribute, so positioned accessories must be wrapped: placement outside,
  // animation class inside.
  const tags = art.match(/<[^>]*char-acc-[a-z0-9-]+[^>]*>/g) || [];
  assert.ok(tags.length > 0, 'expected char-acc-* elements in character-art.js');
  for (const t of tags) assert.doesNotMatch(t, /transform=/, `no transform attribute on ${t.slice(0, 80)}`);
  for (const cls of ['char-acc-desktop', 'char-acc-keyboard', 'char-acc-notebook', 'char-acc-doc', 'char-acc-link', 'char-acc-tool']) {
    assert.match(art, new RegExp(`class="${cls}"`), `${cls} still exists`);
  }
});

test('every working activity wires its own animation loop', () => {
  for (const act of ['neutral', 'implementation', 'research', 'testing', 'review', 'documentation', 'integration']) {
    assert.match(css, new RegExp(`data-char-activity="${act}"[\\s\\S]{0,2000}?animation:`), act);
  }
});

test('task-true motion details: eyes, code, keys, screen, props and stage accents animate', () => {
  for (const kf of ['charEyeBlink', 'charCodeFlicker', 'charKeysMarch', 'charScreenGlow', 'charNotebookBob',
    'charDocFloat', 'charLinkPulse', 'charPassPop', 'charToolBob', 'charBeamShimmer',
    'charPlatformPulse', 'charBeaconGlow']) {
    assert.match(css, new RegExp(`@keyframes ${kf}\\b`), kf);
  }
  assert.match(css, /\.char-part-eyes\{[^}]*animation:/);
});

test('playful working choreography adds squash, stretch and secondary follow-through per archetype', () => {
  assert.match(css, /@keyframes charWorkPlayful\b[\s\S]*?scale\(var\(--char-squash-x/);
  assert.match(css, /@keyframes charWorkPlayful\b[\s\S]*?scale\(var\(--char-stretch-x/);
  assert.match(css, /@keyframes charThrusterFollow\b/);
  assert.match(css, /data-char-base="working"[\s\S]*?\.char-part-thruster\{[^}]*animation:charThrusterFollow/);
  for (const archetype of ['orbital-drone', 'rounded-explorer', 'geometric-sentinel', 'floating-prism', 'compact-assistant']) {
    const selector = new RegExp(`data-char-archetype="${archetype}"\\]\\{([^}]+)\\}`);
    const match = css.match(selector);
    assert.ok(match, `${archetype} has its own motion signature`);
    assert.match(match[1], /--char-lift:/);
    assert.match(match[1], /--char-tilt:/);
    assert.match(match[1], /--char-squash-x:/);
  }
});

test('playful transition reactions stay on the separate GSAP wrapper', () => {
  for (const reaction of ['acknowledge', 'success', 'fault', 'wind-down']) {
    assert.match(characterController, new RegExp(`reaction === '${reaction}'`), reaction);
  }
  assert.match(characterController, /scaleX:\s*1\.08,\s*scaleY:\s*0?\.92/);
  assert.match(characterController, /y:\s*-10/);
  assert.match(characterController, /clearProps:\s*'transform'/);
  assert.doesNotMatch(css, /\.char-react\{[^}]*animation:/);
});

test('provider catalog escapes content and keeps a letter fallback beneath product icons', async () => {
  const vm = await import('node:vm');
  let errorHandler;
  const context = { window: {}, document: { addEventListener: (event, handler) => { if (event === 'error') errorHandler = handler; } } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public/catalog.js'), 'utf8'), context);
  const catalog = context.window.CATALOG;
  assert.match(catalog.card({ id: 'x"', label: '<unsafe>', kind: 'missing' }), /&lt;unsafe&gt;/);
  assert.doesNotMatch(catalog.icon('missing', 'X'), /<img/);
  assert.match(catalog.icon('openai', 'OpenAI'), /catalog-letter/);
  assert.match(catalog.icon('azure-foundry', 'Azure'), /azure.svg/);
  let removed = false;
  errorHandler({ target: { matches: () => true, remove: () => { removed = true; } } });
  assert.equal(removed, true);
  assert.match(html, /id="dash-kpis"/);
  assert.match(html, /id="geo-map-host"/);
  assert.match(html, /id="activity-feed"/);
  assert.match(app, /Headroom/);
  assert.match(app, /const columns = \['native'/);
});

test('provider setup and apply share authorization and reject unconfirmed writes', { timeout: 60000 }, async (t) => {
  const { spawn } = await import('node:child_process');
  const os = await import('node:os');
  const net = await import('node:net');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-p4a-'));
  const listener = net.createServer();
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  fs.mkdirSync(path.join(dir, 'fixture-project', '.git'), { recursive: true });
  const registry = path.join(dir, 'providers.json');
  fs.writeFileSync(registry, JSON.stringify({ version: 1, providers: [{ id: 'fixture', label: 'Fixture', kind: 'openai', endpoint: 'https://example.invalid/v1', models: [{ id: 'fixture-model' }], auth: { mode: 'api-key' } }] }));
  const child = spawn(process.execPath, ['src/server.mjs'], { cwd: ROOT, env: { ...process.env,
    HOST: '127.0.0.1', PORT: String(port), A2M_TOKEN: 'p4a-test-token', A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off',
    AGENT2MIND_DATA: dir, JEV_KEY_FILE: path.join(dir, 'missing-jev-key'), TYPESAFE_API_KEY: '', AGENT2MIND_STATE: dir, AGENT2MIND_AGENT_HOME: dir, AGENT2MIND_PROJECT_ROOTS: dir,
    AGENT2MIND_PROVIDERS: registry }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try { await fetch(base, { signal: AbortSignal.timeout(1000) }); ready = true; break; } catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
    }
    assert.ok(ready, 'server started');
    const headers = { authorization: 'Bearer p4a-test-token', 'content-type': 'application/json' };
    for (const route of ['/api/apply', '/api/providers/apply']) {
      assert.equal((await fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"confirm":true}' })).status, 401);
    }
    assert.equal((await fetch(base + '/api/providers/validate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
    const http = await import('node:http');
    const calls = [];
    const endpointServer = http.createServer((req, res) => {
      calls.push({ url: req.url, auth: req.headers.authorization });
      res.writeHead(req.headers.authorization === 'Bearer mock-provider-secret' ? 200 : 401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'live-model' }] }));
    });
    await new Promise((resolve) => endpointServer.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => endpointServer.close(resolve)));
    const candidate = { id: 'live-provider', kind: 'custom-openai', endpoint: `http://127.0.0.1:${endpointServer.address().port}/v1`, models: [], auth: { mode: 'api-key' } };
    const post = (route, payload) => fetch(base + route, { method: 'POST', headers, body: JSON.stringify(payload) });
    for (const method of ['api-key', 'browser', 'cli', 'endpoint']) {
      const validated = await post('/api/providers/validate', { provider: candidate, method, key: 'mock-provider-secret' });
      assert.equal(validated.status, 200);
      const result = await validated.json();
      assert.equal(result.validation.status, 'accepted');
      assert.equal(result.validation.method, method);
      assert.equal(result.models[0].id, 'live-model');
      assert.doesNotMatch(JSON.stringify(result), /mock-provider-secret/);
    }
    assert.ok(calls.every((call) => call.url === '/v1/models'));
    assert.equal((await post('/api/providers/validate', { provider: { ...candidate, endpoint: 'file:///etc/passwd' }, method: 'endpoint' })).status, 400);
    assert.equal((await post('/api/providers/validate', { provider: candidate, method: 'unknown' })).status, 400);
    assert.equal((await post('/api/providers/validate', { provider: candidate, key: 'invalid-secret', method: 'browser' })).status, 400);
    await post('/api/providers', { action: 'add', provider: { ...candidate, validation: { ok: true, status: 'accepted', method: 'api-key', validatedAt: new Date().toISOString() } } });
    let registered = (await (await fetch(base + '/api/providers', { headers })).json()).providers.find((p) => p.id === candidate.id);
    assert.equal(registered.validationStatus, 'needs-setup', 'client-supplied validation is not proof');
    assert.equal((await post('/api/providers/live-provider/key', { key: 'mock-provider-secret' })).status, 200);
    assert.equal((await post('/api/providers/live-provider/test', {})).status, 200);
    registered = (await (await fetch(base + '/api/providers', { headers })).json()).providers.find((p) => p.id === candidate.id);
    assert.equal(registered.validationStatus, 'accepted');
    assert.equal(registered.validation.ok, true);
    // Keep the fixture's original setup cardinality for the assertions below.
    await post('/api/providers', { action: 'remove', id: candidate.id, confirm: candidate.id });
    assert.equal((await fetch(base + '/api/providers/assign-batch', { method: 'POST', body: '{}' })).status, 401);
    assert.equal((await post('/api/providers/missing/compatible-agents', {})).status, 404);
    assert.equal((await post('/api/providers/assign-batch', { providerId: 'missing', assignments: [] })).status, 404);
    assert.equal((await post('/api/providers/assign-batch', { providerId: 'fixture', assignments: [] })).status, 400);
    assert.equal((await post('/api/agents', { id: 'goose', bin: 'goose' })).status, 200);
    let compat = await (await post('/api/providers/fixture/compatible-agents', { jev: true })).json();
    assert.equal(compat.ok, true);
    assert.equal(compat.jev.outcome, 'unavailable');
    assert.ok(compat.agents.some((a) => !a.supported));
    const codex = compat.agents.find((a) => a.agent === 'codex');
    assert.equal(codex.supported, true);
    assert.equal(codex.writes, 'codex profile');
    assert.equal(typeof codex.dispatchable, 'boolean');
    assert.equal(codex.context7, null);
    const strategyBefore = fs.readFileSync(path.join(dir, 'strategy.json'), 'utf8');
    const badBatch = await post('/api/providers/assign-batch', { providerId: 'fixture', assignments: [{ agent: 'codex' }, { agent: 'not-an-agent' }], applyNow: false });
    assert.equal(badBatch.status, 400);
    assert.equal(fs.readFileSync(path.join(dir, 'strategy.json'), 'utf8'), strategyBefore, 'invalid batch saves nothing');
    const batch = await post('/api/providers/assign-batch', { providerId: 'fixture', assignments: [{ agent: 'codex', model: 'fixture-model' }], applyNow: false });
    assert.equal(batch.status, 200);
    assert.equal((await batch.json()).applied, null);
    compat = await (await post('/api/providers/fixture/compatible-agents', {})).json();
    assert.equal(compat.agents.find((a) => a.agent === 'codex').alreadyAssignedHere, true);
    await post('/api/providers', { action: 'add', provider: { ...candidate, models: ['live-model'] } });
    const other = await (await post('/api/providers/live-provider/compatible-agents', {})).json();
    assert.equal(other.agents.find((a) => a.agent === 'codex').alreadyAssignedElsewhere, true);
    assert.equal(other.agents.find((a) => a.agent === 'codex').currentModel, 'fixture-model');
    await post('/api/providers', { action: 'remove', id: candidate.id, confirm: candidate.id });
    const checkedStrategy = JSON.parse(fs.readFileSync(path.join(dir, 'strategy.json'), 'utf8'));
    checkedStrategy.projects['fixture-project'] = { apply: true, agents: ['codex', 'goose'] };
    assert.equal((await post('/api/strategy', { strategy: checkedStrategy })).status, 200);
    // Missing login files must be created as part of the same guarded apply.

    const appliedBatch = await (await post('/api/providers/assign-batch', { providerId: 'fixture', assignments: [{ agent: 'codex' }, { agent: 'goose' }] })).json();
    assert.equal(appliedBatch.ok, true, JSON.stringify(appliedBatch));
    assert.deepEqual(appliedBatch.bound, ['codex', 'goose']);
    assert.equal(appliedBatch.applied.applied, true);
    assert.ok(appliedBatch.applied.written.some((w) => w.file.endsWith('env.sh')));
    assert.ok(appliedBatch.applied.written.some((w) => w.file.includes('.codex/')));
    assert.ok(appliedBatch.applied.written.some((w) => w.file.endsWith('config.yaml')));
    const fleet = JSON.parse(fs.readFileSync(path.join(dir, 'fixture-project/docs/agents/fleet.json'), 'utf8'));
    assert.equal(fleet.lanes.find((l) => l.agent === 'codex').model, 'fixture-model');
    for (const name of ['.profile', '.bashrc']) assert.match(fs.readFileSync(path.join(dir, name), 'utf8'), /env\.sh/);
    const response = await fetch(base + '/api/setup', { headers });
    assert.equal(response.status, 200);
    const setup = await response.json();
    assert.equal(setup.providers[0].id, 'fixture');
    assert.equal(setup.providers[0].credentials[0].account, os.userInfo().username);
    assert.equal(typeof setup.providers[0].credentials[0].found, 'boolean');
    assert.ok(setup.bindings.every((b) => b.mode === 'native' || b.mode === 'provider'));
    assert.ok(setup.bindings.some((b) => b.provider === 'native'));
    assert.ok('pending' in setup.summary);
    assert.equal((await fetch(base + '/api/providers/apply', { method: 'POST', headers, body: '{}' })).status, 400);
    const planned = await fetch(base + '/api/providers/plan', { method: 'POST', headers, body: '{}' });
    assert.equal(planned.status, 200);
    const preview = await planned.json();
    assert.ok(preview.targets.every((t) => t.changes.every((c) => !('before' in c) && !('after' in c))));
    assert.equal((await fetch(base + '/catalog.js', { headers })).status, 200);
    const toolsUrl = base + '/api/tools?project=fixture-project&agent=codex';
    assert.equal((await fetch(toolsUrl)).status, 401);
    const readTools = async () => {
      const response = await fetch(toolsUrl, { headers });
      assert.equal(response.status, 200);
      return response.json();
    };
    const fresh = await readTools();
    assert.equal(fresh.tools.length, 4);
    assert.equal(fresh.tools[0].defaultOn, true);
    assert.equal(fresh.tools[0].enabled, true);
    assert.equal(fresh.tools[0].override, null);
    assert.equal(fresh.tools[0].installEvidence.installed, false);
    fs.writeFileSync(path.join(dir, 'tools.json'), JSON.stringify({ projects: {
      'fixture-project': { projectDefaults: { rtk: true } }
    } }));
    const override = (values) => fetch(base + '/api/tools/override', { method: 'POST', headers,
      body: JSON.stringify({ project: 'fixture-project', agent: 'codex', tool: 'rtk', ...values }) });
    const off = await override({ enabled: false });
    assert.equal(off.status, 200);
    assert.equal((await off.json()).tools[0].enabled, false);
    assert.equal((await readTools()).tools[0].source, 'agent-override');
    assert.equal((await readTools()).tools[0].override, false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'tools.json'))).projects['fixture-project'].agentOverrides.codex.rtk, false);
    const on = await override({ enabled: true });
    assert.equal((await on.json()).tools[0].override, true);
    const inherit = await override({ enabled: null });
    const inherited = (await inherit.json()).tools[0];
    assert.equal(inherited.override, null);
    assert.equal(inherited.enabled, true);
    assert.equal(inherited.source, 'project-default');
    assert.equal((await readTools()).tools[0].source, 'project-default');
    for (const values of [{ tool: 'unknown', enabled: true }, { agent: '__proto__', enabled: false },
      { enabled: 'false' }, { enabled: 0 }, {}]) {
      const invalid = await override(values);
      assert.equal(invalid.status, 400);
      assert.ok((await invalid.json()).error);
    }

  } finally {
    child.kill();
    await new Promise((resolve) => child.exitCode !== null ? resolve() : child.once('exit', resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('tool gallery uses shared cards and server responses for tri-state overrides', async () => {
  const vm = await import('node:vm');
  const { listState } = await import('../src/tool-catalog.mjs');
  const listeners = {};
  const host = { innerHTML: '' };
  const context = { window: {}, document: { addEventListener: (name, handler) => { listeners[name] = handler; } },
    S: { scan: { projects: [{ name: 'fresh' }], agents: [{ id: 'codex' }] } },
    $: () => host, esc: (v) => context.window.CATALOG.escape(v) };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public/catalog.js'), 'utf8'), context);
  const start = app.indexOf('const TOOLS_UI =');
  const end = app.indexOf('async function loadToolsGallery()', start);
  vm.runInNewContext(app.slice(start, end), context);
  const render = (agentOverrides = {}) => context.renderToolsGallery({ tools: listState({ projectDefaults: { rtk: true }, agentOverrides })
    .map((tool) => ({ ...tool, override: agentOverrides[tool.id] ?? null, installEvidence: { installed: null } })) });
  render();
  assert.equal((host.innerHTML.match(/class="catalog-card"/g) || []).length, 4);
  assert.match(host.innerHTML, />default<.*?>on</s);
  assert.match(host.innerHTML, /value="inherit" selected/);
  assert.match(host.innerHTML, /catalog-letter/);
  render({ rtk: false });
  assert.match(host.innerHTML, /value="off" selected/);
  assert.match(host.innerHTML, /agent-override/);
  render({ rtk: true });
  assert.match(host.innerHTML, /value="on" selected/);
  assert.match(app, /fetch\('\/api\/tools\/override'/);
  assert.match(app, /renderToolsGallery\(data\)/);
});


test('Dashboard is the default page and Fleet retains its management layout', () => {
  const nav = html.match(/<nav class="tabs" id="tabs"[^>]*>([\s\S]*?)<\/nav>/)[1];
  assert.deepEqual([...nav.matchAll(/data-tab="([^"]+)"/g)].map((m) => m[1]),
    ['dashboard', 'fleet', 'providers', 'projects', 'tooling', 'architecture', 'settings']);
  assert.match(nav, /class="tab on" data-tab="dashboard"/);
  const dashboard = html.slice(html.indexOf('<div class="tabpane" id="tab-dashboard"'), html.indexOf('<div class="tabpane" id="tab-fleet"'));
  assert.match(dashboard, /id="dash-kpis"/);
  assert.match(dashboard, /id="geo-map-host"/);
  assert.match(dashboard, /Globe \| Flat|id="geo-proj-globe"/);
  assert.match(dashboard, /id="activity-feed"/);
  assert.match(dashboard, /id="dash-agent-table"/);
  assert.doesNotMatch(dashboard, /id="kpis"/);
  for (const content of ['Why it breaks', 'Spend over time', 'Fleet map', 'Live activity']) assert.ok(dashboard.includes(content), content);
  const fleet = html.slice(html.indexOf('<div class="tabpane" id="tab-fleet"'), html.indexOf('<div class="tabpane" id="tab-providers"'));
  assert.match(fleet, /id="tab-fleet" hidden/);
  assert.doesNotMatch(fleet, /id="dash-kpis"/);
  for (const content of ['id="kpis"', '<h2>Fleet</h2>']) assert.ok(fleet.includes(content), content);
});

test('tab routing defaults to Dashboard while preserving Fleet and architecture deep links', async () => {
  const vm = await import('node:vm');
  const arch = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public/arch-model.js'), 'utf8'), arch);
  for (const AM of [null, arch.window.ARCH_MODEL]) {
    const panes = Object.fromEntries(['dashboard', 'fleet', 'providers', 'projects', 'tooling', 'architecture', 'settings'].map((tab) => ['tab-' + tab, {}]));
    const context = vm.createContext({ AM, document: { body: { dataset: {} }, querySelectorAll: () => [], getElementById: (id) => panes[id] },
      updateTabIndicator() {}, archSetPaused() {}, stopArchActivity() {}, renderTopStatus() {}, warnNeedsOperator() {} });
    const routing = app.slice(app.indexOf('const TABS ='), app.indexOf('// The selected-tab underline'));
    const show = app.slice(app.indexOf('function showTab('), app.indexOf("document.addEventListener('click'", app.indexOf('function showTab(')));
    vm.runInContext(routing + show, context);
    for (const hash of ['', '#dashboard', '#unknown', '#unknown/simulator']) {
      assert.equal(vm.runInContext(`hashTarget(${JSON.stringify(hash)}).tab`, context), 'dashboard', hash);
    }
    for (const tab of ['dashboard', 'fleet', 'providers', 'projects', 'tooling', 'architecture', 'settings']) {
      assert.equal(vm.runInContext(`hashTarget('#${tab}?test=1').tab`, context), tab);
    }
    if (AM) {
      for (const hash of ['#simulator', '#architecture/simulator']) {
        assert.equal(vm.runInContext(`hashTarget('${hash}').tab`, context), 'architecture');
        assert.equal(vm.runInContext(`hashTarget('${hash}').mode`, context), 'sim');
      }
    }
    for (const name of ['fleet', 'dashboard', 'invalid']) {
      vm.runInContext(`showTab('${name}', false)`, context);
      const expected = name === 'invalid' ? 'dashboard' : name;
      assert.equal(context.document.body.dataset.tab, expected);
      for (const [id, pane] of Object.entries(panes)) assert.equal(pane.hidden, id !== 'tab-' + expected);
    }
  }
});


test('provider cards and list show only validated providers with escaped actions and status', async () => {
  const vm = await import('node:vm');
  const { PROVIDER_KINDS } = await import('../src/provider-kinds.mjs');
  const providers = ['accepted', 'registered', 'needs-setup'].map((status, i) => ({ id: `provider-${i}`, label: '<unsafe>', kind: 'sumopod', validationStatus: status, endpoint: 'https://example.test/v1', models: [], agents: ['codex'], credential: { found: i === 0 } }));
  const hosts = Object.fromEntries(['providers-status', 'providers-catalog', 'providers-list', 'providers-directory', 'providers-routing', 'providers-assign'].map((id) => ['#' + id, { innerHTML: '', textContent: '' }]));
  const context = { window: {}, document: { addEventListener() {} }, S: { providers: { providers }, strategy: { agents: [] } },
    PROVIDER_SETUP: { providers, kinds: Object.entries(PROVIDER_KINDS).map(([id, meta]) => ({ id, ...meta })), summary: { changes: 0, findings: [] }, bindings: [] },
    PROVIDER_SELECTED: null, SELECTED_PROVIDER_ID: '', $: (selector) => hosts[selector], providerCatalogModels: (p) => p.models,
    PROVIDER_METHOD_LABELS: { 'api-key': 'API Key', cli: 'Command Shell / CLI', browser: 'Browser Portal', endpoint: 'Endpoint' } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public/catalog.js'), 'utf8'), context);
  context.esc = context.window.CATALOG.escape;
  vm.runInNewContext(app.slice(app.indexOf('function renderProviderCatalog()'), app.indexOf('function showProviderDetail(')), context);
  context.renderProviderCatalog();
  for (const id of ['#providers-catalog', '#providers-list']) {
    const result = hosts[id].innerHTML;
    assert.match(result, /Accepted · Valid/);
    assert.match(result, /name="selected-provider"/);
    assert.match(result, /is-selected/);
    assert.doesNotMatch(result, /Registered · Needs validation|Needs setup/);
    assert.match(result, /&lt;unsafe&gt;/);
    assert.doesNotMatch(result, /<unsafe>/);
    for (const p of providers.slice(0, 1)) {
      assert.ok(result.includes(`data-provider-test="${p.id}"`));
      assert.ok(result.includes(`data-edit-provider="${p.id}"`));
      assert.ok(result.includes(`data-catalog-detail="${p.id}"`));
    }
  }
  assert.match(hosts['#providers-catalog'].innerHTML, /class="fleet provider-fleet"/);
  assert.match(hosts['#providers-catalog'].innerHTML, /class="card provider-fleet-card is-selected"/);
  assert.match(hosts['#providers-list'].innerHTML, /class="provider-list-cell"/);
  assert.doesNotMatch(hosts['#providers-list'].innerHTML, /<div class="src">provider-0<\/div>/);
  for (const id of ['#providers-catalog', '#providers-list']) {
    for (const p of providers.slice(1)) assert.ok(!hosts[id].innerHTML.includes(p.id));
  }
  assert.equal(hosts['#providers-status'].textContent, '1 validated provider(s) · 2 awaiting validation in Manage providers · 0 pending file changes · 0 findings');
  assert.equal(hosts['#providers-directory'].innerHTML, '');
  context.PROVIDER_SETUP.providers = providers.slice(1);
  context.renderProviderCatalog();
  for (const id of ['#providers-catalog', '#providers-list']) {
    assert.equal(hosts[id].innerHTML, '<p>No validated providers yet. Open Manage providers to validate and register a provider.</p>');
  }
  context.PROVIDER_SETUP.providers = [];
  context.renderProviderCatalog();
  assert.equal(hosts['#providers-status'].textContent, '0 validated provider(s) · 0 pending file changes · 0 findings');
  for (const id of ['providers-list', 'providers-directory']) assert.ok(html.includes(`id="${id}"`));
  for (const method of ['api-key', 'cli', 'browser', 'endpoint']) assert.ok(app.includes(`<option value="${method}">`));
  assert.match(app, /name="registrationMethod"/);
  assert.match(app, /id="provider-browser-link"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
});

test('provider SVG tiles contain vector marks instead of letter placeholders', () => {
  const dir = path.join(ROOT, 'public/icons/providers');
  const names = fs.readdirSync(dir).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4));
  assert.ok(names.length >= 13, `every provider kind ships a tile (found ${names.length})`);
  for (const name of names) {
    const svg = fs.readFileSync(path.join(dir, name + '.svg'), 'utf8');
    assert.match(svg, /viewBox="0 0 40 40"/);
    assert.match(svg, /<path /);
    assert.doesNotMatch(svg, /<text|<image|<script/);
  }
});


test('Manage providers includes logo kind pickers and retains pending provider management', async () => {
  const vm = await import('node:vm');
  const { PROVIDER_KINDS } = await import('../src/provider-kinds.mjs');
  const state = { kinds: Object.entries(PROVIDER_KINDS).map(([id, meta]) => ({ id, ...meta })), providers: [{ id: 'pending', validationStatus: 'registered' }, { id: 'done-1', kind: 'openai', validationStatus: 'accepted' }] };
  const context = { window: {}, document: { addEventListener() {} }, providerStateOrEmpty: () => state,
    providerCardsHtml: (actual) => { assert.equal(actual, state); return '<div>pending management</div>'; }, providerBindingRows: () => '' };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public/catalog.js'), 'utf8'), context);
  context.esc = context.window.CATALOG.escape;
  vm.runInNewContext(app.slice(app.indexOf('function providerModalHtml()'), app.indexOf('function providerFormSnapshot()')), context);
  const result = context.providerModalHtml();
  assert.match(result, /pending management/);
  const picker = result.slice(result.indexOf('1 · Validate &amp; register provider'), result.indexOf('<form id="provider-form"'));
  for (const kind of Object.keys(PROVIDER_KINDS)) {
    assert.ok(picker.includes(`data-register-kind="${kind}"`));
    const icon = ['azure-openai', 'azure-foundry'].includes(kind) ? 'azure' : kind;
    const button = picker.match(new RegExp(`<button[^>]+data-register-kind="${kind}"[^>]*>[\\s\\S]*?</button>`))?.[0] || '';
    if (fs.existsSync(path.join(ROOT, 'public', 'icons', 'providers', `${icon}.svg`))) {
      assert.ok(button.includes(`/icons/providers/${icon}.svg`));
    } else {
      assert.match(button, /catalog-letter/);
    }
  }
  const doneButton = picker.match(/<button[^>]+data-register-kind="openai"[^>]*>[\s\S]*?<\/button>/)?.[0] || '';
  assert.ok(doneButton.includes('provider-done-flag'), 'validated + registered kinds carry a Done flag');
  assert.ok(doneButton.includes('aria-label="Registered and validated"'), 'Done flag keeps its meaning without visible text');
  const todoButton = picker.match(/<button[^>]+data-register-kind="qwen"[^>]*>[\s\S]*?<\/button>/)?.[0] || '';
  assert.ok(!todoButton.includes('provider-done-flag'), 'kinds without an accepted provider carry no Done flag');
  assert.doesNotMatch(result, /name="test"|optional at registration/);
});

test('provider form submit always validates and never offers an unverified bypass', async () => {
  const vm = await import('node:vm');
  const submitCode = app.slice(app.indexOf("document.addEventListener('submit', async (e) => {\n  // getAttribute"), app.indexOf("document.addEventListener('keydown'", app.indexOf("// getAttribute, not .id")));
  for (const validationError of [null, 'Fix the endpoint or credential']) {
    let handler;
    const requests = [];
    const errors = [];
    const transitions = [];
    const submit = { disabled: false };
    const form = { dataset: {}, getAttribute: () => 'provider-form', querySelector: () => submit };
    const context = { document: { addEventListener: (_, fn) => { handler = fn; }, querySelectorAll: () => [] },
      FormData: class { *[Symbol.iterator]() { yield ['key', 'secret']; } },
      clearProviderFormError() {}, providerFormRecord: () => ({ id: 'new-provider', auth: { mode: 'api-key' } }),
      providerStateOrEmpty: () => ({ providers: [] }), sameProviderEndpoint: () => false,
      uniqueProviderId: (id) => id, uniqueProviderLabel: () => 'Provider', providerKind: () => ({ label: 'Provider' }),
      providerPost: async (url, payload) => { requests.push({ url, payload }); return requests.length === 1 && validationError ? { error: validationError } : {}; },
      providerFormError: (error) => errors.push(error), toast: (message) => transitions.push(message),
      load: async () => { transitions.push('load'); },
      loadProviderCatalog: async () => { transitions.push('catalog'); },
      closeProvidersModal: () => transitions.push('close registration'),
      openProviderBindModal: async (id) => { transitions.push(`open assignment${id ? ` ${id}` : ''}`); },
      confirm: () => { assert.fail('Unverified bypass must not be offered'); } };
    vm.runInNewContext(submitCode, context);
    await handler({ target: form, preventDefault() {} });
    assert.equal(requests[0].payload.validate, true);
    assert.equal(requests[0].payload.key, 'secret');
    assert.equal(submit.disabled, false);
    if (validationError) {
      assert.deepEqual(errors, [validationError]);
      assert.equal(requests.length, 1);
      assert.deepEqual(transitions, []);
      assert.equal(form.dataset.providerId, undefined);
    } else {
      assert.equal(requests[1].payload.test, true);
      assert.deepEqual(transitions, ['provider new-provider validated & saved', 'load', 'catalog', 'close registration', 'open assignment new-provider']);
    }
  }
  assert.doesNotMatch(submitCode, /confirm\(|force:\s*true/);
});

test('provider add with same kind and endpoint updates instead of doubling', async () => {
  const vm = await import('node:vm');
  const submitCode = app.slice(app.indexOf("document.addEventListener('submit', async (e) => {\n  // getAttribute"), app.indexOf("document.addEventListener('keydown'", app.indexOf("// getAttribute, not .id")));
  const helperCode = app.slice(app.indexOf('// Same-endpoint match'), app.indexOf('function uniqueProviderLabel'));
  let handler;
  const requests = [];
  const transitions = [];
  const submit = { disabled: false };
  const form = { dataset: {}, getAttribute: () => 'provider-form', querySelector: () => submit };
  const existing = [{ id: 'gateway', kind: 'custom-openai', endpoint: 'https://gateway.example.invalid/v1' }];
  const context = { document: { addEventListener: (_, fn) => { handler = fn; }, querySelectorAll: () => [] },
    FormData: class { *[Symbol.iterator]() {} },
    clearProviderFormError() {},
    providerFormRecord: () => ({ id: 'custom-openai', kind: 'custom-openai', endpoint: 'https://gateway.example.invalid/v1/', auth: { mode: 'none' } }),
    providerStateOrEmpty: () => ({ providers: existing }),
    uniqueProviderId: () => { throw new Error('must not suffix when the endpoint already exists'); },
    uniqueProviderLabel: () => { throw new Error('must not relabel when the endpoint already exists'); },
    providerKind: () => ({ label: 'Custom' }),
    providerPost: async (url, payload) => { requests.push({ url, payload }); return {}; },
    providerFormError: (error) => { throw new Error(`unexpected form error: ${error}`); },
    toast: (message) => transitions.push(message),
    load: async () => { transitions.push('load'); },
    loadProviderCatalog: async () => { transitions.push('catalog'); },
    closeProvidersModal: () => transitions.push('close registration'),
    openProviderBindModal: async (id) => { transitions.push(`open assignment${id ? ` ${id}` : ''}`); } };
  vm.runInNewContext(`${helperCode}\n${submitCode}`, context);
  await handler({ target: form, preventDefault() {} });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].payload.action, 'update');
  assert.equal(requests[0].payload.id, 'gateway');
  assert.deepEqual(transitions, ['provider gateway validated & saved', 'load', 'catalog', 'close registration', 'open assignment gateway']);
});


test('Providers toolbar uses compact labeled icon buttons and selected view styling', () => {
  const tab = html.slice(html.indexOf('id="tab-providers"'), html.indexOf('id="tab-projects"'));
  const buttons = [...tab.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
  for (const selector of ['id="providers-manage"', 'id="providers-assign"', 'data-provider-view="cards"', 'data-provider-view="list"', 'data-provider-view="routing"', 'data-provider-operation="plan"']) {
    const button = buttons.find(([, attrs]) => attrs.includes(selector));
    assert.ok(button, selector);
    assert.match(button[1], /class="[^"]*\bprovider-tool-btn\b/);
    assert.match(button[1], /type="button"/);
    assert.match(button[2], /<svg class="tool-icon" viewBox="0 0 12 12" aria-hidden="true">/);
    assert.match(button[2], /<span>[^<]+<\/span>/);
  }
  assert.match(tab, /class="actions provider-toolbar" role="toolbar" aria-label="Provider views and actions"/);
  assert.match(css, /\.provider-tool-btn \.tool-icon\{[^}]*width:12px;height:12px/);
  assert.match(css, /\.provider-tool-btn\[aria-pressed="true"\]\{[^}]*background:var\(--selection-soft\)/);
  assert.match(app, /if \(view\.dataset\.providerView === 'routing'\) \{\s*const routing = \$\('#providers-routing'\);\s*routing\.hidden = !routing\.hidden;\s*view\.setAttribute\('aria-pressed', String\(!routing\.hidden\)\);/);
});

test('provider registration and assignment render in separate modal hosts', async () => {
  const vm = await import('node:vm');
  const hosts = {
    '#provider-modal': { hidden: true },
    '#provider-bind-modal': { hidden: true }
  };
  let fetches = 0;
  let focused = false;
  const state = { providers: [{ id: 'checked', validationStatus: 'accepted', models: ['model-a'] }], kinds: [] };
  const compatibility = { provider: { id: 'checked' }, agents: [{ agent: 'codex', label: 'Codex', supported: true, ready: true, dispatchable: true, writes: 'codex profile', currentProvider: 'native' }, { agent: 'goose', label: 'Goose', supported: true, alreadyAssignedElsewhere: true, currentProvider: 'other' }, { agent: 'unknown', supported: false, note: 'no adapter', context7: { docs: 'javascript:alert(1)', excerpt: '<unsafe>' } }] };

  const context = { S: {}, $: (id) => hosts[id], providerStateOrEmpty: () => context.S.providers || state,
    providerCardsHtml: () => 'provider cards', providerBindingRows: () => '<tr><td>agent binding</td></tr>',
    esc: (s) => s, window: { CATALOG: { icon: () => '' } },
    fetch: async (url) => { assert.equal(url, '/api/providers'); fetches++; return { ok: true, json: async () => state }; },
    providerPost: async (url) => { assert.equal(url, '/api/providers/checked/compatible-agents'); return compatibility; },
    focusProviderBindings: () => { focused = true; } };
  vm.runInNewContext(app.slice(app.indexOf('function providerModalHtml()'), app.indexOf('function providerFormSnapshot()')), context);
  vm.runInNewContext(app.slice(app.indexOf('function closeProviderBindModal()'), app.indexOf('function focusProviderBindings()')), context);
  assert.doesNotMatch(context.providerModalHtml(), /id="provider-bindings"/);
  assert.match(context.providerModalHtml(), /id="provider-form"/);
  await context.openProviderBindModal();
  assert.equal(fetches, 1);
  assert.equal(hosts['#provider-bind-modal'].hidden, false);
  assert.equal(hosts['#provider-modal'].hidden, true);
  assert.match(hosts['#provider-bind-modal'].innerHTML, /id="provider-bindings"/);
  assert.match(hosts['#provider-bind-modal'].innerHTML, /data-batch-agent="codex"/);
  assert.doesNotMatch(hosts['#provider-bind-modal'].innerHTML, /data-batch-agent="goose"|href="javascript:/);
  vm.runInNewContext('BIND_SHOW_EXISTING = true', context);
  assert.match(context.providerBindModalHtml('checked'), /data-batch-agent="goose"/);
  for (const id of ['bind-provider-select', 'bind-show-assigned', 'bind-research-btn', 'bind-jev-btn', 'bind-apply-now', 'bind-batch-save', 'bind-apply-result']) assert.ok(context.providerBindModalHtml('checked').includes(`id="${id}"`));
  assert.doesNotMatch(hosts['#provider-bind-modal'].innerHTML, /id="provider-form"/);
  assert.equal(focused, true);
  context.closeProviderBindModal();
  assert.equal(hosts['#provider-bind-modal'].hidden, true);
  assert.match(html, /<div id="provider-modal" class="modal" hidden><\/div>\s*<div id="provider-bind-modal" class="modal" hidden><\/div>/);
});

test('provider binding controls save and refresh the assignment modal', async () => {
  const vm = await import('node:vm');
  const start = app.indexOf("document.addEventListener('click', async (e) => {\n  if (e.target.closest('#open-providers'))");
  const end = app.indexOf("document.addEventListener('submit'", start);
  let handler;
  const events = [];
  let error = null;
  const context = { document: { addEventListener: (_, fn) => { handler = fn; },
    querySelector: (selector) => ({ value: selector.includes('fallback') ? '' : selector.includes('model') ? 'model-a' : 'checked' }) },
    closeProviderBindModal: () => events.push('close assignment'),
    openProvidersModal: async () => events.push('open registration'),
    openProviderBindModal: async () => events.push('open assignment'),
    providerPost: async (url, body) => { assert.equal(url, '/api/providers'); assert.equal(body.action, 'bind');
      assert.equal(body.agent, 'codex'); assert.equal(body.provider, 'checked'); assert.equal(body.model, 'model-a'); return error ? { error } : {}; },
    toast: (message) => events.push(message), load: async () => events.push('load') };
  vm.runInNewContext(app.slice(start, end), context);
  const click = (selector) => handler({ target: { closest: (s) => s === selector ? { dataset: { providerBind: 'codex' } } : null } });
  await click('[data-close-provider-bind]');
  assert.deepEqual(events.splice(0), ['close assignment']);
  await click('#provider-bind-back');
  assert.deepEqual(events.splice(0), ['close assignment', 'open registration']);
  await click('[data-provider-bind]');
  assert.deepEqual(events.splice(0), ['codex → checked', 'load', 'open assignment']);
  error = 'Cannot bind';
  await click('[data-provider-bind]');
  assert.deepEqual(events, ['Cannot bind']);
  assert.match(app, /closest\('#providers-assign'\)\) return openProviderBindModal\(\)/);
  assert.match(html, /id="provider-plan-modal" class="modal" hidden/);
  const planModalCode = app.slice(app.indexOf('function closeProviderPlanModal()'), app.indexOf('function showProviderDetail('));
  const planHost = { hidden: true, innerHTML: '' };
  const planCtx = vm.createContext({ $: (id) => (id === '#provider-plan-modal' ? planHost : null), esc: (s) => String(s ?? '') });
  vm.runInNewContext(planModalCode, planCtx);
  planCtx.openProviderPlanModal('plan', { targets: [{ target: 'default', changes: [{ agent: 'codex', file: '/tmp/config.toml' }] }], findings: [] }, true);
  assert.equal(planHost.hidden, false);
  assert.match(planHost.innerHTML, /1 pending file change\(s\)/);
  assert.match(planHost.innerHTML, /id="provider-apply-current"/);
  assert.match(planHost.innerHTML, /\/tmp\/config\.toml/);
});


test('batch assignment UI sends checked models and fallbacks and reports apply failures and paths', async () => {
  const vm = await import('node:vm');
  const start = app.lastIndexOf("document.addEventListener('click', async (event) => {");
  let handler;
  const result = { textContent: '' };
  const button = { disabled: false };
  const events = [];
  const row = { querySelector: (s) => ({ value: s.includes('fallback') ? 'backup' : 'model-a' }) };
  const context = { SELECTED_PROVIDER_ID: 'chosen', document: {
    addEventListener: (_, fn) => { handler = fn; },
    querySelectorAll: () => [{ dataset: { batchAgent: 'codex' }, closest: () => row }]
  }, $: (s) => s === '#bind-apply-now' ? { checked: true } : result,
    providerPost: async (url, body) => {
      assert.equal(url, '/api/providers/assign-batch');
      assert.deepEqual(JSON.parse(JSON.stringify(body)), { providerId: 'chosen', assignments: [{ agent: 'codex', model: 'model-a', fallback: ['backup'] }], applyNow: true });
      return { applied: { applied: false, written: [{ file: '/tmp/config' }], refused: [{ file: '/tmp/drift', reason: 'unmanaged drift' }] } };
    }, load: async () => events.push('load'), openProviderBindModal: async (id) => events.push(id) };
  vm.runInNewContext(app.slice(start), context);
  await handler({ target: { closest: (s) => s === '#bind-batch-save' ? button : null } });
  assert.deepEqual(events, ['load', 'chosen']);
  assert.match(result.textContent, /needs attention/);
  assert.match(result.textContent, /\/tmp\/config/);
  assert.match(result.textContent, /unmanaged drift/);
});

test('atomic toolbar groups by function with every control reachable', () => {
  const tools = html.slice(html.indexOf('class="map-tools"'), html.indexOf('id="arch-pan-hint"'));
  for (const label of ['View: cards, characters or atomic', 'Activity', 'Camera', 'Display and help', 'Fullscreen']) {
    assert.ok(tools.includes(`aria-label="${label}"`), `toolbar has a ${label} group`);
  }
  // View is one segmented switch; Atomic carries the atom mark and keeps text.
  const view = tools.slice(tools.indexOf('data-view-switch'));
  for (const v of ['cards', 'characters', 'atomic']) assert.ok(view.includes(`data-arch-view="${v}"`), `view switch keeps ${v}`);
  assert.ok(view.includes('<ellipse'), 'atomic button uses the atom icon');
  // Activity pairs two independent toggles; Camera pairs zoom, fit and focus.
  assert.ok(tools.includes('data-arch-active-only') && tools.includes('data-arch-inactive'), 'activity keeps both filters');
  for (const c of ['data-arch-zoom="out"', 'arch-zoom-label', 'data-arch-zoom="in"', 'data-arch-fit', 'data-arch-focus']) {
    assert.ok(tools.includes(c), `camera keeps ${c}`);
  }
  // Display menu holds secondary controls, speed and shortcuts; More covers
  // narrow panels; fullscreen sits in the final outer group.
  for (const c of ['map-display-menu', 'data-arch-motion', 'data-arch-read', 'data-arch-char-toggle', 'data-arch-inspector-toggle', 'data-arch-hint', 'data-arch-reset', 'arch-atomic-speed', 'Keyboard shortcuts']) {
    assert.ok(tools.includes(c), `display menu keeps ${c}`);
  }
  assert.ok(tools.includes('id="map-more-pop"'), 'overflow menu exists for narrow panels');
  const groups = [...tools.matchAll(/<div class="tool-group"[^>]*aria-label="([^"]+)"[^>]*>/g)].map((m) => m[1]);
  assert.equal(groups[groups.length - 1], 'Fullscreen', 'fullscreen is the outer edge');
});

test('atomic summary strip condenses the coordination panel', () => {
  for (const fn of ['function archAtomicStripHtml(', 'function archAtomicStripInner(', 'function atomicCurrentTask(', 'function atomicSyncStrip(', 'data-atomic-expand', 'strip-task-link', 'strip-counts', 'orchestrator-strip']) {
    assert.ok(app.includes(fn), `app wires the strip via ${fn}`);
  }
  assert.ok(app.includes('!EXEC_TERMINAL.has(task.state)'), 'current task skips terminal runs');
  assert.ok(app.includes('atomicExpanded = !ARCH_UI.atomicExpanded'), 'one expand control reveals the full panel');
  assert.ok(app.includes('execRunLine()'), 'strip counts preserve the live scope row');
});

test('atomic camera centers orbital nodes and fits the fleet on entry', () => {
  for (const fn of ['function fitAtomicView(', 'function archSyncFocus(', 'function archAtomicSelectedElement(', 'elementFor(', 'fitAtomicView(false)']) {
    assert.ok(app.includes(fn), `app wires ${fn}`);
  }
  assert.ok(app.includes('data-arch-fit'), 'fit handler exists');
  assert.ok(app.includes("label.textContent = atomic ? 'Fit fleet' : 'Fit all'"), 'fit reads as Fit fleet in atomic mode');
  assert.ok(app.includes("btn.setAttribute('aria-disabled'"), 'focus exposes its enabled state');
});
