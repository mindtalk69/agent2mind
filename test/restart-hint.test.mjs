import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const build = app.slice(app.indexOf('async function loadBuild'), app.indexOf('async function providerPost'));

test('restart-needed notice opens the Service dialog, never restarts directly, and not inside Orca', () => {
  assert.match(build, /b\.restartNeeded && !document\.body\.classList\.contains\('a2m-orca'\)/);
  assert.match(build, /dataset\.restartHint = '1'/);
  assert.match(app, /closest\('\[data-restart-hint\]'\)\) \{ e\.preventDefault\(\); return openServiceModal\(\); \}/);
  assert.doesNotMatch(build, /service\/restart/, 'the notice itself never POSTs a restart');
});
