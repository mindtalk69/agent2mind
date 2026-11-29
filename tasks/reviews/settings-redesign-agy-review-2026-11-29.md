# Review: Settings Redesign (`7ac3a57` vs `4b1c85d`)

- **Reviewer:** `agy/Gemini 4 Hydrogen (High)`
- **Task:** `settings-redesign` (brief: `tasks/operator-settings-redesign.md`)
- **Range:** `4b1c85d` → `7ac3a57` (`public/index.html`, `public/roles.js`)
- **Verdict:** **REJECT**

## Summary

The redesign preserves all `/api/roles` request contracts, adds proper HTML escaping via `esc()` across provider/model/status/policy rendering, keeps `Test` and `Test all` strictly read-only (`POST /api/roles/test` only), and self-contains all new CSS classes in `public/roles.js` using existing dark/light theme tokens from `public/style.css`.

However, there are **two blocking functional bugs** in the newly added features (`renderTable` sync and the searchable model filter on provider switches), plus several `should-fix` issues around per-role dirty indicators on the Decisions card, inert info buttons, unhandled fetch failures locking action buttons, and accessibility.

---

## Findings

### [B1] `blocking` — Table view displays stale saved state instead of live unsaved edits (`public/roles.js:387`)
- **Location:** `public/roles.js:383-399` (`renderTable`)
- **Issue:** `renderTable()` populates each row's `Provider / Model` cell from `filled(id)` (which reads `state.roles[id]`, the last loaded/saved server payload) rather than `cfg(id)` (the live form inputs in `#roles-panels`).
- **Concrete scenario:**
  1. In Cards view, change `orchestrator` model from `sonnet` to `opus` (without saving; `Unsaved changes` is visible).
  2. Switch to **Table** view (`#roles-view-table` → `applyView()` → `renderTable()`).
  3. The Orchestrator row still shows `anthropic / sonnet` instead of `anthropic / opus`.
  4. Clicking **Test** on that row calls `testRole('orchestrator')`, which sends `cfg('orchestrator')` (`opus`) to `/api/roles/test`, so the table displays `Verified` next to `anthropic / sonnet` even though `opus` was tested. Clicking **Save changes** likewise saves `opus` while the table displays `sonnet`.
- **Fix:** Read live form values via `cfg(id)` when cards are rendered (falling back to `filled(id)` only if `cfg(id)` is empty/unmounted), and call `renderTable()` (or update the row) when edits or `applyRole()` occur while in table view.

### [B2] `blocking` — Switching providers duplicates or orphans the model search filter input (`public/roles.js:608-613`)
- **Location:** `public/roles.js:192-197` (`modelFieldHTML`), `public/roles.js:601-617` (`change` listener)
- **Issue:** When a provider lists `> 6` models, `modelFieldHTML()` returns two sibling elements: `<input type="search" data-model-filter ...>` followed by `<select data-f="model">`. On provider change, line 608 queries only `const cur = card.querySelector('[data-f="model"]');` and sets `cur.outerHTML = modelFieldHTML(prov.value, related);`, leaving the previous `[data-model-filter]` input untouched in the DOM.
- **Concrete scenario:**
  1. Select a provider with `> 6` models (e.g., 12 models); the card renders `[data-model-filter]` ("Filter 12 models…") above `<select data-f="model">`.
  2. Switch the provider dropdown to another provider with `> 6` models (e.g., 10 models). `cur.outerHTML` inserts a second `"Filter 10 models…"` search input while leaving `"Filter 12 models…"` above it. Repeating switches stacks duplicate search boxes.
  3. Switching to a provider with `<= 6` or `0` models (free-text `<input data-f="model">`) leaves the old `"Filter 12 models…"` search input stranded above the field as a dead control.
- **Fix:** Remove any existing `card.querySelector('[data-model-filter]')` before replacing `cur.outerHTML`, or wrap the filter + model control in a dedicated container (e.g., `[data-model-field]`) and replace its `innerHTML`.

### [S1] `should-fix` — Decisions card per-role dirty badge and border never activate (`public/roles.js:360,365-366,653-661`)
- **Location:** `public/roles.js:358-372` (`decisionsCard`), `public/roles.js:653-661` (`markDirty`)
- **Issue:** In `decisionsCard()`, `[data-role="jev-decision"]` and `[data-role="ms-decision"]` are placed on the inner `.role-sub` wrappers (`line 360`), while `[data-dirty]` (`● unsaved`) lives in `roleHead` on the outer `.role-card` (`line 365-366`), which has no `data-role`. In `markDirty()` (`lines 653-661`), `card.querySelector('[data-dirty]')` returns `null` for both decision roles, and `.is-dirty` is toggled on `.role-sub` (which has no `.role-sub.is-dirty` CSS rule; only `.role-card.is-dirty` is styled on `line 82`).
- **Concrete scenario:** Edit `jev-decision` or `ms-decision` model. The top bar shows `Unsaved changes`, but the Decisions card shows neither `● unsaved` nor an amber border.

### [S2] `should-fix` — `.role-info` info buttons are inert on click/keyboard and mislabeled on Decisions (`public/roles.js:347,366`)
- **Location:** `public/roles.js:347` (`roleHead`), `public/roles.js:366` (`decisionsCard`)
- **Issue:** Each card renders `<button type="button" class="role-info" data-info="${id}" title="${esc(ROLE_INFO[id])}" aria-label="About ${esc(ROLE_LABELS[id])}">&#9432;</button>`, but no click/keydown handler listens for `[data-info]`. Clicking or pressing Enter/Space on the button does nothing, and `title` tooltips are inaccessible to keyboard-only and touch users. Additionally, `decisionsCard()` (`line 366`) reuses `roleHead('jev-decision')` via `.replace()`, leaving `data-info="jev-decision"`, `title="First decision engine..."`, and `aria-label="About JEV"` on the combined Decisions card header.

### [S3] `should-fix` — Unhandled `api()` rejections leave Save/Test all buttons permanently disabled (`public/roles.js:150,464,493`)
- **Location:** `public/roles.js:150` (`api`), `public/roles.js:464-472` (`save`), `public/roles.js:475-513` (`testRole`, `testAll`), `public/roles.js:515-531` (`applyRole`)
- **Issue:** `api()` calls `r.json()` without checking `r.ok` or catching transport errors. `save()` disables `#roles-save` (`line 464`) and `testAll()` disables `#roles-test-all` (`line 493`) with no `try/catch/finally`.
- **Concrete scenario:** If `/api/roles/test` or `/api/roles/save` fails with a network error or returns a non-JSON 401/500 body, the async function rejects before re-enabling the button, leaving `#roles-save` or `#roles-test-all` permanently disabled and roles stuck in `Testing…` (`st-testing`).

### [S4] `should-fix` — Missing `<label>` associations in Advanced settings and focus loss in Table view (`public/roles.js:320-332,478`)
- **Location:** `public/roles.js:320-332` (`roleInner`), `public/roles.js:478,488,499,511` (`testRole`, `testAll`)
- **Issue:**
  1. Inside `<details class="role-adv">`, the 7 controls (`fallback`, `reasoning`, `temperature`, `maxTokens`, `timeout`, `retries`, `policy`) have sibling `<label>` tags with no `for`/`id`, wrapping `<label>`, or `aria-label` (unlike `Provider` at `line 314-315` and `Model` at `lines 188,193,194`).
  2. In Table view, `testRole()` and `testAll()` call `renderTable()`, replacing `wrap.innerHTML` and destroying the focused `Test` button mid-interaction.

### [N1] `note` — `Discard` clears `#roles-gate` even when roles are unconfigured (`public/roles.js:639`)
- **Location:** `public/roles.js:639`
- **Issue:** Clicking `#roles-discard` calls `showNotice('', '')` instead of `renderGate()`, so if `state.rolesConfigured` is `false`, the `"Define roles to begin."` warning disappears until the page reloads.

### [N2] `note` — Provider `.catalog-icon` renders at default `40×40px` in role/provider rows (`public/roles.js:97-98,130` vs `public/style.css:4417-4418`)
- **Location:** `public/roles.js:97-98,130`, `public/style.css:4417-4418`
- **Issue:** `public/style.css` defaults `.catalog-icon` and `.catalog-icon img` to `40px × 40px`; every other compact row in `style.css` overrides it to `20–24px`, whereas `.role-provider-row` and `.prov-row` do not.

### [N3] `note` — No unit tests cover the new UI behaviors (`test/roles-ui.test.mjs`)
- **Location:** `test/roles-ui.test.mjs`
- **Issue:** All 5 existing tests in `test/roles-ui.test.mjs` pass, but `7ac3a57` added no tests for Table view, `Test all`, `Discard`, per-role dirty tracking, `filterModels`, `gotoRole`, or provider switching when `models.length > 6`. Also `.role-card.flash` (`public/roles.js:83`) is unused CSS, and `#roles-overview` (`public/index.html:384`) places `aria-label` on a roleless `<div>`.

---

## Lead Checklist Verification

| Check | Result | Evidence |
|---|---|---|
| Escaping in `innerHTML` | Pass | All dynamic provider/model/policy/status/error strings pass through `esc()` (`public/roles.js:152-154`); `catalogIcon` escapes via `esc()` / `window.CATALOG.escape` and allowlists icon SVGs (`public/catalog.js:4-8`). |
| `/api/roles` fetch payloads vs `4b1c85d` | Pass | `/api/roles`, `/api/roles/save` (`{ roles }` via identical `cfg()`), `/api/roles/test` (`{ roleId, config: cfg(id) }`), `/api/roles/apply` (`{ roleId, provider, model }`), `/api/roles/backups`, `/api/roles/restore` (`{ backup }`) are identical. |
| `Test` & `Test all` never save or apply | Pass | `testRole` (`lines 475-489`) and `testAll` (`lines 491-513`) only call `/api/roles/test`; server handler (`src/server.mjs:763`, `src/role-validate.mjs:76`) only validates and runs `discoverImpl`. |
| Save / Discard / Restore / Dirty tracking | Partial (see B1, S1, S3, N1) | Tab switching (`public/app.js:10847`) preserves `#tab-settings` DOM; `Restore` and `Save` work; `Discard` resets to `state`; however Table view hides unsaved edits (B1) and Decisions card dirty badge never shows (S1). |
| Table view & cards sync | Fail (B1) | `renderTable()` reads `filled(id)` (saved `state.roles`) instead of live `cfg(id)`. |
| Keyboard & ARIA | Partial (S2, S4, N3) | `role-view` `aria-pressed`, `role="status"`, `<caption class="sr-only">`, `<th scope="col">`, `focus-visible` present; `.role-info` is inert (S2) and Advanced settings labels lack `for`/`aria-label` (S4). |
| Light/dark tokens | Pass | All CSS vars in `public/roles.js:43-137` resolve in both dark (`:root,html[data-theme="dark"]`) and light (`html[data-theme="light"]`) blocks in `public/style.css`. |
| CSS for new classes | Pass | All `roles-*` / `role-*` / `rt-*` / `prov-row` / `decisions-cols` classes are defined in `public/roles.js:43-137` and injected into `<head>` on `DOMContentLoaded` (`line 629`); `.sr-only` and `.btn` come from `public/style.css`. |

---

## Checks Performed
- `npm test` (`node --test`): **1442/1442 passed, 0 failed** (`56.87s`).
- `node --test test/roles-ui.test.mjs test/roles-routes.test.mjs test/role-config.test.mjs test/role-validate.test.mjs test/role-apply.test.mjs test/role-runtime.test.mjs`: **27/27 passed, 0 failed**.
- `git diff 4b1c85d 7ac3a57` and `git show 4b1c85d:public/roles.js` inspected line by line.
- Spare-port server check (`A2M_FLEET_AUDIT=off`, isolated temp dirs, ephemeral port): `GET /` (`50284` bytes, `#tab-settings` and `#roles-table-wrap` present), `GET /roles.js` (`37901` bytes), `GET /api/roles` (`ok: true`, `rolesConfigured: false`, `5` defaults), and automated token audit of all `var(--*)` rules in `public/roles.js` against `public/style.css` dark/light blocks (`0` missing color tokens).

## Unverified
- **Live visual browser rendering & interactive DOM inspection:** No headless browser (`chromium`, `google-chrome`, `playwright`) is installed in this environment, so visual layout, responsive breakpoints (`@media (min-width:1400px)` / `max-width:700px`), computed contrast, and live mouse/keyboard event sequences in a real browser DOM were not executed.
