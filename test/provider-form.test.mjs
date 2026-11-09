import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

// The provider form has an <input name="id">, so `form.id` is that input, not
// the string "provider-form". A guard written as `e.target.id !== 'provider-form'`
// therefore always returned before preventDefault(), the browser did a native
// GET submit, the page reloaded, nothing was registered — and the API key
// landed in the URL and the browser history.
test('provider form submit guard is not shadowed by the "id" field', () => {
  assert.match(app, /<form id="provider-form"[^>]*>/);
  assert.match(app, /<input name="id"/, 'the form still has a field named id (the reason for this test)');
  assert.doesNotMatch(app, /e\.target\.id\s*!==?\s*'provider-form'/);
  assert.match(app, /getAttribute\('id'\)\s*!==\s*'provider-form'/);
});

test('a native fallback submit can never put the key in the URL', () => {
  const tag = app.match(/<form id="provider-form"[^>]*>/)[0];
  assert.match(tag, /method="post"/, 'GET would serialise the password field into the query string');
});

test('the provider id pattern is valid under the HTML v-flag', () => {
  // Browsers compile `pattern` with the `v` flag, where a bare `-` at the end
  // of a class is a syntax error and the whole pattern is silently ignored.
  const raw = app.match(/<input name="id"[^>]*pattern="([^"]+)"/)[1];
  const pattern = raw.replace(/\\\\/g, '\\'); // undo template-literal escaping
  assert.doesNotThrow(() => new RegExp(`^(?:${pattern})$`, 'v'));
  const re = new RegExp(`^(?:${pattern})$`, 'v');
  assert.ok(re.test('azure-foundry-1'));
  assert.ok(!re.test('Azure Foundry'));
});
