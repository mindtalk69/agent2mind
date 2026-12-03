# Task: A3 — A2A client runtime adapter (outbound only, not wired to live lanes)

Type: core

## Goal
Implement an A2A runtime adapter against the A2 contract (`src/runtime-adapter.mjs`) so a lane could
later set `runtime: "a2a"`. This is a spike: no real lane uses it. Follow the method names, states
and auth in `docs/research/a2a-2026-12.md` (A1); where this brief and A1 differ on the wire format,
A1 wins and you note it.

Files:
- src/runtimes/a2a.mjs
- src/runtime-adapter.mjs
- test/a2a-adapter.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: core (HTTP client); Node 20+ `fetch`; loopback only in tests.
- Complexity and ambiguity: moderate.
- Incorrect-result impact: moderate (not wired to live dispatch); security-relevant (outbound HTTP, tokens).
- Review depth: moderate + security checklist below.
- Independent reviewer: assigned by Hermes.
- Base: main after A2 (runtime-adapter-contract) and A1 are merged.
- Head or immutable artifact: fill at review handoff.

## Spec
- `src/runtimes/a2a.mjs` exports `createA2AAdapter({ endpoints, resolveToken, fetchImpl = fetch })`
  returning a contract adapter with id `a2a`, and registers a default instance only when
  `data/runtimes.json` exists (absent file → not registered, no error).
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
- `src/runtime-adapter.mjs`: only the import/registration line for the a2a module.

## Scope
- Out of scope - do NOT touch:
  - `src/assessment.mjs`, fleet.json, any real lane, UI, `data/runtimes.json` (do not create it).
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
node --check src/runtimes/a2a.mjs && node --check src/runtime-adapter.mjs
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
