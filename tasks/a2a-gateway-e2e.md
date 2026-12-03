# Task: GW5 — end-to-end: our A2A client against our gateway on loopback

Type: tests

## Goal
Prove the whole A2A path works across the real HTTP boundary, per `tasks/a2a-gateway-plan.md` (GW5) and
`docs/a2a-gateway.md`. Client: `createA2AAdapter` in `src/runtimes/a2a.mjs` (pattern: `test/a2a-adapter.test.mjs`).
Server: `createGateway` in `src/a2a-gateway.mjs` behind `http.createServer` on `127.0.0.1:0`, with
`createAuthenticator` from `src/a2a-auth.mjs` (perMinute raised, e.g. 1000). Approval: `approveProposal`,
`rejectProposal`, `setProposalText` from `src/a2a-approval.mjs` with a fake `assessor` whose `submit`
records the package and returns `{ ok:true, job:{ id:'asm-e2e-1', state:'queued' } }`, plus a fake
`assessments` store passed to `createGateway` whose `get(id)` returns the state you set.
Everything in temp dirs: a temp project root holding `docs/agents/fleet.json` (copy the shape from
`test/a2a-gateway.test.mjs`) and a temp `stateDir`. No real state, no network beyond loopback, no service.

Files:
- test/a2a-gateway-e2e.test.mjs

## Classification and review
- Incorrect-result impact: moderate (tests only). One independent reviewer. Base: main.

## Scenarios (one `test()` each)
1. Discovery: GET `/.well-known/agent-card.json` → interface with `tenant` = the temp project; skills
   `<project>/<capability>`; no agent or model name anywhere in the card JSON (assert by string search
   for every `lanes[].agent` and `lanes[].model`).
2. Client send through the adapter with `a2a.tenant` set → `TASK_STATE_SUBMITTED`; the same `messageId`
   again → same task id, one line in `proposals.jsonl`.
3. Approve with a brief file inside the temp project → the fake assessor got one package whose JSON does
   not contain the request text; GetTask is SUBMITTED ("approved; waiting for a worker"); set the fake
   assessment `dispatched` → WORKING.
4. Clarification: fake assessment `awaiting-orchestrator` + `setProposalText({ question })` → INPUT_REQUIRED
   with that text; a reply message with `taskId` is stored as a note, not in any package.
5. Completion: assessment `accepted` + `setProposalText({ summary, mergeCommit: <40 hex> })` → COMPLETED
   with a `result` artifact holding summary and mergeCommit; no `/home/` path in the response.
6. Reject → REJECTED with the reason. Cancel a `proposed` task → CANCELED; cancel a terminal one → -32002.
7. Scoped reads: caller B (second token, same project) gets -32001 for caller A's task and an empty
   ListTasks; a caller whose allowlist excludes the project gets -32001 and a card without it.
8. Live skills: append a lane with a new capability to the temp fleet.json → next card has the new skill
   and a different ETag, same gateway instance (no restart).

## Acceptance criteria
- [ ] All 8 scenarios pass; the file runs alone and in `npm test`.
- [ ] No production file changed. If a scenario exposes a product bug, mark that test `todo` with the
      finding in its name and report it in the commit message; do not fix product code.

## How to verify
```bash
node --test test/a2a-gateway-e2e.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. Only the file under Files.
