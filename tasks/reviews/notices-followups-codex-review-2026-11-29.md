# T10d+ notices follow-ups review

**Verdict — reject.** The age filter makes an existing HTTP test fail once its run fixture is more than 14 days old. The three requested production and test behaviors worked in the focused checks below.

Reviewed `agent/muse/notices-followups` at `6b3fc30` against `bac6d5a` and the brief `tasks/agent-muse-notices-followups.md` from `main`. Reviewer `codex/gpt-6.2-sol`. The lead approved the edit to `public/notices-view.js`, which the brief named as the helper location and omitted from its `Files:` list. No dependencies changed.

## Findings

### B1 — blocking — The HTTP test's run fixture expires

`test/notices.test.mjs:225` writes the run with the fixed `2026-11-28T16:05:00.000Z` default from lines 12 and 20. The HTTP route uses the wall clock through `currentNotices` in `src/server.mjs:294`. At any time after `2026-12-12T16:05:00.000Z`, the route test's `feed.unread` assertion at `test/notices.test.mjs:267` expects two when only the inbox notice remains. An isolated probe used the actual fixture writer and feed functions and measured `unread === 2` at the cutoff and `unread === 1` one millisecond later. Give this HTTP fixture a current `finished` value. Keep the fixed clock in the unit test that verifies the age policy.

### S1 — should-fix — The light-theme rule can satisfy the default-rule assertion

`test/notices-view.test.mjs:320` uses a substring search for the selector. Removing the default rule at `public/style.css:4902` while keeping the light-theme rule still passes because the light-theme selector contains the default selector as a suffix. That leaves the default theme without its alert ring. Match each full selector before inspecting its body. In-memory checks against the actual stylesheet confirmed that either empty body fails and the missing default rule passes.

### N1 — note — The dismiss helper duplicates the Fetch status check

`public/app.js:519` checks for an exported helper that only evaluates whether `Response.ok` is `true` (`public/notices-view.js:149`). With a normal 200 or 500 response, the helper and fallback make the same decision before the body is read. The existing harness now executes `dismissNoticesRequest` directly, so keeping the `r.ok` check in the handler would preserve coverage and avoid a single-use export and fallback under AGENTS.md rule 10.

## Checks performed

- Read `git diff bac6d5a 6b3fc30` and traced the dismiss handler, refresh sequence, stylesheet selectors, status parser, and notices route. Reviewed scope, simplicity, and test coverage under the pinned Karpathy guidelines. `git diff --check bac6d5a 6b3fc30` passed.
- `node --check` passed for all five changed JavaScript files. `package.json` advertises no lint script.
- The brief's `node --test test/notices.test.mjs test/notices-view.test.mjs` reported one passing file and one failing file. A rerun with `--experimental-test-isolation=none` showed 32 of 33 tests passing. The HTTP test stopped at `listen EPERM` on `127.0.0.1` before reaching the route assertions.
- The app harness confirmed an OK POST with a rejecting `json()` triggers a forced refresh and the `notice dismissed` toast. The existing sequencing checks passed. The stylesheet check passed on the current CSS, and emptying either ring declaration block caused the check to fail.
- The age-policy unit test kept the 13-day and undated runs and dropped the 15-day and October runs. The isolated feed probe also verified the exact 14-day boundary and retention of an unparseable `finished` value.
- `npm test` exited 1. Its default reporter counted 149 test files, with 122 passing and 27 failing.

## Unverified

- HTTP authentication, persistence, and dismiss behavior end to end. The sandbox denied the route test's ephemeral loopback listener.
- A green full suite and the root causes of the failures outside the notices tests.
- Browser rendering of the ring and live notices from the October worktrees. Checks used the app harness, stylesheet, and local fixtures.
