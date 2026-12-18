# Task: update the e2e test expectation for the new error shape

## Goal
`node --test` is green again. The A2A gateway now adds `error.data` (ErrorInfo) to -32001, so one end-to-end test that
deep-equals the old error object fails. The source change is correct; only the expectation is stale.

## Context
- Relevant file: `test/a2a-gateway-e2e.test.mjs`, test "scoped reads: another caller in the same project sees nothing;
  an excluded project is invisible" (~l.305). It asserts the error equals `{ code: -32001, message: 'task not found' }`.
- Expected new shape: `{ code: -32001, message: 'task not found', data: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'TASK_NOT_FOUND', domain: 'a2a-protocol.org' }] }`.
- Skills to load: none.
- Facts: the test's point is non-disclosure (a caller sees the same error for "not yours" and "does not exist"); keep that
  intent, and keep comparing the two responses for equality where it does so today.

## Scope
- In scope: update the expectations in `test/a2a-gateway-e2e.test.mjs` that deep-equal -32001 errors (search the file for every `-32001`).
- Out of scope — do NOT touch: any file under `src/` or `bin/`, other tests, docs.

## Acceptance criteria
- [ ] `node --test test/a2a-gateway-e2e.test.mjs` passes.
- [ ] `node --test` passes (all tests).
- [ ] No assertion weakened: still deep-equal, now to the full new shape.

## How to verify
```bash
node --test test/a2a-gateway-e2e.test.mjs
node --test
```

## Constraints
- Files: test/a2a-gateway-e2e.test.mjs
- No new dependencies; match existing style; no unrelated edits.

<!-- Orchestrator only: agent=codex branch=agent/codex/a2a-spec-conformance base=agent/codex/a2a-spec-conformance -->
