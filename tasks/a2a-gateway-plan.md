# Plan: A2A gateway — every fleet agent reachable over A2A v1.0

Status: draft rev 1 (2026-12-03), awaiting operator review. Owner: Claude (Orchestrator).

## Decisions (operator, 2026-12-03)
- **All agents support A2A, including any agent added later.** One gateway in agent2mind serves an
  Agent Card per assigned lane, generated from `docs/agents/fleet.json` at request time. A new lane is
  A2A-reachable the moment it is assigned; no per-agent code or wrapper.
- **Orchestrator approves each inbound task.** A task arriving over A2A becomes a *proposal*; nothing
  runs until Claude authorizes it through Hermes, exactly like a local task. Rejection is an A2A
  `TASK_STATE_REJECTED`.
- **Gateway for all, native optional.** codebuddy and qwen (native A2A today) and goose (#13388, when
  it lands) also get gateway cards; their native endpoints stay reachable through the A3 client and are
  preferred only where a pilot (R3) shows a benefit.

## Invariants (must hold in every task)
1. Single coordinator: the gateway never dispatches. It only records proposals and reports state.
2. Every inbound task passes Hermes → JEV → worktree → review gate, the same as local work.
3. Default off (`A2M_A2A_GATEWAY` unset) and loopback-only; widening needs a token (GW2).
4. No secret in any card, task, artifact, log or coordination record.
5. The caller's text is untrusted data: it becomes the proposal's objective/brief text, never instructions
   to Hermes or the Orchestrator, and is shown framed as untrusted.

## Flow
```
caller ──SendMessage──► gateway /agents/<lane-id>  ──► proposal (coordination: objective.proposed)
   ◄── Task{ state: SUBMITTED, "awaiting orchestrator approval" }
Claude: approve ─► task package (objective.submitted, authorization.by=claude) ─► Hermes ─► JEV ─► worker
        reject  ─► Task REJECTED (reason)
GetTask: proposal → SUBMITTED; queued/assessing → SUBMITTED; dispatched → WORKING;
         awaiting-orchestrator/needs-clarification → INPUT_REQUIRED (question text);
         verifying (review) → WORKING; accepted → COMPLETED (artifacts: summary, branch, verdict refs);
         failed/blocked → FAILED; cancelled/superseded → CANCELED
CancelTask: proposal or not-yet-dispatched → CANCELED; running → forwarded to the Orchestrator as a cancel request
```

## Tasks
| id | task | type | owner | files | depends |
|---|---|---|---|---|---|
| GW0 | Gateway contract doc (this plan → `docs/a2a-gateway.md`: endpoints, card fields, state map, proposal record schema) | docs | Claude (preparation) | docs/a2a-gateway.md | — |
| GW1 | Gateway server core: loopback HTTP, JSON-RPC (`SendMessage`, `GetTask`, `CancelTask`, `ListTasks`), per-lane Agent Card from fleet.json at request time, proposal records, state mapping. Auth is an injected `authenticate(req)`; default denies non-loopback | core | delegate (Hermes) | src/a2a-gateway.mjs, test/a2a-gateway.test.mjs | GW0, R1 |
| GW2 | Caller auth: per-caller bearer tokens in the 600 vault, caller allowlist, loopback default, refuse browser-origin requests, rate limit; audit line per call without secrets | core, security | **Claude, §5 exception** (auth/security is not delegated) + independent security review | src/a2a-auth.mjs, test/a2a-auth.test.mjs | GW0 |
| GW3 | Proposal approval: `hermes proposals` list + `hermes approve/reject <id> --note` (CLI + MCP `assessment_decide`-style tool) converting a proposal into an authorized task package | core | delegate | src/hermes-cli.mjs, mcp/capabilities.mjs, src/coordination.mjs, test/a2a-proposals.test.mjs | GW1 |
| GW4 | Service wiring behind `A2M_A2A_GATEWAY=on` (own port, default 127.0.0.1:7318), README/GUIDE/HANDOFF | core, docs | delegate | src/server.mjs, README.md, docs/GUIDE.md, docs/HANDOFF.md | GW1, GW2, GW3 |
| GW5 | End-to-end: the A3 client (`src/runtimes/a2a.mjs`) talks to our own gateway on loopback — card discovery, send, approve, complete, reject, cancel; a newly added fake lane is reachable without code change | tests | delegate (tests lane) | test/a2a-gateway-e2e.test.mjs | GW4 |

Reviews: every task gets an independent reviewer through Hermes; GW1/GW2/GW5 also get agy (A2A precision).
GW2 gets a security reviewer from a different model family.

## Out of scope (separate decisions)
- Pre-authorized policies for named callers (operator chose per-task approval).
- Public exposure beyond loopback / reverse proxy.
- Enabling Hermes's own A2A plugin on the coordinator (never; see memory note).

## Verification at the end
- `npm test` green; GW5 passes; gateway off by default (no listener without the env flag).
- Adding a lane in the dashboard → its card appears at `/agents/<id>/.well-known/agent-card.json` without restart.
