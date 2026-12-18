# A2A gateway contract (GW0)

Plan: `tasks/a2a-gateway-plan.md` rev 2 (operator-approved 2026-12-03). Protocol: A2A 1.0
(`docs/research/a2a-2026-12.md`). This document is the contract GW1-GW6 implement; a change here is an
Orchestrator change, not a worker's.

## 1. Process and switches

| item | value |
|---|---|
| process | `bin/a2a-gateway.mjs`, user unit `agent2mind-a2a` (GW4); never inside the dashboard process |
| switch | starts only when `A2M_A2A_GATEWAY=on`; otherwise exits 0 with one line, no listener |
| bind | `127.0.0.1:7318` by default (`A2M_A2A_HOST`, `A2M_A2A_PORT`); a non-loopback host requires at least one caller token (GW2), else refuse to start |
| binding | JSON-RPC 2.0 over HTTP POST only; `HTTP+JSON` and gRPC are not offered |
| version | `A2A-Version: 1.0` is accepted; any other value → `VersionNotSupportedError` (-32009). A missing header means 0.3 in the spec (§3.6.2), so with `A2M_A2A_REQUIRE_VERSION=on` it is also -32009. While the switch is off (default, 14-day grace from 2026-12-18) a missing header is accepted and the audit entry carries `versionHeader: "missing"` |
| error details | every A2A-specific error (-32001, -32002, -32004, -32005, -32009) carries `error.data` = `[{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", "reason": "<UPPER_SNAKE>", "domain": "a2a-protocol.org" }]` with reasons `TASK_NOT_FOUND`, `TASK_NOT_CANCELABLE`, `UNSUPPORTED_OPERATION`, `CONTENT_TYPE_NOT_SUPPORTED`, `VERSION_NOT_SUPPORTED`; no `metadata` (non-disclosure). Standard JSON-RPC errors (-32600..-32603, -32700) have no `data` |

## 2. Endpoints

| method + path | purpose |
|---|---|
| `GET /.well-known/agent-card.json` | the Agent Card (§3). Sends `ETag` and `Cache-Control: no-cache`; honors `If-None-Match` (304) |
| `POST /rpc` | all JSON-RPC methods (§5) |
| anything else | 404, empty body |

Every request runs `authenticate(req)` (GW2) first. It returns `{ ok:true, caller, projects }` or
`{ ok:false, status }`. The card is public on loopback, and needs a token everywhere else.
Requests with an `Origin` header are refused (403) on every path.

## 3. Agent Card

Built per request from the project registry; nothing is cached across requests except the ETag input.

```json
{
  "name": "agent2mind fleet",
  "description": "Proposes coding tasks to an Orchestrator-approved fleet. Every task needs human-side approval before work starts.",
  "version": "<package.json version>",
  "supportedInterfaces": [
    { "url": "http://127.0.0.1:7318/rpc", "protocolBinding": "JSONRPC", "protocolVersion": "1.0", "tenant": "agent2mind" },
    { "url": "http://127.0.0.1:7318/rpc", "protocolBinding": "JSONRPC", "protocolVersion": "1.0", "tenant": "sim-koreksi" }
  ],
  "capabilities": { "streaming": false, "pushNotifications": false, "extensions": [], "extendedAgentCard": false },
  "defaultInputModes": ["text/plain"],
  "defaultOutputModes": ["text/plain", "application/json"],
  "skills": [
    { "id": "agent2mind/core", "name": "core (agent2mind)", "description": "Core implementation in agent2mind. Proposal only; the Orchestrator approves and Hermes picks the worker.", "tags": ["agent2mind", "core"] }
  ],
  "securitySchemes": { "bearer": { "httpAuthSecurityScheme": { "scheme": "Bearer" } } },
  "securityRequirements": [{ "bearer": [] }]
}
```

Rules:
- **Interfaces:** one per project the *caller* may reach (its allowlist ∩ projects with a regular
  `docs/agents/fleet.json` under `AGENT2MIND_PROJECT_ROOTS`). An unauthenticated loopback card lists
  every such project. Sorted by project name. The `url` is built from the bound host and port, never
  from the request's `Host` header.
- **Skills:** for each listed project, one skill per distinct capability over its lanes
  (`lanes[].capabilities`, plus `generalist: true` → `core`), excluding coordinator agents
  (`policy.coordinators`). Id `<project>/<capability>`. No agent id, model, provider, flags or lane
  note appears anywhere in the card.
- A lane added to `fleet.json` changes the card on the next request (new ETag); no restart.

## 4. Records

Stored under `$AGENT2MIND_STATE/a2a/` (mode 700 dir, 600 files), append-only JSONL with the same
lock as the assessment store (`withLock`).

**Receipt** (`receipts.jsonl`, written before the proposal; never compacted):
`{ "schema":1, "caller":"<id>", "messageId":"<from request>", "taskId":"a2a-<uuid>", "at":"<iso>" }`.
Key (caller, messageId). A repeat returns the existing task, unchanged.

**Proposal** (`proposals.jsonl`, latest record per `taskId` wins):

```json
{
  "schema": 1, "taskId": "a2a-<uuid>", "contextId": "<uuid>", "caller": "<id>", "project": "<tenant>",
  "skill": "<project>/<capability> | null", "request": "<text parts joined, max 20000 chars>",
  "notes": [{ "at": "<iso>", "text": "<clarification, max 4000 chars>" }],
  "state": "proposed | approved | rejected | canceled",
  "brief": "tasks/<id>.md | null", "assessmentId": "asm-... | null",
  "reason": "<reject/cancel reason> | null", "summary": "<Claude-approved completion text> | null",
  "question": "<Claude-approved question text> | null",
  "createdAt": "<iso>", "updatedAt": "<iso>", "channel": "a2a"
}
```

Coordination events (`recordCoordination`): `objective.proposed` when a proposal is created and
`objective.proposal.decided` on approve/reject. Their `data` carries `taskId`, `project` and `caller`.
It never carries the request text: the text stays in `proposals.jsonl` and is shown in the dashboard
inside an "untrusted caller text" frame.

## 5. Methods

All methods: `params.tenant` is required (`InvalidParams` -32602 when missing). A tenant the caller
may not reach, or that is not a project, answers `TaskNotFoundError` (-32001) with message
"task not found". The answer never says which projects exist.

**`SendMessage`**
- `params.message.role` must be `ROLE_USER`; only `text` parts are accepted (other part kinds →
  `ContentTypeNotSupportedError` -32005). Empty text → `InvalidParams`.
- `params.message.messageId` is required; dedupe per §4.
- No `params.message.taskId` → new receipt + proposal; reply `{ "task": <Task> }` with state
  `TASK_STATE_SUBMITTED` and status message "awaiting orchestrator approval". Always returns at once,
  whatever `configuration.returnImmediately` says.
- With `taskId` of the caller's own non-terminal task → append a note, reply with the current Task.
  Terminal task → `UnsupportedOperationError` (-32004). Someone else's / unknown → -32001.
- `params.metadata.skill` (optional) is stored as the hint `skill`; it must be a skill id on that
  project's card or is dropped. It never selects a worker.

**`GetTask`** `{ tenant, id }` → `{ "task": <Task> }` for the caller's own task, else -32001.

**`ListTasks`** `{ tenant, pageSize?, pageToken? }` → the caller's tasks in that tenant, newest
first, `pageSize` default 50, max 100; `pageToken` is an opaque offset.

**`CancelTask`** `{ tenant, id }` (the gateway never calls `decide`):
- proposal still `proposed` → set `canceled`, reply with the CANCELED Task;
- approved, not terminal → record `cancelRequested: <iso>` on the proposal, emit coordination
  `objective.cancel.requested`, reply with the current Task (SUBMITTED or WORKING); the Orchestrator
  decides;
- terminal → `TaskNotCancelableError` (-32002).

Unknown method → `-32601`. Malformed JSON → `-32700`. Body over 256 KiB → 413, no parse.

## 6. Task shape and state map

```json
{ "id": "a2a-<uuid>", "contextId": "<uuid>",
  "status": { "state": "TASK_STATE_WORKING", "timestamp": "<iso>", "message": { "role": "ROLE_AGENT", "parts": [{ "text": "<status text>" }] } },
  "artifacts": [] }
```

| proposal / assessment | A2A state | status text |
|---|---|---|
| proposal `proposed` | SUBMITTED | awaiting orchestrator approval |
| `approved`, assessment queued / assessing / qualified | SUBMITTED | approved; waiting for a worker |
| assessment dispatched / verifying | WORKING | in progress / in review |
| assessment awaiting-orchestrator / needs-clarification **and** `question` set | INPUT_REQUIRED | `question` |
| same, no `question` | WORKING | in progress |
| assessment accepted **and** merged (merge commit recorded on the proposal) | COMPLETED | `summary` |
| assessment failed / blocked and proposal closed by Claude | FAILED | `reason` |
| proposal `rejected` | REJECTED | `reason` |
| proposal `canceled`, or assessment cancelled/superseded with no successor | CANCELED | `reason` or "canceled" |

`TASK_STATE_AUTH_REQUIRED` is never emitted. Raw assessment summaries, worker names, models,
branch and worktree names, paths and log tails are never copied into status text; only the fields
Claude sets (`question`, `summary`, `reason`) are.

**COMPLETED artifacts** (only state with artifacts):
`[{ "artifactId": "result", "name": "result", "parts": [{ "data": { "summary": "...", "verdicts": [{ "verdict": "accept", "findings": [{ "id": "N1", "severity": "note", "summary": "..." }] }], "mergeCommit": "<sha>" } }] }]`.
Finding summaries pass through `redactSecrets` and lose absolute paths (`/home/...` → `<path>`).

## 7. Approval (GW3)

```bash
node src/cli.mjs hermes proposals [--project p] [--json]
node src/cli.mjs hermes approve <taskId> --brief tasks/<id>.md [--note "..."]
node src/cli.mjs hermes reject <taskId> --note "<reason>"
node src/cli.mjs hermes proposal <taskId> --question "<text>" | --summary "<text>" | --close-failed "<reason>"
```

`approve` requires a proposal in state `proposed` and a regular brief file inside the tenant project
(`checkTaskPaths` rule). It parses the brief's `Files:` list and `## How to verify` block, and refuses
a brief without them. It builds the task package from the brief only: `channel: "a2a"`,
`authorization.by: "claude"`, `source: { a2a: taskId, caller }`. Then it submits through
`api.submit`. The request text is never read into the package. An MCP tool
`a2a_proposal_decide` mirrors approve/reject next to `assessment_decide`.

## 8. Client tenant selection (GW6)

`src/runtimes/a2a.mjs` currently uses the first supported interface with a matching origin. It must
use the interface whose `tenant` equals the lane's configured `a2a.tenant` when one is configured.
With no configured tenant it keeps today's behavior. A configured tenant that the card does not list
→ `a2a_endpoint_not_allowed`. GW5 depends on GW6.

## 9. Security notes

- Same-user local processes are not isolated from the gateway's state (`src/mcp-guard.mjs` header);
  the gateway protects against remote callers and against caller text steering the Orchestrator.
- Caller tokens: random, at least 32 bytes, stored as SHA-256 hashes in the 600 provider vault
  directory; compared in constant time; never logged. Audit line per call:
  `{ at, caller, method, tenant, taskId, outcome }`, with no request text and no token.
- Rate limit per caller: 30 requests/minute and 20 open proposals; over limit → HTTP 429 with no
  record written.
