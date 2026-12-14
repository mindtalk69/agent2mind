import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const css = readFileSync(path.join(root, 'public', 'titlebar.css'), 'utf8');
const html = readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const tokens = readFileSync(path.join(root, 'public', 'tokens.css'), 'utf8');

const SCOPE = 'html[data-oa2m-chrome="on"]';

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '');
}

// Remove @keyframes blocks (their inner from/to selectors are exempt).
function stripKeyframes(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const at = src.indexOf('@keyframes', i);
    if (at === -1) { out += src.slice(i); break; }
    out += src.slice(i, at);
    let depth = 0;
    let j = src.indexOf('{', at);
    for (; j < src.length; j++) {
      if (src[j] === '{') depth++;
      else if (src[j] === '}') { depth--; if (depth === 0) break; }
    }
    i = j + 1;
  }
  return out;
}

const scoped = stripKeyframes(stripComments(css));

function ruleSelectors(src) {
  const selectors = [];
  const re = /([^{}]+)\{/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const prelude = m[1].trim();
    if (prelude.startsWith('@')) continue; // @media prelude, not a rule
    for (const sel of prelude.split(',')) selectors.push(sel.trim());
  }
  return selectors;
}

test('every selector starts with the chrome scope', () => {
  const selectors = ruleSelectors(scoped);
  assert.ok(selectors.length > 10, `expected many scoped rules, got ${selectors.length}`);
  for (const sel of selectors) {
    assert.ok(
      sel.startsWith(SCOPE),
      `selector not scoped under ${SCOPE}: ${sel}`,
    );
  }
});

test('defines --oa2m-titlebar-h: 40px on the scoped html rule', () => {
  const m = scoped.match(/html\[data-oa2m-chrome="on"\]\s*\{([^}]*)\}/);
  assert.ok(m, 'no bare html[data-oa2m-chrome="on"] rule found');
  assert.match(m[1], /--oa2m-titlebar-h:\s*40px/);
});

test('no fractional borders, backdrop filters, imports or remote urls', () => {
  assert.ok(!/(border|outline)(-[\w-]+)?\s*:[^;{}]*\b0\.5px/.test(css), 'found fractional 0.5px border');
  assert.ok(!css.includes('backdrop-filter'), 'found backdrop-filter');
  assert.ok(!css.includes('@import'), 'found @import');
  assert.ok(!/url\(\s*['"]?https?:/.test(css), 'found remote url()');
});

test('!important appears only in the sticky/fixed offset overrides', () => {
  const start = css.indexOf('oa2m-chrome-offsets:start');
  const end = css.indexOf('oa2m-chrome-offsets:end');
  assert.ok(start !== -1 && end !== -1 && end > start, 'offset markers missing');
  const before = stripComments(css.slice(0, start));
  const after = stripComments(css.slice(end));
  assert.ok(!before.includes('!important'), '!important outside offset overrides (before)');
  assert.ok(!after.includes('!important'), '!important outside offset overrides (after)');
  assert.ok(css.slice(start, end).includes('!important'), 'expected !important in overrides');
});

test('index.html hooks titlebar.css and titlebar.js in the right order', () => {
  const compact = html.indexOf('<link rel="stylesheet" href="/compact-panel.css" />');
  const cssLink = html.indexOf('<link rel="stylesheet" href="/titlebar.css" />');
  const jsTag = html.indexOf('<script src="/titlebar.js" defer></script>');
  const appTag = html.indexOf('<script src="/app.js" defer></script>');
  assert.ok(compact !== -1, 'compact-panel link missing');
  assert.ok(cssLink !== -1, 'titlebar.css link missing');
  assert.ok(jsTag !== -1, 'titlebar.js script missing');
  assert.ok(appTag !== -1, 'app.js script missing');
  assert.ok(cssLink > compact, 'titlebar.css link must come after compact-panel.css');
  assert.ok(jsTag < appTag, 'titlebar.js must load before app.js');
});

test('every DOM-contract class name appears in titlebar.css', () => {
  const names = [
    'oa2m-titlebar', 'oa2m-tb-inset', 'oa2m-tb-brand', 'oa2m-tb-logo',
    'oa2m-tb-name', 'oa2m-tb-ws', 'oa2m-tb-pill', 'oa2m-tb-ws-host',
    'oa2m-tb-ws-path', 'oa2m-tb-menu', 'oa2m-tb-item', 'oa2m-tb-center',
    'oa2m-tb-status', 'oa2m-tb-more-wrap', 'oa2m-tb-more', 'oa2m-tb-controls',
    'oa2m-tb-btn', 'oa2m-tb-msg',
  ];
  for (const name of names) {
    assert.ok(css.includes(`.${name}`), `class .${name} missing from titlebar.css`);
  }
});

function tokenMap(block) {
  const map = new Map();
  const re = /--([\w-]+)\s*:\s*#([0-9a-fA-F]{6})\b/g;
  let m;
  while ((m = re.exec(block)) !== null) {
    if (!map.has(m[1])) map.set(m[1], `#${m[2]}`);
  }
  return map;
}

function luminance(hex) {
  const v = [0, 2, 4].map((i) => parseInt(hex.slice(i + 1, i + 3), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}

function ratio(a, b) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function declarationsFor(selector, source = scoped) {
  for (const [, prelude, declarations] of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (prelude.trim() === `${SCOPE} ${selector}`) return declarations;
  }
  assert.fail(`selector not found: ${selector}`);
}

test('narrow viewports: controls and overflow stay fixed while the pill cluster shrinks', () => {
  assert.match(declarationsFor('.oa2m-tb-controls'), /flex\s*:\s*none/, 'controls keep flex: none');
  assert.match(declarationsFor('.oa2m-tb-more-wrap'), /flex\s*:\s*none/, 'overflow wrapper keeps flex: none');
  assert.match(declarationsFor('.oa2m-tb-more'), /flex\s*:\s*none/, 'overflow button keeps flex: none');
  const ws = declarationsFor('.oa2m-tb-ws');
  assert.match(ws, /min-width\s*:\s*0/, 'workspace wrapper has min-width: 0');
  assert.match(ws, /flex\s*:\s*0\s+1\s+auto/, 'workspace wrapper may shrink');
  const status = declarationsFor('.oa2m-tb-status');
  assert.match(status, /min-width\s*:\s*0/, 'status cluster has min-width: 0');
  assert.match(status, /flex\s*:\s*0\s+1\s+auto/, 'status cluster may shrink');
});

test('pill label truncates with an ellipsis and the error message is bounded', () => {
  assert.match(declarationsFor('.oa2m-tb-pill'), /max-width\s*:[^;]*100%/, 'pill fits its shrinking wrapper');
  const host = declarationsFor('.oa2m-tb-ws-host');
  assert.match(host, /overflow\s*:\s*hidden/, 'pill label hides overflow');
  assert.match(host, /text-overflow\s*:\s*ellipsis/, 'pill label truncates with an ellipsis');
  assert.match(host, /white-space\s*:\s*nowrap/, 'pill label stays on one line');
  const msg = declarationsFor('.oa2m-tb-msg');
  assert.match(msg, /max-width\s*:/, 'error message is bounded');
  assert.match(msg, /flex\s*:\s*0\s+1\s+auto/, 'error message may shrink');
  assert.match(msg, /text-overflow\s*:\s*ellipsis/, 'error message truncates with an ellipsis');
});

test('modal overlay starts below the bar inside the offsets block', () => {
  const start = css.indexOf('oa2m-chrome-offsets:start');
  const end = css.indexOf('oa2m-chrome-offsets:end');
  assert.ok(start !== -1 && end !== -1 && end > start, 'offset markers missing');
  const block = stripComments(css.slice(css.indexOf('*/', start) + 2, end));
  assert.match(declarationsFor('.modal', block), /\btop\s*:\s*var\(--oa2m-titlebar-h\)/);
  assert.match(
    declarationsFor('.modal-panel', block),
    /max-height\s*:[^;]*var\(--oa2m-titlebar-h\)/,
    'panel max-height is capped at the space below the bar',
  );
});

test('text and glyph contrast is at least 4.5:1 in dark and light themes', () => {
  const darkBlock = tokens.match(/:root,html\[data-theme="dark"\]\{([^}]*)\}/)[1];
  const lightBlock = tokens.match(/html\[data-theme="light"\]\{([^}]*)\}/)[1];
  const dark = tokenMap(darkBlock);
  const light = tokenMap(lightBlock);
  const pairs = [
    ['dark primary/surface', dark.get('text-primary'), dark.get('surface')],
    ['dark secondary/surface', dark.get('text-secondary'), dark.get('surface')],
    ['dark primary/raised', dark.get('text-primary'), dark.get('surface-raised')],
    ['dark warning/surface', dark.get('warning'), dark.get('surface')],
    ['dark close hover', '#ffffff', '#c42b1c'],
    ['light primary/surface', light.get('text-primary'), light.get('surface')],
    ['light secondary/surface', light.get('text-secondary'), light.get('surface')],
    ['light warning/surface', light.get('warning'), light.get('surface')],
    ['light close hover', '#ffffff', '#c42b1c'],
  ];
  for (const [label, fg, bg] of pairs) {
    assert.ok(fg && bg, `missing token for ${label}`);
    const r = ratio(fg, bg);
    assert.ok(r >= 4.5, `${label}: contrast ${r.toFixed(2)} below 4.5:1 (${fg} on ${bg})`);
  }
});
