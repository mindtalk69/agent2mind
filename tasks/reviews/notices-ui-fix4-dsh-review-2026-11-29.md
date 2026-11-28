# Independent review of notices-ui-fix4 (muse `979d1c9` vs base `a733679`, T10d part b round 4)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `notices-ui-fix4`
- **Base:** `a733679` (`agent(muse): agent/muse/notices-ui-fix3`)
- **Head:** `979d1c9` (`agent(muse): agent/muse/notices-ui-fix4`)
- **Brief:** `tasks/agent-muse-notices-ui-fix4.md`, committed on `main` (`34aeda8`, "tasks: notices UI round-4 fix (muse, final)")
- **Verdict:** **ACCEPT** — no blocking finding. The five round-4 items are implemented and each has a test that fails when its fix is removed (mutation checks below); `npm test` is 1342/1342. One non-blocking should-fix and one test-strength note remain.

Read-only review. Only the two report files were written; no implementation file was touched, no server was started on 7317/7417, and no external network was used. Mutation checks ran on throwaway copies outside the repository.

## Context

Round 3 (`a733679`) was rejected by dsh and codex for the Atomic overflow ring having a marker class but no CSS consumer (codex B2 / dsh B2b), plus non-blocking items for the live overflow title (codex B4 / dsh B2b-live) and the dismiss-floor success boundary (codex B1 / dsh B1-window). The round-4 brief asks for exactly five minimal fixes: floor timing, overflow ring CSS, live overflow title/aria-label, Neural role nodes in `syncAlerts`, and stricter/behavioural tests. This review covers only `git diff a733679 979d1c9` and the surrounding request, controller, markup and stylesheet paths.

## Diff and scope

- `git log --oneline a733679..979d1c9` contains only `979d1c9`; the merge base is `a733679`.
- `git diff --stat a733679 979d1c9` = **6 files, +100/−23**. Per file (`--numstat`): `public/app.js` +11/−4, `public/neural-view.js` +3/−1, `public/style.css` +2/−0, `test/atomic-view.test.mjs` +1/−1, `test/neural-view.test.mjs` +29/−2, `test/notices-view.test.mjs` +54/−15.
- All six touched files are in the brief's `Files:` allowlist. No `src/`, no `package.json`/lockfile, no new dependency or CDN script, no secret. `git diff --check a733679 979d1c9` is clean. `public/atomic-view.js` was not touched in round 4, which is fine: its overflow marking already landed in round 3 and only the CSS/title/test gaps remained.

## Brief item verification

| Item | Result | Evidence |
|---|---|---|
| **codex B1 / dsh B1-window — floor raised at POST success, before the body** | **pass** | `public/app.js:521` sets `NOTICES_FLOOR = ++NOTICES_SEQ` immediately after the `!r.ok` check and before `await r.json()` at `:522`. The new test `test/notices-view.test.mjs:300` gates the POST body and asserts the floor is already 2 while the body is pending. Mutation M4 (move the floor back after `await r.json()`) fails `not ok 13` (18/19). |
| **codex B2 / dsh B2b — visible overflow ring in light and dark** | **pass** | `public/style.css:4902` adds `.atomic-overflow.has-notice-alert` with `border-color:var(--error)` plus the same red `box-shadow` as the Atomic/Neural rings; `:4903` adds the light-theme shadow. The two-class rule comes after the base `.atomic-overflow` rule (`:4687`) and is more specific, so it wins; the light rule is more specific still and only overrides the shadow, leaving the dark rule's red border in effect. The class is set at `public/atomic-view.js:543` and refreshed live at `public/app.js:472-474`. Test `test/notices-view.test.mjs:319` fails when both rules are removed (mutation M1: `not ok 14`, 18/19). |
| **codex B4 / dsh B2b-live — overflow title/aria-label refreshed on live polls** | **pass** | `public/app.js:477-480` recomputes the same wording as `renderOverflow` (`public/atomic-view.js:544-551`) from `data-overflow-ids` and `NOTICE_ALERTS`, sets `title` and `aria-label`, and restores the quiet wording when no hidden id is alerted. Test `test/notices-view.test.mjs:365` asserts the exact title and that `aria-label` agrees; mutation M2 (remove the title/aria block) fails `not ok 16` (18/19). |
| **codex B5 — Neural `syncAlerts` updates role nodes** | **pass** | `public/neural-view.js:1121` now skips only `orchestrator`; `:1125` writes `n.def.alert` for every other node, including `hermes`/`jev`/`reviewer`, and `paintNode` keeps the marker in agreement. The new test `test/neural-view.test.mjs:205` rings Hermes, fires the `P` pin repaint and checks the ring survives, then clears it. Mutation M3 (re-add the `n.def.role` skip) fails `not ok 8` (8/9). |
| **codex S1 — exact id assertion, not a substring of "for"** | **pass** | `test/atomic-view.test.mjs:246` now asserts the full title `... — notice alert for f` with `assert.equal`. Mutation M5 (write `wrong-agent` into the title) fails `not ok 13` (14/15); the old `includes('f')` assertion would have passed. |
| **codex S2 — replace source-text/format-dependent checks with behavioural ones** | **pass for the app.js checks; the new CSS check is a presence check (N1)** | `extractAppFn` no longer takes or asserts `mustContain` snippets (`test/notices-view.test.mjs:159-195`), and the former app-source regex test is replaced with exported-function/render-helper checks (`:433-448`). `grep -n "mustContain" test/notices-view.test.mjs` finds nothing. The one new static check is the CSS selector-presence test at `:319`, covered by N1. |
| **Brief "How to verify"** | **pass** | `node --check public/app.js && node --check public/atomic-view.js && node --check public/neural-view.js` -> OK. `node --test test/notices-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs` = **43 tests, 43 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (159.8 ms). `npm test` = **1342 tests, 1342 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, exit 0, 19.4 s (Node v22.23.3). |
| **Brief regression tests ("a test per item 2-5 that fails without the fix")** | **pass** | Mutation checks M1/M2/M3/M5 below fail the matching test when the fix is removed. Item 1's floor test also fails when M4 moves the floor back; the brief's list starts at item 2, but the extra check confirms the round-3 B1 race remains covered. |

## Findings

### B1-residual (should-fix) — a successful dismiss whose unused body fails to parse still reports failure and skips the forced refresh

**File:** `public/app.js:522` (catch at `:524`, forced refresh at `:527`)

The round-3 race itself is closed: `NOTICES_FLOOR` is now raised at `:521` before the body is awaited, so an older poll can no longer apply while `r.json()` is pending. One path from the round-3 B1-window suggestion remains: if the server has already persisted the dismissal (`src/server.mjs:489` returns 200) but the response body is truncated, empty, or unparsable (proxy/connection reset after the headers), `await r.json()` rejects and the `catch` at `:524` shows `dismiss failed: ...` and returns before `fetchNotices(true)` at `:527`.

**Concrete scenario:** the operator dismisses a high notice; the POST returns 200 and the server drops the notice, but the body parse rejects. The floor is raised (so stale polls are correctly rejected), yet the dismissed row stays visible and a false "dismiss failed" toast appears until the next 60 s poll succeeds and repaints. The body is not used by the caller.

**Suggested fix:** treat the body as optional (e.g. `await r.json().catch(() => null)`) and continue to the forced refresh; the server's 200 is the dismissal boundary. **Why this does not block acceptance:** the server always sends JSON, the event requires a malformed/truncated 200 response, the round-3 stale-poll race is closed, the brief's item 1 only requires the floor timing that is now correct, and the UI self-heals on the next poll.

### N1 (note) — the new overflow-ring test proves selector presence, not a visible ring

**File:** `test/notices-view.test.mjs:319-323`

The test reads `public/style.css` and asserts only that the strings `.atomic-overflow.has-notice-alert` and its light-theme variant exist. A rule body changed to `{}` — or one with the `border-color`/`box-shadow` declarations removed — would still pass 43/43 while the overflow button showed no ring. The reviewed CSS at `public/style.css:4902-4903` is correct and the specificity is sound, so this is a test-strength note, not a production defect. **Suggested fix:** assert the declarations (`border-color:var(--error)` and `box-shadow`) or add a computed-style/browser test. This is the one place item 5's "behavioural" request is not fully met, because the only current check is a source-presence check.

## Checks performed

- Read `git diff a733679 979d1c9` in full plus `--stat`, `--numstat`, `--name-status`, `--check`, the one-commit range and the merge base. All six touched files are in the brief's allowlist; no `src/`, package/lockfile, dependency or secret.
- `node --check public/app.js && node --check public/atomic-view.js && node --check public/neural-view.js` -> pass.
- `node --test test/notices-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs` -> **43 tests, 43 pass, 0 fail**, 159.8 ms.
- `npm test` -> **1342 tests, 1342 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, exit 0, 19.4 s.
- Mutation checks in throwaway copies outside the repository (working tree stayed clean):
  - M1 remove both `.atomic-overflow.has-notice-alert` CSS rules -> `not ok 14 - the idle overflow button has a visible alert ring rule in both themes` (18/19).
  - M2 remove the live overflow title/aria block in `public/app.js` -> `not ok 16 - paintNoticeRings rings the idle overflow and syncs the neural cache` (18/19).
  - M3 re-add `n.def.role` to the `syncAlerts` skip -> `not ok 8 - syncAlerts keeps role-node rings through a repaint` (8/9).
  - M4 move `NOTICES_FLOOR = ++NOTICES_SEQ` back after `await r.json()` -> `not ok 13 - the dismiss floor is raised at POST success, before the body resolves` (18/19).
  - M5 make the overflow title name `wrong-agent` -> `not ok 13 - a folded alerted agent rings the overflow button and names its ids` (14/15).
- Static CSS trace: base `.atomic-overflow` at `public/style.css:4687`; ring rules at `:4902-4903`; no `!important` and no competing `.atomic-overflow` rule in `public/compact-panel.css` (the two loaded stylesheets are `style.css` then `compact-panel.css`, per `public/index.html:46-47`).
- Static event-loop trace: floor at `public/app.js:521` before `await r.json()` at `:522`; live title path at `:477-480` uses the same wording and id calculation as `renderOverflow` at `public/atomic-view.js:544-551`.
- Read-only / environment: no server on 7317/7417, no external network, no implementation file edited; only the two report files written.

## Unverified

- **Rendered/computed style.** The overflow-ring check is static CSS-selector/specificity analysis plus a source-presence test, not a browser computed-style probe. There is no browser/DOM computed-style harness in this repository.
- **Real slow/failing dismiss HTTP response.** B1-residual is event-loop reasoning plus the test stub; I did not boot a server with a truncated 200 body. The main stale-poll race is covered by the in-memory test.
- **Light/dark visual appearance** of the new overflow ring, and touch/screen-reader behaviour of the refreshed `title`/`aria-label`, were not exercised.
- **The implementer's own report/transcript** is not in the branch (the commit body is only the brief heading), so the brief's "report maps codex B1 B2 B4 B5 S1 S2 and dsh B1-window B2b B2b-live to file:line" deliverable could not be checked from git. The diff itself was checked against every ID.
- **Full-suite flakiness.** `npm test` was run once (1342/1342) and the focused files once (43/43); no repeated-run flake check.

## Karpathy guidelines / AGENTS.md "Current direction" rule 10

1. **Think before coding:** each production edit maps to a brief item and a failing-without-it test. The floor now reflects the POST success boundary, the live overflow label reuses the render wording, and the Neural cached def is kept in agreement with the marker for role nodes. B1-residual is the one place the success boundary is not fully honoured.
2. **Simplicity first:** the production change is 16 added lines across three files (11 in `public/app.js`, 3 in `public/neural-view.js`, 2 in `public/style.css`), with no new abstraction or configuration. The test additions are small and targeted.
3. **Surgical changes:** all six files are in the allowlist, no unrelated formatting or refactor, `git diff --check` clean. The only static/source test added (N1) is confined to the CSS file the fix legitimately changes.
4. **Goal-driven execution:** the floor, ring CSS, live title, role-node cache and exact-id tests all fail when their fix is removed; the full suite is green. The overflow-ring test stops at selector presence (N1), which is the remaining verification gap.

## Read-only statement

No implementation file was modified. No server was started on 7317/7417 and no external network was used. The only files written are this report and `tasks/reviews/notices-ui-fix4-dsh-review-2026-11-29.verdict.json`.
