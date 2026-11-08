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
- Release or transfer its task claim and workspace ownership.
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
failure classification, recovery/reassignment, admission control, and authorized continuation. Live
Orca and standalone behavior is verified separately from simulated behavior; the dashboard must not
present simulated evidence as live.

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
- A link in `AGENTS.md` / `CLAUDE.md` is not proof of instruction loading. Verify the runner’s loading
  path after editing this policy, and start a new session when the contract changes.
