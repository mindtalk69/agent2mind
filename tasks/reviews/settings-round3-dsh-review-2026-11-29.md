# Independent review: Settings round 3 — base `b50b354`, head `f231e60`

Verdict: **accept**. All six items in the round-3 brief are implemented and covered by tests, and the
change is surgical. No blocking findings. Two non-blocking notes remain: `R3-N1` (a failed Apply is now
counted as a "role tested" in the table footer) and `R3-N2` (the new restore test covers a thrown
request but not the server's normal `{ ok: false }` restore response). The design invariants hold:
three columns, the icon-only Cards/Table toggle, live values including a cleared model, the real-only
footer, `Test` never saving/applying, and escaping of every dynamic table/notice string (the footer
semantics caveat is `R3-N1`).

## Classification and scope

- Reviewer: `dsh/deepseek-flash`. Read-only review; only these two report files were written. No
  implementation file was touched, no server was started or queried, and no external network was used.
- Brief: `tasks/agent-muse-settings-round3.md` (main). Prior rounds: the dsh reject
  `tasks/reviews/settings-dsh-review-2026-11-29.md` and the agy accept
  `tasks/reviews/settings-agy-review-2026-11-29.md`. Direction: `AGENTS.md` "Current direction" rule 10
  (karpathy-guidelines) and `.agents/skills/karpathy-guidelines/SKILL.md`.
- Branch under review: `agent/muse/settings-round3` at `f231e60`; base `b50b354` (round-2 head). The
  round-3 diff is one commit, `agent(muse): agent/muse/settings-round3`.
- `git diff --stat b50b354 f231e60`: exactly two files, `public/roles.js` and
  `test/roles-ui.test.mjs`, +189/−15 (`--numstat`: roles.js 55/13, tests 134/2). `git diff --name-only
  b50b354 f231e60 -- src public/index.html public/style.css package.json package-lock.json` is empty.
  `git diff --check b50b354 f231e60` is clean. No new file, no new dependency, no `src/` or
  `public/style.css` change.
- The whole settings change since `4b1c85d` was read around the head code; round 3 did not change the
  table markup, the CSS file, or the server. The prior reviews' design findings (3 columns, icon
  toggle, real footer, Test safety) still map onto the head code.

## What round 3 changed, item by item

| Brief item | Implementation | Test(s) |
|---|---|---|
| **B1** clear live model must show `—`, not the saved model | `renderTable()` now uses an explicit key test plus nullish fallback: `('model' in live ? live.model : saved.model) ?? saved.model` and the same for provider (`public/roles.js:470-474`). `''` survives `??`; only an unmounted card (`cfg()` returns `{}`) falls back to `filled(id)`. The model cell renders `esc(r.model \|\| '—')` inside the dimmed `.rt-model` (`:484`). | `test/roles-ui.test.mjs:668` (cleared model) and `:680` (provider switch resets the model); both assert no stale `m2`/`custom-x` and a `—`. |
| **S1** failed Apply must not leave the table testing | On `!r.ok` and on a throw, `applyRole()` sets `testState[id] = { state: 'bad', text }`, calls `paintStatus(id)`, and re-renders the table when the user has switched to it (`public/roles.js:671-685`). `statusHTML()` already maps `bad` to `t.text` (`:285-292`). | `:695` (200 body `{ok:false}`) and `:718` (thrown fetch); both assert no `is-testing` and the error text in the row. |
| **S2** `restore()` error handling | `restore()` disables the button, wraps both `api()` calls in `try/catch`, shows the error through `showNotice(..., 'err')` (which writes `#roles-gate`, `public/roles.js:310-317`) and re-enables the button in `finally` (`:688-707`). | `:737` (restore `fetch` throws `disk gone`); asserts the gate contains the error, is visible, and the button is enabled. |
| **S3** pressed Cards/Table button invisible in light theme | The pressed rule adds `box-shadow: inset 0 0 0 1px var(--selection)` (`public/roles.js:65`). `--selection` is `#45D9FF` in dark (`public/style.css:6`) and `#007A99` in light (`:65`), so the 1px ring is visible in both themes; the underlying `--control-bg` still supplies the fill. | `test/roles-ui.test.mjs:793` asserts the rule has a `box-shadow`/`border` and a design token. This is a source-level test (see unverified). |
| **N1 (dsh)** table Role column uses the five design names | New `ROLE_SHORT` table (`public/roles.js:16-22`); `renderTable()` uses `ROLE_SHORT[id] \|\| ROLE_LABELS[id]` (`:478`). Cards and the flow strip keep the longer `ROLE_LABELS`. | `test/roles-ui.test.mjs:754` asserts Orchestrator, Hermes, JEV, MS Decision, Reviewer and no long card labels in the table. |
| **N1 (agy)** per-role test result exposed to screen readers | The Test button's `aria-label` now carries the status: `Test ${roleName} — ${label}` for untested/ok/bad and `Test ${roleName} — testing` while in flight (`public/roles.js:480-486`). The dot remains `aria-hidden` with its `title` for mouse users, so there is no duplicate announcement. | `test/roles-ui.test.mjs:767` runs a failing Hermes test and asserts `aria-label="Test Hermes — bad creds"` in the table. |

## Design-invariant regression check

| Invariant | Result | Evidence |
|---|---|---|
| Exactly 3 columns `Role \| Provider / Model \| Action`, five rows (JEV + MS Decision separate), no Status column | pass | `renderTable()` `public/roles.js:491-493`; test `test/roles-ui.test.mjs:560` (3 `<th>`) and `:574` (5 rows, 2 buttons each). |
| Icon-only Cards/Table toggle with `aria-label`/`aria-pressed` | pass | `public/index.html:384-386`; CSS `public/roles.js:63-65`; test `test/roles-ui.test.mjs:641`. |
| Live values in the table, including a cleared model | pass | `public/roles.js:470-474,484`; tests `:668,:680`; the B1 `\|\|` fallback is gone. |
| Footer reports real session state only, exact strings | pass with caveat `R3-N1` | `tableFooter()` `public/roles.js:446-451`; tests `:600,:610`. An Apply failure is now a `bad` entry, so it is counted as a tested role (see `R3-N1`). |
| `Test` / `Test all` never save or apply | pass | `testRole`/`testAll` only call `/api/roles/test` (`public/roles.js:582-634`; unchanged in round 3); test `test/roles-ui.test.mjs:501`; the server route is read-only (`src/role-validate.mjs:76-104`). |
| Every dynamic table/notice string goes through `esc()` | pass | All roles/model/provider/status interpolations in `renderTable()` are `esc()`-wrapped (`public/roles.js:483-494`); the restore notices escape the error (`:700,:703`); test `:652` proves provider/model escaping. |
| Light/dark tokens resolve; narrow-table scroll stays inside the panel | pass by inspection | `.roles-table-wrap{overflow-x:auto}` and `.roles-assign-panel{overflow:hidden}` (`public/roles.js:130,137`); `--selection` present in both theme blocks; no browser measurement was possible (see unverified). |

## Findings

### R3-N1 — note — a failed Apply is counted as a "role tested" in the table footer (`public/roles.js:674`)

`applyRole()` records a failure as `testState[id] = { state: 'bad', text }` (`:674` for `!r.ok`, `:681`
for a throw). `tableFooter()` counts every `ok` or `bad` entry as tested (`:447`) and renders
`<n> of 5 roles tested · <k> failed` (`:450`). An Apply that the server rejects is therefore reported
as a connection test that ran and failed, even though only `Test` is supposed to populate
`testState` ("real backend test responses only", `:170-172`).

Concrete scenario: Cards view, Orchestrator has never been tested; click **Apply** and
`/api/roles/apply` returns the validation 400 (for example the model does not belong to the selected
provider). `api()` throws, the catch sets `testState.orchestrator = { state: 'bad', text: '…' }`,
and switching to **Table** shows a red Orchestrator dot and the footer
`1 of 5 roles tested · 1 failed`. No connection test ran.

This is non-blocking because the brief explicitly allows "reset it (to its previous value **or** fail
with the error)" and it is a clear improvement over the stuck spinner. If the footer must mean
connection tests only, keep an apply-error state separate from `testState` (or restore the previous
`testState` and show the apply error only in the card).

### R3-N2 — note — the new restore test does not cover the server's normal `{ok:false}` response (`test/roles-ui.test.mjs:737`)

`restoreRoleBackup()` returns `{ ok: false, error }` on an unreadable/invalid backup
(`src/role-config.mjs:122-128`), and the route always answers HTTP 200 with that body
(`src/server.mjs:795-798`). `api()` returns that body, so the production failure path is the `else`
branch at `public/roles.js:699-700`, not the `catch` at `:702`. The new test makes
`/api/roles/restore` throw `disk gone`, which exercises `catch` + `finally` but never the `else`
branch.

Concrete scenario: click **Restore previous** when the newest backup is unreadable; the server
replies 200 `{ok:false,error:'backup unreadable'}`. The code shows `Restore failed: backup unreadable.`
in `#roles-gate` and re-enables the button, but no test asserts that path. The branch is short and
was reviewed by inspection, so this is non-blocking; a stub returning `ok({ ok:false, error:'backup
unreadable' })` for `/api/roles/restore` would close the gap.

## Checks performed

| Check | Command / method | Result |
|---|---|---|
| Diff scope | `git diff --stat/--numstat/--name-only b50b354 f231e60` | exactly `public/roles.js` and `test/roles-ui.test.mjs`; +189/−15; no `src/`, `public/index.html`, `public/style.css`, `package.json` or lockfile change |
| Diff hygiene | `git diff --check b50b354 f231e60` | clean |
| Syntax | `node --check public/roles.js` | pass |
| Brief's targeted verify | `node --test test/roles-ui.test.mjs` | **32 tests, 32 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (~1.62 s) |
| Full suite | `npm test` | **1469 tests, 1469 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (~30.9 s), exit 0 |
| B1 | read `renderTable()` `:470-474`; run tests `:668,:680` | live `''` and provider-reset both render `—`; the old saved model/custom-x is absent |
| S1 | read `applyRole()` `:655-686`; run tests `:695,:718` | both failure shapes clear `is-testing` and record the error in the row |
| S2 | read `restore()` `:688-707`; run test `:737` | thrown restore failure shows the error in `#roles-gate` and re-enables the button |
| N1 (dsh) | `ROLE_SHORT` `:16-22`, render `:478`; test `:754` | five short names only; cards keep the long labels |
| N1 (agy) | `testLabel` `:480-486`; test `:767` | Test `aria-label` carries the per-role result; dot stays `aria-hidden` |
| S3 | pressed rule `:65`; token audit `public/style.css:6,65`; test `:793` | `--selection` is `#45D9FF` dark / `#007A99` light; the rule adds a visible 1px inset ring |
| Safety | `test/roles-ui.test.mjs:501`; `public/roles.js:582-634`; server route `src/role-validate.mjs:76-104` | `Test`/`Test all` only POST `/api/roles/test`; no save/apply |
| Escaping | every interpolation in `renderTable()` and the restore notices; test `:652` | all dynamic text passes `esc()` (table escaping test still green) |
| Design invariants | source + existing tests `:560,:574,:600,:610,:641,:652` | 3 columns, 5 rows, icon toggle, footer strings, escaping all hold |
| Karpathy rule 10 | diff review | surgical: every changed line maps to a brief item; no new abstraction, dependency or out-of-scope file |
| Environment | `command -v chromium/firefox/playwright`; `require.resolve('jsdom')` | none installed; no browser rendering possible |
| Ports/network | no server started; no external request | the review made no network call; no server on 7317/7417 was started by this review |

## Areas not verified

- **Visual browser rendering:** no chromium/firefox/playwright or jsdom is installed, so the light/dark
  pressed state, computed contrast, row height, horizontal scroll and the spinner/tooltip visuals were
  not observed in a real browser. The S3 test is a source-level regex on the CSS rule, not a rendered
  contrast check; the token values were inspected in `public/style.css`.
- **Live provider connection tests:** `/api/roles/test` would call external providers; no such call was
  made (no external network). The footer's ok/fail states were exercised with stub responses.
- **Live dashboard/API read:** no server was started (the task forbids 7317/7417 and this was a
  read-only review), so the served page and `/api/roles` payload were not re-checked on this worktree;
  the client code and the existing server routes were reviewed instead.
- **Live mutations:** no Save/Apply/Restore/Discard POST was sent to a live server; those paths are
  covered by the stub tests only.
- **Red check:** the new tests were not run against a rebuilt `b50b354` tree. They are visibly tied to
  the new assertions (cleared model, provider reset, apply failure state, restore catch, short names,
  aria-label status), but I did not prove they fail on the base.
- **Restore `{ok:false}` body path:** reviewed by code only; see `R3-N2`.
- **Implementer's own report:** the head commit message only carries the brief; the 1469/1469 claim was
  verified independently by running `npm test`, not compared with a separate implementer report.
