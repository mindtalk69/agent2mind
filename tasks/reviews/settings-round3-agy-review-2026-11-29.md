# Independent review: Settings round 3 — base `b50b354`, head `f231e60`

Verdict: **accept**. All six items from `tasks/agent-muse-settings-round3.md` (covering `dsh` B1/S1/S2/N1/N2 and `agy` S1/S2/S3/N1/N2) are fixed cleanly and backed by targeted unit tests, with no regressions to the table design, escaping, or the Test safety rule. Two minor non-blocking notes are recorded below.

## Classification and scope

- **Reviewer:** `agy/Gemini 4 Hydrogen (High)`. Read-only review; only this report and its verdict JSON were written. No implementation file was modified, no server was started on ports 7317/7417, and no external network call was made.
- **Inputs inspected:** `git diff b50b354 f231e60` (`public/roles.js`, `test/roles-ui.test.mjs`), `main:tasks/agent-muse-settings-round3.md`, `main:tasks/reviews/settings-dsh-review-2026-11-29.md`, `main:tasks/reviews/settings-agy-review-2026-11-29.md`, `main:tasks/agent-muse-settings-table-design.md`, `public/roles.js`, `public/index.html` (`#tab-settings`), `public/style.css` (dark and light theme token blocks), `test/roles-ui.test.mjs`, `AGENTS.md` ("Current direction", rule 10), and `.agents/skills/karpathy-guidelines/SKILL.md`.
- **Scope & diff hygiene:** `git diff --stat b50b354 f231e60` touches only `public/roles.js` (+56 / -12) and `test/roles-ui.test.mjs` (+133 / -3). No `src/`, `public/index.html`, `public/style.css`, `package.json`, or lockfile changes. `git diff --check b50b354 f231e60` is clean.
- **Karpathy guidelines (rule 10):** Every changed line maps directly to a round 3 item, with minimal surgical edits (`ROLE_SHORT` lookup, `'provider' in live` / `'model' in live` with `??`, error-branch resets in `applyRole()`, `try/catch/finally` in `restore()`, inset `--selection` ring on the pressed toggle, `testLabel` in `aria-label`) and no speculative abstractions.

## Round 3 checklist

| Item | Result | Evidence |
|---|---|---|
| **B1** (live empty model/provider shows `—`, not stale saved value) | **pass** | `renderTable()` (`public/roles.js:470-474`) uses `'provider' in live ? live.provider : saved.provider` and `'model' in live ? live.model : saved.model` with `??`; empty strings stay empty and render as `—`. Verified by `test/roles-ui.test.mjs:668-693`. |
| **S1** (`applyRole()` clears testing spinner on `!r.ok` and throw) | **pass** | `applyRole()` (`public/roles.js:671-685`) sets `testState[id] = { state: 'bad', text }`, calls `paintStatus(id)`, and re-renders the table when `view === 'table'`. Verified by `test/roles-ui.test.mjs:695-735`. |
| **S2** (`restore()` error handling & button re-enable) | **pass** | `restore()` (`public/roles.js:688-707`) disables `#roles-restore`, wraps both `api()` calls in `try/catch/finally`, renders errors in `#roles-gate` via `showNotice(..., 'err')` with `esc()`, and re-enables the button in `finally`. Verified by `test/roles-ui.test.mjs:737-752`. |
| **S3** (light-theme active Cards/Table toggle visibility) | **pass** | `.roles-view button[aria-pressed="true"]` (`public/roles.js:65`) adds `box-shadow:inset 0 0 0 1px var(--selection);font-weight:600` using existing design tokens (`--selection` is `#45D9FF` in dark, `#007A99` in light). Verified by `test/roles-ui.test.mjs:793-798`. |
| **N1 (dsh)** (5 short table role names, cards keep longer labels) | **pass** | `ROLE_SHORT` (`public/roles.js:16-22`) maps to `Orchestrator`, `Hermes`, `JEV`, `MS Decision`, `Reviewer` for `renderTable()` (`:478`), while cards continue using `ROLE_LABELS`. Verified by `test/roles-ui.test.mjs:582-588,754-765`. |
| **N1 (agy)** (per-role test result in Test button `aria-label`) | **pass** | `renderTable()` (`public/roles.js:482,486`) sets `aria-label="${esc(testLabel)}"` (`Test <Role> — testing` or `Test <Role> — <label>`). Verified by `test/roles-ui.test.mjs:586,767-791`. |
| **Design & safety invariants** | **pass** | 3-column table (`Role`, `Provider / Model`, `Action`), icon-only Cards/Table toggle with `aria-pressed`, live `cfg(id)` display, real-only `tableFooter()`, `Test` never calls `/api/roles/save` or `/api/roles/apply`, and all new/changed HTML strings pass through `esc()`. |

## Findings

### [N1] `note` — Failed `applyRole()` counts toward tested/failed roles in the table footer (`public/roles.js:674,681`)
- **Location:** `public/roles.js:447-450` (`tableFooter`), `public/roles.js:674,681` (`applyRole`)
- **Observation:** On `!r.ok` or a thrown `/api/roles/apply` error, `applyRole()` writes `testState[id] = { state: 'bad', text }`, which satisfies the round 3 brief ("reset it (to its previous value or `fail` with the error)"). Because `tableFooter()` counts every entry in `testState` whose `state` is `'ok'` or `'bad'`, a failed Apply causes the table footer to report `"1 of 5 roles tested · 1 failed"` even when no `/api/roles/test` request ran.
- **Concrete scenario:** In Cards view, click `Apply` on `Orchestrator` and receive `{ ok: false, error: 'denied' }`, then switch to Table view without clicking `Test`. The Orchestrator row correctly has no spinner and shows the `denied` error, and the footer displays `1 of 5 roles tested · 1 failed`.

### [N2] `note` — Active Cards/Table toggle keeps `var(--control-bg)` fill in light theme (`public/roles.js:65`)
- **Location:** `public/roles.js:65`, `public/style.css:67,84`
- **Observation:** The added `box-shadow: inset 0 0 0 1px var(--selection)` and `font-weight: 600` make the pressed toggle clearly visible in both dark and light themes using existing tokens, meeting the round 3 brief ("visible background/border"). Note that `background: var(--control-bg)` itself (`rgba(255,255,255,.70)` over `--panel: #FFFFFF`) remains flat white in light mode; if a filled pill background is still wanted in light mode alongside the ring, `--surface-raised` (`#EAF0F8` in light, `#172640` in dark) would provide one.

## Checks performed

- `git diff --stat b50b354 f231e60` and `git diff --check b50b354 f231e60`: 2 files changed (`public/roles.js`, `test/roles-ui.test.mjs`), clean whitespace/patch check.
- `node --check public/roles.js`: passed (exit 0).
- `node --test test/roles-ui.test.mjs`: **32/32 passed**, 0 failed, 0 skipped, 0 cancelled, 0 todo (1607.62ms).
- `npm test`: **1469/1469 passed**, 0 failed, 0 skipped, 0 cancelled, 0 todo (56231.00ms, exit 0).
- Inspected all HTML interpolation sites in the round 3 diff (`renderTable()` and `restore()`) and confirmed `esc()` wrapping with no double-escaping.
- Checked all CSS tokens used in `.roles-view button[aria-pressed="true"]` against `public/style.css` dark and light themes.

## Areas not verified

- **Live browser rendering & computed styles:** No headless browser or DOM layout engine is available in this environment, so light/dark visual contrast, focus outline rendering, and narrow-screen horizontal scrolling were checked by code and token inspection rather than rendered pixels.
- **Live server & real provider calls:** No dashboard server was started on 7317/7417 and no external network/provider calls were run; API failure paths in `applyRole()`, `restore()`, and `testRole()` are verified against the stubbed `fetch` harness in `test/roles-ui.test.mjs`.
- **Non-ok HTTP response in `restore()` (`else` branch at `public/roles.js:699-701`):** The unit test covers a thrown error from `/api/roles/restore`; the `{ ok: false, error }` 200-OK branch and `/api/roles/backups` failure were verified by inspection of the shared `try/catch/finally` block.
