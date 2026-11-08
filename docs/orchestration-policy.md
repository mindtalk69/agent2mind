# Orchestration policy — agent2mind

**Status:** canonical. `AGENTS.md` and `CLAUDE.md` in this project point here. Every fleet project gets
its own copy of this file; the copy is the project contract, not a second source of truth.

**Applies to:** the Orchestrator (the human/Claude lead), Hermes (scheduling and context), JEV
(independent probability/gate check and recovery advice), and every worker agent. It applies to both
the `mlk` checkout (Claude Code TUI) and the `orca` checkout (Orca / the service account).

## Where the lasting rules live

| Location | What belongs there |
|---|---|
| Root `AGENTS.md` | Shared repository rules and coordination responsibilities for agents that read it. |
| Root `CLAUDE.md` | Claude Code instructions pointing to the same coordination policy. |
| `docs/orchestration-policy.md` | The canonical, detailed policy: assignment, completion, blockers, retries, and stopping conditions. |
| Backend scheduler | The actual code that detects availability, claims tasks, and dispatches work. |
| Individual task brief | Each worker’s specific assignment and acceptance criteria. |

A rule that only exists in a chat prompt is not a lasting rule. Put it in one of these places, and keep
the backend scheduler as the thing that enforces dispatch behavior. Root `AGENTS.md` and `CLAUDE.md`
must both point here; a link alone is not proof that a runner loaded the file. Verify the runner’s
instruction-loading path, and start a new session after changing the contract.

## Operating rule

**No eligible agent should remain idle while suitable, authorized work is ready.**

Do not invent tasks merely to keep agents busy. When no executable work exists, show the reason:

- No ready tasks.
- Waiting for dependencies.
- Awaiting review or approval.
- No compatible agent.
- Objective complete.
- Backend unavailable.

Available agents must not be presented as working unless execution has actually started. A dispatch
command that was sent is not execution; a queued task is not execution; a silent log is not failure.

## Responsibilities

### Orchestrator (human / Claude lead)

- Owns the user-approved objective and the prioritized backlog.
- Supplies a bounded work package to Hermes.
- Receives completion, blocker, and review summaries.
- Advances to the next **already authorized** objective when completion criteria are satisfied.
- Requests user input when continuing would require new scope, permissions, or a decision.
- Keeps approval, review, and judgement that has not been pre-authorized.

### Hermes

- Breaks authorized work into executable tasks where supported.
- Tracks dependencies, capabilities, resource conflicts, and availability.
- Assigns ready tasks to suitable agents.
- Rechecks the queue when agents become available.
- Collects results and routes them through existing review requirements.
- Reports objective completion only after required work and review are complete.
- Owns the recovery process and the assignment decision when a task fails.
- Dispatches only through the backend scheduler; it does not invent work or edit worker files.
  For pre-approved objectives, automatic dispatch is expected. Anything that needs new scope,
  permission, or judgement goes back to the Orchestrator.

### JEV

- Preserve its actual implemented responsibility: an independent probability/gate check, not a
  dispatcher and not a worker.
- On request, provide recovery advice: assess the failure evidence, recommend retry, replacement,
  task decomposition, or escalation; identify the capability/execution mode needed; suggest
  verification appropriate to the failure.
- JEV is consulted for complex failures, failed verification, or uncertain agent suitability — not
  for every minor interruption, and not for every task.
- Do not invent a mandatory approval role for JEV and do not change its authority. If JEV is
  unavailable, use the established safe fallback or mark the task blocked with an explanation.
  Silence is never approval.

### Worker agents

- Execute bounded assignments.
- Report progress, results, blockers, failures, and cancellation accurately.
- Become available after confirmed release of their assignment.
- Never independently expand the objective just to stay occupied.
- Stay inside the `Files:` list of the brief. Do not push, merge, rebase, or switch branches.

## Delegation-first

The Orchestrator coordinates and integrates. It does not take over implementation merely because a
task is difficult, a worker is busy, or doing it directly looks convenient.

### Who owns what

| Actor | Owns | Does not own |
|---|---|---|
| **Orchestrator** (human / Claude lead) | The authorized objective and acceptance criteria, priorities, dependencies, cross-task decisions, work packages to Hermes, verification and integration oversight, completion/blocker reporting, and the exception record below. | Implementation, except through the recorded exception path. |
| **Hermes** | Matching tasks to capable agents and supported execution modes, dispatch, ownership tracking, recovery, and a current capability/availability registry. | Editing worker files, inventing work, or deciding scope. |
| **JEV** | The independent probability/gate check, plus advice on difficult assignments, failed approaches and replacement options. | Dispatch or implementation; it is not a mandatory approval for every task. |
| **Workers** | Implementation and task-specific verification, reviewable changes, and concise handoffs. | Expanding the objective, dispatching other workers, or merging. |

### Difficulty is not evidence of incapability

Before proposing direct Orchestrator implementation, Hermes and JEV consider, from existing evidence:

- a better-matched available agent (lane, model, provider, permissions);
- a supported alternative model or execution mode;
- smaller subtasks with explicit interfaces;
- a bounded investigation or prototype;
- a specialist implementer paired with an independent reviewer;
- reassignment informed by the failed attempt.

Use the routing log, capability snapshots and live capacity instead of re-running every agent. Bound
exploration by the configured time, cost and attempt limits. **An agent being busy does not mean it is
incapable**: queue the work unless an existing urgency policy justifies another choice.

### Direct implementation gate

Direct Orchestrator implementation is permitted only when evidence shows at least one of:

1. no eligible worker has the required capability or access, and the Orchestrator does;
2. delegated approaches failed within `maxDelegatedRecoveryAttempts`, and the Orchestrator has a
   concrete, materially different approach;
3. the existing architecture reserves that specific integration action for the Orchestrator.

Exhausted retries alone are not proof that the Orchestrator can succeed. Before takeover, record:

| field | requirement |
|---|---|
| `reason` | Why delegation is currently unsuitable. |
| `alternatives` | Which alternatives were evaluated (at least one). |
| `advantage` | Why the Orchestrator can reasonably succeed, as a concrete different approach. |
| `files` | The exact `Files:` scope. |
| `acceptance` | Acceptance criteria. |
| `limits.minutes`, `limits.costUsd` | Resource and time limits, within the configured maxima. |
| `verification` | How the result will be verified. |
| `review` | Who reviews the Orchestrator-authored change. |

`src/delegation.mjs` validates this record; the `assign` CLI and the `recommend_model` MCP result
apply it. An incomplete record is **blocked**, not “approved with notes”.

### Takeover ownership

Takeover is a new attempt under the existing task id, never invisible work outside the scheduler.
Before starting:

- confirm the previous worker stopped or is isolated (a dispatched command is not a stopped worker);
- transfer the task claim and workspace ownership safely;
- preserve useful changes, logs, artifacts and failure evidence;
- prevent duplicate execution.

Show **“Orchestrator implementing — exception”** with a one-line reason in the dashboard. The
dashboard reads the latest `exception` record and keeps the banner until an `exception-closed` record
or the review window passes. Delegate independent verification where feasible. When the exception task completes, return the Orchestrator to
coordination automatically. Scheduler monitoring and cancellation stay responsive during direct
implementation; one implementation session must not halt fleet coordination.

### Blocked, not bypassed

If all actors share the same missing permission, unavailable service or unclear requirement, mark the
task **blocked** and request the necessary input. Do not bypass the blocker and do not treat an
unavailable tool as approval. Already authorized, bounded work does not need fresh user approval;
approval is required only when the action needs it under existing permissions or exceeds authorized
scope.

## Integration

Integration is a first-class task, not an afterthought once branches are green.

When workers finish, collect:

- change summary and affected interfaces;
- branch/worktree or artifact reference;
- verification evidence;
- dependencies and known limitations;
- review status.

Integrate in dependency order, and verify combined behavior, not only each branch independently.
Delegate substantial merge-conflict resolution to the relevant worker or a designated integration
agent. “Merging” is not a licence for the Orchestrator to rewrite large parts of the implementation;
small mechanical adjustments are allowed within existing authority, with verification.

Merge or publish only when:

- required checks and reviews pass;
- the target branch or destination is correct;
- conflicts are resolved and combined behavior is verified;
- existing branch protection and permission rules permit the action;
- the action is authorized.

If authorization is missing, prepare the concrete, reviewable result and request approval. Never
bypass protections. `evaluateIntegration()` in `src/delegation.mjs` encodes this gate.

## Delegation configuration

Settings live in the existing strategy configuration, not in prose:
`strategy.policy.delegation` in `data/strategy.json`. Defaults are in `DELEGATION_DEFAULTS`
(`src/delegation.mjs`) and are resolved for older strategies at load time.

| setting | key | default |
|---|---|---|
| Delegation-first enabled | `delegationFirst` | `true` |
| Direct Orchestrator execution | `directOrchestratorExecution` | `exception-only` |
| Maximum delegated recovery attempts | `maxDelegatedRecoveryAttempts` | `2` |
| Maximum direct-execution time (minutes) | `maxDirectExecutionMinutes` | `30` |
| Maximum direct-execution cost (USD) | `maxDirectExecutionCostUsd` | `5` |
| Required review for Orchestrator-authored changes | `requireReviewForOrchestratorChanges` | `true` |
| Integration concurrency | `integrationConcurrency` | `1` |
| Integration owner | `integrationOwner` | `worker` |

A task file for the gate is plain JSON:

```json
{"id": "T-1", "taskType": "core", "attempts": 1, "failedAgents": ["codex"], "decomposable": true}
```

Optional evidence flags are `sharedBlocker` (string or `{kind, detail}`), `cancelled`,
`reservedForOrchestrator` (an integration action the architecture reserves), and
`orchestratorException` (or the `--exception <file>` argument). An accepted exception records the
gate `condition` (`no-capable-worker`, `delegated-approaches-failed`, `recovery-budget-exhausted`, or
`reserved-integration`) so the decision can be audited. The `assign` CLI exits `0` for
`delegate`, `3` for `queue`, `4` for `blocked` and `5` for `orchestrator-exception`.

The backend surfaces are the `assign` CLI, the capability MCP server (`recommend_model` returns
`delegation.decision`) and `bin/agent-project` for lane validation. The instruction files and this
document reference the same policy; neither replaces the backend. Editing only prose does not change
dispatch behavior, and editing only the backend does not teach the runners.

`integrationConcurrency` and `integrationOwner` are scheduler controls. `evaluateIntegration()` is
stateless: it validates the evidence for one merge or publish, not how many integrations run at once.

## Decision records

Assignment decisions, exceptions, recovery actions and integration outcomes are appended as one JSON
object per line to `~/.config/agent2mind/assignments.jsonl` (override with
`AGENT2MIND_ASSIGNMENT_LOG`; mode 600). The default path also mirrors each record to the repo's
`data/assignments.jsonl` (mode 644, gitignored; `AGENT2MIND_SHARED_ASSIGNMENT_LOG` moves it) so the
service-account dashboard can read the coordinator's decisions. `assignmentRecord()` writes
assignment/exception decisions; `integrationRecord()` writes merge/publish gates with their pending
checks, reviews and conflicts.

A record carries the timestamp, actor, task id, decision, selected agent/model, concise reasons,
requirements, outcome and the validated exception record when one exists.

Close an exception with `node src/cli.mjs assign --complete <task-id>`; the next dashboard refresh
hides the **“Orchestrator implementing — exception”** banner and returns the Orchestrator to
coordination. The account log stays private (600); the dashboard reads the mirrored repo copy (644)
and its own account log. Point `AGENT2MIND_ASSIGNMENT_LOG` at one shared file if both sides should
write the same private log instead.

Private reasoning is never recorded. The log is for inspection and audit: what was decided, on which
evidence, and what the next required step is.

## Task lifecycle

Persistent task identifiers are used end to end. Lifecycle states:

`pending → ready → claimed → dispatching → running → awaiting-review → completed`

with terminal or paused branches `blocked`, `failed`, and `cancelled`. `waiting` means the worker is
alive but parked on a human prompt or a decision gate. `cancelling` means the operator asked to stop
and the backend stop is not yet confirmed.

Assignment acceptance is separate from running:

- `claimed` — this scheduler owns the task; no worker has started.
- `dispatching` — a backend mutation was sent; a receipt may still be ambiguous.
- `running` — the backend reports an execution that actually started.

Only `running` may drive a “working” animation.

## Scheduling

The scheduler lives on the backend so closing the dashboard does not stop coordination. It reuses the
existing queue and persistence layer: Orca runs/tasks/workers when Orca is reachable, and
`agent-dispatch` worktrees with `docs/agents/fleet.json` when running standalone.

Reevaluate assignments when:

- an authorized task enters the ready queue;
- an agent connects or becomes available;
- a task completes, fails, or is cancelled;
- dependencies or required reviews resolve;
- a paused scheduler resumes;
- backend connectivity is restored.

A configurable, lightweight reconciliation check recovers missed events. It inspects stored execution
state (Orca task/worker lists, `agent-dispatch` status files); it never invokes a model just to ask
whether agents are idle.

### Safe dispatch

Before assigning work, verify:

- the task is within authorized scope;
- dependencies and required permissions are satisfied;
- the agent has appropriate capabilities;
- the agent has available execution capacity;
- no active assignment already owns the task;
- required workspace or resource locks are available;
- configured concurrency and spending limits permit execution.

Use persistent task identifiers, atomic claims, and idempotent dispatch handling. Protect against
duplicate assignment from simultaneous events or multiple scheduler instances. A claim is written
before an external dispatch call and reconciled after it; the critical section never spans a worker
or model call.

When a dispatch acknowledgment is ambiguous, reconcile with the backend before retrying. Do not launch
a duplicate worker. Absence of proof that a mutation landed is not proof that it did not.

Avoid overlapping edits in the same mutable workspace. Use the existing worktree isolation:
`agent-dispatch` creates one worktree per task, and Orca creates a fresh worker worktree. If a task
requires an exclusive workspace, declare it; otherwise parallel work must be isolated.

### Durable execution state

Track the task lifecycle above, agent availability separately from task state and connection health,
and the backend’s own process state. On restart or reconnection, reconcile persisted assignments with
actual backend processes before dispatching new work. A disconnected agent is not automatically idle.

Do not retry solely because output has been quiet: long-running inference and tools can be silent. Use
backend health evidence, configurable timeouts, and bounded recovery policies.

## Objective completion and continuation

Objective completion is explicit:

- Required tasks completed.
- Required verification passed.
- Required reviews resolved.
- No unresolved failures or blockers that prevent acceptance.
- No pending Orca decision gate for the objective.

Hermes sends the Orchestrator a concise completion summary with evidence (task ids, results, review
state, verification output).

If another approved objective is queued and automatic continuation is enabled, the Orchestrator gives
it to Hermes and scheduling continues. If no approved objective remains, stop dispatching and show:

> **Objective complete — awaiting next task.**

Do not recursively generate additional objectives, refactors, or maintenance work without
authorization.

## Failure recovery and reassignment

When an agent fails a task, Hermes promptly evaluates recovery, consults JEV where useful, and assigns
a suitable replacement when authorized. This is part of the backend scheduler, not a dashboard
animation or a chat-only promise.

### Detect and classify from backend evidence

Distinguish at least:

- Agent or model execution failure.
- Rate limit or temporary provider outage.
- Context exhaustion.
- Incorrect output or failed verification.
- Missing capability or unsuitable execution mode.
- Environment or dependency failure.
- Missing permission.
- Ambiguous requirements.

Silence or a disconnected dashboard is not sufficient evidence of failure. Confirm the execution
state before replacing a worker.

### Recover without duplicating work

Before dispatching a replacement:

- Confirm the previous execution has stopped or been safely isolated.
- Release or transfer its task claim and workspace ownership (`planOwnershipTransfer()` refuses the
  transfer while the previous worker is not stopped or isolated).
- Preserve useful changes, logs, and verification results.
- Check for partial external actions before repeating them.
- Create a new attempt under the same logical task.

Do not overwrite unfinished changes or run two agents against the same mutable workspace
unintentionally.

The replacement brief must contain: the original objective and acceptance criteria, the failure
summary and supporting evidence, completed and remaining work, relevant artifacts or changes,
approaches already tried, and the required verification and constraints. Exclude secrets and
unnecessary raw logs.

### Choose the right replacement

Select from actual registered agents and supported configurations. Consider task requirements and
capabilities, supported model and execution mode, available capacity, provider health and rate
limits, relevant prior outcomes when evidence exists, context requirements, and configured cost and
retry limits.

Execution mode is a real supported setting (planning, implementation, review, or a supported reasoning
configuration). Never invent model names, modes, capabilities, or permissions. Do not assume the
largest model is always correct. Recovery never grants broader permissions.

### Bound automatic recovery

Retry and reassignment limits are configurable and conservative. Count attempts across all agents so
switching agents cannot create an infinite loop. Use backoff for temporary provider failures. Avoid
cycling a task between the same agents without new evidence.

Pause and report a blocker when:

- a required permission is missing;
- the requirement needs user clarification;
- the environment cannot support execution;
- no suitable replacement is available;
- recovery would exceed authorized scope or configured limits;
- the recovery budget is exhausted.

Cancellation by the user never triggers automatic replacement.

### Make recovery visible

Show accurate states such as “Failure detected” → “Assessing recovery” → “Replacement queued” →
“Running”, with an evidence-based explanation:

- “Reassigned to Agent B: required capability available.”
- “Retry delayed: provider rate limit.”
- “Blocked: required permission missing.”

Animate a Hermes–JEV consultation only when it actually occurs. Animate dispatch to the replacement
only when dispatched, and show its working animation only after execution starts. Preserve the
original failed attempt in task history and link the replacement attempt to it instead of erasing the
failure.

## Persistent repository instructions

Put lasting rules in these places, and keep them consistent across projects:

1. **Root `AGENTS.md`** — shared repository rules and coordination responsibilities for agents that
   read it. Keep this file’s project-specific commands and worker protocol.
2. **Root `CLAUDE.md`** — Claude Code instructions pointing to the same coordination policy.
3. **`docs/orchestration-policy.md`** — this canonical, detailed policy.
4. **Backend scheduler** — the code that detects availability, claims tasks, and dispatches work. Do
   not move runtime policy into prose and assume it is enforced.
5. **Individual task brief** — the worker’s specific assignment, `Files:` allowlist, acceptance
   criteria, verification command, and reporting requirements.

Use each runner’s supported instruction-loading mechanism. Verify that the relevant tools actually
load the file; a link alone must not be assumed to load instructions. `mlk` and `orca` each keep their
own checkouts and MCP registrations, so run `bootstrap` for each account/checkout that should carry
these rules.

## Controls and dashboard

Expose clear scheduling states:

- Automatic dispatch enabled.
- Scheduling paused.
- Waiting for ready work.
- Blocked.
- Objective complete.

Reuse existing controls where possible. Distinguish:

- **Pause dispatch** — prevents new assignments while existing work continues.
- **Cancel run** — invokes the existing cancellation path for active work.

Show an understandable reason on idle or unavailable panels. Display the ready-task count and active
assignments without implying that every agent must always be busy. Drive the existing animation from
actual events: Orchestrator hands work to Hermes, Hermes dispatches to an agent, the agent
acknowledges and starts, results return, review resolves, Hermes reports completion.

## Simulation and verification

The isolated simulator demonstrates scheduler behavior without models, CLIs, credentials, or Orca:
queued tasks reaching idle agents, a completed agent receiving the next ready task, dependency gates,
two events racing for one task, disconnect/reconnect without duplicate execution, failed dispatch with
bounded recovery, pause preventing assignments, objective completion advancing to the next approved
objective, and an empty backlog ending calmly.

Tests cover task claiming, concurrency limits, dependency gates, pause behavior, reconciliation,
failure classification, recovery/reassignment, admission control, and authorized continuation. The
delegation gate adds:

- a difficult task is assigned to a capable worker;
- busy workers cause queuing rather than automatic takeover;
- failure triggers bounded reassignment or decomposition;
- a justified exception allows scoped Orchestrator implementation;
- an incomplete exception record is blocked;
- a shared permission or environment blocker prevents takeover;
- cancellation stops further recovery and reassignment;
- worker changes survive ownership transfer;
- required review and merge authorization cannot be skipped;
- the Orchestrator returns to coordination after exception work.

Live Orca and standalone behavior is verified separately from simulated behavior; the dashboard must
not present simulated evidence as live.

## Project-specific contract

- Assignment and models: `docs/agents/fleet.json` (source of truth for this project).
- Briefs: `tasks/TEMPLATE.md`; each brief has a `Files:` allowlist and a `## How to verify` command.
- History: `tasks/ROUTING-LOG.md` (append-only).
- Commands and worker protocol: root `AGENTS.md` / `CLAUDE.md`.
- The scheduler is dispatcher-agnostic: Orca orchestration or `agent-dispatch` through
  `bin/agent-project`.

## Known limitations

- Orca orchestration is per-user; the service must run as the account that owns the Orca runtime
  (`orca` on mlk-server). A `mlk` session may read its own checkout but cannot see Orca’s runtime.
- `agent-dispatch` has no stop command. A running standalone task can only be cancelled by its
  timeout or by cleaning its worktree; the scheduler reports that limitation instead of claiming the
  worker stopped.
- JEV advice depends on a readable key. If JEV is unavailable, the scheduler uses the documented safe
  fallback or blocks; it never treats silence as approval.
- The delegation gate is enforced at the assignment surfaces this repository owns (`assign`,
  `recommend_model`, lane validation). `agent-dispatch` and Orca are external: their dispatch loop
  must call the same decision or the runtime guarantee is incomplete.
- A link in `AGENTS.md` / `CLAUDE.md` is not proof of instruction loading. Verify the runner’s loading
  path after editing this policy, and start a new session when the contract changes.
