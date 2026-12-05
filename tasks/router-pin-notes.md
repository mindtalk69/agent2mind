# Task: RP1-notes — router pin follow-ups (RP1 gate notes N1-N3)

Type: tail

## Goal
Three note-level findings from the RP1 gate (opencode, 2026-12-05):

1. **"used null" text (N1).** `src/cli.mjs` ~line 203 prints
   `verified from run evidence: <branch> <at> used ${runEvidence.used}`; for a router run without model metrics
   `used` is null and the line reads "used null". When `runEvidence.via` is set, print
   `... via <via> (used <used>)`, and print `used unknown` instead of `null`. The same applies to the
   `router-pin` detail in `src/fleet-audit.mjs` (~line 290): `last run used unknown` when `last.used` is null.
2. **Empty snapshot list shadows the roster (N2).** `src/fleet-audit.mjs` ~line 262:
   `agentInfo?.routerModels ?? byId(agent)?.routerModels`. An empty array from the scan hides the roster's
   list. Use the scan's list only when it is a non-empty array; otherwise fall back to `byId(agent)?.routerModels`.
3. **Untrimmed ids (N3).** `src/scan.mjs` ~line 595 filters on `id.trim()` but keeps the untrimmed value. Keep
   the trimmed strings (`map((id) => id.trim())` after the filter).

Files:
- src/cli.mjs
- src/fleet-audit.mjs
- src/scan.mjs
- test/lane-reverify.test.mjs
- test/fleet-audit.test.mjs
- test/scan-cli-models.test.mjs

## Classification and review
- Incorrect-result impact: low (message text and a router-list fallback). One reviewer.
- Base: main.

## Acceptance criteria
- [ ] fleet-audit test: a router pin with a last run whose used model is null gives detail containing
      `used unknown`; a scan agent with `routerModels: []` still gets the roster's router list (no
      `pin-used-drift` for copilot pinned to `fusion`).
- [ ] scan test (test/scan-cli-models.test.mjs, or the existing scan test that covers agents.json entries): an entry
      with `routerModels: [' fusion ', '', 'auto']` yields `['fusion', 'auto']`.
- [ ] lane-reverify test (or a unit test of the message helper if the message is factored out): a router evidence
      line contains `via fusion` and never the text `null`.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/cli.mjs && node --check src/fleet-audit.mjs && node --check src/scan.mjs
node --test test/lane-reverify.test.mjs test/fleet-audit.test.mjs test/scan-cli-models.test.mjs
npm test
```

## Out of scope
- Re-verify logic itself, pin-live-drift, other agents' router modes.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Temp state only in tests; no network.
