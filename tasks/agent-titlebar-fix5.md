# Task: T3 fix round 5, keep a usable title bar after a late handshake failure (review 4, B1 remainder)

Branch: `agent/codex/t3-fix5-titlebar`, base `agent/claude/t3-integration-r2`.

Files: public/titlebar.js, test/titlebar.test.mjs

## Why
The fourth independent review (verdict on branch `agent/kilocode/t3-integration-review4`, file `tasks/reviews/t3-integration-review4-2026-12-14.verdict.json`) rejected head 307a1e8 with one blocking finding. In `handshake()` in `public/titlebar.js`: the initial `chromeReady()` is pending, a persisted `pageshow` queues a follow-up, the initial call SUCCEEDS (the shell removes the OS title bar), then the queued follow-up is rejected or returns false. `failHandshake()` then removes the custom bar, restores the moved nodes and turns chrome off, and no navigation has restored the native bar. Result: no title bar at all (reviewer measured nativeVisible=false, customBarAttached=false).
The invariant is: at every moment, `nativeVisible || customBarAttached`. My round-4 wording ("tear down on any failure") conflicts with it. This brief amends the failure policy.

## Required behavior (the amended policy)
- Track whether ANY `chromeReady()` call has succeeded in this document (`acknowledged`).
- Failure BEFORE any success (the first call returns false or rejects): unchanged. `failHandshake()` tears down fully and the native bar stays, since the shell never removed it.
- Failure AFTER at least one success: do NOT tear down and do NOT remove the bar. Stop all further handshakes for this document (no more `chromeReady()` calls, ignore later `pageshow`, drop any queued follow-up) and leave the custom bar, its listeners and the state updates running. The native bar may already be hidden, so the custom bar is the only one.
- Keep serialization (never two calls in flight) and the existing `dead` rules for the full-teardown path.
- No ninth command and no change to the shell contract.

## Tests (in test/titlebar.test.mjs)
Add a deferred regression in the existing style: initial call pending, persisted `pageshow` fires, initial call resolves true, the queued call rejects; then assert the bar is still attached, `data-oa2m-chrome` is still `on`, the window listeners are still registered, a further persisted `pageshow` makes no further `chromeReady()` call, and no unhandled rejection. Model native visibility in the test (native hidden after the first success) and assert `nativeVisible || customBarAttached` at each step. Add the same case where the queued call resolves false instead of rejecting. Existing B1(a), B1(b), B1(c) and S1 tests must keep passing unchanged, except that you may extend B1(b) to assert the visibility invariant too.
The new tests must FAIL against the current `public/titlebar.js`: show it (run the new test file against `git show agent/claude/t3-integration-r2:public/titlebar.js`).

## Acceptance
- `node --test test/titlebar.test.mjs` and the full `node --test` pass, none skipped.
- Only the two files above change.
- Do not touch the CSS, server or other tests.

## How to verify
```
node --test test/titlebar.test.mjs && node --test
```
