# Notices UI fix 3 independent review

**Verdict: reject.** Reviewed `agent/muse/notices-ui-fix3` at `a733679` against `a066499`, the Muse brief on `main`, and AGENTS.md rule 10. The diff stays within the seven allowed files and adds no dependencies. Four blocking findings remain in the requested behavior.

## Findings

### B1 (blocking) — The dismiss floor waits for the success body

`public/app.js:512` waits for `r.json()` before raising the floor at `public/app.js:519`. The server persists the dismissal before returning HTTP 200 (`src/server.mjs:489`). In a stubbed run, an older GET completed after the POST exposed its success status while the POST body was pending. The old payload raised unread from 0 to 1. After the body resolved, the forced GET failed and unread stayed at 1. Raise the floor as soon as the client sees the successful status, before awaiting the body, and cover that ordering in the regression test.

### B2 (blocking) — The Atomic overflow marker produces no visible ring

`public/atomic-view.js:535` and `public/atomic-view.js:543` render an `atomic-overflow has-notice-alert` button. The Atomic ring selector in `public/style.css:4901` applies to an `.atomic-emblem` inside an `.atomic-node`. A 560 px panel with six idle agents and a notice on the folded sixth agent produces the marked overflow button, but no alert rule selects it. Apply the visible notice ring to the overflow button and verify that the markup matches the styling selector.

### B4 (blocking) — A live Atomic alert leaves the overflow title stale

`public/app.js:473` updates only the class when the alert set changes. `public/atomic-view.js:546` sets the title during controller sync. I mounted the narrow view with Codex folded and no notice, then delivered a notice poll. The marked button still said `1 idle agents grouped — activate to inspect`. After a controller sync wrote the Codex title, a poll clearing the notice removed the class while leaving the old title and accessible label. Update the ring, title and accessible label from the same folded-alert calculation on both paths.

### B5 (blocking) — A Neural role repaint still loses its live ring

`public/neural-view.js:1119` skips role nodes when syncing the alert cache, while `public/app.js:486` toggles all nodes with `data-neural-select`, including the roles created at `public/neural-view.js:442`. With an actionable Hermes notice, a poll added the ring to Hermes and to a worker used as a control. Pressing `P` on each node repainted it from `def.alert` (`public/neural-view.js:551`, `public/neural-view.js:582`). The Hermes ring disappeared while the worker ring survived. Keep the cached state and marker in agreement for every Neural node the dashboard can mark.

### S1 (should-fix) — The overflow title assertion accepts the wrong agent

`test/atomic-view.test.mjs:246` checks `includes('f')` for agent `f`. I replaced the title's alert IDs in memory with `wrong-agent`. All 23 Atomic and Neural cases still passed because `for` contains `f`. Assert the actual ID or complete expected title and exercise the title on the live poll path.

### S2 (should-fix) — The poll harness pins implementation text

`test/notices-view.test.mjs:159` adds a partial JavaScript parser to extract four functions from one contiguous section. `test/notices-view.test.mjs:195` also requires literal implementation snippets before the behavioral assertions run. For example, a whitespace-only change around `NOTICES_FLOOR = ++NOTICES_SEQ` fails the source check even with identical behavior. Evaluate the bounded notices section with the stubs and let the state and DOM assertions check the behavior.

## Round 2 item coverage

| Prior IDs | Round 3 result |
| --- | --- |
| Codex B1 | `public/app.js:369` and `public/notices-view.js:137` consult both sequence guards. The test at `test/notices-view.test.mjs:256` verifies that an older GET drops after the POST body and a failed forced GET. B1 covers the earlier success-status interval. |
| Codex B3, dsh N4 | `public/app.js:362` registers the promise before request setup. The synchronous-throw test at `test/notices-view.test.mjs:296` confirms the pointer clears and the next ordinary poll starts a request. |
| dsh B2 | `public/app.js:483` calls `syncAlerts`, and `public/neural-view.js:1122` updates worker node definitions. A worker keeps its marking on pin repaint. B5 covers the skipped roles. |
| dsh B2b, Codex B2 | `public/atomic-view.js:542` records folded IDs and the following lines mark and name them during sync. `public/app.js:472` reads those IDs on a poll. B2 and B4 cover the visual ring and the live title. |
| dsh N1, Codex N1 | `public/notices-view.js:112` and `public/notices-view.js:119` emit summary keys, and `public/app.js:433` restores focus. I exercised both summaries with stubbed focus calls. |
| dsh N3, Codex S1 | The helper and export removals leave marking in `public/atomic-view.js:454`, `public/atomic-view.js:543` and `public/neural-view.js:551`. The tests at `test/atomic-view.test.mjs:208`, `test/atomic-view.test.mjs:224` and `test/neural-view.test.mjs:155` exercise the rendered node class. Removing each marking triggered the expected assertion failures. |

## Checks performed

- Reviewed `git diff a066499 a733679` and the surrounding request, controller, markup and stylesheet paths. `git diff --check a066499 a733679` passed.
- Ran the brief's four `node --check` commands and its focused `node --test` command at the archived head. All four syntax checks and all three test files passed. Repeated with `--experimental-test-isolation=none` to get case-level output. All 40 cases passed.
- Ran `npm test` at the archived head and base. Both exited 1 with the same 27 failing files, 122 passing files and 149 total. Direct diagnostics reproduced `spawnSync git EPERM` in the activity test and loopback `listen EPERM` in the notices API test. The latter reported 9 passing cases and 1 environment-blocked case. `package.json` declares no separate lint script.
- Removed markings independently in memory using a Node module-load hook. The Atomic worker marking, Atomic overflow marking and Neural marking removals produced 1, 1 and 2 expected assertion failures across 23 cases per run. Removing the Neural cache write produced 1 expected failure. Replacing the overflow title ID with `wrong-agent` produced 0 failures.
- Ran independent stubbed request and controller probes for a delayed success body, live overflow alert addition and clearing, Neural role and worker pin repaints, and focus restoration to both summaries.

## Areas not verified

- Browser rendering and native keyboard focus. The review used the committed CSS and controller/DOM stubs.
- A green full-suite run and the lead's 1,339-case count. The sandbox run reported file-level results and encountered the same failing files at both revisions.
