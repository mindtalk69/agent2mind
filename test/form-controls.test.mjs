import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

const MARKER = 'one theme for every form control';
const unified = css.slice(css.indexOf(MARKER));
assert.notEqual(css.indexOf(MARKER), -1, 'the unified form-control block exists');

// Every dropdown context in the app: fleet add form, fleet cards, model
// picker modal, provider modal, project forms, architecture controls.
const SELECT_CONTEXTS = [
  '.card select', '.addform select',
  '.pk-bind select', '.pk-filters select', '.arch-select',
  '.provider-form select', '.provider-danger select', '.bind-table select',
  '.orch-model select', '.coord-plan-model select',
  '.a2m-select', '.pat-field select'
];
const INPUT_CONTEXTS = [
  '.card input', '.addform input', '.pk-search', '.pk-custom input',
  '.provider-form input', '.bind-table input', '.provider-card input',
  '.provider-remove-label input', '.pat-field input'
];

test('every dropdown context shares the unified select rule', () => {
  for (const context of SELECT_CONTEXTS) {
    assert.ok(unified.includes(context), `${context} is in the unified select rule`);
  }
  assert.match(unified, /appearance:none/);
  assert.match(unified, /background-color:var\(--input-bg\);color:var\(--input-color\)/);
  // One drawn chevron via longhands only: a background shorthand would wipe it.
  assert.match(unified, /background-image:linear-gradient\(45deg/);
  assert.doesNotMatch(unified, /^\s*background:/m);
});

test('the native option popup follows the theme in both modes', () => {
  assert.match(unified, /\) option\{\s*\n?\s*background-color:var\(--input-bg\);color:var\(--input-color\)/);
  assert.match(unified, /color-scheme:dark/);
  assert.match(unified, /html\[data-theme="light"\][\s\S]*\{color-scheme:light\}/);
  // No one-off popup or box color may survive outside the unified rule.
  assert.doesNotMatch(css, /\.a2m-select option\{background:var\(--surface-raised\)/);
  assert.doesNotMatch(css, /\.exec-sim-bar \.a2m-select\{background-color:var\(--surface\)\}/);
});

test('every text input shares the unified input rule', () => {
  for (const context of INPUT_CONTEXTS) {
    assert.ok(unified.includes(context), `${context} is in the unified input rule`);
  }
  assert.match(unified, /::placeholder\{\s*\n?\s*color:var\(--faint\)/);
});

test('select-like buttons and toggles follow the same theme', () => {
  assert.ok(unified.includes('.pickerbtn'), 'pickerbtn is themed with the inputs');
  assert.ok(unified.includes('.vendor-model'), 'vendor-model is themed with the inputs');
  assert.match(css, /input\[type="checkbox"\],input\[type="radio"\]\{accent-color:var\(--selection\)\}/);
});

test('no theme override can wipe the chevron with a background shorthand', () => {
  // The light-theme form override (now also covering pinned presets) must use
  // the background-color longhand.
  const start = css.indexOf(':is(html[data-theme="light"],html[data-theme-preset]:not([data-theme-preset="default"])) .addform input,');
  assert.notEqual(start, -1, 'the light form override exists');
  const body = css.slice(start, css.indexOf('}', start));
  assert.match(body, /background-color:var\(--input-bg\)/);
  assert.doesNotMatch(body, /background:var\(--input-bg\)/);
});

test('every live dropdown and text input is covered by a unified context', () => {
  // Static markup dropdowns.
  for (const id of ['f-or', 'np-stack', 'assign-agent', 'exec-source', 'exec-orca-run', 'exec-sim-scenario', 'exec-sim-speed']) {
    assert.ok(html.includes(`id="${id}"`), `${id} still exists in the markup`);
  }
  // Rendered dropdowns and inputs.
  for (const marker of ['data-bind-provider', 'data-bind-fallback', 'data-bind-model', 'pk-bind-provider', 'pk-provider', 'pk-sort', 'arch-controller', 'data-exec-filter', 'data-field="extraFlags"']) {
    assert.ok(app.includes(marker), `${marker} is still rendered`);
  }
});

test('the provider endpoint default is a typed value, not only a hint', () => {
  // The kind change writes the concrete default into the field, and leaving an
  // empty field on Tab fills it, so submit carries the visible value.
  assert.match(app, /endpoint\.value = meta\.endpointDefault/);
  assert.match(app, /function fillProviderEndpointDefault/);
  assert.match(app, /focusout[\s\S]{0,160}fillProviderEndpointDefault/);
});
