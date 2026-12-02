import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

function renderPlanBody() {
  const start = app.indexOf('function renderPlan(');
  assert.notEqual(start, -1, 'renderPlan exists');
  const end = app.indexOf('\nfunction ', start + 1);
  return app.slice(start, end === -1 ? undefined : end);
}

test('renderPlan references plan.warnings', () => {
  const body = renderPlanBody();
  assert.match(body, /plan\.warnings/, 'renderPlan reads plan.warnings');
});

test('renderPlan escapes each warning with esc(', () => {
  const body = renderPlanBody();
  assert.match(body, /warnings\.map\(/, 'renderPlan maps over warnings');
  assert.match(body, /esc\(/, 'renderPlan escapes with esc(');
  assert.match(body, /warnings\.map\([\s\S]*?esc\(/, 'each warning is passed through esc(');
});

test('renderPlan shows warnings heading and revised empty text', () => {
  const body = renderPlanBody();
  assert.match(body, /Warnings/, 'warnings heading is rendered');
  assert.match(body, /No file changes\. Review the warnings above\./, 'empty-with-warnings text does not claim everything matches');
});

test('style.css defines .plan-warn with a light-theme rule', () => {
  assert.match(css, /\.plan-warn\s*\{/, '.plan-warn rule exists');
  assert.match(css, /\.plan-warn/, '.plan-warn is styled');
  const light = css.match(/:is\(html\[data-theme="light"\][\s\S]*?\.plan-warn\s*\{([^}]+)\}/);
  assert.ok(light, 'light-theme .plan-warn rule exists');
  assert.match(light[1], /var\(--status-waiting-(border|bg|fg)\)/, 'light-theme rule reuses waiting tokens');
});
