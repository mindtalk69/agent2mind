# Independent review of notices-ui-fix2

**Verdict: reject.** A failed refresh after dismissal permits a stale response to update the feed, and a synchronous request setup error can stall polling.

Reviewed `agent/muse/notices-ui-fix2` from `61ab8cd` to `a066499` against `main:tasks/agent-muse-notices-ui-fix2.md` and AGENTS.md Current direction rule 10. Reviewer `codex/gpt-6.2-sol`.

## Findings

### B1 (blocking) A failed refresh after dismissal lets a stale poll apply

`public/app.js:361` compares a response with the last successfully applied sequence. Start a poll, complete a dismiss POST, then have the forced GET time out or return HTTP 500. The forced GET leaves `NOTICES_APPLIED` unchanged, so the delayed pre-dismiss snapshot passes the freshness check. In a controlled run starting with unread count 1, the old snapshot set it to 2 after the success toast. A later successful poll corrected it. Invalidate outstanding pre-dismiss reads when the POST succeeds, regardless of the forced GET outcome.

### B3 (blocking) A synchronous setup error can stall notices polling

`public/app.js:375` runs cleanup before `mine` is assigned if request setup throws before the first `await`. For example, on a browser without `AbortSignal.timeout`, evaluating the fetch options throws synchronously at `public/app.js:358`. The outer assignment then stores the already-settled promise at `public/app.js:379`. Subsequent non-forced polls return that same promise without issuing a GET. A stub that threw once reproduced the stall even after request setup became available again. Register the request before its cleanup can run.

### N1 (should-fix) Polling drops focus on group summaries

`public/app.js:410` records focus for the individual dismiss buttons and Dismiss all. The Weekly audits and Dismissed `<summary>` controls rendered at `public/notices-view.js:112` and `public/notices-view.js:119` have no focus key. Tab to Weekly audits and open it, then let a poll complete. The group reopens after `innerHTML` is replaced, but keyboard focus leaves the summary. Restore focus to the surviving summary by group identity.

### B2 (should-fix) Atomic overflow conceals an alerted worker

`public/atomic-view.js:226` groups workers by activity alone on narrow panels. In a 560 px panel with six idle workers, a notice for the sixth leaves that worker inside `+1 idle` without an alert marker. The live update also skips the overflow control at `public/app.js:456`. The existing compact layout needs an alert indication when an affected worker has no individual node.

### S1 (should-fix) The Atomic and Neural tests exercise unused alert helpers

`public/atomic-view.js:209` and `public/neural-view.js:257` add duplicate Set, array and object lookup helpers. Both production controllers read `a.alert` from the existing agent data. As a result, removing the actual class toggles at `public/atomic-view.js:467` and `public/neural-view.js:564` would leave both new tests green. Karpathy's simplicity and verification rules favor dropping the unused exports and asserting the actual node marking.

## Brief verification

| Item | Evidence |
| --- | --- |
| B1 sequence ordering | A successful forced GET applied first and the delayed older GET was dropped. With a failed forced GET, the delayed snapshot applied as described in B1. A delayed older completion also left the newer in-flight request registered, and asynchronous rejection cleared it so a normal poll could retry. |
| B2 Cards and Characters | The shared panel renderer adds `has-notice-alert` at `public/app.js:2821`. Live updates use `data-arch-agent` at `public/app.js:451`. The red ring is styled at `public/style.css:4899`. |
| B2 Atomic | The existing agent data carries `alert` at `public/app.js:4934`. Individual nodes toggle the class at `public/atomic-view.js:467`, and polls use `data-atomic-select` at `public/app.js:454`. The emblem rule is at `public/style.css:4901`. The controller probe confirmed the marker on visible nodes and reproduced B2 on overflow. |
| B2 Neural | `public/app.js:5143` reuses the same agent data. Nodes toggle the class at `public/neural-view.js:564`, and polls use `data-neural-select` at `public/app.js:458`. The core rule is at `public/style.css:4902`. The controller probe confirmed the marker on the affected node. |
| N1 popover | Open groups and both types of dismiss controls survived the poll in the DOM-stub probe. A focused summary lost focus as described in N1. |
| N2 prototype keys | The null-prototype map at `public/notices-view.js:147` gives `constructor` and `__proto__` their own entries. The focused tests passed. |

The change stays within the notices UI and its tests. The lead approved `test/atomic-view.test.mjs` and `test/neural-view.test.mjs` because the brief requests their coverage. The diff adds no dependency and retains the existing notice-string escaping. The request failure and focus scenarios above are gaps in the behavior and its verification under rule 10.

## Checks performed

- `git diff 61ab8cd a066499` and surrounding code inspected. `git diff --check 61ab8cd a066499` passed.
- The brief's `node --check` chain passed for all four changed JavaScript files.
- The brief's focused `node --test` command passed all 3 test files. Running the same files with `--experimental-test-isolation=none` reported 31 cases passed and 0 failed.
- `npm test` exited 1 at head with 122 passing and 27 failing test files out of 149. An archived base run produced the same counts and the same 27 failing paths. Direct runs reproduced sandbox `EPERM` for loopback listen in `test/notices.test.mjs` and subprocess spawning in `test/activity.test.mjs` and `test/which.test.mjs`. The full suite did not pass in this environment.
- In-memory probes exercised the request ordering and cleanup, Atomic and Neural node marking on sync and live update, Atomic overflow, and popover group and focus restoration.

## Unverified

- A green full suite in an environment that allows loopback listeners and subprocess calls.
- Real-browser rendering, animation and keyboard interaction. UI behavior was checked from source and with DOM stubs.
