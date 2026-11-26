import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'public/style.css'), 'utf8');

const TIPS = {
  validate: 'Check whether the provider is reachable and the configured credentials work.',
  models: 'Refresh the model list from this provider.',
  assign: 'Choose which agents use this provider.',
  key: 'Edit the endpoint and manage credentials.',
  details: 'View provider details, models, and available checks.',
  support: 'Open help and documentation for this provider.',
  noSupport: 'No support link is configured for this provider kind.'
};

// Mirror the architecture-view harness: run the catalog render in a bare vm
// context with the real kind registry so Support URLs resolve exactly as the
// dashboard resolves them (docs, then portalUrl — never invented).
async function renderCatalog() {
  const vm = await import('node:vm');
  const { PROVIDER_KINDS } = await import('../src/provider-kinds.mjs');
  const providers = [
    { id: 'openrouter-1', label: 'OpenRouter', kind: 'openrouter', kindLabel: 'OpenRouter', validationStatus: 'accepted',
      endpoint: 'https://openrouter.ai/api/v1', models: [{ id: 'm1' }], agents: ['goose', 'codex'],
      auth: { mode: 'api-key' }, credential: { found: true, masked: 'sk-SECRET-1', fingerprint: 'fp-SECRET-1' } },
    { id: 'custom-1', label: 'Custom <unsafe>', kind: 'custom-openai', kindLabel: 'Custom', validationStatus: 'accepted',
      endpoint: 'https://gateway.example.com/a-very-long-endpoint-path/that/keeps/going/v1', models: [], agents: [],
      auth: { mode: 'api-key' }, credential: { found: false, masked: 'sk-SECRET-2', fingerprint: 'fp-SECRET-2' } },
    { id: 'qwen-1', label: 'Qwen', kind: 'qwen', kindLabel: 'Qwen (Alibaba Model Studio)', validationStatus: 'accepted',
      endpoint: 'https://workspace.example.aliyuncs.com/compatible-mode/v1', models: [{ id: 'm1' }, { id: 'm2' }], agents: ['qwen'],
      auth: { mode: 'api-key' }, credential: { found: true, masked: 'sk-SECRET-3', fingerprint: 'fp-SECRET-3' } },
    { id: 'pending-1', label: 'Pending', kind: 'openai', validationStatus: 'registered',
      endpoint: 'https://api.openai.com/v1', models: [], agents: [], auth: { mode: 'api-key' }, credential: { found: false } }
  ];
  const hosts = Object.fromEntries(['providers-status', 'providers-catalog', 'providers-list', 'providers-directory', 'providers-routing', 'providers-assign'].map((id) => ['#' + id, { innerHTML: '', textContent: '' }]));
  const context = { window: {}, document: { addEventListener() {} }, S: { providers: { providers }, strategy: { agents: [] } },
    PROVIDER_SETUP: { providers, kinds: Object.entries(PROVIDER_KINDS).map(([id, meta]) => ({ id, ...meta })), summary: { changes: 0, findings: [] }, bindings: [] },
    PROVIDER_SELECTED: null, SELECTED_PROVIDER_ID: '', $: (selector) => hosts[selector], providerCatalogModels: (p) => p.models,
    PROVIDER_METHOD_LABELS: { 'api-key': 'API Key', cli: 'Command Shell / CLI', browser: 'Browser Portal', endpoint: 'Endpoint' } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public/catalog.js'), 'utf8'), context);
  context.esc = context.window.CATALOG.escape;
  vm.runInNewContext(app.slice(app.indexOf('function renderProviderCatalog()'), app.indexOf('function showProviderDetail(')), context);
  context.renderProviderCatalog();
  return { hosts, PROVIDER_KINDS, CATALOG: context.window.CATALOG };
}

function cardSection(catalogHtml, id) {
  const start = catalogHtml.indexOf(`data-provider-card="${id}"`);
  assert.ok(start !== -1, `card for ${id} exists`);
  const divStart = catalogHtml.lastIndexOf('<div', start);
  let depth = 0;
  const tag = /<\/?div\b[^>]*>/g;
  tag.lastIndex = divStart;
  let m;
  while ((m = tag.exec(catalogHtml))) {
    depth += m[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return catalogHtml.slice(divStart, tag.lastIndex);
  }
  assert.fail(`could not isolate card for ${id}`);
}

test('provider cards show logo/name header with labelled status and ordered meta', async () => {
  const { hosts } = await renderCatalog();
  const catalog = hosts['#providers-catalog'].innerHTML;
  assert.match(catalog, /class="fleet provider-fleet"/);
  const card = cardSection(catalog, 'openrouter-1');
  assert.match(card, /provider-card-head/);
  assert.match(card, /\/icons\/providers\/openrouter\.svg/);
  assert.ok(card.indexOf('OpenRouter') < card.indexOf('Accepted · Valid'), 'name reads before the status badge');
  assert.doesNotMatch(card, /dot ok/);
  assert.match(card, /<span class="provider-card-status">.*Accepted · Valid/s);
  assert.match(card, /title="https:\/\/openrouter\.ai\/api\/v1"/);
  const models = card.indexOf('1 model</span>');
  const auth = card.indexOf('API Key</span>');
  const key = card.indexOf('Key present</span>');
  const agents = card.indexOf('Agents: goose, codex</span>');
  assert.ok(models !== -1 && auth !== -1 && key !== -1 && agents !== -1, 'models, auth, key, agents all shown');
  assert.ok(models < auth && auth < key && key < agents, 'meta stays in models · auth · key · agents order');
  assert.match(card, /provider-card-endpoint/);
  const custom = cardSection(catalog, 'custom-1');
  assert.match(custom, /No agents bound/);
  assert.doesNotMatch(catalog, /SECRET/, 'no credential material in card markup');
  for (const pending of ['pending-1']) assert.ok(!catalog.includes(pending), 'unvalidated providers stay out of the catalog');
});

test('provider card actions pair icons with labels and verified tooltips', async () => {
  const { hosts } = await renderCatalog();
  const catalog = hosts['#providers-catalog'].innerHTML;
  const card = cardSection(catalog, 'openrouter-1');
  for (const label of ['Validate', 'Fetch models', 'Assign agents', 'Configure / Key', 'Details', 'Support']) {
    assert.ok(card.includes(`<span>${label}</span>`), `${label} keeps a visible label`);
  }
  for (const key of ['validate', 'models', 'assign', 'key', 'details', 'support']) {
    assert.ok(card.includes(`data-tip="${TIPS[key]}"`), `tooltip for ${key} matches the verified handler behavior`);
  }
  assert.ok(card.includes('data-provider-test="openrouter-1"'), 'Validate keeps its route hook');
  assert.ok(card.includes('data-provider-models="openrouter-1"'), 'Fetch models keeps its route hook');
  assert.ok(card.includes('data-assign-provider="openrouter-1"'), 'Assign keeps its route hook');
  assert.ok(card.includes('data-edit-provider="openrouter-1"'), 'Configure keeps its route hook');
  assert.ok(card.includes('data-catalog-detail="openrouter-1"'), 'Details keeps its drawer hook');
  const icons = card.match(/<svg class="btn-ico" viewBox="0 0 12 12" aria-hidden="true">/g) || [];
  assert.ok(icons.length >= 6, `each action carries a decorative inline icon (found ${icons.length})`);
  assert.doesNotMatch(card, /SECRET/, 'tooltips and labels carry no credentials');
  assert.match(card, /class="card-actions provider-card-actions"/, 'actions stay pinned to the card bottom');
});

test('provider support links resolve from the kind registry and open in a new tab', async () => {
  const { hosts, PROVIDER_KINDS } = await renderCatalog();
  const catalog = hosts['#providers-catalog'].innerHTML;
  const card = cardSection(catalog, 'openrouter-1');
  const expected = PROVIDER_KINDS.openrouter.docs;
  assert.equal(expected, 'https://openrouter.ai/docs');
  assert.ok(card.includes(`href="${expected}"`), 'support href comes from the kind registry docs field');
  assert.ok(card.includes('target="_blank"'), 'support link indicates a new tab visually and by behavior');
  assert.ok(card.includes('rel="noopener noreferrer"'), 'new-tab link is hardened');
  assert.match(card, /aria-label="Support for OpenRouter \(opens in a new tab\)"/);
  assert.ok(card.includes('<span class="new-tab" aria-hidden="true">'), 'new-tab marker is decorative');
  const custom = cardSection(catalog, 'custom-1');
  assert.match(custom, /No support link configured/, 'custom kinds without a support URL say so');
  assert.ok(!custom.includes('<a ') || !custom.includes('Support</span>'), 'no dead support link for custom kinds');
  assert.ok(custom.includes(`data-tip="${TIPS.noSupport}"`), 'missing-link note is keyboard-focusable with a tooltip');
  const list = hosts['#providers-list'].innerHTML;
  assert.ok(list.includes(`href="${expected}"`), 'List view exposes the same Support action');
  assert.ok(list.includes(`data-tip="${TIPS.support}"`), 'List view Support carries the same tooltip');
  assert.doesNotMatch(catalog + list, /help\.openai\.com/, 'no invented support URLs');
});

test('provider logos keep letter fallbacks for kinds without SVGs', async () => {
  const { hosts, CATALOG } = await renderCatalog();
  const catalog = hosts['#providers-catalog'].innerHTML;
  const qwen = cardSection(catalog, 'qwen-1');
  assert.match(qwen, /catalog-letter/, 'letter fallback renders beneath product icons');
  assert.ok(qwen.includes('/icons/providers/qwen.svg'), 'Qwen now ships a brand asset');
  const openrouter = cardSection(catalog, 'openrouter-1');
  assert.ok(openrouter.includes('/icons/providers/openrouter.svg'), 'approved brand asset is used where available');
  assert.match(openrouter, /catalog-letter/, 'letter fallback stays even when the SVG loads');
  const unknown = CATALOG.icon('no-such-kind', 'Mystery');
  assert.match(unknown, /catalog-letter/, 'unknown kinds still render the letter fallback');
  assert.ok(!unknown.includes('<img'), 'no img tag for kinds without an asset');
});

test('provider tooltips dismiss with Escape and clamp to the viewport', () => {
  assert.match(app, /e\.key !== 'Escape'[\s\S]*?closest\('#tab-providers \[data-tip\]'\)[\s\S]*?\.blur\(\)/,
    'Escape blurs the focused tooltip control');
  assert.match(app, /function clampProviderTip\(el\)/, 'viewport clamp helper is wired');
  assert.match(app, /--tip-shift/, 'clamp offset reaches the tooltip style');
  assert.match(css, /\.provider-action-btn\[data-tip\]::after/, 'tooltip shows via CSS on hover/focus');
  assert.match(css, /:focus-visible::after/, 'tooltip shows on keyboard focus too');
  assert.match(css, /max-width:min\(250px,calc\(100vw - 32px\)\)/, 'tooltip width is clamped to the viewport');
});

test('provider fleet cards do not clip child tooltips and flip when room is short', async () => {
  // B1: .card{overflow:hidden} clipped the below-the-button bubbles on the
  // bottom-pinned action row. The fleet card must opt out while the accent
  // bar keeps the card radius, the hovered/focused card paints above
  // siblings, and the clamp helper flips the bubble above when it cannot
  // fit below (List view bottom row inside .catalog-scroll).
  assert.match(css, /\.provider-fleet-card\{overflow:visible\}/, 'fleet card opts out of the inherited card clipping');
  assert.match(css, /\.provider-fleet-card:before\{[^}]*border-radius:/, 'accent bar keeps the card radius without clipping');
  assert.match(css, /\.provider-fleet-card:hover,\.provider-fleet-card:focus-within\{[^}]*z-index:/,
    'hovered/focused card paints above sibling cards');
  assert.match(css, /\[data-tip-above\]::after[^}]*bottom:calc\(100% \+ 8px\)/,
    'flipped bubble opens above the control');
  assert.match(app, /data-tip-above/, 'clamp helper toggles the flip attribute');
  assert.match(app, /rect\.bottom \+ 8 \+ estH/, 'flip decision accounts for the estimated bubble height');
  // N1: data-tip values go through the file's esc() like every other attribute.
  assert.doesNotMatch(app, /data-tip="\$\{tip\}"/, 'no unescaped tip interpolation');
  assert.doesNotMatch(app, /data-tip="\$\{TIPS\./, 'no unescaped TIPS interpolation');
  assert.match(app, /data-tip="\$\{esc\(tip\)\}"/, 'action button tips are escaped');
  // N2: tooltip text stays decorative — every tipped control keeps a real
  // accessible name from its visible label or aria-label (asserted per-label
  // above), so CSS-generated content is never the name source.
  const { hosts } = await renderCatalog();
  const catalog = hosts['#providers-catalog'].innerHTML;
  const card = cardSection(catalog, 'openrouter-1');
  for (const label of ['Validate', 'Fetch models', 'Assign agents', 'Configure / Key', 'Details', 'Support']) {
    assert.ok(card.includes(`<span>${label}</span>`), `${label} keeps a visible accessible name beside the tooltip`);
  }
  // N3: credential-leak assertion covers the List view too (both share actions()).
  const list = hosts['#providers-list'].innerHTML;
  assert.doesNotMatch(list, /SECRET/, 'no credential material in list markup');
});

test('provider polish uses theme tokens only and keeps selection styles', () => {
  const block = css.slice(css.indexOf('/* Providers panel polish'), css.indexOf('/* Selected card stays distinct'));
  for (const token of ['--surface-raised', '--ink', '--faint', '--line', '--line-strong', '--mono', '--shadow-soft']) {
    assert.ok(block.includes(`var(${token}`), `polish styles use ${token}`);
  }
  assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/, 'no hardcoded colors in the polish block');
  assert.doesNotMatch(block, /rgb\(/, 'no hardcoded colors in the polish block');
  assert.match(css, /\.provider-fleet-card\.is-selected\{[^}]*var\(--accent\)[^}]*var\(--selection-line\)/, 'selected card uses accent + selection tokens');
});
