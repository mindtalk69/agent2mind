# Task: GW1 — A2A gateway core (card, JSON-RPC, proposals; no auth, no service)

Type: core

## Goal
Implement the gateway request handler exactly as `docs/a2a-gateway.md` §2-§6 specifies. Read that
contract and `tasks/a2a-gateway-plan.md` (rev 2) in full first. It is a library module plus tests:
no listener, no CLI, no auth implementation (GW2) and no service wiring (GW4).

Files:
- src/a2a-gateway.mjs
- test/a2a-gateway.test.mjs

## Classification and review
- Incorrect-result impact: high (new trust boundary; caller text must never reach a package).
- Review depth: high-impact; two independent reviewers, one of them agy (A2A precision).
- Base: main (8c7b985 or later).

## Interface (fixed; do not change)
```js
export function createGateway({
  projectRoots,          // string[]; default P.PROJECT_ROOTS (src/paths.mjs)
  stateDir,              // string; proposals/receipts live in <stateDir>/a2a/ (mkdir 700, files 600)
  authenticate,          // async (req) => ({ ok:true, caller:string, projects:string[]|'*' }) | ({ ok:false, status:number })
  assessments,           // { get(id) } read-only view; default createAssessmentStore() (src/assessment.mjs)
  record = recordCoordination, // src/coordination.mjs
  baseUrl,               // 'http://127.0.0.1:7318' — used for card interface urls; never the Host header
  version,               // package.json version string
  now = () => new Date(),
  randomId = randomUUID
}) => ({
  handle(req, res),      // node http handler for GET /.well-known/agent-card.json and POST /rpc
  card(auth),            // the card object for an authenticate() result (for tests)
  proposals: { list({ project } = {}), get(taskId), update(taskId, patch) } // GW3 will use update
})
```
- Default `authenticate` when none is passed: allow only loopback remote addresses as caller
  `local` with projects `'*'`; anything else `{ ok:false, status:401 }`.
- Lock: copy the `withLock` pattern from `src/assessment.mjs` (it is not exported; do not edit that file).

## Required behavior (each a test)
1. Card: required fields; one JSONRPC interface per allowed project with `tenant`; skills
   `<project>/<capability>` from lanes (coordinators excluded; `generalist:true` → core); no agent,
   model, provider, flag or note text anywhere in the card JSON; `ETag` + 304 on `If-None-Match`;
   a lane added to a temp project's fleet.json changes the card on the next call.
2. `Origin` header → 403 on every path; unknown path → 404; body > 256 KiB → 413 without parsing.
3. SendMessage new → SUBMITTED task, receipt written before proposal; same (caller, messageId) again
   → same task id, no second proposal; `objective.proposed` coordination event carries no request text.
4. Non-text part → -32005; missing tenant → -32602; not-allowed or unknown tenant → -32001 "task not found".
5. SendMessage with own non-terminal `taskId` → note appended; terminal → -32004; other caller's → -32001.
6. GetTask/ListTasks/CancelTask scoped to the caller (other caller's task → -32001); ListTasks page 50 default, 100 max.
7. CancelTask per contract §5 (proposed → CANCELED; approved → cancelRequested + event; terminal → -32002).
8. State map §6 for every row, using a fake `assessments.get`; status text only from `question`/`summary`/
   `reason`; assessment summary text with a path or agent name never appears in the Task JSON.
9. COMPLETED artifact shape §6; `/home/...` paths in finding summaries become `<path>`; `redactSecrets` applied.
10. `A2A-Version: 0.3` → -32009; unknown method → -32601; bad JSON → -32700.

## How to verify
```bash
node --check src/a2a-gateway.mjs
node --test test/a2a-gateway.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies (node:http, node:crypto, node:fs only). No changes outside Files.
- Never put caller text into any field other than proposal `request` / `notes`.
