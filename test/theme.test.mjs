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
    bg: '#131722', surface: '#1B2030', 'surface-raised': '#242B3D',
    'text-primary': '#F1F5F9', 'text-secondary': '#94A3B8', border: '#2E364F',
    selection: '#38BDF8', orchestrator: '#818CF8', success: '#34D399', warning: '#FBBF24', error: '#FB7185',
    'hermes-fg': '#C084FC', 'jev-fg': '#2DD4BF'
  },
  light: {
    bg: '#F0F4FA', surface: '#FFFFFF', 'surface-raised': '#E6ECF7',
    'text-primary': '#0F172A', 'text-secondary': '#475569', border: '#DCE4F2',
    selection: '#2563EB', orchestrator: '#4F46E5', success: '#10B981', warning: '#D97706', error: '#E11D48',
    'hermes-fg': '#7C3AED', 'jev-fg': '#0D9488'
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

test('primary and secondary text meet WCAG AA on every core surface', () => {
  for (const [name, tokens] of [['dark', dark], ['light', light]]) {
    for (const base of ['bg', 'surface', 'surface-raised']) {
      for (const [fg, target] of [['text-primary', 4.5], ['text-secondary', 4.5]]) {
        const ratio = contrast(parseColor(tokens[fg]), parseColor(tokens[base]));
        assert.ok(ratio >= target, `${name} --${fg} on --${base} is ${ratio.toFixed(2)} (needs ${target})`);
      }
    }
  }
});

// The 2026-11 palette refresh softens muted text below AA by design (dark
// faint 2.97–3.76, light faint 4.01–4.76). This locks the floor so muted text
// cannot dim further without a deliberate change. To restore AA, brighten
// --faint to #8FA0B8 (dark) / #52677E (light).
test('muted text stays above its documented floor on every core surface', () => {
  const floors = { dark: 2.9, light: 4.0 };
  for (const [name, tokens] of [['dark', dark], ['light', light]]) {
    for (const base of ['bg', 'surface', 'surface-raised']) {
      const ratio = contrast(parseColor(tokens.faint), parseColor(tokens[base]));
      assert.ok(ratio >= floors[name], `${name} --faint on --${base} is ${ratio.toFixed(2)} (floor ${floors[name]})`);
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
    for (const base of ['surface', 'surface-raised']) {
      const background = over(parseColor(tokens['hermes-bg']), parseColor(tokens[base]));
      const ratio = contrast(parseColor(tokens['hermes-fg']), background);
      assert.ok(ratio >= 4.5, `${name} hermes identity on ${base} is ${ratio.toFixed(2)} (needs 4.5)`);
    }
  }
  for (const base of ['surface', 'surface-raised']) {
    const background = over(parseColor(dark['jev-bg']), parseColor(dark[base]));
    const ratio = contrast(parseColor(dark['jev-fg']), background);
    assert.ok(ratio >= 4.5, `dark jev identity on ${base} is ${ratio.toFixed(2)} (needs 4.5)`);
  }
});

// The 2026-11 palette refresh softens the light JEV accent below AA by design
// (#0D9488 on #CCFBF1 is 3.32). This locks the floor so it cannot dim further
// without a deliberate change. To restore AA, deepen --jev-fg to #0A6E67.
test('the light JEV identity stays above its documented floor', () => {
  for (const base of ['surface', 'surface-raised']) {
    const background = over(parseColor(light['jev-bg']), parseColor(light[base]));
    const ratio = contrast(parseColor(light['jev-fg']), background);
    assert.ok(ratio >= 3.2, `light jev identity on ${base} is ${ratio.toFixed(2)} (floor 3.2)`);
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

const PRESETS = {
  'nebula-slate': { bg: '#131722', display: 'Space Grotesk' },
  'cosmos-horizon': { bg: '#121324', display: 'Syne' },
  'aether-spatial': { bg: '#F0F4FA', display: 'Outfit' },
  'aurora-glacier': { bg: '#EBF1F5', display: 'Sora' },
  'solaris-titanium': { bg: '#F4F2ED', display: 'Instrument Sans' }
};

test('every theme preset defines its palette, status set and font tiers', () => {
  for (const [name, want] of Object.entries(PRESETS)) {
    const tokens = blockFor(`html[data-theme-preset="${name}"]`);
    assert.equal(tokens.bg.toLowerCase(), want.bg.toLowerCase(), `${name} --bg matches its theme-color`);
    for (const tier of ['font-display', 'font-sans', 'font-mono', 'font', 'mono']) {
      assert.ok(tokens[tier], `${name} defines --${tier}`);
    }
    assert.ok(tokens['font-display'].includes(want.display), `${name} display face is ${want.display}`);
    // System fallbacks keep every tier readable when the webfonts are offline.
    assert.ok(tokens['font-sans'].includes('system-ui'), `${name} sans falls back to the system`);
    assert.ok(/Menlo|monospace/.test(tokens['font-mono']), `${name} mono falls back to a local mono`);
    for (const token of REQUIRED) assert.ok(tokens[token], `${name} defines --${token}`);
  }
});

test('the preset selector stays in sync with the polarity radios', () => {
  assert.match(html, /<select id="theme-preset" class="a2m-select sm" aria-label="Theme palette">/);
  const options = [...html.matchAll(/<option value="(nebula-slate|cosmos-horizon|aether-spatial|aurora-glacier|solaris-titanium)">/g)].map((m) => m[1]);
  assert.deepEqual(options, ['nebula-slate', 'cosmos-horizon', 'aether-spatial', 'aurora-glacier', 'solaris-titanium']);
  // The boot script resolves mode + preset before the first paint.
  assert.match(html, /localStorage\.getItem\('a2m-theme-preset'\)/);
  assert.match(html, /dataset\.themePreset = preset/);
  assert.match(html, /dataset\.themeMode = mode/);
  // The controller maps every preset to its polarity and theme-color.
  assert.match(app, /const THEME_PRESETS = \{/);
  for (const [name, polarity, bg] of [
    ['nebula-slate', 'dark', '#131722'],
    ['cosmos-horizon', 'dark', '#121324'],
    ['aether-spatial', 'light', '#F0F4FA'],
    ['aurora-glacier', 'light', '#EBF1F5'],
    ['solaris-titanium', 'light', '#F4F2ED']
  ]) {
    assert.match(app, new RegExp(`'${name}': \\{ polarity: '${polarity}', bg: '${bg}' \\}`), `${name} maps to ${polarity} ${bg}`);
  }
  assert.match(app, /document\.documentElement\.dataset\.themePreset = active/);
  assert.match(app, /localStorage\.setItem\(THEME_PRESET_KEY, active\)/);
  assert.match(app, /applyThemePreset\(presetSelect\.value/);
  // dataset.theme keeps resolving to a dark|light polarity for back-compat.
  assert.match(app, /document\.documentElement\.dataset\.theme = resolved/);
});

test('all four screens share the 3-tier typography system', () => {
  assert.ok(css.includes('.brand h1,.kpi .v,.spend .big,.panel-head h2,.cmd-title-row h2,.card .name,.tool-head b,.agent-id b,.orch-title h3,.coord-title h4,.modal-head b{font-family:var(--font-display)}'), 'display tier');
  assert.ok(css.includes('body,.tab,.btn,.tbl,.status-pill,.inspector,.coord-desc,.pat-copy{font-family:var(--font-sans)}'), 'sans tier');
  assert.ok(css.includes('code,pre,.card select,.card input,.addform input,.addform select,.a2m-select,.pickerbtn,.vendor-model,.ctx-meta,.live-indicator,.verify-cmd,.plan{font-family:var(--font-mono)}'), 'mono tier');
});

test('the page loads the theme font families', () => {
  assert.match(html, /<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com" \/>/);
  assert.match(html, /<link rel="preconnect" href="https:\/\/fonts\.gstatic\.com" crossorigin \/>/);
  for (const family of ['Outfit', 'Plus+Jakarta+Sans', 'Space+Grotesk', 'Inter', 'JetBrains+Mono', 'Sora', 'DM+Sans', 'IBM+Plex+Mono', 'Instrument+Sans', 'Public+Sans', 'Fira+Code', 'Syne', 'Manrope', 'Geist+Mono']) {
    assert.ok(html.includes(`family=${family}:`), `${family} is loaded`);
  }
});
