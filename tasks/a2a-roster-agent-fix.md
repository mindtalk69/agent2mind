# Task: AR2-fix — A2A roster rows degrade instead of crashing; honour dispatchable:false

Type: core

## Goal
AR2 gate findings (opencode S1, muse S1 and N1/N2) on `src/scan.mjs` / `src/agents.mjs`:
1. A hand-edited `data/agents.json` entry with `runtime: 'a2a'` but no valid `models` array throws a TypeError and crashes the
   **whole** agent scan. It must instead yield a row with `ready: false`, `models: []`, `model.value: null` and a note
   (`a2a entry has no models`), the way a malformed CLI entry degrades.
2. An explicit `dispatchable: false` on an A2A entry is ignored (the scan always reports `dispatchable: true`). Honour it:
   `dispatchable: false`, `dispatchVia: null`.
3. A2A rows carry `bin: undefined`. Emit `bin: null`.
4. An A2A entry whose endpoint exists but has no usable `url` (null, or not a string) → `ready: false` with a note.
   Use the same URL check the adapter uses if one is exported. Otherwise check for a non-empty string; no network.

Files:
- src/scan.mjs
- src/agents.mjs
- test/agents-a2a.test.mjs

## Classification and review
- Incorrect-result impact: high. Readiness facts. Two reviewers.
- Base: main (AR2 merged).

## Acceptance criteria (each a test in test/agents-a2a.test.mjs)
- [ ] Roster with an a2a entry lacking `models` → scan completes, other agents listed, that row has `ready: false`.
- [ ] `dispatchable: false` a2a entry → row `dispatchable: false`, `dispatchVia: null`.
- [ ] a2a row has `bin: null`.
- [ ] Endpoint `{ "adk-pilot": null }` or with no url → `ready: false`.
- [ ] AR2 tests keep their assertions; `npm test` green.

## How to verify
```bash
node --check src/scan.mjs && node --check src/agents.mjs
node --test test/agents-a2a.test.mjs test/scan.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Temp state dir, no network, no real vault.
