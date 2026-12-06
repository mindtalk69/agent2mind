# Q7 research: A2A delivery versus `agent-dispatch`

Plan `quality-ladder` rev 1, task Q7 (`tasks/quality-ladder.plan.md:22-23,49`).
Question from the operator: "do not forget if A2A works instead of dispatch".
Date: 2026-12-06. Type: research; no code, config, plugin or service changes.

Spec baseline: **A2A v1.0** (v1.0.1 patch 2026-05-28; v1.0.0 2026-03-12).
v1.0.1 is still the latest released version; a v1.1.0-rc was tagged 2026-10-29
but is not released
(sources: <https://a2a-protocol.org/latest/specification/>,
<https://github.com/a2aproject/A2A/releases>,
<https://atlas.merces.ai/orbit/a2a/>; in-repo evidence
`docs/research/a2a-2026-12.md:16-24` fetched 2026-12-03; release-status
cross-check fetched 2026-12-06).
The in-repo comment `src/runtimes/a2a.mjs:1` pins
`https://a2a-protocol.org/v1.0.0/specification/`.
Every protocol claim below cites its URL and fetch date; every repo claim cites
`file:line` or a commit. One repo detail from the brief could not be verified
(see §1.3) and is marked as such.

## 1. What exists here

### 1.1 `src/a2a-gateway.mjs` (565 lines) and `src/a2a-approval.mjs` (205 lines)

The gateway is an **inbound proposal intake**, not a dispatcher. The plan states
the invariant outright: "Single coordinator: the gateway never dispatches. It
records proposals and reports state" (`tasks/a2a-gateway-plan.md:19-20`).

`src/a2a-gateway.mjs`:

- `createGateway()` (`src/a2a-gateway.mjs:344`) builds three things: an Agent
  Card handler, a JSON-RPC dispatcher, and a proposal store.
- Transport is JSON-RPC 2.0 over HTTP POST on one path only: card at
  `/.well-known/agent-card.json`, RPC at `/rpc`
  (`src/a2a-gateway.mjs:10-11,496-523`). HTTP+JSON and gRPC bindings are not
  offered (`docs/a2a-gateway.md:11-15`). Methods are `SendMessage`, `GetTask`,
  `ListTasks`, `CancelTask` (`src/a2a-gateway.mjs:14`).
- `card()` (`src/a2a-gateway.mjs:363`) builds the Agent Card per request from
  the project registry: one `supportedInterfaces` entry per project the caller
  may reach (`tenant` = project name), one skill per distinct lane capability
  (`<project>/<capability>`), coordinators excluded
  (`src/a2a-gateway.mjs:70-84`). No agent id, model, provider, flag or lane
  note appears anywhere in the card (`docs/a2a-gateway.md:53-61`).
- `send()` (`src/a2a-gateway.mjs:414`) creates a proposal (`state: proposed`)
  from a `ROLE_USER` text message, deduped on (caller, `messageId`), and
  returns a Task in `TASK_STATE_SUBMITTED` at once, whatever
  `configuration.returnImmediately` says (`docs/a2a-gateway.md:103-105`).
  A `SendMessage` naming an existing non-terminal task appends a clarification
  note; a terminal task is refused with `UnsupportedOperationError` (-32004)
  (`src/a2a-gateway.mjs:424-430`).
- `statusFor()`/`taskView()` (`src/a2a-gateway.mjs:232,278`) map
  proposal + assessment state onto A2A task states. `TASK_STATE_AUTH_REQUIRED`
  is never emitted; only Orchestrator-written `question`/`summary`/`reason`
  text reaches the caller, passed through `redactSecrets` plus absolute-path
  redaction (`src/a2a-gateway.mjs:252-257`). `COMPLETED` is the only state with
  artifacts: summary, review verdicts, merge commit
  (`src/a2a-gateway.mjs:259-276`).
- `cancel()` (`src/a2a-gateway.mjs:453`): a still-`proposed` proposal becomes
  `canceled`; an approved, non-terminal one records `cancelRequested` and
  emits `objective.cancel.requested` for the Orchestrator to decide; a
  terminal task answers `TaskNotCancelableError` (-32002)
  (`src/a2a-gateway.mjs:453-470`).
- `withDecisionLock()` (`src/a2a-gateway.mjs:109`) serializes approve/reject
  so two deciders cannot both act on one proposal.
- Records live under `$AGENT2MIND_STATE/a2a/` (mode 700 dir, 600 files):
  `receipts.jsonl` (caller, messageId → taskId, never compacted) and
  `proposals.jsonl` (latest record per taskId wins)
  (`docs/a2a-gateway.md:64-86`; `src/a2a-gateway.mjs:170-217`).
- Auth default is loopback-only (`src/a2a-gateway.mjs:38-42`); every request
  runs `authenticate(req)` first, `Origin`-bearing requests are refused 403,
  and the card is public on loopback but needs a token elsewhere
  (`src/a2a-gateway.mjs:496-522`; `docs/a2a-gateway.md:21-27`). Bearer tokens
  are random ≥32 bytes, stored as SHA-256 hashes in the 600 vault, compared
  in constant time, never logged; per-caller rate limit 30 req/min and 20 open
  proposals (`docs/a2a-gateway.md:176-184`).

Who calls it:

- `bin/a2a-gateway.mjs:39-40` constructs the gateway; `serve` starts the
  separate `agent2mind-a2a` user unit (default `127.0.0.1:7318`, only when
  `A2M_A2A_GATEWAY=on`), chosen so a gateway restart never kills workers in
  the dashboard's cgroup (`src/install-service.mjs:90`;
  `docs/a2a-gateway.md:7-9`; `docs/HANDOFF.md:3`).
- `src/hermes-cli.mjs:62` reuses `createGateway()` for the read side
  (`hermes proposals`); `src/hermes-cli.mjs:6,83-85` wire `hermes approve /
  reject / proposal` to `approveProposal`/`rejectProposal`/`setProposalText`
  from `src/a2a-approval.mjs`. Full CLI surface:
  `docs/a2a-gateway.md:154-167`.

`src/a2a-approval.mjs`:

- `parseBrief()` (`src/a2a-approval.mjs:17`) enforces the brief contract on the
  Orchestrator-written file: a `Files:` bullet list, a fenced block under
  `## How to verify`, a `# Task:` title, and `- [ ]` items under
  `## Acceptance criteria` (`src/a2a-approval.mjs:74-77`).
- `approveProposal()` (`src/a2a-approval.mjs:131`) requires state `proposed`,
  a regular brief file inside the tenant project, builds the task package from
  the brief **only** (`channel: "a2a"`, `authorization.by` = the decider,
  `source: { a2a: taskId, caller }`), and submits it through the assessor
  (`src/a2a-approval.mjs:157-168`). Caller request text never enters the
  package (`tasks/a2a-gateway-plan.md:14-17` and invariant 5).
- `withPendingProposal()` (`src/a2a-approval.mjs:104`) rejects any `by` starting
  with `hermes`: only the Orchestrator (default: the project's owner agent,
  `src/a2a-approval.mjs:96-102`) can decide proposals.
- `rejectProposal()` (`src/a2a-approval.mjs:174`) needs a note;
  `setProposalText()` (`src/a2a-approval.mjs:184`) records the
  Orchestrator-approved `question`/`summary` (+ 40-hex merge commit) or a
  `close-failed` reason.

### 1.2 The proposal flow (MCP `a2a_proposal_decide`)

The tool is declared in `mcp/capabilities.mjs:239` ("Record an Orchestrator
decision on an A2A proposal. Approve with an Orchestrator-written brief inside
the proposal project, or reject with a note") and handled in
`mcp/capabilities.mjs:374-382`: `approve` calls `approveProposal()`, `reject`
calls `rejectProposal()`, both requiring `by` = claude or human. End to end
(`tasks/a2a-gateway-plan.md:71-79`):

```text
caller ─SendMessage(tenant=project)─► gateway ─► receipt + proposal (channel a2a, untrusted text)
   ◄── Task{SUBMITTED}
Orchestrator: approve ─► writes tasks/<id>.md ─► hermes approve / a2a_proposal_decide
                   ─► package from the brief ─► Hermes ─► JEV ─► worker
              reject ─► Task REJECTED (reason)
```

Every inbound task passes Claude's brief → Hermes → JEV → worktree → review
gate exactly like local work (`tasks/a2a-gateway-plan.md:21`). The request
skill is a hint recorded on the proposal; Hermes and JEV choose the worker
(`tasks/a2a-gateway-plan.md:13`).

### 1.3 The Hermes A2A plugin (operator's note)

The brief asserts "Hermes v0.23.1 has an A2A server and client, disabled, and
inbound must never be enabled on the coordinator Hermes". **The version string
`v0.23.1` was not verifiable from this repo**: a search for `0.23`,
`inbound`, and A2A mentions across `docs/`, `tasks/a2a-gateway-plan.md`,
`src/` and `docs/HERMES.md` / `docs/hermes-supervisor-instructions.txt`
found no Hermes version number and no Hermes-owned A2A plugin reference.
What the repo does record, twice, is the policy half of the claim:

- "Enabling Hermes's own A2A plugin on the coordinator (never)"
  (`tasks/a2a-gateway-plan.md:88`, out-of-scope list).
- "Live wiring and inbound A2A (Hermes as server) need an operator decision
  after the spike" (`docs/prd/2026-11-27-autonomous-loop.md:96`, row T-A2A:
  the spike is outbound-client-only, not wired to live lanes).

So: treat "Hermes ships an A2A server+client, disabled" as operator-supplied
context, and "never enable inbound on the coordinator" as recorded operator
policy. This repo's own inbound path is the standalone gateway unit, which
never dispatches (§1.1), so the two are consistent: inbound proposal intake
lives outside both the dashboard process and Hermes.

### 1.4 Why adk-pilot was retired (2026-12-05, after 9 gates)

adk-pilot was the fleet's only live A2A lane: added 2026-12-05 as an advisory
`review` lane (`runtime: "a2a"`, Google ADK, loopback `127.0.0.1:8702`,
bearer token from vault id `adk-pilot`, systemd unit `adk-pilot-reviewer`;
commit `3a6b181`). Its verdict was recorded on every gate but never blocked,
delayed, held or replaced it (`docs/agents/fleet.json:313-336`).

Evaluation (`tasks/reviews/adk-pilot-evaluation-2026-12.md`): the operator set
a 10-gate window (keep/promote needs ≥2 unique real findings; retire if mostly
agrees or unavailable >3 of 10). After 9 gates the tally was answered 9/9 in
~25 s each, **0 unique findings, 3 real issues missed** (RR2 S1: audit tests
reading the real 50 MB journal; T21 S1+S2: CLAUDE.md intro and README model
naming), 1 finding shared with opencode. Gate 10 could not reach the keep
threshold, so the window closed early at 9.

Retirement (operator, 2026-12-05): service stopped and disabled, lane
`enabled: false`, "gates now pick no advisory reviewer"; the A2A runtime
adapter, gateway code, roster entry and lane entry were kept "for a future
external A2A agent" (`tasks/reviews/adk-pilot-evaluation-2026-12.md`,
Decision/Closed sections; commits `14b739f` and `f89de...`/`f89cd80`
"operator decision - retire after gate 10"; routing-log row
`tasks/ROUTING-LOG.md:355`: "retired ... 9 gates, 0 unique findings, 3 real
issues missed"). Revival recipe is recorded in the same file
(`systemctl --user enable --now adk-pilot-reviewer.service` + lane
`enabled: true`).

Lesson for this report: the A2A *plumbing* worked (9/9 answers, correct
verdict schema, ~25 s); what failed was review *quality* on this codebase,
not the protocol. Nothing in the retirement argues for or against A2A as a
dispatch transport — adk-pilot was only ever a reviewer, never a dispatched
implementer.

## 2. Mapping: everything dispatch gives us, over A2A?

Today's dispatch path is `src/runtime-adapter.mjs` (adapter registry; the
default lane runtime is `agent-dispatch`, `src/runtime-adapter.mjs:20`) →
`src/runtimes/agent-dispatch.mjs:25` (`bin/agent-project --project --agent
--brief --branch <agent/agent/slug> --bg`, plus `--base`/`--timeout`). An A2A
outbound adapter already exists beside it (`id: 'a2a'`,
`src/runtimes/a2a.mjs:578`; registered when `data/runtimes.json` is valid,
`src/runtime-adapter.mjs:30-35`). The mapping below is per capability.

| # | Dispatch gives us | Over A2A | Verdict |
|---|---|---|---|
| 1 | Task delivery (the brief) | `SendMessage` text part carries `# Task <id>: <objective>` + full brief text (`src/runtimes/a2a.mjs:469-497`), sent with `returnImmediately: true` (`src/runtimes/a2a.mjs:495`); review tasks additionally embed the full diff + changed files with a strict artifact reply contract (`src/runtimes/a2a.mjs:215-293`). Brief size capped at 256 KiB (`src/runtimes/a2a.mjs:51,201-213`). Protocol side: `SendMessage`/`Message.parts[]` text, `Message.metadata` carries our `taskId`/`jobId` (spec §3.2.2, §4.1.4, §9.4.1; <https://a2a-protocol.org/latest/specification/> fetched 2026-12-03 per `docs/research/a2a-2026-12.md:71-86,201-233`). But `Files:` allowlist, base ref and verify command are **our** brief conventions, unenforceable on a remote agent except by trust. | Feasible, weaker enforcement |
| 2 | Worktree + base isolation | Not in the protocol. `agent-dispatch` creates a git worktree per task and a branch (`dispatchBranch`, `src/runtimes/agent-dispatch.mjs:12`; `--branch`/`--base` argv `src/runtimes/agent-dispatch.mjs:25-35`). The A2A adapter's status reports `worktree: false` (`src/runtimes/a2a.mjs:560`): the remote agent works in storage we never see. Isolation would have to be contractual (remote side promises a clean checkout at `base`) or structural (point the endpoint at a throwaway checkout). Recovery suffixes/run disambiguation in branch names (`src/runtimes/agent-dispatch.mjs:12-22`) have no A2A counterpart. | Cannot; must be rebuilt around it |
| 3 | Long-running task + status | `SendMessage` blocks by default unless `returnImmediately: true`, in which case the client polls `GetTask` (spec §3.2.2; <https://a2a-protocol.org/latest/specification/> fetched 2026-12-03 per `docs/research/a2a-2026-12.md:134-145`). Our adapter already does exactly this: fire-and-return send, then `status()` maps `submitted/working → running`, `input/auth-required → question`, `completed → done`, `failed/rejected → failed`, `canceled → cancelled` (`src/runtimes/a2a.mjs:523-565`). Streaming/SSE and push notifications exist in the spec but our gateway card advertises both as `false` (`src/a2a-gateway.mjs:371`), so polling is the only mechanism. | Feasible (polling) |
| 4 | `worker_done` + result artifact | No `worker_done` on the wire. Completion states today are branch-derived: `running/done/failed/setup-failed/timeout` read from the worktree (`src/completion.mjs:10-16,49`). Over A2A, "done" = `TASK_STATE_COMPLETED` + artifacts (`artifactId/name/parts`, spec §4.1.7; <https://a2a-protocol.org/latest/specification/> fetched 2026-12-03 per `docs/research/a2a-2026-12.md:224-229`); our adapter extracts review artifacts by exact artifact `name` (`src/runtimes/a2a.mjs:295-313`). A remote agent cannot produce our branch/commits: the merge commit only enters the record when the Orchestrator approves a summary with it (`src/a2a-approval.mjs:184-202` pattern; gateway artifact shape `src/a2a-gateway.mjs:259-276`). So A2A delivery implies a second step: Hermes applies the remote diff to a local worktree and gates it. Terminal states are final; follow-ups need a NEW task, same `contextId` for continuity (spec §4.1.3; same source). | Feasible with changed shape (artifacts, not branches) |
| 5 | Cancel | `CancelTask` exists (spec §10.4.5; <https://a2a-protocol.org/latest/specification/> fetched 2026-12-03 per `docs/research/a2a-2026-12.md:71-86`); the adapter implements `cancel()` (`src/runtimes/a2a.mjs:566-577`). Irony: our own `agent-dispatch` adapter does **not** support cancel (`not_supported`, `src/runtimes/agent-dispatch.mjs:60-63`) — A2A would be strictly better here. Inbound side mirrors it: proposed → `CANCELED`, running → `cancelRequested` + Orchestrator decision (`src/a2a-gateway.mjs:453-470`). | Feasible, better than today |
| 6 | Timeout + budget | No protocol fields. Today: per-CLI-call 120 s spawn timeout and per-task `--timeout` (`src/runtimes/agent-dispatch.mjs:33,37`); A2A HTTP calls time out at 30 s (`src/runtimes/a2a.mjs:43,342`); recovery budget `maxAttempts` 0–2 in the authorization (`src/assessment.mjs:229-234`) with exhaustion reported (`src/assessment.mjs:1937`). Over A2A both stay client-side: poll-loop deadline per task + the existing recovery budget. Nothing to negotiate on the wire. | Feasible, client-side only |
| 7 | Failure classification | Assessment classifies `network` vs `task` from status/artifact errors (`src/assessment.mjs:1795-1796`), plus `credits`, `rate_limit` (`src/assessment.mjs:1801,1865,1939`), `jev-objects` (`src/assessment.mjs:1574`), `dispatch` (`src/assessment.mjs:1735`). The A2A adapter already emits a usable error taxonomy: `a2a_network`, `a2a_protocol`, `a2a_http_<status>`, `a2a_endpoint_not_allowed`, `a2a_brief_*`, `a2a_diff_*` (`src/runtimes/a2a.mjs:168-170,336-353,355-418`). Missing: mapping HTTP 401/403 → `auth`, 402/429 → `credits`/`rate_limit` (spec error codes -32001…-32009 are transport/auth errors, not provider-billing signals; spec §5.4/§3.3.2, <https://a2a-protocol.org/latest/specification/> fetched 2026-12-03 per `docs/research/a2a-2026-12.md:125-133`). Provider-side failures (auth, credits, rate_limit, network at the *remote* worker) arrive, if at all, as `FAILED` status text — untrusted, unstandardized. JEV cause-advice would need the mapped class, not raw text. | Partially feasible; needs a mapping layer + trust rule |
| 8 | One dispatcher per project | Preserved by construction. Outbound: the assessment pipeline dispatches only authorized tasks (`src/assessment.mjs:53-56`); one lane runtime per task. Inbound: the gateway "never dispatches" (plan invariant, §1.1); tenant = project scoping keeps callers inside their allowlist with `TaskNotFound` camouflage (`src/a2a-gateway.mjs:472-493`; `docs/a2a-gateway.md:95-97`). A2A adds no second dispatcher as long as nothing else is allowed to call `SendMessage` on workers. | Feasible, no protocol help needed |
| 9 | Security | Gateway: loopback default, per-caller bearer tokens (SHA-256 in 600 vault), `Origin` refuse, per-call audit line without secrets, 30/min + 20-proposal limits (§1.1). Outbound: endpoint allowlist `data/runtimes.json`, https-or-loopback only, no userinfo/query/fragment in URLs (`src/runtimes/a2a.mjs:101-131`); card origin must equal endpoint origin and tenant must match when configured (`src/runtimes/a2a.mjs:386-405`; tenant rule `docs/a2a-gateway.md:169-174`). Credentials are out-of-band Bearer tokens per the card's `securitySchemes` (spec §4.5.1–4.5.3; <https://a2a-protocol.org/latest/specification/> fetched 2026-12-03 per `docs/research/a2a-2026-12.md:295-326`); unsigned cards prove nothing — skill descriptions are untrusted input (same source, `docs/research/a2a-2026-12.md:281-284`). Which CLIs speak A2A today (`docs/research/a2a-2026-12.md:329-427`, fetched 2026-12-03): native — `codebuddy` (client + `--a2a` server) and `qwen` (opt-in A2A 1.0 server on workspace agents); wrapper-only (community bridges / A2A-project `a2a-serve`, not vendor-native) — `codex`, `opencode`, `copilot`, `dsh`, `agy` (Antigravity CLI; Gemini CLI is a different product); no evidence — `muse`, `omp`. So every lane except codebuddy/qwen needs a sidecar process the vendor does not ship. | Feasible; coverage is thin (2/12 native) |

Net of the mapping: A2A can carry **delivery, status, cancel (better), timeout/budget (client-side), and single-dispatcher discipline**. It cannot carry **worktree/base isolation** or **branch-shaped results** — those are `agent-dispatch` properties, not protocol properties. Failure classification needs a small mapping layer, and enforcement of `Files:`/scope on a remote agent is trust, not mechanism.

## 3. Recommendation: hybrid — keep `agent-dispatch`, use A2A for remote agents only

Do not migrate. `agent-dispatch` owns the two properties the quality ladder
depends on: an isolated worktree at a pinned base (rungs 2–4 re-run verify
and the suite on the exact head) and branch-shaped results the gate can diff.
A2A provides neither (§2 rows 2, 4). Migrating local lanes to A2A would trade
a working isolation mechanism for wrapper sidecars on 10 of 12 lanes (§2
row 9) with no gate benefit.

The hybrid is already half-built: the `a2a` runtime adapter
(`src/runtimes/a2a.mjs:315-578`) and the lane schema for it (`runtime: "a2a"`,
`docs/agents/fleet.json:313-320`, currently the retired adk-pilot entry) mean
a future external A2A agent slots onto a lane exactly as adk-pilot did —
proposal intake via the gateway, Orchestrator-written brief, Hermes+JEV
dispatch through the adapter, artifacts back, local worktree application and
gating unchanged.

Smallest first step (no operator risk, no live lanes): an end-to-end loopback
exercise of a *remote-implementer* round trip through our own gateway — A3
client → gateway proposal → approve with brief → adapter `dispatch`/`status`
against a stub A2A server that returns diff-shaped artifacts → local worktree
application of those artifacts → gate. This is GW5-shaped
(`tasks/a2a-gateway-plan.md:62-68`, e2e test exists as
`test/a2a-gateway-e2e.test.mjs`) plus the one missing piece: artifact→worktree
application, which is the actual migration cost. If that piece is small, the
hybrid is proven without touching any live lane.

Risks:

- Scope enforcement becomes trust: a remote agent sees brief text, not a
  worktree jail; `Files:` violations can only be caught after the fact when
  applying artifacts locally.
- Secret and path hygiene depends on redaction (`src/a2a-gateway.mjs:252-257`)
  holding on every new text path; one missed field leaks worktree/model/token
  detail to the remote side.
- Failure signals from remote providers are free text; auto-recovery
  (credits/rate_limit routing, `src/assessment.mjs:1865,1939`) degrades to
  `unknown` unless the mapping layer (§2 row 7) is built and kept current per
  remote implementation.
- Wrapper sidecars (10 of 12 lanes) are new long-lived processes to install,
  authenticate, and monitor — each a small adk-pilot-service of its own.

Operator decisions needed:

1. Approve the hybrid (A2A for remote agents only; `agent-dispatch` stays the
   local default) or redirect.
2. Whether to fund the first step above, and against which remote target
   (revive adk-pilot as the loopback implementer vs a first real external
   agent such as codebuddy/qwen native).
3. Confirm the standing rule from `tasks/a2a-gateway-plan.md:88`: Hermes's
   own A2A plugin stays disabled on the coordinator regardless of the above
   (this report found no repo copy of the v0.23.1 note to re-verify — §1.3).
4. If a remote implementer ever lands: who applies its artifacts to a local
   worktree (Hermes step vs Orchestrator exception), and whether remote
   `Files:` violations fail the gate or the lane.
