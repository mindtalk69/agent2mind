# Review: Settings Redesign, Fix Round, and Table Design (`4b1c85d`..`b50b354`)

- **Reviewer:** `agy/Gemini 4 Hydrogen (High)`
- **Task:** `settings-table-design` (base `4b1c85d`, head `b50b354`)
- **Prior rounds reviewed:** `7ac3a57` (initial redesign), `16c368f` (`tasks/agent-muse-settings-redesign-fix.md`), `b50b354` (`tasks/agent-muse-settings-table-design.md`)
- **Verdict:** **ACCEPT**

## Summary

Across `16c368f` and `b50b354`, Muse resolved all blocking, should-fix, and note findings from the earlier `7ac3a57` rejection (`tasks/reviews/settings-redesign-agy-review-2026-11-29.md`) and implemented the Round 2 "Model assignments" table design item by item without touching out-of-scope files (`src/`, `public/style.css`, other tabs). All 24 tests in `test/roles-ui.test.mjs` and all 1,461 tests in `npm test` pass after the final commit, `Test` and `Test all` remain strictly read-only (`/api/roles/test` only), and dynamic strings rendered into HTML go through `esc()` (or `CATALOG.icon`).

There are three non-blocking `should-fix` edge cases and three minor `note` items documented below for follow-up polish.

---

## Findings

### [S1] `should-fix` — `renderTable()` masks explicit empty live model/provider values with saved state (`public/roles.js:458`)
- **Location:** `public/roles.js:451-458` (`renderTable`)
- **Issue:** `renderTable()` falls back with `live.provider || saved.provider, model: live.model || saved.model`. When the role card is mounted and the user sets `model` to `""` (either by choosing `— none —`, clearing a free-text model input, or switching to a provider that does not list the previous model so `change` resets `model` to `""` at `public/roles.js:737`), `live.model` is `""` (falsy), so `"" || saved.model` displays the stale saved model alongside the new provider.
- **Concrete scenario:**
  1. `hermes` is saved as `deepseek` / `deepseek-chat`.
  2. In Cards view, switch `hermes` Provider to `anthropic` (which does not list `deepseek-chat`, resetting the model select to `""`).
  3. Switch to Table view: the Hermes row displays `Anthropic` / `deepseek-chat` (stale saved model under the wrong provider) instead of `Anthropic` / `—`, even though `cfg('hermes')` is `{ provider: 'anthropic', model: '' }` and `Test`/`Save` use `""`.
- **Fix:** Check `hasCard` / `live.model !== undefined ? live.model : saved.model` (and `live.provider !== undefined ? live.provider : saved.provider`) so `saved` is only used when the cards are not mounted yet.

### [S2] `should-fix` — Failed `applyRole()` leaves `testState[id]` stuck in `'testing'` in Table view (`public/roles.js:637,650-655`)
- **Location:** `public/roles.js:636-656` (`applyRole`)
- **Issue:** `applyRole(id)` sets `testState[id] = { state: 'testing' }` on line 637, clears it on `r.ok` (line 648), and writes the error directly to `[data-status]` via `statusText('st-bad', ...)` on `!r.ok` or `catch` (lines 650-655) without resetting `testState[id]`.
- **Concrete scenario:**
  1. In Cards view, click **Apply** on `orchestrator` when `/api/roles/apply` returns `{ ok: false, error: '...' }` or throws.
  2. The card shows the red error text, then the user switches to **Table** view.
  3. `renderTable()` reads `testState['orchestrator'].state === 'testing'`, rendering an indefinitely spinning Test button (`.is-testing`, `pointer-events: none`, `aria-busy="true"`) and a blue dot (`st-testing`).
- **Fix:** Clear or set `testState[id]` (e.g., reset to previous state or `undefined`) in `else` and `catch` (or use `finally` if not `r.ok`).

### [S3] `should-fix` — Active Cards/Table toggle button has no fill distinction in light theme (`public/roles.js:56`)
- **Location:** `public/roles.js:54-56`, `public/style.css:63,67,84,2348`
- **Issue:** `.roles-view button[aria-pressed="true"]` uses `background: var(--control-bg)` inside `.roles-assign-panel` (`background: var(--panel)`). In `public/style.css` light theme (`html[data-theme="light"]`), `--panel` is `#FFFFFF` and `--control-bg` is `rgba(255,255,255,.70)`, which composites to `#FFFFFF`—identical to the inactive `transparent` button background, leaving no filled active state in light mode.
- **Concrete scenario:** Switch the dashboard to Light theme and inspect `#roles-view-cards` (`aria-pressed="true"`) vs `#roles-view-table` (`aria-pressed="false"`): both buttons share a `#FFFFFF` background, differing only in icon stroke shade (`--text-primary` vs `--text-muted`).
- **Fix:** Use `background: var(--surface-raised)` (matching `.exec-mode button[aria-checked="true"]` at `public/style.css:2348`, which resolves to `#172640` in dark and `#EAF0F8` in light).

### [N1] `note` — Table row test status dot is `aria-hidden="true"` without screen-reader text (`public/roles.js:467-468`)
- **Location:** `public/roles.js:467-468` (`renderTable`)
- **Issue:** In Table view, `.rt-dot` carries `title="${esc(label)}"` and `aria-hidden="true"`, while the Test button has `aria-label="Test ${esc(roleName)}"` (which overrides `title` for the accessible name). Screen readers hear the aggregate footer (`role="status"`), but not which specific role passed or failed. Adding a `<span class="sr-only">${esc(label)}</span>` inside the row or action cell would expose per-row status without altering visual layout.

### [N2] `note` — `restore()` lacks error handling and numeric advanced fields omit `esc()` (`public/roles.js:363-369,658-665`)
- **Location:** `public/roles.js:363,365,367,369` (`roleInner`), `public/roles.js:658-665` (`restore`)
- **Issue:** Unlike `save`, `testRole`, `testAll`, and `applyRole`, `restore()` does not wrap its `api()` calls in `try/catch` to surface failures in `#roles-gate`. Separately, `roleInner()` interpolates `r.temperature`, `r.maxTokens`, `r.timeoutMs`, and `r.retries` without `esc(...)`; server-side `num()` in `src/role-config.mjs:37-38` keeps these numeric or `null`, so this is defense-in-depth only.

### [N3] `note` — Minor leftover CSS/ARIA items from `7ac3a57` (`public/roles.js:83`, `public/index.html:380`)
- **Location:** `public/roles.js:83`, `public/index.html:380`
- **Issue:** `.role-card.flash{border-color:var(--success)}` (`public/roles.js:83`) has no caller (`flash()` only mutates button textContent), and `#roles-overview` (`public/index.html:380`) places `aria-label` on a generic `<div>` without an explicit landmark/group `role`.

---

## Prior `agy` Findings Verification (`7ac3a57` → `b50b354`)

| Prior ID | Status | Evidence in `public/roles.js` / `test/roles-ui.test.mjs` |
|---|---|---|
| **B1** (`renderTable` reads live `cfg`) | Fixed (see `[S1]` for `""` edge case) | `renderTable()` reads `cfg(id)` (`lines 451-458`); tested in `test/roles-ui.test.mjs:351-363`. |
| **B2** (duplicate model search filter) | Fixed | `<div data-model-field>` wrapper (`line 355`) replaced via `field.innerHTML` (`lines 741-742`); tested in `test/roles-ui.test.mjs:365-400`. |
| **S1** (Decisions card dirty indicator) | Fixed | `markDirty()` resolves outer `.role-card` via `.closest('.role-card')` and ORs `jev-decision \|\| ms-decision` (`lines 786-799`); tested in `test/roles-ui.test.mjs:402-419`. |
| **S2** (`.role-info` inert / JEV-only Decisions label) | Fixed | `.role-info` changed to non-interactive `<span>` with `.sr-only` text (`line 385`); Decisions header uses dedicated markup (`lines 404-406`); tested in `test/roles-ui.test.mjs:421-431`. |
| **S3** (`api()` error handling & button lock) | Fixed (`restore()` noted in `[N2]`) | `api()` catches transport/JSON failures and checks `!r.ok` (`lines 171-188`); `save`, `testRole`, `testAll`, `applyRole` handle errors and `finally` (`lines 530-656`); tested in `test/roles-ui.test.mjs:433-499`. |
| **S4** (Advanced labels & table focus loss) | Fixed | All 7 advanced controls use `<label for="adv-...-${id}">` (`lines 358-370`); `testRole()` saves `focusedTableRole()` and calls `restoreTableFocus()` (`lines 562-600`); tested in `test/roles-ui.test.mjs:529-552`. |
| **N1** (`Discard` restores gate banner) | Fixed | `#roles-discard` click calls `renderGate()` (`line 769`); tested in `test/roles-ui.test.mjs:518-527`. |
| **N2** (Provider icon sizing 20–24px) | Fixed | `.role-provider-row .catalog-icon` and `.prov-row .catalog-icon` set to `22px × 22px` (`line 94`); tested in `test/roles-ui.test.mjs:554-558`. |
| **N3** (UI unit test coverage) | Fixed | `test/roles-ui.test.mjs` expanded from 5 to 24 tests covering fix round + round 2 table design. |

---

## Round 2 Table Design Spec Verification (`tasks/agent-muse-settings-table-design.md`)

| Requirement | Result | Evidence |
|---|---|---|
| 1. Rounded `"Model assignments"` panel (`15px` bold) + top-right icon toggle (`aria-label`, `aria-pressed`), old text buttons removed | Pass (light fill `[S3]`) | `public/index.html:381-391`, `public/roles.js:54-56,121-127`, `test/roles-ui.test.mjs:641-650`. |
| 2. Exactly 3 columns (`Role \| Provider / Model \| Action`), normal-weight header with bottom rule; 5 separate rows (`JEV` and `Microsoft Decision` split); colored `ICONS[id]` + bold name, no sub-label; 2-line provider display name + dimmed smaller model; borderless Test bolt (spinner + dot) & Configure sliders (`data-configure` → Cards focused on role) | Pass (`""` edge `[S1]`) | `public/roles.js:130-147,424-476,671-681,710-718`, `test/roles-ui.test.mjs:560-598`. |
| 3. Thin muted row separators, ~48px+ generous row height (`12px` padding + `28px` icon), no zebra striping | Pass | `public/roles.js:131-132`. |
| 4. Muted `ⓘ` footer reporting real session state only (`"Connection status has not been verified - use ⚡ to test a role."` or `"<n> of 5 roles tested · <k> failed"`) | Pass | `public/roles.js:148-149,427,437-442,475`, `test/roles-ui.test.mjs:600-639`. |
| 5. Inline SVGs (`currentColor`), no new files/CDN, horizontal scroll inside `.roles-table-wrap` on narrow screens, dark/light tokens | Pass | `public/roles.js:35-41,121,128-129,424-427` (uses literal `⚡` only inside the brief's exact footer string); all `var(--*)` tokens present in `public/style.css` dark and light blocks. |
| 6. Safety rule: `Test` and `Test all` never save or apply | Pass | `public/roles.js:582-634`, `test/roles-ui.test.mjs:501-516`. |
| Scope (`public/roles.js`, `public/index.html`, `test/roles-ui.test.mjs` only since `89dff80`) | Pass | `git diff --stat 89dff80 b50b354` touches only those 3 files (`+673/-114`). |

---

## Checks Performed

- `node --check public/roles.js`: passed (exit 0).
- `node --test test/roles-ui.test.mjs`: **24/24 passed, 0 failed** (`1.33s`).
- `npm test` (`node --test`): **1461/1461 passed, 0 failed, 0 skipped** (`44.06s`).
- Inspected `git diff 16c368f b50b354`, `git diff 89dff80 b50b354`, and full `public/roles.js` (`801` lines), `public/index.html` (`#tab-settings`), `public/catalog.js`, and `test/roles-ui.test.mjs` (`666` lines).
- CSS token audit across `public/roles.js` against `:root,html[data-theme="dark"]` and `html[data-theme="light"]` in `public/style.css`: all referenced custom properties resolve (`--font-mono` inherited from `:root` in light theme).
- Live spare-port server check (`A2M_FLEET_AUDIT=off`, ephemeral port `41081`, isolated temp data/home/providers/roles): verified `GET /` (`51291` bytes, contains `#roles-assignments`, `<h3>Model assignments</h3>`, `#roles-view-cards`, `#roles-view-table`), `GET /roles.js` (`46011` bytes), and `GET /api/roles` (`ok: true`, `rolesConfigured: true`, 4 providers).

## Unverified

- **Live visual browser rendering & DOM interaction:** No headless browser (`chromium`, `google-chrome`, `playwright`) is installed in this environment, so visual rendering in dark/light themes, 48px+ row layout, narrow-viewport horizontal scroll containment, focus outlines, and real browser DOM events (`change`, `click`, `scrollIntoView`) were not executed in a live browser engine.
