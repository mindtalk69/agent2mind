import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const HTML_SRC = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const CSS_SRC = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');

const TABS = ['dashboard', 'fleet', 'providers', 'projects', 'tooling', 'architecture', 'settings'];

// Balanced-brace extractor: app.js is a classic browser script, so tests pull
// the real functions out of its source and run them against stubbed DOM.
function extractAppFn(name) {
  const key = 'function ' + name + '(';
  const at = APP_SRC.indexOf(key);
  assert.ok(at !== -1, name + ' is defined in app.js');
  let i = APP_SRC.indexOf('{', at);
  let depth = 0;
  let quote = null;
  let interp = 0;
  let esc = false;
  for (; i < APP_SRC.length; i++) {
    const c = APP_SRC[i];
    const nx = APP_SRC[i + 1];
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
    if (c === '/' && nx === '/') { const nl = APP_SRC.indexOf('\n', i); i = nl === -1 ? APP_SRC.length - 1 : nl; continue; }
    if (c === '/' && nx === '*') { const end = APP_SRC.indexOf('*/', i + 2); i = end === -1 ? APP_SRC.length - 1 : end + 1; continue; }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '{') { depth++; continue; }
    if (c === '}') {
      depth--;
      if (depth === 0) break;
    }
  }
  const src = APP_SRC.slice(at, i + 1);
  assert.ok(src.length > key.length, name + ' extraction is empty');
  return src;
}

function navInner() {
  const m = HTML_SRC.match(/<nav class="tabs" id="tabs"[^>]*>([\s\S]*?)<\/nav>/);
  assert.ok(m, 'tab bar nav is present');
  return m[1];
}

test('the tab bar is a real tablist with matching tab and tabpanel ids', () => {
  assert.match(HTML_SRC, /<nav class="tabs" id="tabs" role="tablist" aria-label="Sections">/);
  const nav = navInner();
  const buttons = [...nav.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)];
  assert.equal(buttons.length, 7, 'seven tabs');
  assert.deepEqual(buttons.map((b) => b[1].match(/data-tab="([^"]+)"/)[1]), TABS, 'tab order is unchanged');
  for (const name of TABS) {
    const attrs = buttons.find((b) => b[1].includes(`data-tab="${name}"`))[1];
    assert.match(attrs, /role="tab"/, `${name} has tab role`);
    assert.match(attrs, new RegExp(`id="tabbtn-${name}"`), `${name} has a tab id`);
    assert.match(attrs, new RegExp(`aria-controls="tab-${name}"`), `${name} controls its panel`);
  }
  // Names are unchanged: Dashboard, Fleet, Providers, Projects, Tooling, Architecture, Settings.
  const names = buttons.map((b) => b[2].replace(/<[^>]*>/g, ''));
  assert.deepEqual(names, ['Dashboard', 'Fleet', 'Providers', 'Projects', 'Tooling', 'Architecture', 'Settings']);
  for (const name of TABS) {
    const pane = HTML_SRC.match(new RegExp(`<div class="tabpane" id="tab-${name}"[^>]*>`));
    assert.ok(pane, `${name} pane is present`);
    assert.match(pane[0], /role="tabpanel"/, `${name} pane has tabpanel role`);
    assert.match(pane[0], new RegExp(`aria-labelledby="tabbtn-${name}"`), `${name} pane is labelled by its tab`);
  }
});

test('tabKeyIndex maps arrows with wrap and Home/End to the ends', () => {
  const src = extractAppFn('tabKeyIndex');
  const { tabKeyIndex } = new Function(`${src}; return { tabKeyIndex };`)();
  assert.equal(tabKeyIndex(0, 'ArrowRight', 7), 1);
  assert.equal(tabKeyIndex(6, 'ArrowRight', 7), 0, 'ArrowRight wraps past the last tab');
  assert.equal(tabKeyIndex(0, 'ArrowLeft', 7), 6, 'ArrowLeft wraps before the first tab');
  assert.equal(tabKeyIndex(3, 'ArrowLeft', 7), 2);
  assert.equal(tabKeyIndex(3, 'Home', 7), 0);
  assert.equal(tabKeyIndex(3, 'End', 7), 6);
  assert.equal(tabKeyIndex(3, 'Enter', 7), 3, 'other keys keep the index');
});

function makeTabFakes() {
  const tabs = TABS.map((name, i) => ({
    dataset: { tab: name },
    classes: new Set(i === 0 ? ['tab', 'on'] : ['tab']),
    attrs: { tabindex: i === 0 ? '0' : '-1', 'aria-selected': i === 0 ? 'true' : 'false' },
    classList: { toggle: (c, on) => { if (on) tabs[i].classes.add(c); else tabs[i].classes.delete(c); } },
    setAttribute(k, v) { tabs[i].attrs[k] = String(v); },
    getAttribute: (k) => tabs[i].attrs[k] ?? null,
    scrolled: false,
    scrollIntoView() { tabs[i].scrolled = true; },
    focused: false,
    focus() { tabs[i].focused = true; }
  }));
  const panes = Object.fromEntries(TABS.map((t) => ['tab-' + t, { hidden: t !== 'dashboard' }]));
  const nav = { querySelector: () => tabs.find((t) => t.classes.has('on')) || null, addEventListener() {} };
  const byId = { tabs: nav };
  for (const [k, v] of Object.entries(panes)) byId[k] = v;
  return { tabs, panes, nav, byId };
}

function runShowTab(name, fakes) {
  const src = APP_SRC.slice(APP_SRC.indexOf('const TABS ='), APP_SRC.indexOf('// The selected-tab underline'))
    + APP_SRC.slice(APP_SRC.indexOf('function showTab('), APP_SRC.indexOf("document.addEventListener('click'", APP_SRC.indexOf('function showTab(')));
  const context = vm.createContext({
    document: { body: { dataset: {} }, querySelectorAll: (sel) => (sel === '.tab' ? fakes.tabs : []), getElementById: (id) => fakes.byId[id] },
    history: { replaceState() {} },
    updateTabIndicator() {}, archSetPaused() {}, stopArchActivity() {}, renderTopStatus() {}
  });
  vm.runInContext(src, context);
  vm.runInContext(`showTab(${JSON.stringify(name)}, false)`, context);
  return context;
}

test('showTab sets aria-selected and a roving tabindex', () => {
  const fakes = makeTabFakes();
  runShowTab('fleet', fakes);
  for (const t of fakes.tabs) {
    const on = t.dataset.tab === 'fleet';
    assert.equal(t.attrs['aria-selected'], on ? 'true' : 'false', `${t.dataset.tab} aria-selected`);
    assert.equal(t.attrs.tabindex, on ? '0' : '-1', `${t.dataset.tab} tabindex`);
  }
  const active = fakes.tabs.find((t) => t.dataset.tab === 'fleet');
  assert.ok(active.scrolled, 'the active tab scrolls into view');
});

test('tabBadgeProps hides at 0 and shows the count otherwise', () => {
  const src = extractAppFn('tabBadgeProps');
  const { tabBadgeProps } = new Function(`${src}; return { tabBadgeProps };`)();
  assert.deepEqual(tabBadgeProps(0, 'projects with pending changes').hidden, true, 'zero hides');
  assert.deepEqual(tabBadgeProps(null, 'decisions need review').hidden, true, 'unknown hides');
  const shown = tabBadgeProps(3, 'decisions need review');
  assert.equal(shown.hidden, false);
  assert.equal(shown.text, '3');
  assert.equal(shown.ariaLabel, '3 decisions need review');
});

test('opening the notices popover moves focus inside; Escape returns to the bell', () => {
  const src = [
    extractAppFn('setNoticesOpen'),
    extractAppFn('handleShellEscape'),
    extractAppFn('syncHeaderMenuExpanded')
  ].join('\n');
  const focused = [];
  const firstControl = { focus: () => focused.push('first') };
  const pop = {
    hidden: true,
    html: '',
    querySelector: () => firstControl,
    focus: () => focused.push('pop')
  };
  const btn = {
    expanded: null,
    setAttribute: (k, v) => { if (k === 'aria-expanded') btn.expanded = v; },
    focus: () => focused.push('btn')
  };
  const menu = { open: false, contains: () => false, removeAttribute() {}, querySelector: () => null };
  const context = vm.createContext({
    document: {
      getElementById: (id) => ({ 'notices-pop': pop, 'notices-btn': btn, 'header-menu': menu }[id] || null)
    },
    $: (sel) => ({ '#notices-btn': btn, '#notices-pop': pop }[sel] || null),
    renderNoticesPop: () => { pop.html = '<button>dismiss</button>'; }
  });
  vm.runInContext(src, context);
  vm.runInContext('setNoticesOpen(true)', context);
  assert.equal(pop.hidden, false, 'the popover opens');
  assert.equal(btn.expanded, 'true', 'aria-expanded stays in sync');
  assert.deepEqual(focused, ['first'], 'focus moves to the first focusable element');
  const escaped = vm.runInContext("handleShellEscape({ key: 'Escape', target: {} })", context);
  assert.equal(escaped, true);
  assert.equal(pop.hidden, true, 'Escape closes the popover');
  assert.deepEqual(focused, ['first', 'btn'], 'Escape returns focus to the bell');

  // With no focusable control, the popover itself takes focus.
  focused.length = 0;
  pop.querySelector = () => null;
  vm.runInContext('setNoticesOpen(true)', context);
  assert.deepEqual(focused, ['pop'], 'focus falls back to the popover itself');
});

test('projectHasPending reuses the Roles-cell and agents-column tests', () => {
  const src = [
    'const PROJECT_ROLES = [{ key: "orchestrator" }, { key: "decision" }, { key: "reviewer" }];',
    extractAppFn('projectRolesPending'),
    extractAppFn('projectAgentPendingChanges'),
    extractAppFn('projectHasPending')
  ].join('\n');
  const { projectHasPending } = new Function(`${src}; return { projectHasPending };`)();
  const clean = { name: 'p', fleetAgents: ['codex'], fleet: { policy: { orchestrator: 'a' } } };
  const cleanCfg = { agents: ['codex'], policy: { orchestrator: 'a' } };
  assert.equal(projectHasPending(clean, cleanCfg), false, 'no diff, no pending');
  assert.equal(
    projectHasPending(clean, { agents: ['codex'], policy: { orchestrator: 'b' } }),
    true,
    'a role diff (the Roles-cell test) pends the project'
  );
  assert.equal(
    projectHasPending(clean, { agents: ['codex', 'pi'], policy: { orchestrator: 'a' } }),
    true,
    'an agent to add (the agents-column test) pends the project'
  );
  assert.equal(
    projectHasPending({ ...clean, fleetAgents: ['codex', 'pi'] }, { agents: ['codex'], removed: ['pi'], policy: { orchestrator: 'a' } }),
    true,
    'a removal still in fleet pends the project'
  );
});

test('theme, preset and export live inside the header overflow with unchanged ids', () => {
  const menuAt = HTML_SRC.indexOf('id="header-menu"');
  assert.ok(menuAt !== -1, 'the overflow menu exists');
  const menuEnd = HTML_SRC.indexOf('</details>', menuAt);
  const menu = HTML_SRC.slice(menuAt, menuEnd);
  assert.match(menu, /<label class="theme-preset-wrap" title="Theme palette preset">/);
  assert.match(menu, /<select id="theme-preset" class="a2m-select sm" aria-label="Theme palette">/);
  assert.match(menu, /name="theme-mode"/, 'the theme radiogroup moves with its inputs');
  assert.match(menu, /<a id="export" class="btn primary" href="\/api\/export" download="STRATEGY.md">Export strategy<\/a>/);
  for (const id of ['class="theme-switch"', 'id="theme-preset"', 'id="export"']) {
    assert.ok(HTML_SRC.indexOf(id) > menuAt, `${id} sits inside the overflow menu`);
  }
  const row = HTML_SRC.slice(HTML_SRC.indexOf('<div class="meta">'), menuAt);
  for (const id of ['id="overall-status"', 'id="notices-btn"', 'id="drift-chip"']) {
    assert.ok(row.includes(id), `the visible row keeps ${id}`);
  }
});

test('the tabs share one rule with horizontal scroll and narrow-width fades', () => {
  const base = [...CSS_SRC.matchAll(/^\.tabs\{/gm)];
  assert.equal(base.length, 1, 'exactly one base .tabs rule');
  assert.match(base[0][0] + CSS_SRC.slice(CSS_SRC.indexOf(base[0][0]), CSS_SRC.indexOf(base[0][0]) + 220), /overflow-x:auto/);
  assert.match(CSS_SRC, /\.tabs\{[^}]*flex-wrap:nowrap/, 'the bar never wraps');
  assert.match(CSS_SRC, /@media\(max-width:700px\)\{\s*\.tabs\{[^}]*mask-image:/, 'edge fades below 700px');
  assert.match(CSS_SRC, /\.tab-badge\{/, 'badge styling exists');
  assert.match(APP_SRC, /scrollIntoView\(\{\s*block:\s*'nearest',\s*inline:\s*'nearest'\s*\}\)/, 'showTab scrolls the tab into view');
});

test('the contrast report records amber and faint pairs with numbers', () => {
  const report = fs.readFileSync(path.join(ROOT, 'tasks', 'reports', 'rp-r5-8a-contrast.md'), 'utf8');
  assert.match(report, /4\.5:1/);
  const ratios = [...report.matchAll(/\d+\.\d+:1/g)];
  assert.ok(ratios.length >= 8, 'one ratio per pair (amber/faint x bg/panel x dark/light)');
  for (const token of ['--amber', '--faint']) assert.ok(report.includes(token), `${token} is covered`);
});
