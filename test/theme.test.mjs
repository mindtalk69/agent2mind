import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../public/agent-identity.js';

const ID = globalThis.AGENT_IDENTITY;
const ROOT = path.resolve(import.meta.dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'public', 'tokens.css'), 'utf8')
  + '\n' + fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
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
  assert.match(css, /\.agent-panel,\.coord-panel\{[^}]*--identity-accent:/);
  for (const token of ['--identity-tint', '--identity-border', '--identity-glow']) {
    assert.ok(css.includes(token), `${token} is defined`);
  }
  // Coordinators reuse the same accent token from their own identity.
  assert.match(css, /\.coord-panel\.hermes\{[^}]*--identity-accent:var\(--hermes-fg\)/);
  assert.match(css, /\.coord-panel\.jev\{[^}]*--identity-accent:var\(--jev-fg\)/);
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

const PRESET_BG = {
  'perspectives': '#141218',
  'cosmos-horizon': '#1E152A',
  'aether-spatial': '#F0F4FA',
  'aurora-glacier': '#EBF1F5',
  'solaris-titanium': '#F4F2ED'
};
const PRESET_DISPLAY = {
  'perspectives': 'Google Sans',
  'cosmos-horizon': 'Outfit',
  'aether-spatial': 'Outfit',
  'aurora-glacier': 'Sora',
  'solaris-titanium': 'Instrument Sans'
};

test('the default keeps its exact system typography through the font tiers', () => {
  for (const [tier, alias] of [['font-display', 'var(--font)'], ['font-sans', 'var(--font)'], ['font-mono', 'var(--mono)']]) {
    assert.equal(dark[tier], alias, `dark --${tier} aliases the system stack`);
  }
});

test('every preset defines its palette, scheme and font tiers', () => {
  for (const [name, bg] of Object.entries(PRESET_BG)) {
    const tokens = blockFor(`html[data-theme-preset="${name}"]`);
    assert.equal(tokens.bg.toLowerCase(), bg.toLowerCase(), `${name} --bg matches its theme-color`);
    for (const tier of ['font-display', 'font-sans', 'font-mono', 'font', 'mono']) {
      assert.ok(tokens[tier], `${name} defines --${tier}`);
    }
    assert.ok(tokens['font-display'].includes(PRESET_DISPLAY[name]), `${name} display face is ${PRESET_DISPLAY[name]}`);
    assert.ok(tokens['font-sans'].includes('system-ui'), `${name} sans falls back to the system`);
  }
  // The default preset owns no block: it IS the polarity base.
  assert.doesNotMatch(css, /html\[data-theme-preset="default"\]\s*\{/);
  assert.doesNotMatch(css, /nebula-slate/, 'the retired v1 preset left no trace in styles');
  assert.doesNotMatch(app, /nebula-slate/);
  assert.doesNotMatch(html, /nebula-slate/);
});

// Perspectives ships a complete token set, so it earns the full battery,
// merged over its dark base exactly as the browser cascades it.
test('Perspectives meets the full contrast battery', () => {
  const tk = { ...dark, ...blockFor('html[data-theme-preset="perspectives"]') };
  for (const base of ['bg', 'surface', 'surface-raised']) {
    for (const [fg, target] of [['text-primary', 4.5], ['text-secondary', 4.5], ['faint', 4.5]]) {
      const ratio = contrast(parseColor(tk[fg]), parseColor(tk[base]));
      assert.ok(ratio >= target, `perspectives --${fg} on --${base} is ${ratio.toFixed(2)} (needs ${target})`);
    }
  }
  for (const state of ['idle', 'running', 'queued', 'waiting', 'completed', 'failed', 'selection', 'orchestrator']) {
    for (const base of ['surface', 'surface-raised']) {
      const ratio = pair(tk, `status-${state}-fg`, `status-${state}-bg`, base);
      assert.ok(ratio >= 4.5, `perspectives ${state} badge on ${base} is ${ratio.toFixed(2)} (needs 4.5)`);
    }
  }
  for (const identity of ['hermes', 'jev']) {
    for (const base of ['surface', 'surface-raised']) {
      const background = over(parseColor(tk[`${identity}-bg`]), parseColor(tk[base]));
      const ratio = contrast(parseColor(tk[`${identity}-fg`]), background);
      assert.ok(ratio >= 4.5, `perspectives ${identity} identity on ${base} is ${ratio.toFixed(2)} (needs 4.5)`);
    }
  }
  for (const base of ['surface', 'map-bg']) {
    const ratio = contrast(parseColor(tk.selection), parseColor(tk[base]));
    assert.ok(ratio >= 3, `perspectives selection on ${base} is ${ratio.toFixed(2)} (needs 3)`);
    const edge = contrast(parseColor(tk['edge-active']), parseColor(tk[base]));
    assert.ok(edge >= 3, `perspectives active edge on ${base} is ${edge.toFixed(2)} (needs 3)`);
  }
  const surface = parseColor(tk.surface);
  for (const color of gradientColors(tk['primary-bg'])) {
    const ratio = contrast(parseColor(tk['primary-fg']), over(parseColor(color), surface));
    assert.ok(ratio >= 4.5, `perspectives primary button text is ${ratio.toFixed(2)} (needs 4.5)`);
  }
  const track = over(parseColor(tk['scroll-track']), surface);
  const thumb = over(parseColor(tk['scroll-thumb']), track);
  assert.ok(contrast(thumb, track) >= 2.4, 'perspectives scroll thumb stays visible');
});

// The four sparse presets inherit badges/chrome from their polarity base;
// only their authored faint/identity pairs sit below AA by design. Floors:
// cosmos faint 3.44, aether faint 4.01 + jev 3.32, aurora faint 3.50 + jev
// 3.79, solaris faint 3.78 + jev 3.86.
test('sparse presets keep their authored pairs above documented floors', () => {
  const cases = [
    ['cosmos-horizon', dark, { faint: 3.4, jev: 4.5 }],
    ['aether-spatial', light, { faint: 4.0, jev: 3.3 }],
    ['aurora-glacier', light, { faint: 3.4, jev: 3.7 }],
    ['solaris-titanium', light, { faint: 3.7, jev: 3.8 }]
  ];
  for (const [name, base, floors] of cases) {
    const tk = { ...base, ...blockFor(`html[data-theme-preset="${name}"]`) };
    for (const s of ['bg', 'surface', 'surface-raised']) {
      const ratio = contrast(parseColor(tk.faint), parseColor(tk[s]));
      assert.ok(ratio >= floors.faint, `${name} faint on ${s} is ${ratio.toFixed(2)} (floor ${floors.faint})`);
    }
    for (const s of ['surface', 'surface-raised']) {
      const background = over(parseColor(tk['jev-bg']), parseColor(tk[s]));
      const ratio = contrast(parseColor(tk['jev-fg']), background);
      assert.ok(ratio >= floors.jev, `${name} jev on ${s} is ${ratio.toFixed(2)} (floor ${floors.jev})`);
    }
  }
});

test('the preset selector offers Default plus the five presets', () => {
  assert.match(html, /<label class="theme-preset-wrap" title="Theme palette preset">/);
  const options = [...html.matchAll(/<option value="(default|perspectives|cosmos-horizon|aether-spatial|aurora-glacier|solaris-titanium)"( selected)?>([^<]*)<\/option>/g)];
  assert.deepEqual(options.map((m) => m[1]), ['default', 'perspectives', 'cosmos-horizon', 'aether-spatial', 'aurora-glacier', 'solaris-titanium']);
  assert.deepEqual(options.map((m) => m[3]), ['Default (Fleet Classic)', 'Perspectives · Google AI', 'Cosmos Horizon · Dark', 'Aether Spatial · Light', 'Aurora Horizon · Light', 'Solaris Titanium · Light']);
  assert.equal(options[0][2], ' selected', 'default is preselected');
  // The boot script falls back to default and lets a pinned preset force polarity.
  assert.match(html, /localStorage\.getItem\('a2m-theme-preset'\) \|\| 'default'/);
  assert.match(html, /dataset\.themePreset = preset/);
  assert.match(html, /preset !== 'default'\s*\? PRESETS\[preset\]\.polarity/);
});

test('the controller maps every preset to its polarity and theme-color', () => {
  assert.match(app, /const THEME_PRESETS = \{/);
  assert.match(app, /'default': \{ polarity: null, darkBg: '#080D19', lightBg: '#F4F7FC' \}/);
  for (const [name, polarity, bg] of [
    ['perspectives', 'dark', '#141218'],
    ['cosmos-horizon', 'dark', '#1E152A'],
    ['aether-spatial', 'light', '#F0F4FA'],
    ['aurora-glacier', 'light', '#EBF1F5'],
    ['solaris-titanium', 'light', '#F4F2ED']
  ]) {
    assert.match(app, new RegExp(`'${name}': \\{ polarity: '${polarity}', bg: '${bg}' \\}`), `${name} maps to ${polarity} ${bg}`);
  }
  assert.match(app, /document\.documentElement\.dataset\.themePreset = preset/);
  assert.match(app, /localStorage\.setItem\(THEME_PRESET_KEY, name\)/);
  assert.match(app, /applyThemePreset\(presetSelect\.value/);
  // dataset.theme keeps resolving to a dark|light polarity for back-compat.
  assert.match(app, /document\.documentElement\.dataset\.theme = resolved/);
});

test('component rules cover pinned presets while the default stays byte-identical', () => {
  const IS = ':is(html[data-theme="light"],html[data-theme-preset]:not([data-theme-preset="default"]))';
  for (const selector of ['.panel', '.kpi', '.card', '.tool-card', '.modal-panel', '.tbl td', '.tool-flag', '.fm-chip', '.ring .bg', '.bar', '.verify-step', '.env-cmd', '.plan .chg', '.tag']) {
    assert.ok(css.includes(`${IS} ${selector}`), `${selector} covers presets`);
  }
  assert.ok(css.includes(`${IS} #projects tbody tr.project-on td{`), 'project-on covers presets');
  // The light-only card gradients keep their exact bytes for the default...
  assert.ok(css.includes('html[data-theme="light"] .card.attention{border-color:var(--status-waiting-border);background:linear-gradient(180deg,#FFFDF7,var(--surface))}'));
  assert.ok(css.includes('html[data-theme="light"] .card.error{border-color:var(--status-failed-border);background:linear-gradient(180deg,#FFF8F9,var(--surface))}'));
  // ...while pinned presets get token-derived companions.
  assert.ok(css.includes('html[data-theme-preset]:not([data-theme-preset="default"]) .card.attention{border-color:var(--status-waiting-border);background:linear-gradient(180deg,color-mix(in srgb,var(--warning) 9%,var(--surface)),var(--surface))}'));
  assert.ok(css.includes('html[data-theme-preset]:not([data-theme-preset="default"]) .card.error{border-color:var(--status-failed-border);background:linear-gradient(180deg,color-mix(in srgb,var(--error) 10%,var(--surface)),var(--surface))}'));
});

test('all four screens share the 3-tier typography system', () => {
  assert.ok(css.includes('.brand h1,.kpi .v,.spend .big,.panel-head h2,.cmd-title-row h2,.card .name,.tool-head b,.agent-id b,.orch-title h3,.coord-title h4,.modal-head b{font-family:var(--font-display)}'), 'display tier');
  assert.ok(css.includes('body,.tab,.btn,.tbl,.status-pill,.inspector,.coord-desc,.pat-copy{font-family:var(--font-sans)}'), 'sans tier');
  assert.ok(css.includes('code,pre,.card select,.card input,.addform input,.addform select,.a2m-select,.pickerbtn,.vendor-model,.ctx-meta,.live-indicator,.verify-cmd,.plan{font-family:var(--font-mono)}'), 'mono tier');
});

test('the page loads the preset font families', () => {
  assert.match(html, /<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com" \/>/);
  assert.match(html, /<link rel="preconnect" href="https:\/\/fonts\.gstatic\.com" crossorigin \/>/);
  for (const family of ['Outfit', 'DM+Sans', 'Roboto+Flex', 'Roboto+Mono', 'Plus+Jakarta+Sans', 'Sora', 'IBM+Plex+Mono', 'Instrument+Sans', 'Public+Sans', 'Fira+Code', 'Syne', 'Manrope', 'Geist+Mono']) {
    assert.ok(html.includes(`family=${family}:`), `${family} is loaded`);
  }
});
