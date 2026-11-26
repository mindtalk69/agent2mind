import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../public/agent-character.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const compactCss = fs.readFileSync(path.join(ROOT, 'public', 'compact-panel.css'), 'utf8');

const { badgeFor } = globalThis.AGENT_CHARACTER || {};

test('character view no longer hides agent-model with display:none!important at inspection zoom', () => {
  // style.css previously had: .agent-panel[data-view="character"] .agent-model{display:none!important}
  const hidingRule = css.match(/\.agent-panel\[data-view="character"\] \.agent-logo-wrap[\s\S]*?\{display:none!important\}/);
  assert.ok(hidingRule, 'hiding rule exists for secondary elements');
  assert.doesNotMatch(hidingRule[0], /\.agent-model/, 'agent-model is removed from character-view hiding rule');
});

test('character view styles agent-model as a compact ellipsize-safe chip', () => {
  const match = css.match(/\.agent-panel\[data-view="character"\] \.agent-model\s*\{([^}]+)\}/);
  assert.ok(match, '.agent-panel[data-view="character"] .agent-model rule exists');
  const body = match[1];

  // Chip presentation
  assert.match(body, /border-radius:\s*999px/, 'chip has rounded capsule border-radius');
  assert.match(body, /max-width:\s*\d+%/, 'capped max-width prevents breaking panel layout');
  assert.match(body, /white-space:\s*nowrap/, 'keeps on single line');
  assert.match(body, /overflow:\s*hidden/, 'clips overflow');
  assert.match(body, /text-overflow:\s*ellipsis/, 'ellipsizes long model ids');

  // Theme tokens only
  assert.match(body, /var\(--mono\)/, 'uses mono theme font');
  assert.match(body, /var\(--dim\)/, 'uses dim theme color');
  assert.match(body, /var\(--surface/, 'uses surface token for chip background');
  assert.match(body, /var\(--line-soft\)/, 'uses line-soft token for chip border');
});

test('light theme provides harmonious styling for character view model chip', () => {
  const match = css.match(/html\[data-theme="light"\] \.agent-panel\[data-view="character"\] \.agent-model\s*\{([^}]+)\}/);
  assert.ok(match, 'light theme character view model chip rule exists');
  const body = match[1];
  assert.match(body, /var\(--surface/, 'light theme uses surface token');
  assert.match(body, /var\(--line-soft\)/, 'light theme uses line-soft token');
});

test('overview zoom hiding rule remains intact for character view model chip', () => {
  // Map density at overview zoom is intentional: both card and character views hide the model row
  assert.match(
    css,
    /\.map-world\[data-zoom-tier="overview"\] \.agent-panel\[data-view="character"\] \.agent-model/,
    'overview zoom tier explicitly hides character view agent-model'
  );
  assert.match(
    css,
    /\.map-world\[data-zoom-tier="overview"\] \.agent-model\{display:none\}/,
    'overview zoom tier hides flat card view agent-model'
  );
});

test('flat card view line behavior is kept intact', () => {
  assert.match(css, /\.agent-model\{font:10px var\(--mono\);color:var\(--dim\);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:0\}/);
  assert.match(css, /\.agent-model b\{font:600 7\.8px var\(--font\);letter-spacing:\.1em;text-transform:uppercase;color:var\(--faint\);margin-right:4px\}/);
});

test('Orca compact surface maintains model visibility in character view', () => {
  assert.match(compactCss, /body\.a2m-orca \.agent-panel\[data-view="character"\] \.agent-model/);
});

test('archAgentCard renders model chip with title attribute and unconfigured fallback', () => {
  const start = app.indexOf('function archAgentCard(');
  assert.notEqual(start, -1);
  const fnBody = app.slice(start, app.indexOf('\nfunction ', start + 1));

  // Must render .agent-model with title for full value hover
  assert.match(
    fnBody,
    /<div class="agent-model"[^>]*title="\$\{model\}"[^>]*><b>model<\/b>\$\{model\}<\/div>/,
    'agent-model rendered with title attribute'
  );

  // Updates dynamically via archApplyCharacter with title
  assert.match(app, /modelEl\.title = badge\.text/);
});

test('empty/unconfigured model uses existing "Model not configured" convention', () => {
  assert.equal(typeof badgeFor, 'function', 'badgeFor is available from AGENT_CHARACTER');

  // Empty / null model produces standard copy
  const unconfigured = badgeFor({ provider: null, model: '' });
  assert.equal(unconfigured.text, 'Model not configured');
  assert.equal(unconfigured.neutral, true);

  // Configured model preserves text
  const configured = badgeFor({ provider: 'anthropic', model: 'claude-3-5-sonnet-20241022' });
  assert.equal(configured.text, 'claude-3-5-sonnet-20241022');
});
