# Task: R2c — update the gateway end-to-end fixture to the R2b contract

Type: core

## Goal
R2b (`agent/codex/a2a-brief-text`, 446f2bd) passes its 31 focused tests. `npm test` shows 6 failures, all in
`test/a2a-gateway-e2e.test.mjs` (tests 38–43). That fixture (~128) passes inline text as `task.brief` and expects a
string ref. Under R2b, inline content goes in `briefText` and `dispatch` returns an object ref `{ id, endpoint,
tenant? }`. My brief said this suite "must pass unchanged". That contradicted R2b's own scope (N3 object ref, brief
text not path), so codex correctly stopped.

Files:
- test/a2a-gateway-e2e.test.mjs

## Scope
1. The fixture passes inline content as `briefText` (keep any `brief` path out, or point it at a temp file).
2. Where a test reads the dispatch ref, use `ref.id` (and pass the object ref to `status`/`cancel` as the adapter
   now expects). Keep every behavioural assertion: proposal, same messageId → same task, INPUT_REQUIRED,
   COMPLETED with redacted artifact, REJECTED, cancel / -32002, and scoped reads.
3. No source changes. Delete or skip no test.

## Acceptance criteria
- [ ] Tests 38–43 pass with the same behavioural assertions; none deleted or skipped.
- [ ] `npm test` green (0 failures).

## How to verify
```bash
node --test test/a2a-gateway-e2e.test.mjs
npm test
```

## Constraints
- Base: `agent/codex/a2a-brief-text`. No changes outside Files.

## Recovery
- Budget: maxAttempts 1.
