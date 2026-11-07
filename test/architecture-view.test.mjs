import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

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
  assert.match(app.slice(reset, reset + 800), /viewport\.scrollTop = 0/);
  const zoom = app.indexOf('function zoomArch(');
  assert.notEqual(zoom, -1, 'zoomArch exists');
  assert.match(app.slice(zoom, zoom + 1200), /viewport\.scrollLeft/);
});

test('the inspector toggle hides the side panel and widens the map', () => {
  assert.match(html, /data-arch-inspector-toggle/);
  assert.match(html, /aria-controls="arch-inspector"/);
  assert.match(html, /aria-expanded="true"/);
  assert.match(css, /\.arch-root\[data-inspector="collapsed"\] \.cmd-grid\{grid-template-columns:minmax\(0,1fr\);grid-template-areas:"map" "activity"\}/);
  assert.match(css, /\.arch-root\[data-inspector="collapsed"\] \.inspector/);
  assert.match(app, /function archToggleInspector\(\)/);
  assert.match(app, /function archSyncInspector\(\)/);
  assert.match(app, /\[data-arch-inspector-toggle\]/);
  assert.match(app, /localStorage\.setItem\('a2m-inspector'/);
  assert.match(app, /localStorage\.getItem\('a2m-inspector'\)/);
});

test('the panel toggle is reachable from the keyboard', () => {
  assert.match(app, /e\.key === 'i' \|\| e\.key === 'I'/);
  assert.match(html, /I to toggle the side panel/);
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
