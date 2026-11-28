# Independent review of notices-followups-fix (muse `13a7bff` vs base `6b3fc30`, round 2)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `notices-followups-fix`
- **Base:** `6b3fc30` — `agent(muse): agent/muse/notices-followups`
- **Head:** `13a7bff` — `agent(muse): agent/muse/notices-followups-fix` (one commit; merge base `6b3fc30`)
- **Brief:** `tasks/agent-muse-notices-followups-fix.md` (committed on `main`) and `AGENTS.md` "Current direction" rule 10 (`karpathy-guidelines`)
- **Verdict:** **ACCEPT** — no blocking, should-fix, or note finding in the fix diff. All three round-1 items are fixed and independently evidenced below. `npm test` is **1346/1346**.

Read-only review. Only the two report files were written; no implementation file was modified, no server was started on 7317/7417, and no external network was used. The brief's route test starts its own child server on an ephemeral loopback port (`127.0.0.1:0`), which is part of the required verification.

## Context

Round 2 is the small fix for the three review items left on `agent/muse/notices-followups`:

1. codex B1 / dsh N1 — the notices-route test wrote its failed run with the fixed `at = 2026-11-28T16:05:00.000Z` while the spawned server filters with the real clock; from 2026-12-12 that run is older than `RUN_MAX_AGE_DAYS` (14) and is dropped.
2. codex S1 / dsh N2 — the overflow-ring CSS check used `indexOf`, so the default selector looked present inside the light-theme selector; deleting only the default rule still passed.
3. dsh N3 — the `A2M_NOTICES` module header omitted `dismissSucceeded`.

This review covers only `git diff 6b3fc30 13a7bff`.

## Diff and scope

- `git diff --stat 6b3fc30 13a7bff` = **3 files, +10/−6**: `public/notices-view.js` +1/−1, `test/notices-view.test.mjs` +8/−4, `test/notices.test.mjs` +1/−1.
- All three files are in the brief's `Files:` allowlist. `git diff --name-status` shows only those three; no package/lockfile, dependency, secret, or unrelated file. `git diff --check 6b3fc30 13a7bff` is clean.
- The only `public/notices-view.js` change is the header comment; there is no production behavior change in this round.

## Item verification

### 1. codex B1 / dsh N1 — route fixture `finished` is relative to now — PASS

`test/notices.test.mjs:225` now writes the failed run with
`finished: new Date(Date.now() - 60 * 60 * 1000).toISOString()` (one hour before the test starts) instead of relying on the module-level `at` at `:12`. `writeRun` (`:20-25`) writes that value into `.agent-status`, and `runFailures` (`src/notices.mjs:58-75`) skips a run only when `now - finished > RUN_MAX_AGE_MS`; one hour is always inside the 14-day window at test time.

- The route test at `:237` is the **only** place in this file that spawns the real server. Every other `runFailures` call pins its own clock (`now: new Date(at)` at `:63`, `:76`, `:86`, `:115`, `:132`, and the `now` variable at `:93-104`), so no other fixed fixture is compared with the wall clock.
- The inbox `blocked` report still uses the fixed `at` (`:12` via `report()` at `:227`). That is safe: `inboxNotices` / `collectNotices` do not age-filter inbox events; `at` is only sorted and displayed (`src/notices.mjs:98-137,143-162`). I searched the repo for another fixed `finished=2026-11-28` / `T16:05` fixture and found none outside the module-level `at` used by pinned-clock unit tests.
- **Scenario:** before this change, any full-suite run on or after 2026-12-12T16:05Z dropped the run notice, so `feed.unread` at `test/notices.test.mjs:267` became 1 instead of 2. With the relative timestamp the fixture is always ~1 h old at test time, so the assertion no longer has a calendar expiry. The same system clock is used for the fixture and (in the child) for the filter, so no wall-clock simulation is needed to establish this; I did not alter the host clock (see Unverified).

### 2. codex S1 / dsh N2 — CSS check matches full selectors — PASS

`test/notices-view.test.mjs:319-331` adds `escapeRegExp` and changes `overflowRingBody` to
`new RegExp('(?:^|\\n|\\})\\s*' + escapeRegExp(selector) + '\\s*\\{')` (`:324`). The match must start at the beginning of the file, after a newline, or after a `}` — i.e. at a rule boundary — and `:327` locates `{` from the end of the full-selector match. The light rule is on a line starting with `html[data-theme="light"]`, so it can no longer satisfy the default-selector lookup.

I ran the **actual test file** against a throwaway copy of `public/` (workspace temp directory, removed afterwards) with four stylesheets:

| Stylesheet | Result |
|---|---|
| unmodified `public/style.css` | 22/22 pass |
| only the default `:4902` rule deleted (light kept) | `not ok 14`, 21/22 — `.atomic-overflow.has-notice-alert rule exists` |
| only the light `:4903` rule deleted (default kept) | `not ok 14`, 21/22 — `html[data-theme="light"] ... rule exists` |
| both ring bodies emptied | `not ok 14`, 21/22 — `.atomic-overflow.has-notice-alert rings with var(--error)` |

This independently reproduces the lead's check: deleting only the default `.atomic-overflow.has-notice-alert` rule now fails the test. The empty-body regression test at `:348-352` still bites. **Scenario:** a dark-theme operator with an alerted agent folded behind the idle `+N` button would lose the red ring if the default rule were deleted; the test now catches that instead of reading the light rule's body.

### 3. dsh N3 — header comment lists `dismissSucceeded` — PASS

`public/notices-view.js:5-6` now documents
`globalThis.A2M_NOTICES = { bellLabel, panelHtml, agentBadges, archAlerts, kindLabel, shouldApply, dismissSucceeded }`.
I compared it programmatically with the `api` object at `:195-203`: both lists have the same seven keys in the same order. The module header named by dsh N3 (`public/notices-view.js:5`) is fixed as briefed.

## Findings

**None.** No blocking, should-fix, or note finding in the fix diff. Each of the three brief items is implemented in scope; the two test-strength fixes have mutation evidence, and the header matches the API.

## Observations outside the fix diff (recorded, not findings)

- `test/notices-view.test.mjs:4-5` is a separate "lead-written, before the change" acceptance preamble that still lists `globalThis.A2M_NOTICES = { bellLabel, panelHtml, agentBadges, archAlerts, kindLabel }`, omitting both `shouldApply` (pre-existing) and `dismissSucceeded`. It was already stale before this round, the brief's item 3 names the module header (`public/notices-view.js:5`), and this diff does not touch it. If the lead wants every `A2M_NOTICES` comment current, that is a separate docs pass; no action is required for this review.
- The new matcher anchors at line start or after `}` only. A selector preceded by a same-line comment, or listed after a comma in a multi-selector rule, would be reported missing. The current `public/style.css` uses neither form, and the required "delete only the default rule" scenario is covered; no change requested.

## Checks performed

- `git diff --stat/--numstat/--name-status/--check 6b3fc30 13a7bff`; one-commit range (`git rev-list --count` = 1) and merge base `6b3fc30`; all three changed files are in the brief's `Files:` allowlist; no dependency, package/lockfile, secret, or unrelated file.
- `node --check public/notices-view.js`, `node --check test/notices-view.test.mjs`, `node --check test/notices.test.mjs` → pass. `package.json` has no lint script; `npm test` is the project gate.
- Brief's focused check `node --test test/notices.test.mjs test/notices-view.test.mjs` → **33 tests, 33 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, 806.5 ms (Node v22.23.3).
- `npm test` → **1346 tests, 1346 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, exit 0, 18.98 s (Node v22.23.3).
- CSS mutation checks on the actual test file plus a throwaway copy of `public/`: baseline 22/22; default rule deleted → `not ok 14` (21/22); light rule deleted → `not ok 14` (21/22); both bodies emptied → `not ok 14` (21/22).
- Programmatic header/API parity check on `public/notices-view.js`: seven documented exports equal the seven `api` keys in order.
- Static trace of the route test and the notices server: `src/server.mjs:292-294` (`currentNotices` → `runFailures()` with the real clock), `src/notices.mjs:71-75` (age filter), and `src/notices.mjs:98-137,143-162` (inbox events are not age-filtered). Confirmed the only real-clock run fixture is the one fixed at `test/notices.test.mjs:225`.

## Unverified

- **Rendered browser computed style.** The CSS check is a source parser, not a browser probe; the light/dark ring appearance was not rendered.
- **A faked host clock.** I reasoned from the relative timestamp (fixture and server use the same process clock) and did not change the system clock to re-run the route test at a simulated 2026-12-13.
- **Full-suite flakiness.** `npm test` ran once (1346/1346); no repeated-run flake check.
- **Live dashboard on 7317/7417.** Not started (not required for a read-only review).
- **Implementer transcript / commit body.** The commit body is only the brief heading, so muse's own account of the fix cannot be checked from git; the diff and tests were checked directly.
- **Future CSS formatting.** Selector-list and same-line-comment forms described in the observations were not exercised against the new matcher.

## AGENTS.md "Current direction" rule 10 (karpathy-guidelines)

1. **Think before coding:** each of the three edits maps to one round-1 review item; the simplest fix was chosen in each case (relative timestamp, anchored selector match, comment update).
2. **Simplicity first:** +10/−6 with no new dependency or configuration; `escapeRegExp` is the minimal helper for the exact-selector match, and the production change is a comment only.
3. **Surgical changes:** only the three brief-listed files changed; no unrelated formatting or refactor; `git diff --check` clean. The one stale sibling comment (test preamble) was left untouched rather than widened into this fix.
4. **Goal-driven execution:** the two test-strength fixes have checks that bite — deleting only the default rule now fails test 14 (independently reproduced), and the empty-body test still fails; the route fixture is always inside the 14-day window, and the header matches the API. `npm test` is green at 1346/1346.

## Verdict

**ACCEPT.** No blocking finding. The round-1 items are fixed in scope, the brief's "How to verify" passes (33/33 focused, 1346/1346 full suite), the CSS rule-deletion gap is independently shown to fail when the default rule is removed, and the route fixture no longer has a calendar expiry.
