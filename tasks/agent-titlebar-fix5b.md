# Task: T3 fix round 5b, update two titlebar tests that encoded the old teardown policy

Branch: `agent/codex/t3-fix5b-tests`, base `agent/codex/t3-fix5-titlebar` (dd6ad11).

Files: test/titlebar.test.mjs

## Why
Round 5 amended the handshake failure policy: a failure AFTER a successful `chromeReady()` keeps the custom bar (the native bar may already be gone); only a failure BEFORE any success tears down. The round-5 worker correctly reported that two older tests still expect full teardown after a success followed by a failure, so the full suite has 2 failures (B1(a) at test/titlebar.test.mjs:587, B1(c) at :667). My round-5 brief said they must pass unchanged; that was wrong, because those two tests encode the very scenario the fourth review rejected. Do not change `public/titlebar.js`.

## Required change
Rewrite B1(a) and B1(c) so they exercise the pre-acknowledgement failure path, keeping every assertion they make about full teardown:
- B1(c): the INITIAL `chromeReady()` rejects (no earlier success). Assert the bar is removed, `data-oa2m-chrome` is `off`, and no window, document or bar listeners are left. Rename it to say so (for example "a rejected first handshake tears down completely").
- B1(a): the INITIAL call fails (use a rejected promise, as the old test's second call did), and a persisted `pageshow` is dispatched while it is pending and another after it fails. Assert full teardown, restored child order and count, no retry (`chromeReady` called exactly once), and everything else the old test asserted after the failure. Rename it to match ("failed first handshake tears down and never retries").
- Do not weaken: every assertion the old tests made about restoration order, listener counts and no-retry must still be present in the rewritten versions.
- The post-acknowledgement behavior stays covered by the two round-5 tests ("B1 round 5 ..."); leave those and B1(b), S1 and all other tests untouched.

## Acceptance
- `node --test test/titlebar.test.mjs` and the full `node --test` pass with nothing failing, skipped or todo.
- Only `test/titlebar.test.mjs` changes.
- Prove the rewritten B1(a) and B1(c) still fail if `failHandshake()` is made to skip its node restoration or its listener removal (try each locally, report, then revert the experiment).

## How to verify
```
node --test test/titlebar.test.mjs && node --test
```
