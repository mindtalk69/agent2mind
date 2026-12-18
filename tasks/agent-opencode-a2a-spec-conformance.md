# Task: A2A gateway follows spec v1 (error details, version header grace period)

## Goal
The A2A gateway matches A2A v1 where it deviates today: every A2A-specific JSON-RPC error carries a
`google.rpc.ErrorInfo` in `error.data`, and a request without `A2A-Version` is logged and, once the switch is on,
rejected with -32009. Both rules must exist before the Rust Core's shadow mode starts, so Node and the Core agree.
Decided by the operator on 2026-12-18 (open-agent2mind wayfinder ticket 31).

## Context
- Relevant files: `src/a2a-gateway.mjs` (error response ~l.545-551, version check ~l.543-544, `RpcError` l.26,
  audit `entry` ~l.500), `bin/a2a-gateway.mjs` (env reading, audit writer), `test/a2a-gateway.test.mjs`
  (version test ~l.651), `docs/a2a-gateway.md` (contract; the Orchestrator edits it, not you).
- Pattern to follow: the existing `RpcError` use and the existing env switches (`A2M_A2A_GATEWAY`) in `bin/a2a-gateway.mjs`.
- Skills to load: none.
- Facts the agent can't infer:
  - Spec shape (A2A v1 §Error handling, verified 2026-12-18): `error.data` is an **array**; each A2A-specific error
    carries one object `{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", "reason": "<UPPER_SNAKE>",
    "domain": "a2a-protocol.org" }`. `metadata` is optional: do not add it (non-disclosure: no paths, projects, workers).
  - Reasons are the A2A error type in UPPER_SNAKE_CASE without the "Error" suffix:
    -32001 `TASK_NOT_FOUND`, -32002 `TASK_NOT_CANCELABLE`, -32004 `UNSUPPORTED_OPERATION`,
    -32005 `CONTENT_TYPE_NOT_SUPPORTED`, -32009 `VERSION_NOT_SUPPORTED`.
  - The standard JSON-RPC codes (-32600, -32601, -32602, -32603, -32700) are not A2A-specific: no `data`, unchanged.
  - Spec §3.6.2: an empty or missing `A2A-Version` means 0.3, so a 1.0-only agent must answer -32009. Today a
    missing header is accepted as 1.0.
  - Grace period: for 14 days a missing header is **accepted and logged**; afterwards it is rejected. Implement it as
    one env switch, `A2M_A2A_REQUIRE_VERSION=on`, default off. The Orchestrator flips the default later; no date logic.
  - A present header other than `1.0` is rejected as today, in both modes.

## Scope
- In scope:
  - `src/a2a-gateway.mjs`: a code-to-reason table; add `data` to the error response for the five codes above; version
    check treats `undefined` as missing (reject only when the switch is on, else accept and mark the audit entry).
  - `bin/a2a-gateway.mjs`: read `A2M_A2A_REQUIRE_VERSION` and pass it to `createGateway` (same way other options flow);
    extend the audit writer if it whitelists fields, so a `versionHeader: 'missing'` field reaches the log.
  - `test/a2a-gateway.test.mjs`: tests for the rules below.
- Out of scope — do NOT touch:
  - `docs/a2a-gateway.md` (Orchestrator), the Agent Card, auth, method behaviour, state map, proposal limits,
  - any other file, dependency or env variable.

## Acceptance criteria
- [ ] Each of the five A2A-specific errors returns `error.data` as the one-element array above, exact `reason`, and no `metadata`.
- [ ] -32600, -32601, -32602, -32603 and -32700 responses have no `data` field.
- [ ] No `A2A-Version` header and switch off: request succeeds, audit entry has `versionHeader: 'missing'`.
- [ ] No `A2A-Version` header and `A2M_A2A_REQUIRE_VERSION=on`: -32009 with message `Version not supported` and the ErrorInfo.
- [ ] `A2A-Version: 0.3` is -32009 in both modes; `A2A-Version: 1.0` succeeds in both modes with no audit marker.
- [ ] No error response leaks project names, workers, models or paths (existing non-disclosure tests still pass).
- [ ] Existing tests and lint still pass.

## How to verify
```bash
node --test test/a2a-gateway.test.mjs test/a2a-proposals.test.mjs test/a2a-gateway-e2e.test.mjs test/a2a-gateway-service.test.mjs
node --test
```

## Constraints
- Files: src/a2a-gateway.mjs, bin/a2a-gateway.mjs, test/a2a-gateway.test.mjs
- No new dependencies.
- Don't change public APIs or function signatures beyond the one new `createGateway` option for the switch.
- Match existing code style; no unrelated refactors, renames or reformatting.
- If something is ambiguous, choose the simplest option and explain it in a short note at the end of your output.

<!-- Orchestrator only: agent=opencode branch=agent/opencode/a2a-spec-conformance base=main -->
