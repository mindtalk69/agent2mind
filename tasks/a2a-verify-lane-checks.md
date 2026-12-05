# Task: AR3 — Verify and lane checks understand A2A agents

Type: tail

## Goal
After AR2/AR2-fix, the A2A reviewer `adk-pilot` (roster `runtime: 'a2a'`, no `bin`) is ready and dispatchable, but the
CLI-only checks still judge it as a CLI binary. AR2-fix review notes (opencode S1, N1, N2; muse N1) plus what I saw:

1. `src/verify.mjs` (~157–200). For a row with `runtime === 'a2a'`:
   - the `binary`, `cli`, `flag` and `headless` checks are **skipped** with the detail `A2A agent: no CLI binary`;
   - no install, CLI or flag steps are added;
   - instead, one check `a2a-endpoint` passes when `a.ready`, otherwise fails with `a.note`.
   CLI agents are unchanged.
2. `src/lane.mjs`:
   - ~217: for an a2a row that is not ready, the error reads `<id> is not ready: <match.note || 'A2A endpoint not configured'>`,
     not `null is not on PATH`;
   - an a2a row with `dispatchVia === 'a2a'` sets `out.checks.dispatcher = 'a2a'` and never gets the
     "no branch / no A2M_RUN_ template" error;
   - the "model flag is unverified" warning is skipped for a2a rows.
3. `src/scan.mjs` (AR2-fix note):
   - when `models` is present but invalid, the note is the specific `a2aModelsError(def.models)` message; when it is
     missing, keep `a2a entry has no models`;
   - a missing or non-string `def.a2a` gives the note `a2a entry has no endpoint name`, never the literal `undefined`.

Files:
- src/verify.mjs
- src/lane.mjs
- src/scan.mjs
- test/verify.test.mjs
- test/lane.test.mjs
- test/agents-a2a.test.mjs

## Classification and review
- Incorrect-result impact: moderate. Diagnostics and lane checks only; no dispatch or gate logic.
- Base: main (AR2-fix merged).

## Acceptance criteria (tests)
- [ ] verify: an a2a row that is ready → `binary`/`cli`/`flag`/`headless` skipped, `a2a-endpoint` pass, no steps; not ready
      → `a2a-endpoint` fail with the note.
- [ ] verify: CLI rows keep their existing assertions.
- [ ] lane: an a2a lane that is ready and dispatchable → `checks.dispatcher === 'a2a'`, no dispatcher error, no flag warning;
      not ready → the error contains the note and not `null`.
- [ ] scan: invalid models → the specific message; missing a2a name → `a2a entry has no endpoint name`.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/verify.mjs && node --check src/lane.mjs && node --check src/scan.mjs
node --test test/verify.test.mjs test/lane.test.mjs test/agents-a2a.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Temp state, no network, no real vault.
