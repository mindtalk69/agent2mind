# Task: quality-gate tests ignore login-shell noise

Type: tests · Impact: low

## Problem (2026-12-13)
The gate runs verify commands with `bash -lc` and merges stderr into stdout (`src/quality-gate.mjs`
lines 36 and 237). Two tests in `test/quality-gate.test.mjs` compare the rung `tail` **exactly**:
- "the operator and inline commands can override the Cargo target" (about line 159);
- "gateTmpDir uses the home cache by default …" (about line 175).

When the user's login profile prints anything (on 2026-12-13 nvm warned about a `prefix` in
`~/.npmrc`), both tests fail on main, and with them every task's `npm test` gate.

## Change (tests only)
- In both tests, the verify command first prints a sentinel line (for example
  `printf '%s\n' '--A2M-SENTINEL--'`).
- Assert on the lines **after** the last sentinel. Use a small helper in this test file, for
  example `afterSentinel(tail)`.
- Keep every existing assertion's meaning: same values, same order.
- Do not change `src/quality-gate.mjs`. The gate keeps using login shells on purpose: agents need
  their PATH.
- Add one test that proves the helper ignores noise: a verify command that prints junk lines
  before the sentinel still passes.

Files: test/quality-gate.test.mjs

## How to verify
```bash
node --test test/quality-gate.test.mjs && npm test
```
