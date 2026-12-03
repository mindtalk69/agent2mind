# Task: GW3b — proposal close flag, cancel/approve race, decision lock, stricter briefs

Type: core

## Goal
GW3 merged (8d454b7) with two accepting reviews and these findings. Reports:
- `agent/opencode/review-a9f57aff65e67b8c-opencode`: `tasks/reviews/a2a-proposal-approval-opencode-review-2026-12-03-a9f57aff65e67b8c.md`
- `agent/agy/review-a2a-proposal-approval`: `tasks/reviews/a2a-proposal-approval-second-review-2026-12-03.md`

Files:
- src/a2a-gateway.mjs
- src/a2a-approval.mjs
- src/hermes-cli.mjs
- test/a2a-gateway.test.mjs
- test/a2a-proposals.test.mjs

## Classification and review
- Incorrect-result impact: high (approval boundary). Two independent reviewers.
- Base: main.

## Scope
1. **S1 (both):** add `closed` to `PATCH_FIELDS` in src/a2a-gateway.mjs. The FAILED mapping requires
   `proposal.closed === 'failed'` and a nonempty `reason` (contract §6: "proposal closed by Claude"),
   for any non-terminal assessment state, not only failed/blocked. Test: `hermes proposal <id>
   --close-failed <reason>` → GetTask answers FAILED with that reason; without it a failed assessment
   stays WORKING.
2. **agy N2 (cancel/approve race):** move the decision lock into src/a2a-gateway.mjs as an exported
   `withDecisionLock(stateDir, fn, { onBusy })` (file `a2a/proposal-decision.lock`, `wx`, 0600). The
   approval path uses it (remove the copy in src/a2a-approval.mjs). The gateway's CancelTask on a
   `proposed` proposal also takes it; when it is held (an approval in progress), CancelTask takes the
   `cancelRequested` path instead of setting `canceled`. Test: hold the lock, CancelTask →
   `cancelRequested` set, state still `proposed`; approve then succeeds and the cancel request stays visible.
3. **opencode N1 (stale lock):** the decision lock is treated as abandoned only after 10 minutes
   (not 30 s); approval refreshes the lock's mtime before `assessor.submit`. Test with an injected clock or
   a lock file with old mtime.
4. **opencode N3:** `parseBrief` also refuses a brief with no `# Task:` title or no `- [ ]` item under
   `## Acceptance criteria`; nothing changes on refusal (test).
5. **opencode N2:** `hermes approve` usage text says a relative `--brief` path is resolved against the
   proposal's project root.
6. **codebuddy GW1b N1:** in the gateway, append the proposal record before emitting the coordination
   event; fix the adjacent comment to match.
7. **agy N1 tests:** MCP approve with `by: 'claude'`; CLI reject / `--question` / `--close-failed`; brief
   inside a different registered project → refused; `skill: null` → capability `core`.

## Acceptance criteria
- [ ] Each scope item has a test that fails without the change.
- [ ] Existing a2a tests pass; `npm test` green.

## How to verify
```bash
node --check src/a2a-gateway.mjs && node --check src/a2a-approval.mjs && node --check src/hermes-cli.mjs
node --test test/a2a-gateway.test.mjs test/a2a-proposals.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1; prefer the GW3 implementer (codex); Hermes picks.

## Constraints
- No new dependencies. No changes outside Files. Do not change the createGateway signature.
