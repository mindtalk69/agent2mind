# Task: A2 — T5 runtime adapter contract, agent-dispatch as adapter #1

Type: core

## Goal
PRD T5 (`docs/prd/2026-11-27-autonomous-loop.md`, decision D1: adapters live in core, one module per
runtime). Today dispatch is hard-wired: `defaultDispatch` in `src/assessment.mjs` spawns
`bin/agent-project`. Extract a small runtime adapter contract and make agent-dispatch adapter #1,
with **no behavior change**, so A3 (A2A client) and T7 (Orca) can plug in later.

Files:
- src/runtime-adapter.mjs
- src/runtimes/agent-dispatch.mjs
- src/assessment.mjs
- test/runtime-adapter.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node only; `npm test`.
- Complexity and ambiguity: moderate; a move plus a thin registry. Contract is fixed below.
- Incorrect-result impact: high — this is the live dispatch path for every task.
- Review depth: high-impact; independent reviewer from a different model family than the implementer.
- Independent reviewer: assigned by Hermes.
- Base: main at the commit that adds this brief.
- Head or immutable artifact: fill at review handoff.

## Spec (fixed; do not change these names or shapes)
`src/runtime-adapter.mjs`:
```js
// An adapter is a plain object:
// { id: string,
//   dispatch({ task, lane, job, exec }) -> { ok, branch?, ref?, error?, detail? } | Promise<same>,
//   status({ task, ref, branch, exec }) -> Promise<status object or null>,   // agent-dispatch: readRunStatus
//   cancel({ task, ref, branch }) -> Promise<{ ok, error?, detail? }> }
export function registerAdapter(adapter)          // throws on missing id/dispatch/status/cancel or duplicate id
export function getAdapter(lane = {})             // lane.runtime || 'agent-dispatch'; unknown id -> throws Error('unknown_runtime:<id>')
export function listAdapters()                    // ids, for diagnostics
```
`src/runtimes/agent-dispatch.mjs`:
- Move `defaultDispatch` here **unchanged** (same argv, branch name via `dispatchBranch`,
  `dispatchArgErrors` guard, env `A2M_ASSESSMENT_ID`, error shapes). Move its private helpers with it
  or import them; keep `dispatchBranch`/`dispatchArgErrors` exported from where callers import them today.
- `status` delegates to `readRunStatus` from `src/completion.mjs`.
- `cancel` returns `{ ok: false, error: 'not_supported', detail: 'agent-dispatch has no cancel; use agent-dispatch clean' }`
  (agent-dispatch has no cancel today; do not invent one).
- Registers itself as id `agent-dispatch`.

`src/assessment.mjs`:
- Keep `export function defaultDispatch` as a re-export so existing imports and tests keep working.
- The default `dispatch` dependency (currently `overrides.dispatch || ((input) => defaultDispatch(...))`)
  becomes `overrides.dispatch || ((input) => getAdapter(input.lane).dispatch({ ...input, exec: overrides.execDispatch || execAsync }))`.
- An `unknown_runtime` error from `getAdapter` becomes a dispatch result `{ ok: false, error: 'unknown_runtime', detail }`,
  never an uncaught throw.
- Completion polling (`readRunStatus`) is NOT rewired in this task; that is a follow-up.

## Scope
- Out of scope - do NOT touch:
  - `bin/agent-project`, `agent-dispatch`, `src/runs.mjs`, `src/completion.mjs`, fleet.json schema, any UI.
  - Lane selection, JEV, review or recovery logic.

## Acceptance criteria
- [ ] `getAdapter({})` and `getAdapter({ runtime: 'agent-dispatch' })` return the agent-dispatch adapter.
- [ ] `getAdapter({ runtime: 'nope' })` throws `unknown_runtime:nope`; the assessment dispatch step turns it into `{ ok:false, error:'unknown_runtime' }` (test).
- [ ] `registerAdapter` rejects a missing method and a duplicate id (test).
- [ ] Test: the agent-dispatch adapter builds the same argv as before for a task with base and timeout (inject `exec`, assert args).
- [ ] All existing tests pass unchanged; no existing test file edited.

## How to verify
```bash
node --check src/runtime-adapter.mjs && node --check src/runtimes/agent-dispatch.mjs && node --check src/assessment.mjs
node --test test/runtime-adapter.test.mjs
npm test
```

## Review evidence
- Reviewer diffs the moved `defaultDispatch` against the base version (must be identical apart from location/imports).
- Report blocking findings, nonblocking suggestions, checks performed, unverified areas; write
  `tasks/reviews/<name>.verdict.json` (schema: PRD T25 row).

## Recovery
- Budget: project default. High-impact: task failures return to the Orchestrator.

## Constraints
- No new dependencies. No public API change beyond the new module exports above.
- Match existing style; no unrelated refactors.
