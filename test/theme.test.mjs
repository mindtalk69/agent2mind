import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../public/agent-identity.js';

const ID = globalThis.AGENT_IDENTITY;
const ROOT = path.resolve(import.meta.dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

function blockFor(selector) {
  const start = css.indexOf(selector);
  assert.notEqual(start, -1, `theme selector ${selector} exists`);
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        const body = css.slice(open + 1, i);
        const tokens = {};
        for (const match of body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) tokens[match[1]] = match[2].trim();
        return tokens;
      }
    }
  }
  throw new Error('unclosed theme block ' + selector);
}

const dark = blockFor(':root,html[data-theme="dark"]');
const light = blockFor('html[data-theme="light"]');

const REQUIRED = [
  'bg', 'surface', 'surface-raised', 'text-primary', 'text-secondary', 'border',
  'selection', 'orchestrator', 'success', 'warning', 'error',
  'status-idle-fg', 'status-idle-bg', 'status-idle-border',
  'status-running-fg', 'status-running-bg', 'status-running-border',
  'status-queued-fg', 'status-queued-bg', 'status-queued-border',
  'status-waiting-fg', 'status-waiting-bg', 'status-waiting-border',
  'status-completed-fg', 'status-completed-bg', 'status-completed-border',
  'status-failed-fg', 'status-failed-bg', 'status-failed-border',
  'status-selection-fg', 'status-selection-bg', 'status-selection-border',
  'status-orchestrator-fg', 'status-orchestrator-bg', 'status-orchestrator-border',
  'hermes-fg', 'hermes-bg', 'hermes-border', 'jev-fg', 'jev-bg', 'jev-border',
  'scroll-track', 'scroll-thumb', 'scroll-thumb-hover'
];
for (const [name, tokens] of [['dark', dark], ['light', light]]) {
  for (const token of REQUIRED) assert.ok(tokens[token], `${name} defines --${token}`);
}

function parseColor(value) {
  const s = String(value || '').trim();
  let m = s.match(/^#([0-9a-f]{6})$/i);
  if (m) { const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255, 1]; }
  m = s.match(/^#([0-9a-f]{3})$/i);
  if (m) return [parseInt(m[1][0] + m[1][0], 16), parseInt(m[1][1] + m[1][1], 16), parseInt(m[1][2] + m[1][2], 16), 1];
  m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+))?\s*\)$/i);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] == null ? 1 : Number(m[4])];
  throw new Error('unsupported token color ' + s);
}
function over(fg, bg) {
  if (fg[3] >= 1) return fg;
  return [
    fg[0] * fg[3] + bg[0] * (1 - fg[3]),
    fg[1] * fg[3] + bg[1] * (1 - fg[3]),
    fg[2] * fg[3] + bg[2] * (1 - fg[3]),
    1
  ];
}
function luminance(rgb) {
  const c = rgb.slice(0, 3).map((v) => {
    const n = v / 255;
    return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function pair(tokens, fg, bg, base = 'surface') {
  const backdrop = over(parseColor(tokens[bg]), parseColor(tokens[base]));
  return contrast(parseColor(tokens[fg]), backdrop);
}
function gradientColors(value) {
  return [...String(value).matchAll(/#[0-9a-fA-F]{6}|rgba?\([^)]+\)/g)].map((m) => m[0]);
}

const expected = {
  dark: {
    bg: '#080D19', surface: '#111B2D', 'surface-raised': '#172640',
    'text-primary': '#E8F0FF', 'text-secondary': '#94A6C2', border: '#2B3D58',
    selection: '#45D9FF', orchestrator: '#79AFFF', success: '#42D6A4', warning: '#F5BE62', error: '#FF7185',
    'hermes-fg': '#B69AFF', 'jev-fg': '#48DDC5'
  },
  light: {
    bg: '#F4F7FC', surface: '#FFFFFF', 'surface-raised': '#EAF0F8',
    'text-primary': '#14213A', 'text-secondary': '#52627A', border: '#CAD5E5',
    selection: '#007A99', orchestrator: '#345FC5', success: '#147D59', warning: '#926000', error: '#C5354E',
    'hermes-fg': '#7040BE', 'jev-fg': '#087F72'
  }
};
for (const [name, tokens] of [['dark', dark], ['light', light]]) {
  for (const [key, value] of Object.entries(expected[name])) {
    assert.equal(tokens[key].toLowerCase(), value.toLowerCase(), `${name} --${key} matches the specified palette`);
  }
}

test('both themes define the same semantic status token set', () => {
  for (const token of REQUIRED) assert.ok(dark[token] && light[token], `--${token} exists in both themes`);
});

test('primary, secondary and muted text meet WCAG AA on every core surface', () => {
  for (const [name, tokens] of [['dark', dark], ['light', light]]) {
    for (const base of ['bg', 'surface', 'surface-raised']) {
      for (const [fg, target] of [['text-primary', 4.5], ['text-secondary', 4.5], ['faint', 4.5]]) {
        const ratio = contrast(parseColor(tokens[fg]), parseColor(tokens[base]));
        assert.ok(ratio >= target, `${name} --${fg} on --${base} is ${ratio.toFixed(2)} (needs ${target})`);
      }
    }
  }
});

test('each status foreground is readable on its own subtle badge background', () => {
  for (const [name, tokens] of [['dark', dark], ['light', light]]) {
    for (const state of ['idle', 'running', 'queued', 'waiting', 'completed', 'failed', 'selection', 'orchestrator']) {
      for (const base of ['surface', 'surface-raised']) {
        const ratio = pair(tokens, `status-${state}-fg`, `status-${state}-bg`, base);
        assert.ok(ratio >= 4.5, `${name} ${state} badge on ${base} is ${ratio.toFixed(2)} (needs 4.5)`);
      }
    }
  }
});

test('Hermes and JEV identity colors stay readable without borrowing status colors', () => {
  for (const [name, tokens] of [['dark', dark], ['light', light]]) {
    for (const identity of ['hermes', 'jev']) {
      for (const base of ['surface', 'surface-raised']) {
        const background = over(parseColor(tokens[`${identity}-bg`]), parseColor(tokens[base]));
        const ratio = contrast(parseColor(tokens[`${identity}-fg`]), background);
        assert.ok(ratio >= 4.5, `${name} ${identity} identity on ${base} is ${ratio.toFixed(2)} (needs 4.5)`);
      }
    }
  }
});

test('the inspector scroll rail is themed and visible in both palettes', () => {
  for (const [name, tokens] of [['dark', dark], ['light', light]]) {
    const track = over(parseColor(tokens['scroll-track']), parseColor(tokens.surface));
    const thumb = over(parseColor(tokens['scroll-thumb']), track);
    const ratio = contrast(thumb, track);
    assert.ok(ratio >= 2.4, `${name} scroll thumb on track is ${ratio.toFixed(2)} (needs 2.4)`);
  }
  assert.match(css, /\.inspector-body\{min-height:0;flex:1 1 auto;scrollbar-gutter:stable/);
  assert.match(css, /scrollbar-color:var\(--scroll-thumb\) var\(--scroll-track\)/);
});

test('focus rings, selection and active edges remain visible against both themes', () => {
  for (const [name, tokens] of [['dark', dark], ['light', light]]) {
    for (const base of ['surface', 'map-bg']) {
      const ratio = contrast(parseColor(tokens.selection), parseColor(tokens[base]));
      assert.ok(ratio >= 3, `${name} selection on ${base} is ${ratio.toFixed(2)} (needs 3)`);
      const edge = contrast(parseColor(tokens['edge-active']), parseColor(tokens[base]));
      assert.ok(edge >= 3, `${name} active edge on ${base} is ${edge.toFixed(2)} (needs 3)`);
    }
  }
});

test('primary button text clears AA against its composited background', () => {
  for (const [name, tokens] of [['dark', dark], ['light', light]]) {
    const surface = parseColor(tokens.surface);
    const colors = gradientColors(tokens['primary-bg']);
    assert.ok(colors.length, `${name} primary background has a parseable color`);
    for (const color of colors) {
      const background = over(parseColor(color), surface);
      const ratio = contrast(parseColor(tokens['primary-fg']), background);
      assert.ok(ratio >= 4.5, `${name} primary button text is ${ratio.toFixed(2)} (needs 4.5)`);
    }
  }
});

test('worker accents come from the shared registry, not per-agent CSS', () => {
  // No agent-specific rules may live in the stylesheet: new agents must need
  // neither CSS edits nor rendering changes.
  assert.doesNotMatch(css, /\.agent-panel\[data-arch-agent="/);
  // The four reusable tokens exist once; the registry writes the accent inline.
  assert.match(css, /\.agent-panel,\.coord-panel\{\s*\n?\s*--identity-accent:/);
  for (const token of ['--identity-tint', '--identity-border', '--identity-glow']) {
    assert.ok(css.includes(token), `${token} is defined`);
  }
  // Coordinators reuse the same accent token from their own identity.
  assert.match(css, /\.coord-panel\.hermes\{--identity-accent:var\(--hermes-fg\)\}/);
  assert.match(css, /\.coord-panel\.jev\{--identity-accent:var\(--jev-fg\)\}/);
  // Marker shapes supplement reused colors past palette exhaustion.
  for (const marker of ['ring', 'square', 'diamond']) {
    assert.match(css, new RegExp(`\\.agent-panel\\[data-identity-marker="${marker}"\\]`), `${marker} marker`);
  }
  // The registry is wired: script tag, ensure pass on render, repaint on theme.
  assert.match(html, /<script src="\/agent-identity\.js" defer><\/script>/);
  assert.match(app, /function identityEnsureFor\(model\)/);
  assert.match(app, /AID\.applyToDocument\(\)/);
});

test('registry palette accents stay distinguishable as non-text graphics', () => {
  for (const entry of ID.PALETTE) {
    for (const [name, tokens, key] of [['dark', dark, 'dark'], ['light', light, 'light']]) {
      for (const base of ['surface', 'surface-raised']) {
        const ratio = contrast(parseColor(entry[key]), parseColor(tokens[base]));
        assert.ok(ratio >= 3, `${name} ${entry.id} accent on ${base} is ${ratio.toFixed(2)} (needs 3)`);
      }
    }
  }
});

test('Hermes and JEV read as violet and teal while the Orchestrator stays blue', () => {
  assert.match(css, /\.collab-packet\.from-hermes\{fill:var\(--hermes-fg\)/);
  assert.match(css, /\.collab-packet\.from-jev\{fill:var\(--jev-fg\)/);
  assert.match(css, /\.a2m-packet\.tint \.a2m-head\{fill:var\(--packet-color\)\}/);
  // The container keeps a quiet frame; the two internal panels carry emphasis.
  assert.doesNotMatch(css, /\.orchestrator-panel\{[^}]*0 0 60px/);
});

test('the icon theme control offers Dark, Light and System and persists the mode', () => {
  assert.match(html, /role="radiogroup" aria-label="Theme"/);
  const options = [...html.matchAll(/name="theme-mode" value="(dark|light|system)"/g)].map((m) => m[1]);
  assert.deepEqual(options, ['dark', 'light', 'system']);
  assert.equal((html.match(/class="theme-option-icon"/g) || []).length, 3);
  assert.match(html, /<span class="sr-only">Dark theme<\/span>/);
  assert.match(html, /<span class="sr-only">Light theme<\/span>/);
  assert.match(html, /<span class="sr-only">System theme<\/span>/);
  assert.match(html, /localStorage\.getItem\('a2m-theme'\)/);
  assert.match(app, /function syncThemeOptions/);
  assert.match(app, /input\.value === mode/);
  assert.match(app, /localStorage\.setItem\(THEME_KEY, selected\)/);
  assert.match(app, /prefers-color-scheme: light/);
  assert.match(app, /themeMode\(\) === 'system'/);
});
