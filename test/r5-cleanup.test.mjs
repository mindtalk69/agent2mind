import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const HTML_SRC = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const CSS_SRC = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
const ROLES_SRC = fs.readFileSync(path.join(ROOT, 'public', 'roles.js'), 'utf8');
const REPORT = fs.readFileSync(path.join(ROOT, 'tasks', 'reports', 'rp-r5-8a-contrast.md'), 'utf8');

// Balanced-brace extractor, same approach as test/shell-nav-a11y.test.mjs:
// app.js / roles.js are classic browser scripts, so tests pull the real
// functions out of the source and run them against stubbed DOM.
function extractFn(src, name) {
  const key = 'function ' + name + '(';
  const at = src.indexOf(key);
  assert.ok(at !== -1, name + ' is defined');
  let i = src.indexOf('{', at);
  let depth = 0;
  let quote = null;
  let interp = 0;
  let esc = false;
  for (; i < src.length; i++) {
    const c = src[i];
    const nx = src[i + 1];
    if (quote) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (quote === '`' && c === '$' && nx === '{') { interp++; depth++; i++; continue; }
      if (c === quote && !(quote === '`' && interp > 0)) { quote = null; continue; }
      if (quote === '`' && interp > 0 && c === '{') { depth++; continue; }
      if (quote === '`' && interp > 0 && c === '}') {
        depth--; interp--;
        if (depth === 0) break;
        continue;
      }
      continue;
    }
    if (c === '/' && nx === '/') { const nl = src.indexOf('\n', i); i = nl === -1 ? src.length - 1 : nl; continue; }
    if (c === '/' && nx === '*') { const end = src.indexOf('*/', i + 2); i = end === -1 ? src.length - 1 : end + 1; continue; }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '{') { depth++; continue; }
    if (c === '}') {
      depth--;
      if (depth === 0) break;
    }
  }
  const out = src.slice(at, i + 1);
  assert.ok(out.length > key.length, name + ' extraction is empty');
  return out;
}

function loadRolesCell() {
  const start = APP_SRC.indexOf('const PROJECT_ROLES = [');
  assert.ok(start !== -1, 'PROJECT_ROLES found in app.js');
  const end = APP_SRC.indexOf('\nlet ownerProfilesFlight', start);
  assert.ok(end !== -1, 'roles cell body bounded');
  return new Function(`${APP_SRC.slice(start, end)}; return { projectRolesCell };`)();
}

test('plain-map entries render default (default), never a profile object', () => {
  const { projectRolesCell } = loadRolesCell();
  const plain = {
    orchestrator: { default: { agent: 'claude', provider: 'p1', model: 'm1' }, 'gpt-lead': { agent: 'codex' } },
    decision: null,
    reviewer: null,
  };
  const html = projectRolesCell({ name: 'p', fleet: {} }, { policy: {} }, plain);
  assert.ok(html.includes('<option value="" selected>default (default)</option>'), 'plain-map default label is default (default)');
  assert.ok(!html.includes('[object Object]'), 'no stringified profile object leaks into the label');
  // A {profiles, default} entry with a non-string default still falls back.
  const odd = {
    orchestrator: { profiles: { 'gpt-lead': {} }, default: { agent: 'codex' } },
    decision: null,
    reviewer: null,
  };
  const html2 = projectRolesCell({ name: 'p', fleet: {} }, { policy: {} }, odd);
  assert.ok(html2.includes('<option value="" selected>default (default)</option>'), 'object default on a profiles entry falls back to default');
});

test('overflow popover is a plain group, not a menu', () => {
  const menuAt = HTML_SRC.indexOf('id="header-menu"');
  assert.ok(menuAt !== -1, 'the overflow menu exists');
  const menu = HTML_SRC.slice(menuAt, HTML_SRC.indexOf('</details>', menuAt));
  assert.doesNotMatch(menu, /role="menu"/, 'no menu role on the popover');
  assert.doesNotMatch(menu, /role="menuitem"/, 'no menuitem roles inside the popover');
  assert.match(menu, /role="group" aria-label="More actions"/, 'plain group with an accessible name');
  // The Escape/return-focus behaviour is untouched.
  assert.ok(APP_SRC.includes('function handleShellEscape(e)'), 'shell Escape handler kept');
  assert.ok(APP_SRC.includes("menu.querySelector ? menu.querySelector('summary') : null"), 'overflow Escape still returns focus to its summary');
});

function makeBadgeHarness() {
  const src = extractFn(APP_SRC, 'tabBadgeProps') + '\n' + extractFn(APP_SRC, 'paintTabBadge');
  const els = {};
  const fakeDocument = {
    getElementById: (id) => els[id] || null,
    createElement: () => ({ className: '', textContent: '' }),
  };
  const run = new Function('document', `${src}; return (name, count, label) => paintTabBadge(name, count, label);`)(fakeDocument);
  const mount = (id) => {
    const el = {
      id, hidden: true, _text: '', _attrs: {}, children: [],
      set textContent(v) { this._text = String(v); this.children = []; },
      get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      removeAttribute(k) { delete this._attrs[k]; },
      appendChild(c) { this.children.push(c); return c; },
    };
    els[id] = el;
    return el;
  };
  return { run, mount };
}

test('tab badge carries its meaning in sr-only text, not an inert aria-label', () => {
  const { run, mount } = makeBadgeHarness();
  const el = mount('tab-badge-dashboard');
  run('dashboard', 3, 'decisions need review');
  assert.equal(el.hidden, false, 'visible badge stays visible');
  assert.ok(!('aria-label' in el._attrs), 'no aria-label on the plain span');
  assert.equal(el.children.length, 1, 'one visually hidden node inside the badge');
  assert.equal(el.children[0].className, 'sr-only', 'hidden with the sr-only utility');
  assert.ok(el.children[0].textContent.includes('decisions need review'), 'hidden text names the count');
  assert.ok(el.textContent.startsWith('3'), 'the visible count is kept');
  const hidden = mount('tab-badge-projects');
  run('projects', 0, 'projects with pending changes');
  assert.equal(hidden.hidden, true, 'zero still hides');
  assert.equal(hidden.children.length, 0, 'no hidden text when the badge is hidden');
});

test('map summary h2 has no inline style; the stylesheet covers it', () => {
  assert.ok(HTML_SRC.includes('<summary><h2>Fleet map</h2></summary>'), 'bare h2 in the map summary');
  const summaryAt = HTML_SRC.indexOf('dash-map-details');
  const summary = HTML_SRC.slice(summaryAt, HTML_SRC.indexOf('</summary>', summaryAt));
  assert.doesNotMatch(summary, /style="/, 'no inline style in the map summary');
  assert.ok(CSS_SRC.includes('.dash-map-details summary h2{'), 'stylesheet rule styles the map h2');
});

test('a throwing renderNeedsOperator is logged through console.warn', () => {
  const src = extractFn(APP_SRC, 'warnNeedsOperator');
  const calls = [];
  const fakeConsole = { warn: (...args) => { calls.push(args); } };
  const warn = new Function('console', `${src}; return warnNeedsOperator;`)(fakeConsole);
  const err = new Error('boom');
  warn(err);
  assert.equal(calls.length, 1, 'one warning per failure');
  assert.equal(calls[0][0], 'needs-operator render failed', 'stable message');
  assert.equal(calls[0][1], err, 'the error is passed through');
  const sites = APP_SRC.match(/catch \(err\) \{ warnNeedsOperator\(err\); \}/g) || [];
  assert.equal(sites.length, 3, 'all three render sites use the helper');
  assert.doesNotMatch(APP_SRC, /catch \{ \/\* dashboard panel is optional \*\/ \}/, 'no silent swallows remain');
});

test('dead orchestratorProfiles state is gone', () => {
  assert.doesNotMatch(APP_SRC, /S\.orchestratorProfiles/, 'no S.orchestratorProfiles assignment or read in app.js');
  assert.ok(APP_SRC.includes('S.roleProfiles = { orchestrator, decision, reviewer };'), 'the roleProfiles write is kept');
});

test('one 700px block where two were adjacent, in style.css and roles.js', () => {
  const mergedAt = CSS_SRC.indexOf('@media(max-width:700px){\n  .tabs{mask-image');
  assert.doesNotMatch(CSS_SRC, /@media\(max-width:700px\)\{\.tabs\{margin-left:12px/, 'the old second adjacent block is gone');
  assert.ok(mergedAt !== -1, 'the tabs fade rule opens the merged block');
  const merged = CSS_SRC.slice(mergedAt, CSS_SRC.indexOf('\n}\n', mergedAt));
  assert.ok(merged.includes('.brand-mark'), 'the header rules share that one block');
  const roleBlocks = [...ROLES_SRC.matchAll(/@media \(max-width:700px\)\{/g)];
  assert.equal(roleBlocks.length, 1, 'one 700px block in roles.js');
  const roleCss = ROLES_SRC.slice(roleBlocks[0].index);
  assert.ok(roleCss.includes('.roles-head{'), 'header stacking rule kept');
  assert.ok(roleCss.includes('.roles-profiles .rp-table'), 'orchestrator bare-table scroll rule kept');
  assert.ok(roleCss.includes('.roles-profiles .rp-table-scroll .rp-table'), 'wrapped tables reset to one scroll mechanism');
  assert.ok(roleCss.includes('.rp-form{grid-template-columns:1fr}'), 'form stacking rule kept');
});

test('renderProfiles runs beside renderPanels, not inside it', () => {
  const panels = extractFn(ROLES_SRC, 'renderPanels');
  assert.doesNotMatch(panels, /renderProfiles\(\)/, 'renderPanels no longer calls renderProfiles');
  const render = extractFn(ROLES_SRC, 'render');
  const panelsCall = render.indexOf('renderPanels()');
  const profilesCall = render.indexOf('renderProfiles()');
  assert.ok(panelsCall !== -1 && profilesCall !== -1, 'render() calls both');
  assert.ok(profilesCall > panelsCall, 'renderProfiles runs with render(), independent of #roles-panels');
});

test('contrast report covers the overriding presets with numbers', () => {
  for (const preset of ['perspectives', 'cosmos-horizon', 'aether-spatial', 'aurora-glacier', 'solaris-titanium']) {
    assert.ok(REPORT.includes(preset), `${preset} is covered`);
  }
  const ratios = [...REPORT.matchAll(/\d+\.\d+:1/g)];
  assert.ok(ratios.length >= 28, 'one ratio per pair (amber/faint x bg/panel x default dark/light + 5 presets)');
  assert.ok(REPORT.includes('was wrong'), 'the 8a claim is corrected');
  assert.ok(REPORT.includes('--warning` to `#A8480A`'), 'changed preset tokens are recorded');
});
