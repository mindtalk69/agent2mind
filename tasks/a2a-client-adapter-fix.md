# Task: A3 fix — A2A client adapter after codebuddy reject + agy should-fix

Type: core

## Goal
Fix the review findings on `src/runtimes/a2a.mjs`. codebuddy rejected it with one blocking bug (the
HTTP+JSON binding can never dispatch). agy accepted with should-fix items. Read both reports in full:
- `tasks/reviews/a2a-client-adapter-codebuddy-review-2026-12-03-48f0854856231969.md`
- `tasks/reviews/a2a-client-adapter-agy-review-2026-12-03-48f0854856231969.md`
Corrected A2A evidence (agy accepted) is on branch `agent/muse/a2a-spec-evidence-fix`:
`git show agent/muse/a2a-spec-evidence-fix:docs/research/a2a-2026-12.md`. Use it for wire names.

Files:
- src/runtimes/a2a.mjs
- test/a2a-adapter.test.mjs

## Classification and review
- Incorrect-result impact: moderate (not wired to live lanes); security-relevant.
- Review depth: re-review by codebuddy (gate) and agy (A2A precision).
- Base: agent/copilot/a2a-client-adapter (your previous commit).

## Scope (finding → required change)
- codebuddy B1 (blocking): build HTTP+JSON URLs as absolute URLs from the interface URL
  (e.g. `new URL('message:send', base)` is wrong; resolve against a base ending in `/` or join paths
  explicitly). Test: a card declaring HTTP+JSON dispatches, gets status and cancels successfully.
- codebuddy S1 + agy S2: pick the first `supportedInterfaces` entry whose binding is supported
  (JSONRPC or HTTP+JSON) and whose URL passes `safeUrl` with the allowlisted origin. Test: GRPC first,
  JSONRPC second → JSONRPC used.
- agy S1: send `Content-Type: application/json` and include `application/json` in `Accept`, per the
  A2A v1.0 binding section in the evidence file.
- codebuddy N2: when the chosen interface has `tenant`, send it on every request as the v1.0 spec
  requires (see evidence file). Test it.
- agy S3 + codebuddy N3: tests for the HTTP+JSON branch, a JSON-RPC error envelope → `a2a_protocol`,
  token-resolution failure, and an `https:` endpoint accepted by `safeUrl`.
- agy N2: guard non-string/empty `lane.a2a` → `a2a_endpoint_not_allowed`; map AUTH_REQUIRED to
  `question` only if the evidence file defines it as needing input, else `unknown` (note which).
- Out of scope: `src/runtime-adapter.mjs` (the Orchestrator registers the adapter at merge), any other file.

## Acceptance criteria
- [ ] B1 fixed with a test that fails on the old code.
- [ ] Every finding above addressed or explicitly declined with a reason at the end of your commit message.
- [ ] Token never appears in any returned field or thrown message (existing test still passes).
- [ ] No new dependency; `npm test` green.

## How to verify
```bash
node --check src/runtimes/a2a.mjs
node --test test/a2a-adapter.test.mjs
npm test
git diff --exit-code package.json
```

## Recovery
- Budget: maxAttempts 1. Same worker (copilot) — review fixes go back to the implementer.

## Constraints
- No new dependencies. Match existing style.
