# Plan: A2A gateway — every fleet project reachable over A2A v1.0

Status: rev 2, authorized by the operator 2026-12-03; COMPLETE 2026-12-03 (GW0-GW6 + GW1b, GW3b, GW4b merged; service unit not installed). Contract: docs/a2a-gateway.md (GW0). Owner: Claude (Orchestrator).
Rev 1 → rev 2: operator chose one card per project (review B1-B4, S1-S7; see "Changes from rev 1").

## Decisions (operator, 2026-12-03)
- **One gateway, one Agent Card, one A2A interface per project.** The root card at
  `/.well-known/agent-card.json` (spec location) lists one `supportedInterfaces` entry per project, with
  `tenant` = project name. Each project's capabilities (`core`, `ui`, `tests`, `review`, ...) are card
  `skills`, generated from that project's `docs/agents/fleet.json` at request time. A lane added in the
  dashboard adds its capability as a skill at once; no per-agent code or wrapper.
- **The caller never picks the worker** (AGENTS.md rule 13). A skill or agent name in a request is a
  hint recorded on the proposal; Hermes and JEV choose the worker as for local work.
- **Orchestrator approves each inbound task.** An inbound task becomes a *proposal*. Nothing runs until
  Claude writes a brief and authorizes it through Hermes. Rejection is `TASK_STATE_REJECTED`.
- **Gateway for all, native optional.** codebuddy and qwen (native A2A today) and goose (#13388, when it
  lands) stay reachable outbound through the A3 client; inbound always goes through the gateway.

## Invariants (must hold in every task)
1. Single coordinator: the gateway never dispatches. It records proposals and reports state.
2. Every inbound task passes Claude's brief → Hermes → JEV → worktree → review gate, as local work does.
3. Default off (`A2M_A2A_GATEWAY` unset) and loopback-only; any non-loopback caller needs a token (GW2).
4. No secret in any card, task, artifact, log or coordination record.
5. Caller text is untrusted data. It is stored as the proposal's request text, shown framed as untrusted,
   and never becomes a brief field, `Files:` entry, verify command, base ref or instruction. Packages
   are built only from the brief Claude writes.
6. A caller reaches only the projects on its allowlist and sees only its own tasks.
7. Channel `a2a` is untrusted (`src/mcp-guard.mjs` `isUntrusted`), so dispatch-time path re-checks apply.

## Wire behavior (fixed for GW0/GW1)
- **Tenant = project.** A request's `tenant` must name a project under `AGENT2MIND_PROJECT_ROOTS` with a
  regular `docs/agents/fleet.json` (the `checkTaskPaths` rule) and on the caller's allowlist. Unknown
  or not-allowed tenant → `TaskNotFound`-style error, no detail about which projects exist.
- **`SendMessage` returns at once** with a Task in `TASK_STATE_SUBMITTED` ("awaiting orchestrator
  approval"), whatever `returnImmediately` says; approval can take hours.
- **Idempotent intake.** Proposals are deduplicated on (caller, `messageId`); a retry returns the same
  Task. Receipt before proposal, as CI1 does for `objective.submitted`.
- **Replies to `INPUT_REQUIRED`.** A `SendMessage` with an existing `taskId` attaches the text to that
  proposal/task as an untrusted clarification note for Claude. It never reaches a worker directly.
  On a terminal task it is refused (`UnsupportedOperation`).
- **Scoped reads.** `GetTask`/`ListTasks`/`CancelTask` see only the caller's own tasks; anything else
  answers `TaskNotFound` (-32001), never "forbidden".
- **Redacted artifacts.** `COMPLETED` carries a summary text Claude approves, the review verdict
  (accept/reject + finding ids and summaries) and the merge commit id. No absolute paths, worktree
  names, worker log tails, model/provider names or environment detail.
- **Never emitted:** `TASK_STATE_AUTH_REQUIRED`, streaming, push notifications (card flags false).

## State map
```
proposal (awaiting Claude)                → SUBMITTED
brief written, queued/assessing           → SUBMITTED
dispatched / verifying (review)           → WORKING
awaiting-orchestrator, needs-clarification→ INPUT_REQUIRED (question text Claude approves)
accepted + merged                         → COMPLETED (redacted artifacts)
failed / blocked (final)                  → FAILED (one-line reason, redacted)
rejected by Claude                        → REJECTED (reason)
cancelled / superseded without successor  → CANCELED
CancelTask: proposal or not yet dispatched → CANCELED; running → cancel request to Claude
```

## Flow
```
caller ─SendMessage(tenant=project)─► gateway ─► receipt + proposal (channel a2a, untrusted text)
   ◄── Task{SUBMITTED}
Claude: approve ─► writes tasks/<id>.md ─► hermes approve <proposal> --brief tasks/<id>.md
                   ─► package from the brief (authorization.by=claude) ─► Hermes ─► JEV ─► worker
        reject  ─► Task REJECTED (reason)
```

## Tasks
| id | task | type | owner | files | depends |
|---|---|---|---|---|---|
| GW0 | Contract doc: endpoints, root card, tenant rule, skills from fleet.json, proposal + receipt schema, state map, redaction rule, error codes | docs | Claude (preparation) | docs/a2a-gateway.md | — |
| GW1 | Gateway core: JSON-RPC `SendMessage`/`GetTask`/`ListTasks`/`CancelTask`, root card per request (ETag), tenant check, receipts + proposals, clarification notes, state map, redacted artifacts. Auth is an injected `authenticate(req) → {caller, projects}`; the default denies non-loopback | core | delegate (Hermes) | src/a2a-gateway.mjs, test/a2a-gateway.test.mjs | GW0 |
| GW2 | Caller auth: per-caller bearer tokens in the 600 vault (hash at rest), per-caller project allowlist, loopback default, refuse browser `Origin`, rate limit per caller, one audit line per call without secrets. States plainly that same-user local processes are not isolated (`src/mcp-guard.mjs`) | core, security | **Claude, §5 exception** (auth is not delegated) + security review by a different model family (agy or dsh) | src/a2a-auth.mjs, test/a2a-auth.test.mjs | GW0 |
| GW3 | Approval: `hermes proposals`, `hermes approve <id> --brief <path>` (brief must exist in the tenant project; package built from it), `hermes reject <id> --note`; MCP tools alongside `assessment_decide` | core | delegate | src/hermes-cli.mjs, mcp/capabilities.mjs, src/coordination.mjs, test/a2a-proposals.test.mjs | GW1 |
| GW4 | Service: separate user unit `agent2mind-a2a` (own process, 127.0.0.1:7318) behind `A2M_A2A_GATEWAY=on`, so a gateway restart never kills workers in the dashboard's cgroup; README/GUIDE/HANDOFF | core, docs | delegate | bin/a2a-gateway.mjs, README.md, docs/GUIDE.md, docs/HANDOFF.md | GW1, GW2, GW3 |
| GW6 | A3 client picks the card interface whose `tenant` matches the lane's `a2a.tenant` (today it takes the first match); unconfigured tenant keeps current behavior | core | delegate | src/runtimes/a2a.mjs, test/a2a-adapter.test.mjs | GW0 |
| GW5 | End-to-end: the A3 client (`src/runtimes/a2a.mjs`) against our gateway on loopback: discovery, tenant, send, retry dedupe, approve-with-brief, clarification reply, complete, reject, cancel, scoped reads; a lane added to a temp project's fleet.json appears as a skill without restart | tests | delegate (tests lane) | test/a2a-gateway-e2e.test.mjs | GW4, GW6 |

Reviews: every task gets an independent reviewer through Hermes; GW1/GW2/GW5 also get agy (A2A
precision). Excluded reviewers per current operator rules (kimi, grok).

## Out of scope (separate decisions)
- Pre-authorized policies for named callers (operator chose per-task approval).
- Public exposure beyond loopback / reverse proxy; signed Agent Cards.
- Streaming and push notifications.
- Enabling Hermes's own A2A plugin on the coordinator (never).

## Verification at the end
- `npm test` green; GW5 passes; no listener without `A2M_A2A_GATEWAY=on`.
- Adding a lane in the dashboard → its capability appears in the project's card skills without restart.
- A caller not allowed on a project gets `TaskNotFound` for it; a retried `messageId` creates no second proposal.

## Changes from rev 1
- B1: per-lane cards → one card, capabilities as skills; caller's lane is a hint only.
- B2: card at the spec's root location; per-project interfaces with `tenant`.
- B3: tenant = project, checked against project roots and the caller's allowlist.
- B4: approval requires a brief Claude writes; packages never built from caller text.
- S1-S6: immediate return, messageId dedupe, clarification replies, redacted artifacts, `a2a` channel,
  scoped reads. S7: gateway runs as its own unit. GW1 no longer depends on R1 (merged 07faca6).
