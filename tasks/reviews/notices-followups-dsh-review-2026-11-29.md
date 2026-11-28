# Independent review of notices-followups (muse `6b3fc30` vs base `bac6d5a`, T10d+)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `notices-followups`
- **Base:** `bac6d5a` — `tasks: follow-ups - notices T10d+, startup responsiveness (flaky scan-async + T13e), lazy CLI scan`
- **Head:** `6b3fc30` — `agent(muse): agent/muse/notices-followups` (single commit; merge base `bac6d5a`)
- **Brief:** `tasks/agent-muse-notices-followups.md` (committed on main) and `AGENTS.md` "Current direction" rule 10 (`karpathy-guidelines`)
- **Verdict:** **ACCEPT** — no blocking finding. All three follow-ups are implemented and each has a test that fails when its fix is removed (M1–M4 below). Two test-strength issues and one doc note remain: the notices-route fixture ages out of the new 14-day window on 2026-12-12 (N1, should-fix), the CSS check can still accept the light rule as the default rule (N2, note), and the module header omits the new export (N3, note). `npm test` is 1346/1346.

Read-only review. Only the two report files were written; no implementation file was touched, no server was started on 7317/7417, and no external network was used. Mutation and clock checks ran on throwaway copies under the workspace (since removed).

## Context

The branch is the T10d+ follow-up brief: (1) a dismiss whose HTTP 200 body fails to parse must count as success, (2) the overflow-ring CSS test must inspect the rule bodies instead of selector presence, and (3) `runFailures` must drop runs whose `finished` is older than 14 days while keeping undated runs. The first two close the dsh B1-residual / codex+dsh N1 findings from the round-4 reviews (`tasks/reviews/notices-ui-fix4-*`); the third is a new operator item driven by October failures from `sim-koreksi`/`sapa-bnn` still showing on this host.

## Diff and scope

- `git diff --stat bac6d5a 6b3fc30` = **5 files, +108/−12**. Per file (`--numstat`): `public/app.js` +9/−2, `public/notices-view.js` +9/−1, `src/notices.mjs` +12/−1, `test/notices-view.test.mjs` +54/−2, `test/notices.test.mjs` +24/−6.
- Four files are in the brief's `Files:` allowlist. `public/notices-view.js` is the fifth: the brief's acceptance item 1 explicitly says "extract the decision into a small pure helper in notices-view.js or test the branch another way and say how", but the `Files:` list omits it. That is the lead omission called out in the review brief, not a scope violation by muse.
- No `package.json`/lockfile, dependency, CDN script, secret or unrelated file. `git diff --check bac6d5a 6b3fc30` is clean. No `src/notices.mjs` consumer other than `src/server.mjs` and the tests; `server.mjs` is unchanged and needs no new call.

## Brief item verification

| Item | Result | Evidence |
|---|---|---|
| **1. An unreadable 200 dismiss body still means success** | **pass** | `public/app.js:517-529`: `r.ok` is mapped through `dismissSucceeded` at `:519`, the floor is raised at `:523` before the body, and `await r.json()` is inside a `try/catch` at `:524-529`; the outer `catch` no longer sees a body-parse error, so `fetchNotices(true)` at `:534` and `toast('notice dismissed')` at `:535` run. The test `test/notices-view.test.mjs:356-375` uses a 200 response whose `json()` throws and asserts the success toast, the absence of "dismiss failed", one extra GET and the second paint. Mutation M1 (remove the guard, restore `await r.json()`) fails test 17 (`21/22`). |
| **2. The overflow-ring test checks rule bodies; an empty body fails** | **pass, with residual N2** | `test/notices-view.test.mjs:319-347` extracts each selector's `{...}` body and asserts `/box-shadow\s*:[^;]*var\(--error\)/`; the `{}` fixture at `:344-347` throws. Mutation M2 (empty both real bodies at `public/style.css:4902-4903`) fails test 14 (`21/22`). The residual is that the default lookup can match the light selector — see N2. |
| **3. Runs older than `RUN_MAX_AGE_DAYS` (14) are skipped; undated kept** | **pass** | `src/notices.mjs:11-14` exports `RUN_MAX_AGE_DAYS = 14`; `:58-76` computes `nowMs` and skips only when `finished` parses and `nowMs - finishedMs > RUN_MAX_AGE_MS`, so `null`, empty and unparseable dates stay. The test `test/notices.test.mjs:90-105` covers 13 days, 15 days, an October date and a dateless run. Mutation M3 (remove the filter) fails test 4 (`10/11`); mutation M4 (drop unparseable dates too) fails test 4 (`10/11`). |
| **Brief "How to verify"** | **pass** | `node --check public/app.js && node --check src/notices.mjs` -> OK (also checked `public/notices-view.js`). `node --test test/notices.test.mjs test/notices-view.test.mjs` = **33 tests, 33 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, 681 ms. `npm test` = **1346 tests, 1346 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, exit 0, 19.3 s (Node v22.23.3). |

## Findings

### N1 (should-fix) — the notices-route test fixture ages out of the new 14-day window

**File:** `test/notices.test.mjs:225` (first failure at `:267`, second at `:268`)

The route test writes its failed run with `writeRun(root, 'review', { exit: 143, dispatchLog: 'stopped' })`, which uses the module-level `at = 2026-11-28T16:05:00.000Z` as `finished`. The spawned server calls `currentNotices()` -> `runFailures()` with the real clock. Once the clock passes `2026-12-12T16:05Z` (14 days after the fixture), the run is filtered out and the feed contains only the inbox `blocked` notice: `feed.unread` is 1, not 2, and the `['run', 'inbox']` source assertion also fails.

**Concrete scenario:** a full-suite run on or after 2026-12-12 23:05 +07:00 (16:05 UTC) goes red without any code change. I simulated the clock at 2026-12-13 by pinning `runFailures`'s default `now` in a throwaway copy and ran the route test: `not ok` with `1 !== 2` at line 267. The suite is green today (2026-11-28), so this is non-blocking for this review, but it is a deterministic time bomb.

**Suggested fix:** pass a relative `finished` for this fixture (e.g. `finished: new Date().toISOString()`), or give the server a test-controlled `now`, so the fixture stays inside the 14-day window.

### N2 (note) — the CSS body check can still accept the light rule as the default rule

**File:** `test/notices-view.test.mjs:320` (assertion at `:335`)

`overflowRingBody` finds the rule with `css.indexOf(selector)`. The default selector `.atomic-overflow.has-notice-alert` is a suffix of the light selector `html[data-theme="light"] .atomic-overflow.has-notice-alert`. If the default rule at `public/style.css:4902` is deleted and the light rule remains, the "default" lookup finds the selector inside the light selector, parses the light body, and `assertOverflowRing` passes.

**Concrete scenario:** I removed only the default rule from a throwaway `style.css` and ran `node --test test/notices-view.test.mjs`: **22/22 pass, test 14 green**. A dark-theme operator with an alerted agent folded behind the idle `+N` button then loses the red ring — the exact codex round-4 N1 scenario. The explicit empty-body requirement is met (M2 fails test 14), and the shipped CSS is correct, so this is test strength, not a production defect.

**Suggested fix:** parse whole rules and compare the selector text exactly (or require the base selector to start a rule, e.g. preceded by `}`/newline) so the light selector cannot satisfy the default check.

### N3 (note) — the module header's export list omits `dismissSucceeded`

**File:** `public/notices-view.js:5`

The header still documents `globalThis.A2M_NOTICES = { bellLabel, panelHtml, agentBadges, archAlerts, kindLabel, shouldApply }`, while the diff adds `dismissSucceeded` at `:149` and exports it at `:202`. A reader using the documented surface misses the new export; the test harness reads it directly as `N.dismissSucceeded`.

**Suggested fix:** add `dismissSucceeded` to the header list, or replace the enumerated list with a pointer to the `api` object so it cannot drift again.

## Checks performed

- Read `git diff bac6d5a 6b3fc30` in full plus `--stat`, `--numstat`, `--name-status`, `--check`, the one-commit range and the merge base. Four of five files are in the brief's `Files:` allowlist; `public/notices-view.js` is named by acceptance item 1 (lead omission). No dependency, package/lockfile or secret.
- `node --check public/app.js`, `node --check src/notices.mjs`, `node --check public/notices-view.js` -> pass.
- `node --test test/notices.test.mjs test/notices-view.test.mjs` -> **33 tests, 33 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, 681 ms.
- `npm test` -> **1346 tests, 1346 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, exit 0, 19.3 s (Node v22.23.3).
- Mutation M1 (unguard `await r.json()` in `public/app.js`) -> `not ok 17 - a dismiss with an unreadable body still refreshes and toasts dismissed` (`21/22`).
- Mutation M2 (empty both real `.atomic-overflow.has-notice-alert` bodies in `public/style.css`) -> `not ok 14 - the idle overflow button has a visible alert ring rule in both themes` (`21/22`).
- Mutation M3 (remove the stale-run filter in `src/notices.mjs`) -> `not ok 4 - runs older than RUN_MAX_AGE_DAYS are skipped but dateless runs are kept` (`10/11`).
- Mutation M4 (drop unparseable dates instead of keeping them) -> `not ok 4` (`10/11`).
- Mutation M5 (remove only the default CSS rule) -> test 14 still passes, `22/22` (N2).
- Clock simulation (pin `runFailures`'s default `now` to `2026-12-13` in a throwaway copy) -> the notices-route test fails `1 !== 2` at `test/notices.test.mjs:267` (N1).
- Real-host read-only probe: `runFailures({ roots: ['/home/orca/projects'] })` now returns **1** run (5.2 d old); with the clock pinned before the cutoff it would return **6** (the five dropped runs are 17.1–30.4 days old, including the two October `sim-koreksi` runs). This confirms the brief's motivation without writing to any real project.
- Static path trace: `src/server.mjs:294` calls `runFailures()` and `collectNotices(...)`; `public/app.js:517-535` is the only dismiss caller; `public/style.css:4902-4903` are the two ring rules; no competing `.atomic-overflow.has-notice-alert` rule in `public/compact-panel.css`.

## Unverified

- **Browser computed style / rendered ring.** The CSS check is a source parser, not a browser probe; the light/dark visual appearance and the dark-theme ring with the default rule deleted were not rendered.
- **Real truncated HTTP 200 dismiss body.** The item-1 test uses a stub whose `json()` rejects; no server was booted with a truncated body. The route test only exercises well-formed JSON.
- **Full-suite flakiness.** `npm test` ran once (1346/1346) and the focused files once (33/33); no repeated-run flake check. The route test's 30 s timeout and its child server were not stress-tested.
- **Live dashboard on 7317/7417.** Not started (none required for a read-only review).
- **Implementer's own report/transcript.** Not in the branch: the commit body is only the brief heading, so the brief's "say how" for item 1 cannot be checked from git. The diff and tests were checked directly.
- **Screen-reader/touch behaviour** of the dismiss toast and the overflow button's `title`/`aria-label` was not exercised.

## AGENTS.md "Current direction" rule 10 (karpathy-guidelines)

1. **Think before coding:** each production edit maps to one brief item and a test that fails without it; the body parse is guarded only at the point the server's 200 boundary makes it safe, and the age check runs before the log reads.
2. **Simplicity first:** 30 production lines across three files, no new dependency, no configuration. The `dismissSucceeded` helper is a one-line test seam (`responseOk === true`) and is the helper the brief asked for; the real behaviour change is the guarded body parse, so this is acceptable rather than an unnecessary abstraction.
3. **Surgical changes:** only the targeted functions/tests changed; no unrelated formatting or refactor; `git diff --check` clean. The extra `public/notices-view.js` file is explicitly sanctioned by acceptance item 1. The stale module header (N3) is the one self-inflicted cleanup miss.
4. **Goal-driven execution:** the three items each have a regression test, and mutations M1–M4 show the tests bite. The remaining verification gaps are the route fixture's future date (N1) and the CSS selector-substring blind spot (N2).

## Read-only statement

No implementation file was modified. No server was started on 7317/7417 and no external network was used. The only files written are this report and `tasks/reviews/notices-followups-dsh-review-2026-11-29.verdict.json`.
