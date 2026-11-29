# Independent review: Settings table view — base `4b1c85d`, head `b50b354`

Verdict: **reject**. One blocking finding (B1: the table falls back to the saved model when the live
model is empty, which is a valid live state) and two should-fix findings (S1: a failed Apply leaves the
role stuck in "Testing…"; S2: `restore()` has no error handling now that `api()` throws). Two notes
(N1: table role labels differ from the design sketch; N3: an edited role keeps its old test dot) and
one test-coverage note (N2). The design's safety rule holds: `Test` and `Test all` only POST
`/api/roles/test`, never save or apply.

## Classification and scope

- Reviewer: `dsh/deepseek-flash`. Read-only review; only this report and the verdict JSON were
  written. No implementation file touched, no server on 7317/7417, no external network.
- Briefs checked: `tasks/agent-muse-settings-table-design.md` (main), the fix brief
  `tasks/agent-muse-settings-redesign-fix.md` (main), the rejected redesign review
  `tasks/reviews/settings-redesign-agy-review-2026-11-29.md`, AGENTS.md "Current direction" rule 10,
  and `.agents/skills/karpathy-guidelines/SKILL.md`.
- Base `4b1c85d`, head `b50b354`. The settings history is `7ac3a57` (redesign), `16c368f` (fix
  round), `b50b354` (table round). The branch is based on main at `89dff80`; `git diff 4b1c85d
  b50b354` also includes unrelated main commits (`src/assessment.mjs`, `src/plan.mjs`, other task
  briefs/reviews) that are **not** part of this review. The settings implementation is confined to
  `public/index.html`, `public/roles.js`, `test/roles-ui.test.mjs`; `git diff --name-only 16c368f
  b50b354` is exactly those three files.
- `git diff --check 16c368f b50b354`: clean. No package.json/lock change, no new file, no new
  dependency, no `src/` or `public/style.css` change from the two muse commits.
- Karpathy rule 10: the table round is surgical (one render function, one CSS block, four inline
  SVGs, the panel/toggle markup, tests) and every changed line maps to the brief. No speculative
  abstraction or scope widening.

## What the change does

1. **Redesign (`7ac3a57`).** Reworks the Settings tab into cards (orchestrator, Hermes, one shared
   Decisions card, reviewer), a clickable role flow strip, a table view, provider-model selects with
   a filter, per-role dirty tracking, and Test all.
2. **Fix round (`16c368f`).** Addresses agy's reject: live `cfg()` values in the table (B1), whole
   model-field replacement on provider change (B2), shared Decisions-card dirty state (S1),
   non-interactive role info (S2), `api()` `r.ok` checks plus `try/finally` (S3), labelled Advanced
   controls and table focus restore (S4), Discard gate (N1), 22px provider icons (N2), tests (N3).
3. **Table round (`b50b354`).** Moves the Cards/Table toggle into a rounded "Model assignments"
   panel as icon-only segmented buttons with `aria-pressed`; renders three columns
   **Role | Provider / Model | Action**; five rows (JEV and Microsoft Decision separate); role icon
   plus bold name; provider display name plus dimmed model; two borderless SVG icon buttons per row
   (`data-act="test"`, `data-configure`) with `aria-label`/`title`; spinning bolt and an
   8px ok/fail/untested dot; a footer with an ⓘ SVG that reports only real `testState`; and
   horizontal scrolling inside the panel via `overflow-x:auto`.

#### Table design, item by item

| Brief requirement | Result |
|---|---|
| One rounded panel "Model assignments"; Cards/Table icon toggle top-right, `aria-label`/`aria-pressed`, text buttons gone | **pass** — `public/index.html:381-389`, `public/roles.js:121-127,487-498`; served page has the panel and two icon buttons, no "Cards"/"Table" text in Settings |
| Three columns only; header normal weight; muted rule | **pass** — `public/roles.js:472-475`; test asserts exactly 3 `<th>` and no Status |
| Role = existing colored icon + bold role name, no sub-label | **pass structurally** — `public/roles.js:464`, CSS `:85-89`; no `.rt-sub`; see N1 for the long labels |
| Provider / Model = display name + dimmed model, live `cfg(id)`; JEV/MS separate rows | **mostly pass** — `:458-465`, `providerLabel` `:430`; JEV/MS are separate rows; see B1 for the live-empty fallback |
| Action = lightning Test + sliders Configure; `data-act`/`data-configure`; aria-label/title; spinner; ok/fail/untested dot; no Status column | **pass** — `:424-427,460-470`; `gotoRole` switches to Cards and focuses the provider (`:671-681`) |
| Thin row rules, ~48px rows, no zebra | **pass** — CSS `:129-135` (12px cell padding, 28px role icon, no row background) |
| Footer ⓘ with real state only; exact "none tested" and "<n> of 5 · <k> failed" strings | **pass** — `tableFooter` `:437-442`, footer `:475`; tests at `test/roles-ui.test.mjs:600-639`; see N3 for edit-invalidation |
| Inline SVG (currentColor), no new files/CDN/emoji; light/dark tokens; narrow scroll inside panel | **pass** — SVGs `:424-427`, CSS `:121-149`; 22 `var()` tokens all resolve in `public/style.css` dark/light or the local `.roles-center`/`[data-accent]` rules |
| Test never saves or applies | **pass** — `testRole`/`testAll` only call `/api/roles/test` (`:582-634`); test at `test/roles-ui.test.mjs:501-516`; server test route is read-only (`src/role-validate.mjs:76-104`) |

#### agy finding status

| agy id | Status |
|---|---|
| B1 | **partially fixed** — the common non-empty edit works (`:447-458`), but the `||` fallback still shows saved state when the live model is empty (our B1). |
| B2 | **fixed** — the whole `[data-model-field]` group is replaced (`:741-743`); test at `test/roles-ui.test.mjs:365-400`. |
| S1 | **fixed** — dirty state lands on the outer `.role-card` shared by both decision roles (`:787-798`); test `:402-419`. |
| S2 | **fixed** — role info is a non-interactive span with `sr-only` text; the Decisions header no longer carries JEV-only metadata (`:381-386,396-412`); test `:421-431`. |
| S3 | **partially fixed** — `api()` throws on non-ok (`:171-188`), save/test/testAll catch; a failed Apply still leaves `testState` testing (our S1), and `restore()` is uncaught (our S2). |
| S4 | **fixed** — Advanced inputs have `for`/`id` (`:358-370`); table Test restores focus to the same button (`:562-575,600`); tests `:529-552`. |
| N1 | **fixed** — Discard calls `renderGate()` (`:769`); test `:518-527`. |
| N2 | **fixed** — provider icons are 22px (`:94`); test `:554-558`. |
| N3 | **fixed** — the fix/table rounds add 19 tests to the original 5. |

## Findings

### B1 — blocking — table falls back to the saved model when the live model is empty (`public/roles.js:458`)

`renderTable()` chooses the live value with `live.provider || saved.provider` and
`live.model || saved.model` (`:458`). An empty string is a real, supported live state: the model
select explicitly offers "— none —" (`modelFieldHTML` `:232-235`), and changing to a provider that
does not list the current model resets the model to `''` (`:736-742`). In those cases the table falls
back to `filled(id)` (the saved payload) and shows the old model even though the card, `Test` and
`Save` use the empty live value.

Concrete scenario:

1. Cards view, Orchestrator shows `Anthropic / claude-opus-5-5`.
2. Select "— none —" in the model select (unsaved; the card now has no model).
3. Switch to **Table**. The row still shows `Anthropic / claude-opus-5-5`, while the card and
   `cfg('orchestrator')` have `model: ''`.
4. `Test` posts `config: { model: '' }` and `Save` would save the empty model, so the row displays a
   model that neither action uses.

I reproduced this with the test harness: `setSelectedModel('orchestrator', '')` then the table cell is
`P1<span class="rt-model">m2</span>`. This is the same B1 class agy rejected; the new B1 test only
covers `m2 -> m1` (non-empty), so it passes. Use an existence test (`'model' in live ? live.model :
saved.model`) or only fall back when `cfg()` returned `{}` because the cards are not mounted.

### S1 — should-fix — a failed Apply leaves the role stuck in "Testing…" (`public/roles.js:637`)

`applyRole()` sets `testState[id] = { state: 'testing' }` (`:637`) and only clears it on success
(`:648`). On `r.ok === false` (`:650-652`) or a thrown request (`:653-655`) it writes the error into
the card's status DOM with `statusText`, but `testState[id]` stays `{ state: 'testing' }`. The next
render that calls `statusHTML` sees "testing": switching to Table shows the spinning bolt,
`is-testing`/`aria-busy` and the blue `st-testing` dot indefinitely; even a later Save triggers
`load -> renderPanels -> paintStatus` and restores "Testing…" in the card.

Concrete scenario: Cards → Apply Orchestrator → server returns 400 `apply failed` → the card shows the
error, then switch to Table (or Save) and the Orchestrator row shows the spinner and "Testing…"
forever. Reproduced with the harness: `apply 400` leaves the card status `st-bad` but the table row
`is-testing` with `rt-dot st-testing`. This is the fix brief's S3 requirement that "Testing… clears on
any error"; set `testState[id] = { state: 'bad', text }` in both failure branches (or use a
`try/finally` that resets a non-terminal state).

### S2 — should-fix — `restore()` is an uncaught `api()` caller (`public/roles.js:659`)

`api()` now throws on a non-ok response (`:171-188`), which is correct, but `restore()` (`:658-665`)
is the one Settings caller without `try/catch/finally`. A 500 or network error from
`/api/roles/backups` or `/api/roles/restore` rejects out of the click handler: no notice, no flash,
no state change, and the button stays enabled. Before the S3 change, `api()` returned the parsed
body, so this path at least produced "No previous versions"; the new throw makes it silent.

Concrete scenario: click **Restore previous** while `/api/roles/backups` returns 500;
`api()` throws `request failed (500)`, the `await` rejects, and the user sees nothing. Wrap `restore`
in `try/catch` and show the error in `#roles-gate` (or flash the button), and add a test.

### N1 — note — the table uses the long app labels, not the design's short role names (`public/roles.js:9`)

`ROLE_LABELS.hermes` is `'Assistant · Hermes'` (`:9`) and `'ms-decision'` is `'Microsoft Decision'`
(`:11`); the operator's design sketch lists `Hermes` and `MS Decision`, and requirement 2 says the
Role column is the role name with no sub-label. The table renders `ROLE_LABELS`, so two of the five
rows read longer than the design. The long labels are also the Cards/flow names, so this may be an
intentional consistency choice; if not, use the short names in the table (or change `ROLE_LABELS`
everywhere) and update the test's `names` map.

### N2 — note — tests do not cover Apply or the live-empty model (`test/roles-ui.test.mjs:351`)

The B1 test changes `m2 -> m1`, a non-empty live value, so it cannot catch the `||` fallback. There is
also no test that clicks Apply at all: the harness stubs `/api/roles/apply` (`:233`, `:620`) but the
only assertion is that Test never calls it (`:515`), and no test exercises `applyRole` success or
failure. That is why B1 and S1 are uncaught. Add (a) a table test where the live model is `''` and
(b) an Apply-failure test that switches to Table and asserts `state !== 'testing'`; also consider a
Configure test that asserts the Cards view opens focused on the role.

### N3 — note — editing a tested role keeps its old test dot and footer count (`public/roles.js:438`)

`tableFooter()` counts any role whose `testState` is `ok`/`bad` (`:438`), and `markDirty()` (`:775`)
never clears `testState` for an edited role. Concrete scenario: Test Orchestrator (green), change its
model `m2 -> m1` without saving, switch to Table: the row shows the live `m1` with the old green dot,
and the footer says `1 of 5 roles tested · 0 failed`. The test was real for the old model but not for
the live one. Reproduced with the harness. The footer is literally a count of real past tests, so this
is not blocking, but "REAL state only" is better served by clearing/resetting `testState[id]` when a
provider or model changes (or by marking the dot stale).

## Live dashboard check (spare port)

`A2M_FLEET_AUDIT=off`, `PORT=18673`, `HOST=127.0.0.1`, isolated `AGENT2MIND_STATE`,
`AGENT2MIND_AGENT_HOME` and `AGENT2MIND_PROJECT_ROOTS`; never 7317/7417. Read-only GETs only:

- `GET /` → 200, 51,442 bytes. Served index contains `#roles-assignments`, `>Model assignments<`,
  `#roles-view-cards`/`#roles-view-table` with `aria-pressed`/`aria-label`; no `>Cards<`/`>Table<` in
  the Settings pane.
- `GET /roles.js` → 200, 46,014 bytes.
- `GET /api/roles` → 200, `ok: true`, `rolesConfigured: true`, 5 roles, 10 providers.

The table is rendered client-side, so the static page has no `<table>`; its structure is asserted by
the 24 `roles-ui` tests. With the live payload the rendered rows are:

| Role | Provider / Model | Action |
|---|---|---|
| Orchestrator | Anthropic / `claude-opus-5-5` | Test + Configure icon buttons |
| Assistant · Hermes | DeepSeek / `deepseek-flash` | Test + Configure icon buttons |
| JEV | TypeSafe AI / `jev-latest` | Test + Configure icon buttons |
| Microsoft Decision | fender-2765 / `Decision-1.1` | Test + Configure icon buttons |
| Reviewer | native / `hy3` | Test + Configure icon buttons |

Fresh session footer: `Connection status has not been verified - use ⚡ to test a role.` The provider
labels are the registry's live labels (the design sketch's "JEV" / "Azure OpenAI" are illustrative);
the role labels are the long app labels noted in N1.

There is no browser or headless browser (chromium/firefox/playwright/jsdom) installed in this
environment, so I could not screenshot the rendered table, measure computed contrast or exercise the
responsive scroll with a real mouse/keyboard. The markup, CSS tokens and focus logic were reviewed and
unit-tested; the live check above verifies the served assets and the API the table reads.

## Checks performed

| Check | Command / method | Result |
|---|---|---|
| Diff scope | `git diff --stat/--name-only 16c368f b50b354` | 3 files, +184/−23, exactly `public/index.html`, `public/roles.js`, `test/roles-ui.test.mjs` |
| Diff hygiene | `git diff --check 16c368f b50b354` | clean |
| Dependencies/scope | `git diff --name-only 4b1c85d b50b354 -- package.json package-lock.json`; read `git show --stat 16c368f b50b354` | no lockfile/package change; no `src/`, `public/style.css` or other tab in muse's two commits |
| Syntax | `node --check public/roles.js` | pass |
| Brief's targeted verify | `node --test test/roles-ui.test.mjs` | 24 tests, 24 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo (~1.29 s) |
| Full suite | `npm test` | **1461 tests, 1461 pass, 0 fail**, 0 cancelled, 0 skipped, 0 todo (~23.35 s), exit 0 |
| `/api/roles` payloads | read `save`, `testRole`, `testAll`, `applyRole`, `restore` | `{roles}`, `{roleId, config}`, `{roleId, provider, model}`, `{backup}` unchanged vs the base contract |
| Safety rule | read `testRole`/`testAll`; test `test/roles-ui.test.mjs:501`; server `src/server.mjs:763` + `src/role-validate.mjs:76-104` | only `/api/roles/test`; the test route normalizes/validates config and discovers models, it does not write roles or apply |
| Escaping | every `innerHTML` site in `public/roles.js`; `catalogIcon`; `src/role-config.mjs:42-56` | all dynamic table strings pass `esc()`; catalog icon allowlist; advanced numeric fields are server-normalised numbers |
| CSS tokens | extract 22 `var(--*)` from `public/roles.js`; check `public/style.css` dark/light | all resolve; the only locally-defined tokens are `--ro-*` on `.roles-center`/`[data-accent]` |
| Table structure | `renderTable` + tests `:560-598` | exactly 3 headers, 5 rows, 2 icon buttons, no Status column |
| Footer | `tableFooter` + tests `:600-639` | exact none-tested text; `2 of 5 roles tested · 1 failed` from real testState |
| Toggle/ARIA | index markup + tests `:641-650` | icon-only, `aria-pressed` flips; `aria-label` present |
| Focus/keyboard | `restoreTableFocus` `:562-575`, `testRole` `:600`, test `:541-552`; `gotoRole` `:671` | Test restores the same table button; Configure switches to Cards and focuses the provider |
| agy B1/B2/S1-S4/N1-N3 | code + tests (table above) | agy B2, S1, S2, S4, N1, N2, N3 fixed; agy B1 and S3 still partial (see findings B1, S1, S2) |
| B1 reproduction | test harness: clear the model, switch to Table | table shows the saved `m2`, confirming B1 |
| S1 reproduction | test harness: Apply 400, switch to Table | row has `is-testing` and `st-testing`, confirming S1 |
| N3 reproduction | test harness: test ok, edit model, switch to Table | green dot + footer `1 of 5 ... 0 failed` for the edited model, confirming N3 |
| Spare-port dashboard | port 18673, `A2M_FLEET_AUDIT=off`, isolated state, GETs only | 200 on `/`, `/roles.js`, `/api/roles`; live rows as above |
| Direction/skill | read AGENTS.md "Current direction" rule 10 + karpathy skill | surgical, no new dependency, no scope widening |

## Areas not verified

- **Visual/browser rendering:** no chromium/firefox/playwright/jsdom in this environment, so the
  screenshot comparison, computed contrast, light/dark appearance, responsive horizontal scroll and
  the actual spinner/tooltip visuals were not observed in a real browser. The CSS tokens and markup
  were reviewed and the render is unit-tested.
- **Live provider connection tests:** `/api/roles/test` would call external providers; no such call
  was made (no external network). The footer's ok/fail states were exercised with stubbed responses
  in `test/roles-ui.test.mjs`, not live credentials.
- **Live mutations:** no Save/Apply/Restore/Discard POST was sent to the spare-port server (that
  would write the checkout's `data/roles.json`); those paths are covered by the stub tests only.
  The spare-port `/api/roles` read the checkout's real `data/roles.json`/provider registry (in a git
  checkout `DATA_DIR` is `ROOT/data` even with an isolated `AGENT2MIND_STATE`); no write occurred.
- **Implementer's own report:** the branch/commit message only carries the task brief; I could not
  compare muse's own live-table description or test-count report. The 1461/1461 claim was verified
  independently by running `npm test`.
- **Real browser focus/keyboard sequence:** the unit test asserts focus restoration after a table
  Test; the actual `scrollIntoView`/`focus` behavior of Configure was not observed in a browser.
- **No red check:** I did not rebuild the base tree to prove the new tests fail on the base; the new
  tests are visibly tied to the added behavior and all pass on the head.
