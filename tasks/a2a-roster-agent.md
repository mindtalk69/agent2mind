# Task: AR2 — the agent roster accepts A2A agents (no CLI binary)

Type: core

## Goal
Operator decision 2026-12-05: the A2A pilot reviewer (Google ADK, gemini-4-hydrogen, loopback, bearer auth) becomes an
advisory review lane. Lanes already dispatch through `runtime: 'a2a'` (`src/runtime-adapter.mjs`, endpoints from
`data/runtimes.json`, token via `tokenRef` → vault). But the gate only offers reviewers that the **capability
snapshot** lists as ready. The roster (`data/agents.json`, `src/agents.mjs`) and `src/scan.mjs` (~566,
`ready: !!binPath`) assume every agent is a CLI binary on PATH, so an A2A-only agent is never ready.

Add A2A roster entries:
- `addAgent({ id, runtime: 'a2a', a2a: '<endpoint name>', models: ['<model>', ...], lane, catalog: null })` stores an
  entry with **no `bin`**. `runtime` must be `'a2a'` when given. `a2a` must match the vault id rule (`[a-z0-9-]{2,32}`).
  `models` is 1–8 strings matching `/^[A-Za-z0-9][\w.:\/-]{0,63}$/`. CLI entries are unchanged.
- In `scan.mjs`, an `a2a` entry yields:
  - `binPath: null`;
  - `ready: true` only when `loadA2AConfig()` (src/runtimes/a2a.mjs) has an endpoint with that name, otherwise
    `false` with a note;
  - `models` and `advertised` set to the entry's `models`, and `model.value` = `models[0]`;
  - `dispatchable: true`, `dispatchVia: 'a2a'`, `runtime: 'a2a'`, `a2a: '<endpoint>'`.

  No process is spawned and no network call is made during the scan. Every other field keeps its current default.
- Nothing else treats a missing `bin` as an error for these entries: `canWrite`, discovery and `removeAgent` keep working.

Files:
- src/agents.mjs
- src/scan.mjs
- test/agents-a2a.test.mjs (new)

## Classification and review
- Incorrect-result impact: high. It changes the roster and readiness facts every routing decision reads. Two reviewers.
- Base: main.

## Acceptance criteria (each a test; temp state dir, no network, no real vault)
- [ ] `addAgent({ id: 'adk-pilot', runtime: 'a2a', a2a: 'adk-pilot', models: ['gemini-4-hydrogen'], lane: 'review' })`
      stores it without `bin`; re-adding throws `agent already registered`.
- [ ] Bad `runtime`, bad `a2a` name, empty or invalid `models` → throws.
- [ ] Scan with a `runtimes.json` that has endpoint `adk-pilot` → the row has `ready: true`, `dispatchable: true`,
      `dispatchVia: 'a2a'`, `model.value: 'gemini-4-hydrogen'`, `binPath: null`.
- [ ] Scan without that endpoint → `ready: false`.
- [ ] Existing CLI agents' rows are unchanged (snapshot a CLI row before and after, or assert the key fields).
- [ ] `npm test` green; existing scan and agents tests keep their assertions.

## How to verify
```bash
node --check src/agents.mjs && node --check src/scan.mjs
node --test test/agents-a2a.test.mjs test/scan.test.mjs
npm test
```

## Out of scope
- The review gate (AR1), fleet.json lanes, the dashboard, provider bindings, live card probing.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Tests use a temp state dir and never read the real vault.
