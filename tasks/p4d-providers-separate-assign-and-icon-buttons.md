# Task: P4d — Separate "Assign to Agents" Form & Small Icon Buttons on Providers Tab

Type: ui

## Goal
1. **Separate Provider Registration from Agent Assignment**:
   - Remove the `2 · Assign provider and model to agents` (`#provider-bindings`) section from `providerModalHtml()` (`#provider-modal`) so **Manage providers** is dedicated purely to registering, validating, testing, and removing providers.
   - Create a dedicated **Assign providers to agents** modal/form (`#provider-bind-modal`, rendered by `providerBindModalHtml()` and opened via `openProviderBindModal()` / closed via `closeProviderBindModal()`).
   - After a provider is successfully validated and registered via `#provider-form` submit, close `#provider-modal` and automatically open `#provider-bind-modal` (`openProviderBindModal()`) so the operator can immediately assign the newly registered provider and model to agents.
   - Also add an **Assign to agents** button (`id="providers-assign"`) on the Providers tab so the operator can open the assignment form directly at any time, and keep `[data-provider-bind]` refreshes inside `openProviderBindModal()` (not `openProvidersModal()`).
2. **Compact Small Icon Buttons on the Providers Tab**:
   - Update the buttons on `#tab-providers` (`#providers-manage`, `#providers-assign`, `[data-provider-view="cards"]`, `[data-provider-view="list"]`, `[data-provider-view="routing"]`, `[data-provider-operation="plan"]`) to use compact small icon buttons (`class="btn ghost mini provider-tool-btn"` / `class="tool-btn wide"` style with a `12×12` `<svg class="tool-icon" viewBox="0 0 12 12" aria-hidden="true">...</svg>` icon + label, and active highlight when `aria-pressed="true"`).

Files:
- public/index.html
- public/app.js
- public/style.css
- test/architecture-view.test.mjs

## Detailed Requirements

### 1. `public/index.html`
- Update `#tab-providers` (around lines 199–210):
  - Panel header:
    ```html
    <div class="panel-head">
      <h2>Providers</h2>
      <div class="row">
        <button class="btn ghost mini provider-tool-btn" id="providers-manage" type="button"><svg class="tool-icon" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2v8M2 6h8"/></svg><span>Manage providers</span></button>
        <button class="btn mini provider-tool-btn" id="providers-assign" type="button"><svg class="tool-icon" viewBox="0 0 12 12" aria-hidden="true"><circle cx="3.2" cy="4" r="1.7"/><path d="M1 9.5c.4-1.6 1.3-2.3 2.2-2.3s1.8.7 2.2 2.3"/><path d="M6.8 6h4M9 3.8L11 6 9 8.2"/></svg><span>Assign to agents</span></button>
      </div>
    </div>
    ```
  - View & plan toolbar (`<div class="actions provider-toolbar">`):
    ```html
    <div class="actions provider-toolbar" role="toolbar" aria-label="Provider views and actions">
      <button type="button" class="btn ghost mini provider-tool-btn" data-provider-view="cards" aria-pressed="true"><svg class="tool-icon" viewBox="0 0 12 12" aria-hidden="true"><rect x="1.2" y="1.5" width="4.1" height="4" rx="0.8"/><rect x="6.7" y="1.5" width="4.1" height="4" rx="0.8"/><rect x="1.2" y="6.5" width="4.1" height="4" rx="0.8"/><rect x="6.7" y="6.5" width="4.1" height="4" rx="0.8"/></svg><span>Catalog cards</span></button>
      <button type="button" class="btn ghost mini provider-tool-btn" data-provider-view="list" aria-pressed="false"><svg class="tool-icon" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 3h8M2 6h8M2 9h8"/></svg><span>List view</span></button>
      <button type="button" class="btn ghost mini provider-tool-btn" data-provider-view="routing" aria-pressed="false"><svg class="tool-icon" viewBox="0 0 12 12" aria-hidden="true"><circle cx="2.5" cy="3" r="1.2"/><circle cx="2.5" cy="9" r="1.2"/><circle cx="9.5" cy="6" r="1.2"/><path d="M3.7 3h2.3l2.3 3M3.7 9h2.3l2.3-3"/></svg><span>Routing matrix</span></button>
      <button type="button" class="btn ghost mini provider-tool-btn" data-provider-operation="plan"><svg class="tool-icon" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="1.5" width="8" height="9" rx="1"/><path d="M4 4.2h4M4 6.2h4M4 8.2h2.5"/></svg><span>Plan changes</span></button>
    </div>
    ```
- Add `<div id="provider-bind-modal" class="modal" hidden></div>` right after `<div id="provider-modal" class="modal" hidden></div>` near line 487.

### 2. `public/app.js`
- In `providerModalHtml()`:
  - Remove `<div class="docs-sec" id="provider-bindings">...</div>` completely from `providerModalHtml()` so `#provider-modal` only contains the registered/pending provider cards (`providerCardsHtml(state)`) and the `Validate & register provider` form (`#provider-form`).
- Add `providerBindModalHtml()`, `openProviderBindModal()`, and `closeProviderBindModal()`:
  ```js
  function providerBindModalHtml() {
    const state = providerStateOrEmpty();
    return `<div class="modal-bg" data-close-provider-bind></div>
      <div class="modal-panel verify-panel" role="dialog" aria-modal="true" aria-labelledby="provider-bind-title">
        <div class="modal-head"><b id="provider-bind-title">Assign providers to agents</b><span class="src">${(state.providers || []).length} registered · per-agent binding</span><button class="x" data-close-provider-bind title="close">×</button></div>
        <div class="docs-body">
          <div class="docs-sec" id="provider-bindings"><b>Assign provider and model to agents</b>
            <div class="provider-note">Pick a provider for each agent first; the model column then lists only that provider's fetched/checked models. A model cannot be chosen while the agent is native.</div>
            <table class="bind-table"><thead><tr><th>agent</th><th>provider</th><th>fallback</th><th>model</th><th></th></tr></thead>
              <tbody>${providerBindingRows(state)}</tbody></table>
            <div class="provider-note">Codex writes one profile per provider; Goose writes the active provider into config.yaml. Apply previews every file and never includes the key.</div>
          </div>
        </div>
        <div class="docs-foot"><span class="src">Save binds the agent in strategy.json; use Plan changes / Apply to write config files.</span><button class="btn ghost mini" type="button" id="provider-bind-back">Manage providers</button><button class="btn mini" type="button" data-close-provider-bind>Done</button></div>
      </div>`;
  }
  ```
- Wire event handlers in `public/app.js`:
  - Clicking `#providers-assign` calls `openProviderBindModal()`.
  - Clicking `[data-close-provider-bind]` calls `closeProviderBindModal()`.
  - Clicking `#provider-bind-back` calls `closeProviderBindModal()` then `openProvidersModal()`.
  - Clicking `[data-provider-bind]` saves the agent binding, calls `await load(true)`, and refreshes `openProviderBindModal()` (keeping the Assign modal open).
  - On `#provider-form` submit success:
    - Call `toast(\`provider \${provider.id} validated & saved\`);`
    - Call `await load(true);`
    - Call `closeProvidersModal();`
    - Call `await openProviderBindModal();` (so agent assignment opens right after registration finishes!).

### 3. `public/style.css`
- Add compact styling for `.provider-toolbar` and `.provider-tool-btn`:
  - `.provider-toolbar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:8px 0}`
  - `.provider-tool-btn{display:inline-flex;align-items:center;gap:5px;padding:4px 9px;font-size:11px;line-height:1.2;border-radius:7px}`
  - `.provider-tool-btn .tool-icon{width:12px;height:12px;stroke:currentColor;fill:none;stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round;flex:0 0 auto}`
  - `.provider-tool-btn[aria-pressed="true"]{border-color:var(--selection);background:var(--selection-soft);color:var(--ink)}`

### 4. `test/architecture-view.test.mjs`
- Add tests verifying:
  - `#tab-providers` toolbar buttons (`data-provider-view="cards"`, `list`, `routing`, `data-provider-operation="plan"`, `#providers-manage`, `#providers-assign`) are `.provider-tool-btn` with `12×12` `.tool-icon` SVGs.
  - `providerModalHtml()` no longer contains `#provider-bindings`, while `providerBindModalHtml()` renders `#provider-bindings` inside `#provider-bind-modal`, and `#provider-form` submit calls `closeProvidersModal()` + `openProviderBindModal()`.

## How to verify
```bash
node --test test/architecture-view.test.mjs test/provider-form.test.mjs test/provider-registry.test.mjs
npm test
node --check public/app.js
```
