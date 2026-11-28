# Orchestration policy — agent2mind

**Status:** canonical. `AGENTS.md` and `CLAUDE.md` in this project point here. Every fleet project gets
its own copy of this file; the copy is the project contract, not a second source of truth.

**Applies to:** the Orchestrator (the human/Claude lead), Hermes (plan validation, assignment
verification and delivery), JEV (independent suitability and decision assessment), and every worker
agent. It applies to both the
`mlk` checkout (Claude Code TUI) and the `orca` checkout (Orca / the service account), and to the
runtime rules injected into the Hermes profile's `agent.coding_instructions`.

Failure recovery follows the recovery ladder below (decided by the user on 2026-11-18; project default
and unknown-cause reassignment added 2026-11-23): Hermes may retry or redirect a failed task **only**
inside a pre-authorization — the task's own `authorization.recovery`, or the project's
`fleet.json policy.recovery` — and only for an infrastructure failure or an unknown cause that left no
commits. Task failures, killed runs, partial work and exhausted budgets return to the Orchestrator, who
acts as the last resort. This policy also supersedes the
earlier reading of “direct implementation is exception-only” that treated planning, investigation and
brief preparation as implementation. Preparation is a normal Orchestrator duty; production code
changes remain delegation-first.

## Where the lasting rules live

| Location | What belongs there |
|---|---|
| Root `AGENTS.md` | Shared repository rules and coordination responsibilities for agents that read it. |
| Root `CLAUDE.md` | Claude Code instructions pointing to the same coordination policy. |
| `docs/orchestration-policy.md` | This canonical policy: plan-first preparation, decision ownership, assignment verification, completion, failure return, escalation, and stopping conditions. |
| Hermes profile `agent.coding_instructions` | The runtime rules injected from `docs/hermes-supervisor-instructions.txt`; this is the copy Hermes actually loads. |
| Backend scheduler | The code that checks capacity, claims tasks, records assessments, and dispatches work. |
| Individual task brief | Each worker’s specific assignment, `Files:` allowlist, acceptance criteria, and verification command. |

A rule that only exists in a chat prompt is not a lasting rule. Put it in one of these places, and keep
the backend scheduler as the thing that enforces dispatch behavior. Root `AGENTS.md` and `CLAUDE.md`
must both point here; the Hermes profile must carry the injected runtime rules. A link alone is not
proof that a runner loaded the file. Verify the runner’s instruction-loading path, and start a new
session after changing the contract.

## Decision ownership

The system works only when each actor stays in its lane. Recommendations, authorizations, and
approvals are different things and must be labeled as such.

| Actor | Owns | Does not own |
|---|---|---|
| **Orchestrator** (human / Claude lead) | The objective and acceptance criteria, preparation (inspection, clarification, investigation, the plan, interfaces, acceptance criteria and worker briefs), the structured task decision, priorities and dependencies, scope changes, the recovery choice, acceptance of the result, and escalation to the human. | Routine dispatch, assignment verification, or production implementation except through the recorded exception path. Preparation is coordination, not an implementation exception. |
| **Hermes** | Plan feasibility and executability checks; capacity, availability, dependency, workspace-ownership, and integration-health checks; JEV suitability review; dispatch from an authorized plan revision; execution monitoring; completion validation; reliable reporting and delivery. | Deciding scope, writing the plan, retrying a failure, replacing a worker, broadening permissions, or weakening acceptance criteria. |
| **JEV** | Independent assessment of whether the selected agent, model, and supported execution mode fit the task and acceptance criteria; review of plan decisions the policy requires; advice on failure cause and recovery options. | Dispatch, implementation, scope authorization, or authorizing recovery. JEV acceptance is evidence, not permission. |
| **Workers** | Implementation and task-specific verification, reviewable changes, and concise handoffs. | Expanding the objective, rewriting the plan, dispatching other workers, or merging. |

A conversational answer that requires no execution does not need a worker task. Every executable task
must pass through Hermes’s assignment process. The Orchestrator must not routinely bypass Hermes and
dispatch directly to workers.

## Standard task flow

For nontrivial executable work:

1. The user objective or question reaches the Orchestrator.
2. The Orchestrator prepares: inspects the code and relevant documentation, clarifies the objective and
   constraints, investigates architectural relationships, writes the plan, defines interfaces and
   acceptance criteria, and prepares worker briefs.
3. Hermes validates executability: brief completeness, dependency consistency, file conflicts,
   eligible project lanes, supported agents/models/flags, capacity, permissions, verification
   feasibility, and relevant prior decisions or failure evidence.
4. Hermes obtains JEV assessment for the decisions the canonical policy requires; routine work may
   use a valid JEV-reviewed matching policy.
5. The Orchestrator resolves blocking findings and records why material recommendations were accepted
   or rejected, then authorizes an explicit plan revision within the user-approved scope.
6. Hermes rechecks dynamic conditions and dispatches ready tasks from that authorized revision.
7. The agent executes and returns evidence.
8. Hermes validates the completion requirements.
9. The Orchestrator accepts the result, amends the plan, or decides the next action.

A small, well-understood task may use a compact brief instead of a full plan. It still needs an
objective, an explicit `Files:` allowlist, acceptance criteria, a verification command, and one owner.
The backend gate in `src/plan.mjs` applies to plans; the delegation gate in `src/delegation.mjs` still
applies to every executable assignment.

Steps 2–9 are one plan and task identity. Attempts, assessments, approvals and results are linked to
the plan revision that produced them, never recreated as an unrelated plan.

## Plan-first preparation and dispatch

### Preparation is not implementation

The Orchestrator may directly:

- inspect the code and relevant documentation;
- clarify the objective and constraints;
- investigate architectural relationships;
- write the implementation plan;
- define interfaces, dependencies and acceptance criteria;
- prepare worker briefs and verification requirements;
- review Hermes/JEV findings and revise the plan;
- review and integrate completed results within existing authority.

These are normal coordination duties and do not require a direct-implementation exception. Production
code changes remain delegation-first. Calling work “preparation” must not become a way to implement
the feature without delegation: a preparation record that changes production code is invalid, and any
executable investigation needs a clear scope, owner, budget and deliverable.

Where the host environment offers optional skills, they are aids, not authority:

| Stage | Skill to consider | Result |
|---|---|---|
| Clarify an ambiguous objective | `superpowers:brainstorming` | Agreed design, constraints, open questions |
| Prepare execution | `superpowers:writing-plans` | Tasks, file scopes, dependencies, verification |
| Investigate a failure | `superpowers:systematic-debugging` | Evidence-based diagnosis |
| Review results | `superpowers:requesting-code-review` | Review findings |
| Confirm completion | `superpowers:verification-before-completion` | Verification evidence |

A skill result is an input to the plan. It does not authorize scope, replace Hermes validation, satisfy
JEV, or accept a result.

### Write a reviewable plan before dispatch

Use the repository’s existing plan and task-brief conventions (`tasks/TEMPLATE.md` and the project’s
plan documents). Do not create a second planning system. For nontrivial objectives, record:

- objective and intended user-visible outcome;
- current implementation evidence;
- in-scope and out-of-scope work;
- proposed approach and affected interfaces;
- assumptions, unresolved questions and risks;
- task breakdown and dependency order;
- an explicit `Files:` allowlist for each task;
- required capabilities and supported execution constraints;
- acceptance criteria and verification commands;
- integration and review requirements;
- completion and stopping conditions.

A compact brief is sufficient for a small, well-understood task. Scale preparation to complexity.
Distinguish confirmed facts from proposals. Do not invent worker availability, model capabilities, or
test results. “Firm” means clear acceptance criteria and executable assignments — not that every
detail must be known before work starts.

### Plan lifecycle

Every plan has a stable ID and an integer revision. Preparation and execution states:

`clarifying → planning → draft → validating → decision-review (when required) → ready → authorized → executing → verifying → accepted`

with `needs-revision`, `blocked` and `cancelled` as paused or terminal states. Tasks, assessments,
approvals, attempts and results cite the plan revision they belong to. JEV assessment is tracked
separately with `required`, `pending`, `accepted`, `escalated`, `unavailable`, or `policy` (a valid
prior JEV-reviewed matching policy).

Each transition references the relevant plan revision, task or evidence. These distinctions are not
cosmetic:

- a saved plan does not imply validation;
- validation does not imply execution authorization;
- dispatch does not imply execution started;
- successful execution does not imply acceptance.

Saving a draft never triggers dispatch. Submitting a plan records it for Hermes validation. A revision
bump invalidates the previous execution authorization; a stale revision can never launch a task.

### Skills assist, the policy authorizes

Use applicable installed skills to improve preparation, diagnosis, review and verification. Read the
selected `SKILL.md` before applying it; do not assume its behavior from its name. A good default set is
brainstorming for ambiguous requirements, writing-plans for implementation plans and bounded worker
briefs, systematic-debugging for failure investigation, and code-review or verification skills for
acceptance evidence. Scale the workflow to the task: a small, clear fix may need only a concise brief,
not an extensive design exercise.

Skills guide the work. This policy and the backend remain authoritative for scope, permissions,
ownership, scheduling, recovery and task state. A skill must not create a competing scheduler,
independently dispatch the same assignments, or invent approval. Hermes remains the dispatch owner.
When a skill calls for approval, determine whether that approval is already satisfied and whether a new
decision is actually required; silence is not approval.

Record what was actually used: the skill, its source, the resulting artifact, unresolved findings and
verification evidence. Do not mark a stage complete merely because a skill was invoked. If a required
skill is unavailable, report that explicitly and follow the permitted fallback; never claim it ran.
Keep reusable skill instructions in their installed skill files, project plans and task evidence in the
project, and operational lifecycle state in the backend so it survives chat restarts and dashboard
closure.

### Hermes validates executability

When the Orchestrator submits a plan, Hermes checks:

- completeness of task briefs and acceptance criteria;
- dependency consistency and absence of cycles;
- file conflicts and workspace isolation;
- eligible project lanes from the local `docs/agents/fleet.json`;
- supported agents, models, flags and execution modes;
- availability, capacity, permissions and resource limits;
- verification feasibility in the intended environment;
- relevant prior decisions and failure evidence.

Hermes proposes agent/model assignments using the existing capability and evidence workflow. Findings
are classified as **blocking** (execution cannot safely or correctly proceed) or **advisory** (useful
improvement without preventing execution). A rejection returns concrete revisions or alternatives, not
a vague no. Busy qualified lanes cause queuing, not a blocking finding.

### JEV checks the relevant decisions

Hermes submits high-impact, ambiguous, expensive or otherwise policy-required decisions to JEV with the
objective and acceptance criteria, proposed approach, candidate assignments, local capability evidence,
relevant external evidence and its freshness, and the risks and uncertainties. Routine assignments may
use a valid JEV-reviewed matching policy where the canonical policy permits it; there is no mandatory
external call for every trivial task.

JEV provides assessment evidence, not scope authorization. An unavailable or failed required check
remains unverified and follows the existing escalation policy. Silence is never approval.

### The Orchestrator finalizes the plan

The Orchestrator resolves blocking findings and records why material recommendations were accepted or
rejected. A plan is ready when:

- scope and deliverables are clear;
- every executable task has an owner or a justified queued assignment;
- dependencies and file boundaries are valid;
- required assessments are satisfied;
- verification is feasible;
- no unresolved blocking decision remains;
- existing authorization covers execution.

The Orchestrator may finalize work already authorized by the user without requesting repetitive
approval. Ask the user only when a decision requires new scope, permission, a material unresolved
tradeoff, or another existing human-approval requirement. Bound revision rounds; escalate a specific
unresolved decision instead of looping.

### Hermes dispatches the authorized revision

Record explicit execution authorization for the plan revision. Before each dispatch, Hermes rechecks
dynamic conditions: agent availability and capacity, current model/configuration, dependencies,
workspace ownership, permissions, and cancellation or pause state. Dispatch ready, independent tasks
within concurrency limits. Queue dependent or temporarily unavailable assignments.

Do not dispatch from an obsolete plan revision. Do not duplicate tasks when the same authorization is
received again. If only availability changed, adjust scheduling within existing authority. If scope,
approach or required capability materially changed, return the affected task to the Orchestrator.

### Learning and failure during execution

The plan may evolve as evidence arrives. Workers report discoveries without silently expanding scope.
Hermes identifies affected tasks and requests a bounded plan amendment. Pause only the tasks affected by
the changed assumption; continue independent authorized work where appropriate. Completed work is
preserved and cited by revision; it is not redone because a later task changed.

On confirmed failure: preserve artifacts and evidence, then classify the failure from the worker's own
output and exit status (`classifyFailure` in `src/delegation.mjs`, first match wins):

| Class | Typical signal | Recovery | Who decides |
|---|---|---|---|
| `auth` | 401, UNAUTHENTICATED, re-login | mark the lane unavailable, tell the user, redirect | Hermes, if pre-authorized |
| `credits` | 402, quota, out of credits | redirect to another eligible lane | Hermes, if pre-authorized |
| `context` | context length exceeded | redirect to a lane with a known larger context | Hermes, if pre-authorized |
| `rate_limit` | 429, rate limit, at capacity | retry the same worker after a short reset (≤ 15 min), otherwise redirect | Hermes, if pre-authorized |
| `network` | DNS, connection reset, 502/503/504 | one retry on the same worker after backoff, then redirect | Hermes, if pre-authorized |
| `timeout` | agent-dispatch exit 124 | with commits: continue on the same worker; without: redirect | Hermes, if pre-authorized |
| `task` | tests, types, lint, scope | never redirected; needs a fix spec | Orchestrator |
| `unknown` | no known signal (token capacity, a dropped connection the log does not name) | no commits: redirect once per budget step to another idle lane; with commits: stop and report | Hermes under `policy.recovery.unknown: reassign`, else Orchestrator |
| `killed` | exit 137/143 | stop and report | Orchestrator |

Hermes acts without asking only when **all** hold: a recovery budget applies — the task package's
`authorization.recovery.maxAttempts` (1 or 2; `0` turns recovery off for that task), or, when the task
does not set it, the project's `docs/agents/fleet.json` `policy.recovery.maxAttempts` (agent2mind
writes `{ "maxAttempts": 2, "unknown": "reassign" }` by default; override per project in the strategy
with `projects.<name>.policy.recovery`) — the task is not high-impact, the recovery budget is not
used up, and the class routes to the same worker or to a lane that passes local eligibility. Redirect
targets come only from the project's own lanes, chosen with registry evidence and checked by JEV with
the real values; the failed worker's run is stopped before the next attempt starts, so two workers never
hold the same files. Every automatic recovery is recorded as an `orchestrator.decision` by
`hermes (pre-authorized by …)`, with the failure class, its signal and the capability snapshot. The
Orchestrator is told every time: an info `supervision.report` with status `auto-recovered` lands in the
coordination inbox (`coordination_inbox`), and a line
`date | from->to | lane | files | auto-reassigned | class: reason (hermes, authority)` is appended to
`tasks/ROUTING-LOG.md` when the project keeps one. A used-up budget comes back as a high-severity report
awaiting the Orchestrator's decision.
Otherwise Hermes and JEV prepare the recovery recommendation and the Orchestrator decides.
Direct Orchestrator implementation remains a recorded last-resort exception. Preparing or revising the
plan is not such an exception. Cancellation prevents further dispatch and never triggers recovery.

### Backend enforcement

Documentation alone is insufficient. In the agent2mind backend, `src/plan.mjs` implements the
lifecycle, validation, authorization and dispatch gate; `src/assessment.mjs` calls that gate before
Hermes dispatches; the `workplan` CLI (run from the agent2mind checkout) and the coordination records
expose the plan revision, findings, assessments and authorization. The
backend tests must prove that drafts, stale revisions, missing acceptance criteria, missing required
assessments and cancelled plans cannot dispatch, while already authorized work does not ask the human
again and duplicate authorization cannot duplicate execution.

## Orchestrator decision package

For each executable task, the Orchestrator provides:

| Field | What it states |
|---|---|
| Objective and expected deliverable | What must be true when the task is accepted. |
| Scope and exclusions | The files, interfaces, environments, and actions in scope; what is explicitly out. |
| Acceptance criteria | The checks the result must satisfy, distinct from “the worker said done”. |
| Priority and dependencies | Ordering, prerequisites, and what may proceed in parallel. |
| Required capabilities | Lanes, models, execution modes, or specialist skills the task needs. |
| Applicable permissions and execution limits | What the agent may do, and the time/cost/concurrency bounds. |
| Verification and review requirements | The commands to run and the independent review the result needs. |

Hermes may clarify the package or propose decomposition. It must not silently change the objective or
expand the scope. A material scope change goes back to the Orchestrator, and then to the human if it
changes the approved objective or acceptance criteria.

## Assignment verification: Hermes and JEV

### Hermes checks

Before dispatch, Hermes verifies:

- capacity and current availability;
- dependencies, including prerequisite tasks and required reviews;
- workspace ownership and isolation;
- integration health and connectivity;
- that no active assignment already owns the task;
- that configured concurrency and spending limits permit execution;
- that task classification reflects the actual codebase surface (`ui`, `api`, `tests`, `perf`, `tail`,
  `docs`, `migration`, `research`, `review`, or `core`) instead of defaulting everything to `core`, so
  specialist and under-utilized assigned lanes (`usedHere: false`) receive work matching their lane and
  configured model rather than concentrating every dispatch on `codex`.

### JEV assesses

JEV assesses whether the selected agent, model, and supported execution mode fit the task and its
acceptance criteria. It reports capability evidence, suitability, constraints, and uncertainty. JEV is
not a dispatcher and does not authorize recovery.

### Assignment assessment record

Every task carries an assessment record:

| Field | Content |
|---|---|
| Selected agent and configuration | Agent id, lane, model, flags, and execution mode. |
| Capability evidence | The matrix or routing-log evidence that the agent can do this work. |
| Suitability rationale | Why this agent/model/mode fits the task and acceptance criteria. |
| Constraints or uncertainty | Capacity, permission, context, workspace, or review limits. |
| JEV assessment reference | The fresh check id, or the valid JEV-reviewed matching policy that covers this routine assignment. |
| Dispatch eligibility | `eligible`, `queued`, `held`, or `not-eligible`, with the reason. |

For routine work, a valid JEV-reviewed matching policy may satisfy the assessment without a new model
call. Reuse it only while the task requirements and fleet state still match.

Reevaluate the assignment when:

- task requirements or acceptance criteria change;
- fleet configuration, lanes, models, or permissions change;
- an agent’s observed capability or health changes;
- relevant failure evidence appears.

Do not dispatch an uncertain assignment without either a suitable assessment or an explicit
Orchestrator exception within existing authority. If no agent qualifies, Hermes reports the gap and
recommends options to the Orchestrator; it does not dispatch an unsuitable agent to keep a lane busy.

## Capability-based implementation and independent review

Implementation and review are separate responsibilities. Select both from task requirements, risk,
current local availability and evidence, not from a fixed preference for the most expensive model or
the highest general leaderboard rank.

### Classify the work and match capability first

Before choosing an implementer, the Orchestrator records:

- task type and required capabilities, tools, permissions and environment;
- complexity and ambiguity;
- the potential impact of an incorrect result;
- verification requirements and feasible deterministic checks;
- required review depth and any specialist review the risk justifies.

A small code change can still be high-risk. File count, lines changed and estimated effort do not by
themselves determine the task's risk or review depth.

Hermes first filters candidates using the current project `fleet.json` and live capability matrix:
assigned and enabled lane, supported model and flags, required tools and permissions, environment,
capacity, and workspace compatibility. Only among qualified candidates does it compare relevant local
outcomes, current external evaluations, latency and cost. A faster or more economical model is suitable
for bounded routine work only when it meets the same capability requirements; policy-required reviewer
or implementer strength is never silently downgraded. Unknown capability, availability or price stays
unknown.

Use the configured Artificial Analysis MCP for relevant available evaluations, model configuration,
speed and pricing evidence, with modelgrep as supplementary evidence through the existing integration.
Record source, `fetchedAt`, benchmark version, exact model and configuration, and reuse fresh cached
evidence. Prefer task-relevant metrics over a general intelligence ranking: coding benchmark strength
does not prove security-review skill, domain expertise or reliable defect detection. Evidence repeated
by multiple aggregators is not independent confirmation. External rankings never override project
assignment, local availability, permissions or verified tool support.

### Assign an independent reviewer

Work requiring independent review gets a separate reviewer session and task, linked to but distinct
from the implementation attempt. Reserve that capacity while planning substantial work and put review
in the task dependency graph; it is not an optional step after implementation.

The reviewer needs sufficient capability for the change's complexity and risk. For complex or
high-impact work, prefer a qualified model with strong task-relevant evidence and demonstrated review
performance. A different model family can add a useful second perspective, but diversity alone does
not establish competence; the same model in an independent session may be appropriate. The
implementer's self-check never counts as the required independent review. Reviewers inspect evidence
and report findings; they do not modify implementation files unless that work is separately assigned.

Scale review effort to the work:

- **Routine, low-impact:** required automated checks and focused review proportional to the change.
- **Moderate:** independent review of correctness, scope, edge cases and tests.
- **High-impact or ambiguous:** strong relevant reviewer capability, explicit examination of failure
  modes and affected interfaces, and additional specialist review when justified by the risk.

Use deterministic tools for formatting, compilation, static checks and test execution. Do not spend
model calls merely to repeat checks code can perform reliably.

### Give the reviewer an evidence-based brief

The review brief contains:

- the original objective and acceptance criteria;
- the approved `Files:` scope;
- exact base and head revisions or immutable artifact references;
- the diff and relevant surrounding context;
- test commands and their actual results;
- dependencies, assumptions and known limitations.

The reviewer inspects the work directly rather than accepting the implementer's summary. Review output
distinguishes **blocking findings**, **nonblocking suggestions**, **checks actually performed**, and
**unverified areas and limitations**. Each finding should include a location, concrete failure
scenario, impact and supporting evidence where possible. “No findings” is not a guarantee of
correctness.

### Resolve findings and re-review the new revision

Every review writes a structured verdict file, `tasks/reviews/<name>.verdict.json`, in addition to its
report, so the loop can accept on a clean verdict without parsing prose. The schema is the PRD T25 row
in `docs/prd/2026-11-27-autonomous-loop.md`, and `docs/review-verdict.md` once that document exists.

Resolve each finding by severity rather than case by case:

- **blocking** → send back to the same worker as a bounded correction; re-review of the new revision
  is required.
- **should-fix** that is small and inside the brief's `Files:` → send back to the same worker. The
  Orchestrator may accept without a full re-review when the fix is exactly the reviewer's suggestion,
  and records that decision.
- **should-fix** otherwise → a follow-up task linked to the review.
- **note** → recorded only; no action is required.

Send actionable findings back through Hermes as bounded correction tasks. After changes, rerun
affected checks and obtain the required review of the new revision; approval for an old revision does
not carry over to materially changed code. When reviewers disagree, the Orchestrator resolves the
disagreement using evidence or requests a targeted additional review, not by majority vote alone.
Worker failure continues through the existing Orchestrator-owned recovery decision process.

### Preserve authority and track review outcomes

The Orchestrator defines review requirements and may nominate an implementer or reviewer. Hermes
validates that nomination against actual eligibility before dispatch. JEV assesses routing decisions
where policy requires it; JEV routing acceptance does not replace code review, tests or merge
authorization.

Record the selected implementer and reviewer, exact model configurations, evidence, rationale and
review outcome. Track useful local outcomes such as confirmed defects found, false-positive findings,
rework and verification results; do not reduce reviewer quality to findings count or acceptance rate.
Reviewers supply evidence, Hermes coordinates delivery and records progress, and the Orchestrator
retains final acceptance.

## Execution and completion

Hermes monitors execution, performs bounded follow-ups, and keeps the Orchestrator informed of
meaningful changes. It distinguishes:

- **Worker execution finished** — the process returned.
- **Required verification passed** — the brief’s commands ran and passed.
- **Required review accepted** — the independent reviewer approved the result.
- **Result integrated** — the change is combined and the combined behavior is verified, where
  applicable.
- **Task accepted by the Orchestrator** — the Orchestrator accepted the result against the decision
  package.

A worker saying “done” does not automatically satisfy all acceptance criteria. Continue unrelated
authorized work while a specific task awaits review or a decision.

## Failure returns to the Orchestrator

A confirmed agent failure is not a licence for Hermes to recover on its own. Hermes must:

- preserve the failed attempt and useful artifacts;
- establish that execution has stopped (a dispatched command is not a stopped worker);
- gather a concise failure summary and verification evidence;
- consult JEV about probable cause and suitable recovery options;
- send a recovery recommendation to the Orchestrator;
- mark the task **“Awaiting Orchestrator decision.”**

Hermes must not independently retry the failed task, replace its worker, broaden permissions, or
weaken acceptance criteria.

The Orchestrator chooses:

- retry with a justified adjustment;
- reassign through Hermes and JEV;
- split or clarify the task;
- resolve an authorized prerequisite;
- defer or cancel the task;
- escalate to HIL;
- perform a bounded direct implementation only under the existing last-resort policy.

Represent recovery authorization explicitly. The decision record states the task id, the chosen
option, the authority (the Orchestrator or a named preauthorized recovery policy), the scope of the
authorization, and the evidence it rests on. If a preauthorized recovery policy applies, record that
policy as the authority for the decision; do not disguise it as an independent Hermes decision.

User cancellation must never trigger recovery. Cancellation stops further retries and reassignment;
the task is preserved as cancelled unless the user explicitly restarts it.

## Human-in-the-loop escalation

Escalate to the human when:

- a required decision changes scope or acceptance criteria;
- permission or authorization is missing;
- alternatives involve a material tradeoff outside delegated authority;
- recovery limits are exhausted;
- evidence is insufficient to continue responsibly;
- an action requires human approval under existing rules.

Do not escalate routine decisions already within the Orchestrator’s authority.

Present one concise decision package:

- what failed or requires a decision;
- what has already been attempted;
- the impact on the objective;
- the recommended option and why;
- the alternatives and their consequences;
- the exact decision needed.

Keep the affected task paused while awaiting the answer. Silence is not approval. Continue independent
authorized tasks where possible; a human decision pauses only the work that depends on it.

## Resume through the same assignment path

After an Orchestrator or human decision:

1. Record the decision and its scope.
2. Give Hermes the revised instructions.
3. Hermes and JEV revalidate the assignment.
4. Release or transfer previous ownership safely.
5. Dispatch the new attempt.
6. Resume verification and reporting under the same task identity.

Preserve task identity and link all attempts. Prevent duplicate execution and protect partial work.
Apply the human decision only to its stated scope; do not treat one approval as unlimited
authorization.

## Delegation-first

The Orchestrator coordinates and integrates. Preparation (inspection, clarification, investigation,
planning, interfaces, acceptance criteria and briefs) is not takeover. The Orchestrator does not take
over production implementation merely because a task is difficult, a worker is busy, or doing it
directly looks convenient. Difficulty alone is not evidence that a worker cannot do the task.

Before proposing direct Orchestrator implementation, use the existing evidence in
`docs/agents/fleet.json`, `tasks/ROUTING-LOG.md`, and the live matrix to check for:

- a better-matched available agent (lane, model, provider, permissions);
- a supported alternative model or execution mode;
- smaller subtasks with explicit interfaces;
- a bounded investigation or prototype;
- a specialist implementer paired with an independent reviewer;
- reassignment informed by the failed attempt, after the Orchestrator authorizes it.

Use the routing log, capability snapshots, and live capacity instead of re-running every agent. Bound
exploration by the configured time, cost, and attempt limits. **An agent being busy does not mean it
is incapable**: queue the work unless an existing urgency policy justifies another choice.

### Direct implementation gate

Direct Orchestrator implementation of production code is permitted only when evidence shows at least
one of:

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
- preserve useful changes, logs, artifacts, and failure evidence;
- prevent duplicate execution.

Show **“Orchestrator implementing — exception”** with a one-line reason in the dashboard. The
dashboard reads the latest `exception` record and keeps the banner until an `exception-closed` record
or the review window passes. Delegate independent verification where feasible. When the exception
task completes, return the Orchestrator to coordination automatically. Scheduler monitoring and
cancellation stay responsive during direct implementation; one implementation session must not halt
fleet coordination.

### Blocked, not bypassed

If all actors share the same missing permission, unavailable service, or unclear requirement, mark the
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
`delegate`, `3` for `queue`, `4` for `blocked`, and `5` for `orchestrator-exception`.

`planRecovery()` in `src/delegation.mjs` ranks recovery options. It produces Hermes’s recommendation
to the Orchestrator, not authorization to dispatch: a retry or reassignment needs the Orchestrator’s
recorded decision first. `maxDelegatedRecoveryAttempts` bounds how many attempts are permitted; it is
not permission to start another one.

The backend surfaces are the `assign` CLI, the capability MCP server (`recommend_model` returns
`delegation.decision`), and `bin/agent-project` for lane validation. The instruction files, the Hermes
profile prompt, and this document reference the same policy; none replaces the backend. Editing only
prose does not change dispatch behavior, and editing only the backend does not teach the runners.

`integrationConcurrency` and `integrationOwner` are scheduler controls. `evaluateIntegration()` is
stateless: it validates the evidence for one merge or publish, not how many integrations run at once.

## Decision records

Assignment decisions, assignment assessments, recovery decisions, exceptions, and integration
outcomes are appended as one JSON object per line to `~/.config/agent2mind/assignments.jsonl`
(override with `AGENT2MIND_ASSIGNMENT_LOG`; mode 600). The default path also mirrors each record to
the repo’s `data/assignments.jsonl` (mode 644, gitignored; `AGENT2MIND_SHARED_ASSIGNMENT_LOG` moves it)
so the service-account dashboard can read the coordinator’s decisions. `assignmentRecord()` writes
assignment/exception decisions; `integrationRecord()` writes merge/publish gates with their pending
checks, reviews, and conflicts.

A record carries the timestamp, actor, task id, decision, selected agent/model, concise reasons,
requirements, outcome, and the validated exception record when one exists. When the backend record has
no dedicated field for an assessment reference or a recovery authorization, put the reference in the
task brief and the record’s evidence fields; never present a recommendation as an authorization.

Close an exception with `node src/cli.mjs assign --complete <task-id>`; the next dashboard refresh
hides the **“Orchestrator implementing — exception”** banner and returns the Orchestrator to
coordination. The account log stays private (600); the dashboard reads the mirrored repo copy (644)
and its own account log. Point `AGENT2MIND_ASSIGNMENT_LOG` at one shared file if both sides should
write the same private log instead.

Private reasoning is never recorded. The log is for inspection and audit: what was decided, on which
evidence, and what the next required step is.

## Task lifecycle and display states

Persistent task identifiers are used end to end. Lifecycle states:

`pending → ready → awaiting-assessment → qualified → claimed → dispatching → running → verifying → awaiting-review → accepted`

with terminal or paused branches `blocked`, `failed`, `cancelled`, `awaiting-orchestrator`,
`awaiting-human`, `recovering`, and `deferred`. `waiting` means the worker is alive but parked on a
human prompt or a decision gate. `cancelling` means the operator asked to stop and the backend stop is
not yet confirmed.

Assignment acceptance is separate from running:

- `claimed` — this scheduler owns the task; no worker has started.
- `dispatching` — a backend mutation was sent; a receipt may still be ambiguous.
- `running` — the backend reports an execution that actually started.

Only `running` may drive a “working” animation.

The dashboard shows the truthful display states below. The owner column says which actor can move the
task out of that state.

| Display state | Meaning | Owner of the next move |
|---|---|---|
| Awaiting assignment verification | Hermes has the package; capacity/JEV assessment is not complete. | Hermes + JEV |
| Qualified and queued | The assignment is eligible, but capacity or dependencies delay dispatch. | Hermes / scheduler |
| Running | Execution actually started. | Worker |
| Verifying result | Execution finished; verification and required review are in progress. | Hermes + reviewer |
| Awaiting Orchestrator decision | A failure or blocker needs the Orchestrator’s choice. | Orchestrator |
| Awaiting human decision | The Orchestrator escalated a decision to the human. | Human |
| Recovering | An authorized recovery attempt is being prepared or dispatched. | Hermes |
| Accepted | The Orchestrator accepted the result against the decision package. | Orchestrator |
| Blocked | A shared permission, environment, or requirement blocks progress. | Human / Orchestrator |

Plan preparation is displayed separately from task execution. A saved plan, a validation request, a
JEV decision review and an execution authorization are different records.

| Plan display state | Meaning | Owner of the next move |
|---|---|---|
| Clarifying | The Orchestrator is clarifying the objective or constraints. | Orchestrator |
| Planning | The Orchestrator is writing the plan, interfaces, acceptance criteria or briefs. | Orchestrator |
| Draft | A saved plan; it has not been submitted and cannot dispatch. | Orchestrator |
| Validating plan | Hermes is checking executability. | Hermes |
| Decision review | A required JEV assessment is pending or escalated. | JEV / Orchestrator |
| Needs revision | Blocking findings remain. | Orchestrator |
| Ready for execution | Hermes found the plan executable; authorization may still be missing. | Orchestrator |
| Authorized | Explicit execution authorization is recorded for this revision. | Hermes |
| Executing | At least one task was dispatched from this revision. | Worker / Hermes |
| Verifying | Execution finished; verification and review are in progress. | Hermes / reviewer |
| Accepted | The Orchestrator accepted the plan result. | Orchestrator |
| Blocked | A shared blocker prevents progress. | Human / Orchestrator |
| Cancelled | The operator cancelled the plan; no further dispatch occurs. | Operator restart only |

Show the current plan revision, blocking findings, assignment assessments, JEV state and execution
authorization in the inspector. The Orchestrator shows **Preparing plan** or **Resolving findings**;
Hermes shows **Validating plan** or **Qualifying assignments**; JEV shows **Reviewing decision** only
during an actual check. Workers are **Queued** or **Running** only from real execution events. Do not
animate workers as running while the Orchestrator is merely planning.

## Scheduling

The scheduler lives on the backend so closing the dashboard does not stop coordination. It reuses the
existing queue and persistence layer: Orca runs/tasks/workers when Orca is reachable, and
`agent-dispatch` worktrees with `docs/agents/fleet.json` when running standalone.

Reevaluate assignments when:

- an authorized task enters the ready queue;
- an agent connects or becomes available;
- a task completes, fails, or is cancelled;
- dependencies or required reviews resolve;
- task requirements, fleet configuration, or workflow evidence change;
- a paused scheduler resumes;
- backend connectivity is restored.

A configurable, lightweight reconciliation check recovers missed events. It inspects stored execution
state (Orca task/worker lists, `agent-dispatch` status files); it never invokes a model just to ask
whether agents are idle.

### Concurrency and assignment

Three registrations stay distinct. The **fleet/roster** (`data/agents.json`, the live scan) says which
agents are registered and what their mechanism facts are: ready, dispatcher support, model. A
**project** says which of those registered agents it needs; that assignment is the lane list in the
project's `docs/agents/fleet.json`. **Tooling** (RTK, jCodeMunch, TokenEconomizer) is a third-party
registration for a project and is not an agent lane.

`strategy.policy.maxConcurrent` is an optional fleet-wide **throttle**; `null` (the default) means
no ceiling. Each project's fleet records the **effective** limit it may run:

```text
effective = assigned lanes that are both ready and dispatchable   # no ceiling
effective = min(numeric ceiling, those lanes)                     # optional throttle
```

The fleet echoes the throttle as `policy.maxConcurrentCeiling` (`null` when there is none). Use the
effective number for dispatch. An empty `agents` array means no lanes are assigned: the fleet has no
lanes and the effective limit is `0`. Never expand an empty assignment to the whole enabled roster,
and never treat `0` as unlimited. The Hermes gateway's own run cap and provider capacity remain the
hard limits; the fleet number is not a second machine-capacity guard.

### Safe dispatch

Before assigning work, verify:

- the task is within authorized scope;
- a plan-backed task is from the current authorized revision and its plan is not draft, cancelled or
  awaiting revision;
- the assignment has a JEV assessment reference or a valid matching policy, or an authorized
  exception;
- dependencies and required permissions are satisfied;
- the agent has appropriate capabilities;
- the agent has available execution capacity;
- no active assignment already owns the task;
- required workspace or resource locks are available;
- configured concurrency and spending limits permit execution.

Use persistent task identifiers, atomic claims, and idempotent dispatch handling. Protect against
duplicate assignment from simultaneous events or multiple scheduler instances. A claim is written
before an external dispatch call and reconciled after it; the critical section never spans a worker or
model call.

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

- required tasks accepted by the Orchestrator;
- required verification passed;
- required reviews resolved;
- no unresolved failures or blockers that prevent acceptance;
- no pending decision gate for the objective.

Hermes sends the Orchestrator a concise completion summary with evidence (task ids, results, assessment
references, review state, verification output).

If another approved objective is queued and automatic continuation is enabled, the Orchestrator gives
it to Hermes and scheduling continues. If no approved objective remains, stop dispatching and show:

> **Objective complete — awaiting next task.**

Do not recursively generate additional objectives, refactors, or maintenance work without
authorization.

## Communication and persistence

Decision records are delivered through the actual supported channel, not only written to the
dashboard. Persist undelivered reports, deduplicate delivery, and recover them after a restart. A
dashboard update alone is not delivery.

When reporting, state which actor made the decision:

- **“Hermes recommends …”** for a proposed assignment, recovery option, or next action.
- **“Orchestrator authorized …”** for a decision within the Orchestrator’s authority.
- **“Human approved …”** for an explicit human answer.

Do not collapse those three into a generic “approved” label. Do not present a recommendation as an
authorization, or an authorization as a human approval.

## Persistent repository instructions

Put lasting rules in these places, and keep them consistent across projects:

1. **Root `AGENTS.md`** — shared repository rules and coordination responsibilities for agents that
   read it. Keep this file’s project-specific commands and worker protocol.
2. **Root `CLAUDE.md`** — Claude Code instructions pointing to the same coordination policy.
3. **`docs/orchestration-policy.md`** — this canonical, detailed policy.
4. **Hermes profile `agent.coding_instructions`** — the runtime rules injected from
   `docs/hermes-supervisor-instructions.txt`. The injector is additive: remove superseded lines from
   an existing profile when the policy changes.
5. **Backend scheduler** — the code that checks availability, claims tasks, records assessments, and
   dispatches work. Do not move runtime policy into prose and assume it is enforced.
6. **Individual task brief** — the worker’s specific assignment, `Files:` allowlist, acceptance
   criteria, verification command, and reporting requirements.
7. **Each managed project’s `AGENTS.md` / `CLAUDE.md` / `docs/orchestration-policy.md`** — the
   generated coordination contract and local policy copy. Project-specific constraints (for example a
   pinned Flutter version or a Rive verification requirement) stay in that project and are preserved
   outside the generated markers.
8. **Installed skill files** — reusable skill instructions live in their own `SKILL.md`; project plans
   and task evidence live in the project, and operational lifecycle state lives in the backend so it
   survives chat restarts and dashboard closure.

Update the canonical policy and generation templates first, then regenerate the managed sections in
both instruction files. Otherwise a later generation pass can overwrite a manual edit. The generated
policy copy keeps a project-specific section outside its managed body; refresh only the managed body.

Use each runner’s supported instruction-loading mechanism. Verify that the relevant tools actually
load the file; a link alone must not be assumed to load instructions. `mlk` and `orca` each keep their
own checkouts, MCP registrations, and Hermes homes, so run `bootstrap` for each account/checkout that
should carry these rules and inject the prompt into the Hermes profile that actually runs.

## Verification checklist

Before calling the policy implemented, verify:

- every executable task passes through Hermes;
- every plan-backed dispatch comes from the current authorized revision;
- draft plans, cancelled plans and obsolete revisions cannot dispatch;
- preparation does not require a direct-implementation exception, and a preparation record cannot
  change production code;
- a plan with missing acceptance criteria, `Files:`, verification or required capabilities is not
  ready;
- busy qualified lanes queue rather than block readiness or trigger takeover;
- required JEV checks cannot be silently skipped;
- existing authorization does not demand repeated human approval;
- duplicate authorization cannot duplicate execution;
- an amendment preserves completed work and isolates only the affected tasks;
- a failure routes to the Orchestrator before any recovery;
- a necessary HIL decision pauses only the affected work;
- a human answer resumes the correct task and scope;
- cancellation prevents further dispatch and never triggers recovery;
- no duplicate attempt or silent permission expansion occurs;
- capability, risk and review-depth classification precedes cost optimization;
- required review has a separate eligible reviewer session and task reserved in the dependency graph;
- the review brief identifies exact base/head revisions or immutable artifacts and actual test results;
- materially changed code receives the required re-review instead of reusing an older approval;
- reviewer outcomes record checks, findings, limitations and rework without inventing quality scores;
- the Orchestrator remains delegation-first for production code.

`src/plan.mjs` enforces plan lifecycle readiness and the dispatch gate; `src/assessment.mjs` calls the
gate before Hermes dispatches; `src/delegation.mjs` separates preparation from implementation. The
`assign`, `workplan` and `recommend_model` surfaces expose the decisions. A dashboard label or a prompt
line alone is not proof.

## Controls and dashboard

Expose clear scheduling states:

- Automatic dispatch enabled.
- Scheduling paused.
- Waiting for ready work.
- Preparing plan / Resolving findings (Orchestrator).
- Validating plan / Qualifying assignments (Hermes).
- Reviewing decision (JEV, only during an actual check).
- Draft / Needs revision / Ready / Authorized / Executing (plan).
- Awaiting assignment verification.
- Awaiting Orchestrator decision.
- Awaiting human decision.
- Blocked.
- Objective complete.

Reuse existing controls where possible. Distinguish:

- **Pause dispatch** — prevents new assignments while existing work continues.
- **Cancel run** — invokes the existing cancellation path for active work.

Show an understandable reason on idle or unavailable panels. Display the ready-task count and active
assignments without implying that every agent must always be busy. Drive the existing animation from
actual events: the Orchestrator hands work to Hermes, Hermes and JEV assess the assignment, Hermes
dispatches to an agent, the agent acknowledges and starts, results return, review resolves, Hermes
reports completion, and the Orchestrator accepts or decides the next action.

Animate a Hermes–JEV consultation only when it actually occurs. Animate dispatch to a replacement
only when the Orchestrator authorized it and dispatch actually happened. Show a recovery working
animation only after execution starts. Preserve the original failed attempt in task history and link
the replacement attempt to it instead of erasing the failure.

## Simulation and verification

The isolated simulator must demonstrate scheduler behavior without models, CLIs, credentials, or
Orca: queued tasks reaching idle agents, a completed agent receiving the next ready task, dependency
gates, two events racing for one task, disconnect/reconnect without duplicate execution, failed
dispatch stopping at **Awaiting Orchestrator decision**, pause preventing assignments, objective
completion advancing to the next approved objective, and an empty backlog ending calmly.

The policy’s verification work must cover task claiming, concurrency limits, dependency gates, pause
behavior, reconciliation, failure classification, assignment verification, Orchestrator-authorized
recovery, admission control, and authorized continuation. The required behavioral checks are:

- a difficult task is assigned to a capable worker;
- busy workers cause queuing rather than automatic takeover;
- a failure stops at **Awaiting Orchestrator decision** instead of auto-reassigning;
- an explicit Orchestrator decision can retry, reassign, decompose, defer, or escalate;
- a justified exception allows scoped Orchestrator implementation;
- an incomplete exception record is blocked;
- a shared permission or environment blocker prevents takeover;
- cancellation stops further recovery and reassignment;
- worker changes survive ownership transfer;
- required review and merge authorization cannot be skipped;
- the Orchestrator returns to coordination after exception work.

The existing `test/delegation.test.mjs` still asserts `planRecovery()`’s old `reassign` action. Update
that test when the backend enforcement lands; until then the prompt is the runtime rule and that test
is not proof of the new policy.

Live Orca and standalone behavior is verified separately from simulated behavior; the dashboard must
not present simulated evidence as live.

## Project-specific contract

- Assignment and models: `docs/agents/fleet.json` (source of truth for this project).
- Plans: the project’s existing plan documents plus the backend record in `$AGENT2MIND_STATE/plans.jsonl`
  (`AGENT2MIND_PLANS` overrides it); `workplan` records lifecycle transitions.
- Briefs: `tasks/TEMPLATE.md`; each brief has a `Files:` allowlist and a `## How to verify` command.
- History: `tasks/ROUTING-LOG.md` (append-only).
- Commands and worker protocol: root `AGENTS.md` / `CLAUDE.md`.
- Runtime Hermes rules: Hermes profile `agent.coding_instructions` from
  `docs/hermes-supervisor-instructions.txt`.
- The scheduler is dispatcher-agnostic: Orca orchestration or `agent-dispatch` through
  `bin/agent-project`; both must reach the same plan/delegation gate.
- Project-specific constraints (pinned toolchains, device-only verification, signing rules) live in
  this project outside the generated markers and survive a managed policy refresh.

## Known limitations

- Orca orchestration is per-user; the service must run as the account that owns the Orca runtime
  (`orca` on mlk-server). A `mlk` session may read its own checkout but cannot see Orca’s runtime.
- `agent-dispatch` has no stop command. A running standalone task can only be cancelled by its
  timeout or by cleaning its worktree; the scheduler reports that limitation instead of claiming the
  worker stopped.
- JEV advice depends on a readable key. If JEV is unavailable, the scheduler uses the documented safe
  fallback or holds the assignment; it never treats silence as approval.
- The delegation gate is enforced at the assignment surfaces this repository owns (`assign`,
  `recommend_model`, lane validation, the assessment pipeline). `agent-dispatch` and Orca are external:
  their dispatch loop must call the same decision or the runtime guarantee is incomplete.
- `src/plan.mjs` enforces the plan gate inside the supported assessment pipeline. A custom scheduler
  that launches workers directly bypasses it; call `dispatchGate()` (or `workplan gate`) first.
- `planRecovery()` ranks recovery options but is not wired into the external dispatch loop. The
  Orchestrator decision is the authorization; a caller must not treat the helper’s `reassign` output
  as permission to dispatch.
- The Hermes prompt injector only adds lines. Re-injecting a changed policy does not delete the old
  lines from an existing profile; the profile must be reconciled when the policy changes.
- Plan preparation states, revision, findings, JEV state and authorization are exposed by the backend
  and the dashboard inspector. A dashboard label is still not proof that a runner loaded the policy;
  verify the runner’s instruction-loading path.
- Skill execution is not automated by the backend. `recordSkillUse()` records evidence the
  Orchestrator supplies; it does not prove a skill was read or run.
- A plan amendment marks affected tasks `needs-revision` and dependants `blocked`; it does not force a
  running worker to stop. The scheduler must honour the paused state (cancel or wait) before any
  re-dispatch from the new revision.
- A hand-written project policy is left alone rather than converted into a generated copy. Generated
  copies refresh only their managed body and preserve the project-specific section outside the
  markers.
- A link in `AGENTS.md` / `CLAUDE.md` is not proof of instruction loading. Verify the runner’s loading
  path after editing this policy, and start a new session when the contract changes.
