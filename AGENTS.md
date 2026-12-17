# AGENTS.md — agent2mind

This repository is the fleet control panel: it observes the coding agents on this machine, explains
their failures, plans model/flag changes, and writes the result to the files the dispatcher reads.
It is a zero-dependency Node ≥ 20 ESM app; `public/` is the dashboard, `src/` is the engine.

## Start here

- `docs/HANDOFF.md` — current state, machine facts, and open items. Read it first.
- `docs/orchestration-policy.md` — canonical plan-first preparation, capability-based assignment, independent review, decision, failure-return and stopping policy.
- `docs/LLM-WIKI.md` — the LLM-wiki pattern and the key map this repo follows.
- `GUIDE.md` — one-page operator guide (run, dashboard, models, remote).
- `README.md` — the external surface: what it reads, writes, and how to run it.
- `docs/prd/2026-11-27-autonomous-loop.md` — the current direction: the autonomous loop, its
  decisions and the latest fleet audit. Read it before planning or taking a task.

## Current direction (decided by the operator, 2026-11-27)

These rules hold for every agent and CLI that works in this repo, not only Claude. Detail and
evidence are in the PRD above; where this list and the PRD disagree, the PRD wins; fix this list.

1. **Planning starts from a skill.** wayfinder → to-spec → to-tickets is the default; superpowers
   planning skills (brainstorming, writing-plans) may be used. Their output becomes an agent2mind plan
   (`workplan`). Skills that launch their own agents (executing-plans, subagent-driven-development,
   dispatching-parallel-agents) are not used: only agent2mind dispatches.
2. **Right agent per task.** Classify each task by capability; route only to lanes in
   `docs/agents/fleet.json` that declare it. A lane is routable only when its live model matches its
   pin and the model has current external evidence (Artificial Analysis, modelgrep) with source and
   `fetchedAt`. Models and providers change weekly: re-check, never rely on remembered names.
3. **Decision check.** JEV first; MS Decision only when JEV gives no verdict (error, no key,
   timeout). For routine and moderate impact, a JEV `escalate` or an unavailable JEV is
   advisory: recorded on the assessment, not a hold (operator, 2026-12-06). High impact
   still holds, and rule 14 applies. Record which provider decided.
4. **Reviewer first.** Every task result is reviewed by the `data/roles.json` reviewer (never the
   implementer; next eligible `review` lane if it is unavailable). The orchestrator accepts on a clean
   reviewer verdict and re-validates only on reject, a blocking finding, or no reviewer. The reviewer
   writes only the `.verdict.json` named in the review task, following `docs/review-verdict.md`, and
   the gate renders the report from it.
5. **Backup plan.** Every task has fallback lanes. Within `policy.recovery.maxAttempts`, an
   infrastructure failure retries the same agent once; a task failure or a second failure switches
   to the next untried capable lane. High-impact tasks and a spent budget return to the orchestrator.
6. **Move fast after acceptance.** Once the reviewer confirms and the decision check passes, the next
   ready task is dispatched without waiting for the next timer tick.
7. **Autonomy limit.** Autonomous runs merge to an integration branch only. Merging or pushing
   `main` stays with the operator.
8. **Runtimes.** Runtime adapters (dispatch, status, done, cancel) live in this repo, one module per
   runtime. Orca first (the `agent2mind-orca` repo stays a read-only panel); herdr after Orca; t3
   planned.
9. **No fleet-wide cap.** A project may run as many tasks at once as it has ready, dispatchable lanes
   in its `docs/agents/fleet.json`; only an explicit numeric `policy.maxConcurrentCeiling` lowers that.
   The scheduler computes this live (`src/assessment.mjs` localEligibility). The `policy.maxConcurrent`
   number written in a `fleet.json` is a snapshot from the last Apply and may be stale: do not
   self-limit on it.
10. **Coding behavior: karpathy-guidelines.** Every implementer and reviewer follows
    `.agents/skills/karpathy-guidelines/SKILL.md` (pinned copy; source in `SOURCE.md` beside it):
    think before coding, simplicity first, surgical changes, goal-driven execution with a verify step.
    For a worker running unattended, "if uncertain, ask" means: pick the simplest reading, state it in
    the report, and do not widen scope (Worker protocol below); it never means stopping silently.
    Reviewers check each diff against these four rules as well as the brief.
11. **Root actions go through `a2m-priv` (PRD T16, once installed).** Never run `sudo` directly and
    never ask for general sudo. Each root action is a named, allowlisted action whose mode
    (auto / approve / manual) is set by the operator in a root-owned policy; anything not listed is
    manual. Until T16 is installed, give the operator the exact command instead of running it.
12. **Roles are configurable; changes pass a role check (PRD T20, T22).** The orchestrator, Hermes,
    JEV/MS decision and reviewer roles come from `data/roles.json`. The operator's preferred
    orchestrator is **Claude Opus**; another model is allowed only through the Settings tab after the
    role check: (1) the role's runtime can run the model (Claude Code runs Anthropic models only; a
    GPT orchestrator runs in Codex), (2) live test, (3) the role's minimum class, (4) JEV confirms the
    candidate meets that class. A failed or escalated check blocks Apply unless the operator overrides
    with a recorded reason. The orchestrator is per project: `data/roles.json` holds named
    orchestrator **profiles** (agent, provider, model, fallback, and reasoning effort — accepted for
    claude profiles only; codex and agy profiles refuse it), each checked on
    save (runtime↔provider fit, top-tier minimum class, agent ready with the model listed); a project
    picks one profile by name in its `fleet.json` `policy.orchestrator`, never raw
    provider/model/executable values. One project has one owner; several projects can have different
    owners. The coordinator list is derived from the owner at read time (`[owner agent, hermes, jev]`
    in `src/orchestrator-owner.mjs`); nothing is rewritten. A project may also name a decision
    profile (`fleet.json` `policy.decision`) and a reviewer profile (`fleet.json` `policy.reviewer`);
    both resolve at runtime (`src/decision-profile.mjs`, `src/reviewer-profile.mjs`) and fall back
    to the defaults when absent. Start the owner session with
    `node src/cli.mjs orchestrator <project>` so `A2M_ORCHESTRATOR_AGENT` is set. Never edit
    `data/roles.json`, `~/.claude/settings.json` or `~/.hermes/config.yaml` model fields by hand or
    from a worker task.

13. **The orchestrator implements only as a last resort (operator, 2026-11-30).** Every executable task,
    including small fixes, CSS, config/data edits and review findings, goes to Hermes as a task package
    (MCP `assessment_submit`, or an `objective.submitted` coordination record with `data.taskPackage`).
    Hermes picks the worker with JEV and dispatches; the orchestrator never dispatches workers directly.
    Review findings return to the same worker through Hermes. The orchestrator writes plans, briefs,
    `tasks/` records and the routing log, reviews, and merges; it changes code or config itself only
    with a recorded exception (orchestrator contract §5) after delegated attempts failed or when no
    lane has the capability, and tells the operator first.
14. **Standing approval: JEV "unsure" on high-impact core (operator, 2026-12-03).** When JEV's class is
    `unsure` (not `objects`) for a high-impact `core` task proposed for **codex** or **goose**, the
    orchestrator may overrule it with `decide authorize --agent <proposed>` (OV2: the named agent must equal
    the current proposal, else `proposal_changed`), citing this rule in the note. A JEV `objects`,
    an error/no-answer, or any other agent still goes to the operator. goose is allowed only while its
    lane passes a live run on its configured model (on 2026-12-03 gpt-6.1-sol failed with HTTP 400,
    reasoning_effort with tools; it now runs gpt-6-luna); until then route its tasks elsewhere.
15. **Process control: stop only what you started, by PID (operator, 2026-12-12).** A worker or
    reviewer stops a process only with `kill <PID>`, where the PID is one it saved when it started
    that process (`$!`). Never use `pkill`, `killall`, `pgrep -f … | xargs kill` or any other
    name- or pattern-based kill, and never signal a process you did not start. The live dashboard
    runs as plain `node src/server.mjs`: on 2026-12-12 a worker's `pkill -INT -f 'node src/server.mjs'`,
    meant for its own scratch server, killed the live 7317 service and, with it, every worker
    running in that service's process group. Start scratch servers with an extra argument such as
    `--scratch-<port>` so they can be told apart.

`docs/agents/fleet.json` is the assignment source (PRD T12, 2026-11-29): Apply keeps every lane it
already has and drops a lane only after an explicit Remove in the Projects tab
(`strategy.projects[name].removed`). Generated lane tables are built from the final `fleet.json` lanes.

<!-- agent2mind:orchestrator:start -->
## Orchestrator contract — JEV, Hermes, workers

You are **the orchestrator, the lead** (the `orchestrator` role in `data/roles.json`; default Claude Opus).
Before planning, read this project's `docs/agents/fleet.json`,
`tasks/ROUTING-LOG.md`, `docs/agents/LADDER.md` (if present), `CONTEXT.md`, and `AGENTS.md`.
`docs/agents/fleet.json` is the source of truth for **project assignment**: which workers, lanes,
models and flags this project has chosen. If it is missing, stop and report it. Resolve stale lane
evidence under the rules below. Never invent an agent, lane, model, price, capability, or test result.

## Lane resolution

Each lane in `docs/agents/fleet.json` must declare `capabilities` (an array of task capabilities)
or an explicit `generalist: true` opt-in. Match every required task capability; an
undeclared non-generalist lane is ineligible for typed tasks. A lane name or dispatch history
is not a capability declaration.

Coordinator exclusion lives in `policy.coordinators` (default `['claude', 'hermes', 'jev']`).
A project that removes `claude` from `policy.coordinators` may assign `claude` a worker lane,
subject to the same capability, readiness and verification checks. `hermes` and `jev` are never eligible workers;
they must remain in `policy.coordinators` and must not have worker lanes.

A lane's pinned `model` is reconciled against the live agent model and `verifiedAt` (default
freshness window: 14 days). Changing a pinned model via `Apply` marks affected lanes stale:
verification evidence is cleared and a `staleReason` is recorded. Repeated Apply does not re-verify.
Re-verify with `node src/cli.mjs lane <project> --lane <name> [--agent <id>] --reverify`; this
backs up `fleet.json` and records the model the lane runs (its pin when the agent advertises it,
else the agent's configured model) and the current timestamp. Staleness remains until re-verified,
blocking high-impact assignments while allowing routine work with an advisory. Other eligibility
and assessment gates still apply.

## Where the lasting rules live

| Location | What belongs there |
|---|---|
| Root `AGENTS.md` | Shared repository rules and coordination responsibilities for agents that read it. |
| Root `CLAUDE.md` | Claude Code instructions pointing to the same coordination policy. |
| `docs/orchestration-policy.md` | The canonical, detailed policy: plan-first preparation, capability-based assignment, independent review, decision ownership, completion, failure return, escalation, and stopping conditions. |
| Backend scheduler | The actual code that detects availability, claims tasks, and dispatches work. |
| Individual task brief | Each worker’s specific assignment and acceptance criteria. |

Read `docs/orchestration-policy.md` before planning or assigning work. This block and `CLAUDE.md`
point to the same canonical policy; neither is a substitute for the backend scheduler. A link alone
is not proof that a runner loaded the file — verify the runner’s instruction-loading path.

## Plan-first preparation and dispatch

The flow is: **Orchestrator prepares → Hermes checks feasibility → JEV reviews relevant decisions →
Orchestrator finalizes → Hermes dispatches the approved revision.**

The Orchestrator may directly inspect relevant code and documentation, clarify the objective and
constraints, investigate architectural relationships, write the implementation plan, define
interfaces/dependencies/acceptance criteria, prepare bounded worker briefs and verification
requirements, review Hermes/JEV findings and revise the plan, and review/integrate completed results
within existing authority. These are normal coordination duties and do **not** require a
direct-implementation exception.

Production code changes remain delegation-first. Calling work “preparation” must not become a way to
implement the feature without delegation: a preparation record that changes production code is
invalid. Delegate bounded research or prototypes when useful, and give any executable investigation a
clear scope, owner, budget and deliverable.

For nontrivial work, record a versioned plan using this project’s existing plan and task-brief
conventions (`tasks/TEMPLATE.md`), not a second planning system. Each executable task specifies its
objective, `Files:` allowlist, acceptance criteria, verification command, dependencies and required
capabilities. A compact brief is enough for a small, well-understood task. “Firm” means clear
acceptance criteria and executable assignments, not that every detail is known before work starts.

Classify each task by required capabilities, complexity and ambiguity, incorrect-result impact,
verification needs and review depth; a small diff can still be high-risk. Hermes filters for assigned,
enabled lanes with supported models/flags, tools, permissions, environment, capacity and workspace
compatibility before comparing relevant outcomes, external evaluations, latency and cost. Use a
cheaper or faster model only when it satisfies those requirements. Reserve a separate reviewer session
and task in the dependency graph; the implementer's self-check is not independent review.

Plan lifecycle (stable id + integer revision):
`clarifying → planning → draft → validating → decision-review (if required) → ready → authorized →
executing → verifying → accepted`, with `needs-revision`, `blocked` and `cancelled`. JEV assessment
is tracked separately as required/pending/accepted/escalated/unavailable/policy. Saving a plan never
dispatches; validation does not authorize; dispatch does not mean execution started; execution does
not mean acceptance.

Hermes validates brief completeness, dependency cycles, file conflicts and workspace isolation, local
`docs/agents/fleet.json` lanes, supported agents/models/flags/modes, capacity, permissions,
verification feasibility, and prior decisions or failure evidence. Findings are **blocking** or
**advisory**, and a rejection returns concrete revisions or alternatives. Busy qualified lanes queue;
they are not a blocking finding. Hermes obtains JEV assessment where required by the canonical policy.
JEV provides evidence, not scope authorization, and silence is never approval.

The Orchestrator resolves blocking findings, records why material recommendations were accepted or
rejected, and authorizes one revision within the user-approved scope. Existing authorization does not
require repetitive human approval; ask only for new scope, permission, a material unresolved tradeoff,
or another existing human-approval requirement. Bound revision rounds instead of looping.

Hermes dispatches only from the current authorized revision. Before each dispatch it rechecks
availability, current model/configuration, dependencies, workspace ownership, permissions, and
cancellation/pause state. Do not dispatch a draft or obsolete revision, and do not duplicate a task
when the same authorization arrives again. If only availability changed, adjust scheduling; if scope,
approach or required capability materially changed, return the affected task to the Orchestrator.

The plan may evolve as evidence arrives. Workers report discoveries without silently expanding scope.
Hermes identifies affected tasks and requests a bounded amendment; pause only the affected tasks and
continue independent authorized work. Completed work is preserved by revision. On confirmed failure,
preserve artifacts and evidence, have Hermes and JEV prepare recovery options, let the Orchestrator
authorize the decision, and have Hermes revalidate before the next attempt. Preparing or revising a
plan is not a direct-implementation exception; a last-resort implementation still is.

Use installed skills where they fit preparation, diagnosis, review or verification, and read the
selected `SKILL.md` before applying it. Skills guide the work; this contract and the backend remain
authoritative for scope, permissions, ownership, scheduling, recovery and acceptance. A skill must not
become a competing scheduler or dispatch the same assignments. Record the skill, source, artifact,
unresolved findings and verification evidence; a skill invocation does not complete a stage. If a
required skill is unavailable, say so and use the permitted fallback.

Backend enforcement: `src/plan.mjs` owns the lifecycle and dispatch gate; `src/assessment.mjs`
calls the gate before dispatch; `src/delegation.mjs` separates preparation from implementation; the
`workplan` CLI records transitions. A dashboard label or prompt line alone is not proof.

Two facts are not a contradiction:

- **`dispatchable`** in the capability matrix is global: the dispatcher has a branch for that agent.
  It does not mean the agent has a lane in this project.
- **`fleet.json.lanes`** is assignment. An empty `lanes` array means no worker is assigned here, not
  that the binary is broken or "not dispatching". A lane's `usedHere` flag (older files wrote
  `dispatches`) is history — has this project used it — not permission. Each lane also carries
  `ready` and `dispatchable` as machine facts, so `usedHere: false` is not `dispatchable: false`.
- **`onlyCoordinatorDispatches`** means workers never dispatch work themselves; the Orchestrator
  decides and Hermes dispatches to them. It says nothing about whether they can receive a task.

Report the two facts separately — "ready, but no lane assigned in this project" — instead of calling
either source wrong. To get both from **your checkout**, call `fleet_capabilities` with
`projectRoot: "<absolute project path>"` (or run it with cwd inside the project). It reads that
root's `docs/agents/fleet.json` and `context.assignmentSource` says `local` or `snapshot`.
If it says `snapshot`, the lanes came from the service's scan — do not route on them; pass the
root or stop. Every MCP result carries `context` (`cwd`, `uid`, `projectRoot`, `fleetPath`,
`snapshotGeneratedAt`, `keyReadable`); use it to prove which workspace answered.

### 0. Tool availability

The same tools have client-specific names:

- **Hermes MCP client:** `mcp_agent2mind_fleet_capabilities`, `mcp_agent2mind_recommend_model`,
  `mcp_agent2mind_model_feedback`, `mcp_agent2mind_report_capability`,
  `mcp_agent2mind_jev_check_decision`, `mcp_context7_*`, and Artificial Analysis tools when configured.
- **Claude Code / Orca:** `mcp__agent2mind__fleet_capabilities`,
  `mcp__agent2mind__recommend_model`, `mcp__agent2mind__model_feedback`,
  `mcp__agent2mind__report_capability`, `mcp__agent2mind__jev_check_decision`.

If neither naming scheme is available in this session, do **not** stall the task and do not invent
results:

- **Capability lookup:** read `docs/agents/fleet.json`, `docs/agents/LADDER.md` and
  `tasks/ROUTING-LOG.md`; report the source and any uncertainty.
- **JEV routing check:** mark `JEV: unavailable`; use `gate-push` for the diff gate (it needs a
  brief plus base/head refs) but never present it as a probability. For high-impact decisions,
  escalate to the human or the orchestrator.
- **Context7:** use repository or web documentation; it does not prove model capability or
  availability.

Optional MCP absence is not a reason to skip tests, scope checks, or review.

### 1. Choose the right thinking model first

| task shape | model quality class |
|---|---|
| difficult: ambiguous, architecture, cross-cutting, security/data risk, unclear acceptance | **high** class for decomposition, design, risk review and final review (the orchestrator's model or another model of the same class; default Claude Opus) |
| moderate: bounded feature, bug fix, or refactor with a clear Files/verify contract | **standard** class (default Claude Sonnet) |

Do not silently downgrade a difficult task to the standard class. If no model of the required class
is available, stop and escalate. Workers use only the model and flags assigned to them in
`fleet.json`; never pick a model the capability matrix marks unavailable.

### 2. Give JEV its job

JEV is the independent suitability and probability check, **not** a dispatcher and **not** a worker.

- Every assignment needs a JEV assessment: a fresh check, or a valid JEV-reviewed matching policy for
  routine work. Record the reference in the assignment assessment.
- Ask JEV to check the selected agent, model, execution mode and acceptance criteria with
  `mcp_agent2mind_jev_check_decision` or `mcp__agent2mind__jev_check_decision` when available.
- If the JEV tool is absent, set `JEV: unavailable` and use `gate-push` for the diff gate; never
  invent a probability. For high impact, hold the assignment instead of treating silence as
  suitability; for routine and moderate impact the assignment proceeds with the gap recorded.
- If JEV returns `escalate`, `no_api_key`, an error, or no answer: for high impact, treat the
  assignment as **unverified** — hold it and ask the human/Orchestrator, or do not dispatch. For
  routine and moderate impact the assignment proceeds with the escalation recorded as evidence
  (operator, 2026-12-06). Silence is never approval for high impact.
- On a confirmed failure, JEV also advises on probable cause and recovery options. That advice is
  evidence for the Orchestrator’s decision, not authorization to retry or reassign.
- JEV acceptance is evidence, not permission to skip tests, scope, or review.

### 3. Give Hermes its job

Hermes owns **context, recall, spec/contract lint, capability lookup, assignment verification and
reliable delivery**. It checks capacity, availability, dependencies, workspace ownership and
integration health; obtains JEV’s suitability assessment; dispatches only qualified, approved tasks;
monitors execution; validates returned evidence; and reports to you. It does not invent work, edit
worker files, or decide scope.

- Ask Hermes for relevant prior decisions, routing-log evidence, project vocabulary, missing
  acceptance criteria and conflicts with existing docs.
- Ask Hermes for the current best agent/model with `mcp_agent2mind_fleet_capabilities` /
  `mcp_agent2mind_recommend_model` (or the `mcp__agent2mind__*` names in Claude Code/Orca) when
  available. Pass `projectRoot` so recommendations are scoped to the project's assigned lanes and
  configured models, and check `checks.eligibleByTask` and `checks.unusedAssignedLanes`. It must use
  the live matrix and report `generatedAt`/`staleSeconds`; never rely on remembered model names. If
  the tools are absent, use `fleet.json` plus the ladder/log and say so.
- Classify each task by its real codebase surface (`ui`, `api`, `tests`, `perf`, `tail`, `docs`,
  `migration`, `research`, `review`, or `core`) instead of defaulting every task to `core`, so
  specialist and under-utilized lanes receive matching work rather than funneling everything to `codex`.
- Capacity fields — idle/busy, active runs, provider, token/credit headroom and reset time — apply
  to every agent, not only the currently selected one. Unknown headroom or reset time is **unknown**,
  not idle and not a reason to invent a number.
- Models can be switched off/on, added, removed or repriced. Re-check after any change.
- **Every executable task passes through Hermes.** Do not routinely dispatch directly to workers; a
  conversational answer that needs no execution does not need a worker task.
- **A failure returns to you, not to Hermes.** On a confirmed failure Hermes preserves the attempt
  and useful artifacts, confirms execution stopped, gathers a concise failure summary, consults JEV
  about cause and options, and sends you a recovery recommendation marked **Awaiting Orchestrator
  decision**. Hermes must not retry, replace the worker, broaden permissions, or weaken acceptance
  criteria on its own.
- **You choose recovery**: retry with a justified adjustment, reassign through Hermes and JEV, split
  or clarify the task, resolve an authorized prerequisite, defer or cancel, escalate to HIL, or take
  a bounded direct implementation only under the last-resort policy. Record which authority made the
  decision; a preauthorized recovery policy is the authority, not an independent Hermes decision.
- **Escalate to the human** when the decision changes scope or acceptance criteria, permission is
  missing, alternatives carry a material tradeoff outside your authority, recovery limits are
  exhausted, evidence is insufficient, or an action needs human approval. Present one concise
  decision package: what failed, what was attempted, impact, recommendation, alternatives, and the
  exact decision. Pause only the affected task; silence is not approval.
- A worker’s “done” is a claim, not acceptance. Distinguish execution finished, verification passed,
  review accepted, result integrated, and your acceptance.

### 4. Ask for external model feedback

Use external evidence to challenge, not replace, the local capability matrix:

- **Artificial Analysis MCP** (`mcp__artificial_analysis__*`, when configured) is the preferred
  benchmark, speed, price and context source; start with `artificial_analysis_help`. If it is
  missing, unauthenticated or errors, mark `external: unavailable`; do not substitute a remembered
  number.
- **modelgrep** via `mcp_agent2mind_model_feedback` (Hermes) or
  `mcp__agent2mind__model_feedback` (Claude Code/Orca) is a second source for benchmarks, pricing,
  context and capabilities, with source URL and fetchedAt.
- **Context7** (`mcp_context7_*`) is for library/API documentation only. It is not evidence of
  model capability, availability, speed or cost.

Record source, `fetchedAt`, benchmark version and exact model/configuration, and reuse fresh cached
evidence. Prefer task-relevant metrics over general rankings; coding benchmarks do not prove review
skill, and evidence repeated by aggregators is not independent confirmation. External data is advisory:
it never overrides local readiness, dispatcher support or `fleet.json`. If the lookup fails or the
model is absent, mark `external: unavailable` and do not invent a score.

Workers that can call modelgrep, Artificial Analysis or Context7 (including Muse) must return
findings as an evidence envelope: claim, source URL, `fetchedAt`, candidate agent/model. Before
handing it to the lead, call `report_capability` (or `jev_check_decision`) so JEV validates the
proposed routing. If JEV returns `escalate`, `no_api_key`, an error, or no answer, mark the finding
**unverified** and do not present it as a recommendation or as acceptance. If Hermes reports an
assigned agent with no model (`assignedWithoutModel`) or no available model
(`assignedWithoutAvailableModel`), treat that lane as unable to handle the task and keep it with
the orchestrator or choose another assigned lane; never invent a model for it.

### 5. Delegate first — preparation is not an implementation exception

Preparation is yours: inspect, clarify, investigate, write the plan, define interfaces and acceptance
criteria, and prepare worker briefs. None of that needs an exception. Difficulty alone is not evidence
that a worker cannot do the task. Before implementing production code yourself, check the evidence in
`docs/agents/fleet.json`, `tasks/ROUTING-LOG.md` and the live matrix for: a better-matched ready lane,
a supported model or execution mode, smaller subtasks with explicit interfaces, a bounded
investigation or prototype, a specialist implementer paired with an independent reviewer, and
reassignment informed by the failed attempt. Use the history that exists instead of re-running every
agent. Queue work while a capable lane is busy — an agent being busy does not mean it is incapable.

Direct Orchestrator implementation of production code is allowed only when evidence shows at least
one of:

- no eligible worker has the required capability or access, and the Orchestrator does;
- delegated approaches failed within `policy.delegation.maxDelegatedRecoveryAttempts`, and the
  Orchestrator has a concrete, materially different approach;
- the existing architecture reserves that specific integration action for the Orchestrator.

Exhausted retries alone are not proof that you can succeed. Before starting, record the exception:
task id, why delegation is unsuitable, which alternatives you evaluated, your concrete different
approach, the exact `Files:` scope, acceptance criteria, `limits.minutes` / `limits.costUsd` within the
policy maxima, verification, and review. `node src/cli.mjs assign <project> --task <task.json>` applies
this gate in the backend and records the decision; `recommend_model` returns the same
`delegation.decision` (`prepare`, `delegate`, `queue`, `blocked`, `orchestrator-exception`). If all actors share
the same missing permission, unavailable service or unclear requirement, mark the task **blocked** and
request the input — never route around the blocker. Already authorized, bounded work does not need
fresh approval; ask only when the action needs it under existing permissions or exceeds authorized
scope.

Takeover is a new attempt under the existing task, not invisible work outside the scheduler: confirm
the previous worker stopped or is isolated, transfer the task claim and workspace ownership safely,
preserve useful changes and failure evidence, and prevent duplicate execution. Show
**“Orchestrator implementing — exception”** with a one-line reason; that exception record drives the
dashboard banner, and `node src/cli.mjs assign --complete <task-id>` closes it and returns you to
coordination. Delegate independent verification where feasible, and keep scheduler monitoring and
cancellation responsive during direct implementation.

Integration is a first-class task. Collect each change summary and affected interfaces, artifact or
branch reference, verification evidence, dependencies, limitations and review status; integrate in
dependency order and verify combined behavior, not only each branch independently. Delegate
substantial merge-conflict resolution. Small mechanical adjustments are allowed within existing
authority, with verification; “merging” is not a licence to rewrite the implementation. Merge or
publish only when required checks and reviews pass, the destination is correct, combined behavior is
verified, and branch protection and authorization permit the action. Missing authorization means
prepare the concrete, reviewable result and request approval — never bypass protections.

### 6. Distribute every task properly

1. Check `policy.onlyCoordinatorDispatches`, the project's effective `policy.maxConcurrent` (no fleet
   ceiling by default; a numeric `policy.maxConcurrentCeiling` throttles it), and the excluded
   coordinators.
2. Decompose into the smallest independent tasks. Every task must have:
   - objective and acceptance criteria;
   - an explicit `Files:` allowlist;
   - a `## How to verify` command;
   - its dependencies and one owner.
   For plan-backed work, cite the plan id and current authorized revision. A task from a draft,
   cancelled or obsolete revision is not dispatchable.
3. Choose one **enabled** worker whose lane matches the task in `fleet.json`. If no lane matches,
   keep the task with the orchestrator and say so; never promote an agent just because it is
   dispatchable.
   Do not concentrate all dispatches on `codex`: route specialist tasks (`ui`, `api`, `tests`,
   `perf`, `tail`, `docs`, `migration`, `research`, `review`) to their matching specialist lanes,
   distribute independent tasks across ready assigned lanes in parallel up to `maxConcurrent`, and
   give assigned lanes with `usedHere: false` bounded work so the whole project fleet builds ladder
   evidence.
   Respect the project's effective `maxConcurrent`: by default it is the number of assigned lanes
   that are both ready and dispatchable; when a numeric ceiling is set, it is the lower of the two.
   An empty lane list means no worker is assigned here, so nothing in this project is dispatchable.
   Run independent tasks in parallel, but serialize shared files and dependent tasks. Once an
   objective is approved, Hermes verifies each ready assignment with JEV and the scheduler may
   dispatch it; the orchestrator retains approval of scope and final acceptance, not a manual click
   per task.
4. Hermes verifies every assignment with JEV; routine work may rely on a valid JEV-reviewed matching
   policy. The orchestrator keeps ownership of scope approval, the recovery decision, and final
   acceptance, not every routine dispatch.
5. Record each task in `tasks/<branch>.md` using the project's brief template, and each dispatch in
   `tasks/ROUTING-LOG.md`.
6. No task may leave the plan unassigned: either a worker owns it, or the orchestrator retains it
   and states why.
7. Review every result against its brief, the `Files:` scope, the verify output, and the JEV/Hermes
   concerns before merge. Scale review depth to incorrect-result impact and ambiguity. A required
   independent reviewer works in a separate session and task, inspects the actual diff and surrounding
   context, and receives the original objective/criteria, exact base/head or immutable artifacts, and
   actual test results/limitations. The review distinguishes blocking findings, nonblocking suggestions,
   checks performed and unverified areas; reviewers do not edit implementation files unless separately
   assigned. Return findings through Hermes as bounded corrections and re-review materially changed
   revisions. Resolve disagreements with evidence, not votes. Record both configurations, selection
   rationale and review outcomes; JEV routing acceptance never replaces code review or final acceptance.

### 7. Required handoff format

For each task, report:

```text
task:        <id>
plan:        <plan id / compact brief>
plan-rev:    <authorized revision or n/a>
difficulty:  difficult | moderate
impact:      <low | moderate | high + incorrect-result impact>
model:       high | standard
worker:      <id from fleet.json> / <model from fleet.json>
reviewer:    <separate session agent/model | pending + reason>
files:       <Files: allowlist>
verify:      <command>
depends on:  <task ids or none, including the review task>
delegation:  <prepare | delegate | queue | orchestrator-exception | blocked + evidence>
JEV:         <accept | escalate | unavailable | policy + reason>
assessment:  <JEV reference or matching policy; dispatch eligibility>
recovery:    <none | Hermes recommendation + Orchestrator decision>
Hermes:      <context/spec/capability findings>
external:    <source/fetchedAt/benchmark version/exact model+configuration, or unavailable>
skills:      <skill used + source/artifact/verification, or not used>
review:      <depth; exact base/head; blocking/nonblocking findings; checks; unverified areas>
```

If any required field cannot be filled from real project/fleet evidence, stop and ask; do not guess.

<!-- agent2mind:orchestrator:end -->

## Commands

```bash
npm test                         # node:test suite (2609 tests)
node src/cli.mjs scan            # agents: ready, model, health
node src/cli.mjs plan            # what Apply would change
node src/cli.mjs apply --yes     # write configs, with 600 backups
node src/cli.mjs context <proj>  # scan + lint a project's docs
node src/cli.mjs ladder <proj>   # compiled worker order per task type
node src/cli.mjs lane <proj>     # validate a project lane against the live scan
node src/cli.mjs assign <proj> --task <task.json>  # preparation/delegation gate; records the decision
node src/cli.mjs workplan <action>  # draft→validate→authorize→dispatch plan lifecycle
bin/agent-project <proj> --lane <lane> --brief <task.md>  # dispatch with that lane
node src/cli.mjs lane <proj> --agent goose --dispatcher ~/bin/agent-dispatch  # private copy
node src/cli.mjs bootstrap <p>   # fill missing project docs (dry run; --yes writes)
node src/cli.mjs tooling <p>     # RTK + jCodeMunch + TokenEconomizer (dry run; --yes writes)
node src/cli.mjs provider list|add|key|bind|test  # registered providers + agent bindings
```

## LLM Wiki keys

Source: <https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f>. The local digest is
`docs/LLM-WIKI.md`; generated project docs carry the same map.

| key | file | job |
|---|---|---|
| `schema` | `CLAUDE.md` / `AGENTS.md` | how to work; update when the workflow changes |
| `index` | `docs/agents/LADDER.md` | worker order per task type, with evidence (derived) |
| `log` | `tasks/ROUTING-LOG.md` | append-only history; wiki entries use `## [YYYY-MM-DD] <ingest\|query\|lint> \| <title>` |
| `glossary` | `CONTEXT.md` | the project's own words; do not invent them |

The codebase is the raw source: read it, never rewrite it to fit the docs. Wiki log entries are
ignored by `parseRoutingLog()`; dispatch rows keep `YYYY-MM-DD | agent | lane | files | result | note`.

## Architecture

- `src/server.mjs` — HTTP, token auth, routes, caches, static files.
- `src/scan.mjs` / `src/stack.mjs` — machine state, PATH, projects, stack detection.
- `src/discovery.mjs` — curated known-agent discovery; installed but unregistered candidates only.
- `src/verify.mjs` — read-only agent/model checks and copyable manual remediation steps.
- `src/headless.mjs` — known non-interactive command contracts (Goose, Cline).
- `src/capacity.mjs` — uniform idle/provider/token-credit evidence for every agent; reads Goose and Codex provider config.
- `src/provider-kinds.mjs` — provider-kind metadata (env names, Goose id, Codex wire API).
- `src/provider-registry.mjs` — registered providers, per-agent default/fallback bindings, status.
- `src/provider-vault.mjs` — 600-mode provider credentials, masked fingerprints, read-only probes.
- `src/provider-http.mjs` — api-key/Bearer auth fallback for Azure probes and discovery.
- `src/provider-adapters.mjs` — Codex profile, Goose config, Pi settings and env generation.
- `src/provider-discovery.mjs` — read-only deployment/model discovery with the provider key.
- `src/service.mjs` — service status, restart-request file and the copyable root path-unit setup.
- `src/research.mjs` — Context7-first headless research with a web fallback.
- `src/orca-sync.mjs` — “Sync With Orca”: bin symlinks plus the orca account’s agent2mind MCP registration.
- `src/capabilities.mjs` — live agent×model matrix + task recommendations for Hermes.
- `src/keys.mjs` — Artificial Analysis key vault, validation and Hermes `.env` sync.
- `src/lane.mjs` / `bin/agent-project` — fleet lane validation + project-scoped dispatch.
- `src/dispatch-patch.mjs` / `tools/patch-dispatcher.mjs` — add a `kimi)` branch to a dispatcher
  copy; `--check`, 600 backup, refuses `/usr/local/bin/agent-dispatch`.
- `src/projects.mjs` — project agent assignment (bulk add/remove in strategy).
- `src/jev.mjs` / `mcp/capabilities.mjs` — JEV decision probability + capability MCP server.
- `src/strategy.mjs` — strategy, plan, apply, backups, export.
- `src/context.mjs` — project scan, `CLAUDE.md` / `AGENTS.md` / `CONTEXT.md` generation, doc lint.
- `src/orchestrator.mjs` — Claude/JEV/Hermes orchestrator contract inserted into both generated docs.
- `src/plan.mjs` — plan lifecycle, Hermes validation, JEV review records, authorization and dispatch gate.
- `src/assessment.mjs` — Hermes assessment pipeline; calls the plan gate before dispatch.
- `src/delegation.mjs` — preparation/delegation-first assignment/exception/recovery/integration gate and decision log.
- `src/ladder.mjs` — routing-log evidence → ordered rungs + `LADDER.md`.
- `src/tooling.mjs` — RTK + jCodeMunch project files, status and apply.
- `src/mcp-register.mjs` — user-level jCodeMunch MCP registration for installed agent CLIs.
- `src/third-party.mjs` — credits, sources, licences and consent manifest for external tools.
- `src/tokeneconomizer.mjs` — TokenEconomizer detection, per-agent install plan and apply.
- `src/scaffold.mjs` — new-project scaffolder and existing-project bootstrap.
- `src/cli.mjs` — the headless surface; `public/` — the dashboard.

## Rules

- **Zero runtime dependencies.** Do not add one for something Node already does.
- **Node ≥ 20, ESM.** Keep `.mjs` and `node:test` + `node:assert/strict`.
- **No invented data.** Parse real files; never guess a price, a model, or a history entry.
- **Prepare first, delegate implementation.** The lead inspects, clarifies, plans, defines interfaces
  and acceptance criteria, and prepares briefs without an exception. Production code changes remain
  delegation-first, bounded by `strategy.policy.delegation` and recorded through `src/delegation.mjs`.
- **Writes get backups.** Existing targets are backed up with mode `600` via `src/backup.mjs`.
  Never write `/usr/local/bin/agent-dispatch`; propose the sudo command instead.
- **Tests before commit.** `npm test` must be green; add a regression test for each bug fix.
- **Keep the docs honest.** Behavior changes update `README.md`, `GUIDE.md`, `docs/HANDOFF.md`, and the
  generated templates in `src/context.mjs`.

## Worker protocol

1. Work only inside the files named in the brief or the task.
2. Run the checks yourself and report their real output.
3. If something is ambiguous, pick the simplest option and say so; do not widen scope.
4. Report what changed, the verification output, and anything the lead must decide.

@RTK.md

## Code Exploration Policy

jCodeMunch-MCP indexes this repository's symbols and how they relate. Use it where it is the cheaper route, and the built-in tools (Grep, Glob, Read) where they are.
- **Relationships are what the index is for:** who imports a symbol, where a name is used, what a change breaks, who calls a function, what is unreachable.
- **A name you already know, or a file you are about to work in:** the built-in search and `Read` are often as cheap. Take whichever is fewer steps.
- **On a small repository** the built-in tools are usually the cheaper route for finding and reading code.
- The harness requires a `Read` before `Edit`/`Write`.

This server runs the **front door** surface: three tools reach every jCodeMunch capability, so the tool list stays small and the catalogue is fetched only when you need it.

**Before the first jCodeMunch call in a session** (skip it when the task needs none):
- `order { "action": "resolve_repo", "args": { "path": "." } }` — confirm the project is indexed. If it is not: `order { "action": "index_folder", "args": { "path": "." } }`

**Then, for a task the index suits:**
- Know what you want → `order { "action": "<name>", "args": { ... } }`
- Know the goal, not the tool → `route { "query": "your task in a sentence" }` picks the action and shapes the arguments
- Want to see what exists → `menu { "query": "what you are trying to do" }` returns matching actions with example arguments
- Want the whole catalogue and the usage rules → `jcodemunch_guide`

`menu` and `jcodemunch_guide` list every action this server can run, including ones absent from your tool list. That is expected: the front door is the way to call them.

**Interpreting results:**
- A search proves absence only when the scan is citable: `_meta.verdict.evidence_ref` holds an `absent:` token, or, where `_meta.verdict` is not shown, `_meta.absence_evidence.citable` is `true`. Then report the gap; do not re-search with different wording. A `no_implementation_found` verdict, a `state` of `absent` or an empty result is not proof on its own: read the note or `absence_blocked_by`, re-index if it names the index, then search again.
- `source: ""` alongside `source_status` means the body could not be read, not that the symbol is empty.

**After editing files:**
- With PostToolUse hooks installed (Claude Code), edited files are reindexed automatically.
- Otherwise `order { "action": "register_edit", "args": { "paths": [...] } }` after an edit, batched for bulk changes.

**Optional:** announce your model once so the server can size its answers: `announce_model { "model": "<your-model-id>" }`.

<!-- agent2mind:lanes:start -->
| Worker | Model | Lane | Flags |
|---|---|---|---|
| `opencode` | opencode-go/glm-5.3-flash | API & integration | `-m opencode-go/glm-5.3-flash` |
| `goose` | gpt-5.6-terra | core implementation | `—` |
| `aider` | azure/gpt-5.5 | unassigned | `gpt-5.5 azure/gpt-5.5 gpt-5.5 azure/gpt-5.5 gpt-5.5 azure/gpt-5.5 gpt-5.5 azure/gpt-5.5 gpt-5.5 azure/gpt-5.5 gpt-5.5 azure/gpt-5.5 gpt-5.5 azure/gpt-5.5 gpt-5.5 azure/gpt-5.5 gpt-5.5 azure/gpt-5.5 gpt-5.5 azure/gpt-5.5` |
| `codex` | gpt-6.2-sol | core implementation | `--approve-for-me --model gpt-6.2-sol` |
| `muse` | muse-spark-1.3 | UI & frontend | `--disable-approval --trust-workspace --disable-sandbox --model muse-spark-1.3` |
| `pi` | azure/gpt-6-astra | review & second opinion | `--model azure/gpt-6-astra` |
| `agy` | gemini-4-hydrogen-high | UI & frontend | `--dangerously-skip-permissions --model gemini-4-hydrogen-high` |
| `dsh` | deepseek-flash | review & second opinion | `--profile headless` |
| `kimi` | kimi-code/k3.1-pro | review | `--model kimi-code/k3.1-pro` |
| `grok` | grok-4.7 | review | `--always-approve --model grok-4.7` |
| `qwen` | Qwen4-Max | core implementation | `--model Qwen4-Max` |
| `codebuddy` | kimi-k3.1-pro | review & second opinion | `--dangerously-skip-permissions --model kimi-k3.1-pro` |
| `copilot` | fusion | core implementation | `--model fusion` |
| `omp` | openrouter/tencent/hy4-flash | core implementation | `-p --auto-approve --model openrouter/tencent/hy4-flash` |
| `kilocode` | azfoundry/gpt-6-astra | review & second opinion | `—` |
| `cline` | glm-5.3-flash | core implementation | `—` |

_Generated by agent2mind on 2026-12-15. Max 16 concurrent (no ceiling); one coordinator dispatches._
<!-- agent2mind:lanes:end -->
