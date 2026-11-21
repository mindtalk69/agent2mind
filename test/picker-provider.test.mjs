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

test('the Fleet model picker offers provider binding for adapters that accept the agent', () => {
  assert.match(app, /id="pk-bind-provider"/);
  assert.match(app, /S\.providers\.providers/);
  assert.match(app, /\(p\.adapters \|\| \[\]\)\.includes\(a\.id\)/);
  assert.match(app, /no key in the vault/);
  assert.match(app, /bindProvider: "all"/);
  assert.match(app, /S\.strategy\.agents\.find/);
});

test('choosing a model under a bound provider calls the existing bind API', () => {
  const choose = section('const choose = e.target.closest("[data-choose]");', 'if (e.target.id === "pk-custom-ok")');
  assert.match(choose, /if \(provider !== "native"\)/);
  assert.match(choose, /providerPost\("\/api\/providers", \{ action: "bind", agent: id, provider, model \}\)/);
  assert.match(choose, /await load\(true\)/);
  // native still writes the model through the strategy save path
  assert.match(choose, /st\.model = value; save\(\)/);
});

test('the provider row uses the picker palette in both themes', () => {
  assert.match(css, /\.pk-bind\{/);
  assert.match(css, /\.pk-bind select\{/);
  assert.match(css, /:is\(html\[data-theme="light"\],html\[data-theme-preset\]:not\(\[data-theme-preset="default"\]\)\) \.pk-bind select/);
});
