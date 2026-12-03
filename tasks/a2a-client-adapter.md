# Task: A3 — A2A client runtime adapter (outbound only, not wired to live lanes)

Type: core

## Goal
Implement an A2A runtime adapter matching the A2 contract (the adapter object shape in
`tasks/runtime-adapter-contract.md` § Spec) so a lane could later set `runtime: "a2a"`. This is a
spike: no real lane uses it. Operator 2026-12-03: run in parallel with A1/A2 on copilot. A1
(`docs/research/a2a-2026-12.md`) is not available yet: use the current official A2A specification
(a2a-protocol.org / github.com/a2aproject/A2A), write the spec version and URL you used in a header
comment, and keep wire names (method names, state strings, well-known card path) in one constant
block so A1 can be reconciled at review with a small diff.

Files:
- src/runtimes/a2a.mjs
- test/a2a-adapter.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: core (HTTP client); Node 20+ `fetch`; loopback only in tests.
- Complexity and ambiguity: moderate.
- Incorrect-result impact: moderate (not wired to live dispatch); security-relevant (outbound HTTP, tokens).
- Review depth: moderate + security checklist below.
- Independent reviewer: assigned by Hermes.
- Base: 5b8b038 (parallel with A2; `src/runtime-adapter.mjs` does not exist on this base — do not create or import it).
- Head or immutable artifact: fill at review handoff.

## Spec
- `src/runtimes/a2a.mjs` exports `createA2AAdapter({ endpoints, resolveToken, fetchImpl = fetch })`
  returning a contract adapter with id `a2a`. Do NOT register it anywhere; the Orchestrator adds
  the one registration line after A2 merges.
  - `endpoints`: allowlist `{ "<name>": { url, tokenRef? } }`. `lane.a2a` (string) names the endpoint.
    Unknown name → `{ ok:false, error:'a2a_endpoint_not_allowed' }`. URL must be `https:`, or `http:`
    only for `127.0.0.1`/`::1`/`localhost`.
  - `dispatch`: fetch the Agent Card at the URL A1 names; reject if the card's service URL is not the
    allowlisted origin. Send the task with the A1 "send message" method: brief text (read from
    `task.brief`) as a text part; `task.id` and `job.id` in metadata. Return `{ ok:true, ref:<a2a task id>, detail }`.
  - `status`: A1 "get task". Map states: submitted/working → `running`; input-required → `question`
    (detail carries the agent's question text); completed → `done`; failed/rejected → `failed`;
    canceled → `cancelled`; anything else → `unknown`. Return `{ state, at, detail, artifacts, worktree: false }`.
  - `cancel`: A1 "cancel task" → `{ ok, detail }`.
  - Tokens: `resolveToken(tokenRef)` supplies the bearer value; it is never logged, never returned in
    `detail`/`error`, and redacted with `redactSecrets` from `src/strategy.mjs` in any error text.
  - Network errors and non-2xx map to `{ ok:false, error:'a2a_http_<status>'|'a2a_network', detail }`
    (redacted, ≤300 chars). Timeout 30 s per request via `AbortSignal.timeout`.
  - Never calls another agent on behalf of the remote agent; no listener; no push-notification server.

## Scope
- Out of scope - do NOT touch:
  - `src/runtime-adapter.mjs`, `src/runtimes/agent-dispatch.mjs` (A2 owns them), `src/assessment.mjs`,
    fleet.json, any real lane, UI, `data/runtimes.json` (do not create it).
  - Inbound A2A (exposing Hermes as a server).

## Acceptance criteria
- [ ] Tests use an in-process `node:http` fake A2A server on 127.0.0.1 (random port), no network.
- [ ] Cases: send → working → completed with an artifact; input-required surfaces the question; failed; cancel;
      endpoint not in allowlist rejected; non-loopback `http:` rejected; Agent Card origin mismatch rejected;
      token value never appears in any returned field or thrown message.
- [ ] No new dependency in package.json.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/runtimes/a2a.mjs
node --test test/a2a-adapter.test.mjs
npm test
git diff --exit-code package.json
```

## Review evidence
- Security checklist for the reviewer: allowlist enforced before any request; token redaction on every
  error path; no listener opened outside tests; Agent Card origin check.
- Write `tasks/reviews/<name>.verdict.json` (schema: PRD T25 row).

## Recovery
- Budget: project default.

## Constraints
- No new dependencies. Match existing style.
- If A1 shows a required call this brief doesn't list, implement the minimum and note it at the end.
