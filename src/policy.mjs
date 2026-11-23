import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './paths.mjs';
import { upsertOrchestrator, ORCHESTRATOR_START } from './orchestrator.mjs';

export const POLICY_REL = 'docs/orchestration-policy.md';
export const POLICY_POINTER_START = '<!-- agent2mind:policy:start -->';
export const POLICY_POINTER_END = '<!-- agent2mind:policy:end -->';
export const POLICY_BODY_START = '<!-- agent2mind:policy-body:start -->';
export const POLICY_BODY_END = '<!-- agent2mind:policy-body:end -->';
export const PROJECT_SPECIFIC_START = '<!-- agent2mind:project-specific:start -->';
export const PROJECT_SPECIFIC_END = '<!-- agent2mind:project-specific:end -->';
const CANONICAL = path.join(ROOT, 'docs', 'orchestration-policy.md');

const FALLBACK = `# Orchestration policy

The canonical policy lives in agent2mind's \`docs/orchestration-policy.md\`. This project copy exists so
every runner reads the same contract.

## Where the lasting rules live

| Location | What belongs there |
|---|---|
| Root \`AGENTS.md\` | Shared repository rules and coordination responsibilities for agents that read it. |
| Root \`CLAUDE.md\` | Claude Code instructions pointing to the same coordination policy. |
| \`docs/orchestration-policy.md\` | The canonical, detailed policy: decision ownership, assignment verification, completion, failure return, escalation, and stopping conditions. |
| Backend scheduler | The actual code that detects availability, claims tasks, and dispatches work. |
| Individual task brief | Each worker’s specific assignment and acceptance criteria. |

## Operating rule

No eligible agent should remain idle while suitable, authorized work is ready. Do not invent tasks to
keep agents busy. When no executable work exists, show the reason: no ready tasks, waiting for
dependencies, awaiting review or approval, no compatible agent, objective complete, or backend
unavailable.

## Roles

- **Orchestrator** owns the approved objective and prioritized backlog, issues the structured task
  decision, decides recovery and scope changes, accepts results, and escalates to the human.
- **Hermes** verifies capacity, dependencies, workspace and integration health, obtains JEV’s
  suitability assessment, dispatches ready tasks, validates evidence, and reports. On failure it
  recommends; it never retries or reassigns on its own.
- **JEV** assesses whether the selected agent/model/mode fits the task and acceptance criteria, and
  advises on failure cause and options. It is evidence, not authorization.
- **Workers** execute bounded assignments, report accurately, and never expand the objective.

## Plan-first preparation and dispatch

The Orchestrator prepares: inspect the code and docs, clarify scope, write the plan, define interfaces
and acceptance criteria, and prepare bounded worker briefs. These are coordination duties, not an
implementation exception. For nontrivial work, record a versioned plan; each executable task needs an
objective, \`Files:\` allowlist, acceptance criteria, verification command, dependencies and required
capabilities. Hermes validates executability and obtains JEV assessment where required; the
Orchestrator resolves blocking findings and authorizes one revision. Draft plans and obsolete
revisions cannot dispatch. Hermes rechecks dynamic conditions before dispatch, and a failure returns to
the Orchestrator. Production code changes remain delegation-first.

## Delegation-first

The Orchestrator coordinates and integrates; it does not take over production implementation because a
task is difficult, a worker is busy, or doing it directly looks convenient. Hermes matches the work to
a capable agent and queues it while every capable lane is busy; JEV advises on difficult or failed
assignments. Direct Orchestrator implementation of production code is exception-only: record why
delegation is unsuitable, the alternatives evaluated, the concrete different approach, the exact
\`Files:\` scope, acceptance criteria, time/cost limits, verification and review. A shared missing
permission, service or requirement blocks the task — it is never a takeover reason. Merge or publish
only after required checks and reviews pass, combined behavior is verified, and authorization and
branch protection allow it.

## Safety

Use persistent task ids, atomic claims, idempotent dispatch, and backend evidence. A confirmed failure
returns to the Orchestrator; recovery requires an explicit Orchestrator decision or a named
preauthorized policy. The named policy is the task's \`authorization.recovery.maxAttempts\`, or, when the
task does not set it, \`docs/agents/fleet.json\` \`policy.recovery\` (default
\`{ "maxAttempts": 2, "unknown": "reassign" }\`): Hermes then moves a token, payment, quota, rate-limit,
network, timeout or unknown-cause failure that left no commits to another idle eligible lane, at most
\`maxAttempts\` times. It never does this for high-impact tasks, task failures (tests, types, scope),
killed runs or partial work. Each automatic recovery is reported to the Orchestrator's coordination
inbox and \`tasks/ROUTING-LOG.md\`; an exhausted budget is escalated. Confirm the previous worker stopped or is isolated before reassignment. Do not
retry on silence. Count attempts across agents. Cancellation never triggers automatic replacement.
Pause on missing permission, ambiguous requirements, an unsupported environment, no suitable
replacement, or an exhausted recovery budget.

## Completion

Required tasks completed, required verification passed, required reviews resolved, and no unresolved
failure or blocker. Report a completion summary with evidence. If another approved objective is queued
and automatic continuation is on, continue; otherwise show **“Objective complete — awaiting next
task.”** and stop.

## Persistent instructions

\`AGENTS.md\` and \`CLAUDE.md\` point here. Verify the runner’s instruction-loading path; a link alone is
not proof. Each task brief carries the objective, scope, \`Files:\` allowlist, acceptance criteria,
constraints, verification, and reporting requirements.
`;

function canonicalText() {
  try { return fs.readFileSync(CANONICAL, 'utf8'); } catch { return FALLBACK; }
}

const DATE = () => new Date().toISOString().slice(0, 10);

const DEFAULT_PROJECT_SPECIFIC = [
  '_Record project-specific constraints here: pinned toolchain versions, platform-only verification,',
  'required device or environment checks, local secrets or signing rules, and anything that must not be',
  'generalised to the whole fleet. agent2mind refreshes the managed policy body and leaves this section',
  'alone._'
].join('\n');

function extractProjectSpecific(raw) {
  const text = String(raw || '');
  const marked = text.match(new RegExp(`${PROJECT_SPECIFIC_START}([\\s\\S]*?)${PROJECT_SPECIFIC_END}`));
  if (marked) return marked[1].trim();
  const heading = text.match(/^## Project-specific constraints\s*$/m);
  if (!heading) return null;
  const after = text.slice(heading.index + heading[0].length);
  const end = after.search(/\n(?:---\s*\n|##\s)/);
  const body = (end === -1 ? after : after.slice(0, end)).trim();
  return body || null;
}

function isGeneratedPolicy(raw) {
  const text = String(raw || '');
  return text.includes(POLICY_BODY_START)
    || text.includes(POLICY_POINTER_START)
    || /^# Orchestration policy\b[\s\S]*?_Generated by agent2mind on /m.test(text);
}

export function renderPolicy(facts, { date = DATE(), existing = null } = {}) {
  const source = canonicalText().replace(/^# Orchestration policy[^\n]*\n+/, '').trim();
  const commands = (facts && facts.commands) || [];
  const commandRows = commands.length
    ? commands.map((c) => `| ${c.label} | \`${c.cmd}\` | ${c.source} |`).join('\n')
    : '| _none detected_ | Add the real commands to the manifest. | |';
  const lanes = (facts && facts.lanes) || [];
  const laneText = lanes.length
    ? lanes.map((l) => `- \`${l.agent}\` — ${l.lane || '(lane)'}${l.model ? ` · ${l.model}` : ''}`).join('\n')
    : '_No lanes are assigned in `docs/agents/fleet.json` yet. An empty lane map means no worker is assigned here; it does not mean the agent is undispatchable._';
  const projectSpecific = extractProjectSpecific(existing) || DEFAULT_PROJECT_SPECIFIC;
  return `# Orchestration policy — ${facts ? facts.name : 'this project'}

_Generated by agent2mind on ${date}. The policy body below the project facts is the canonical policy from
\`docs/orchestration-policy.md\`. Keep project facts current; edit the canonical text in agent2mind, not
in one project copy. Project-specific constraints live in their own marked section and are preserved
when the managed body is refreshed._

## Project facts

- Project: \`${facts ? facts.name : '(unknown)'}\`
- Stack: \`${facts ? facts.stack : '(unknown)'}\`
- Assignment source: \`docs/agents/fleet.json\`
- Brief template: \`tasks/TEMPLATE.md\`
- Routing history: \`tasks/ROUTING-LOG.md\`

| what | command | source |
|---|---|---|
${commandRows}

### Lanes assigned in this project

${laneText}

## How to verify

${commands.some((c) => c.id === 'test') ? `Run the detected test command before reporting: \`${commands.find((c) => c.id === 'test').cmd}\`.` : 'No test command was detected. Add one to the manifest rather than guessing one.'}

## Project-specific constraints

${PROJECT_SPECIFIC_START}
${projectSpecific}
${PROJECT_SPECIFIC_END}

## Policy

${POLICY_BODY_START}
${source}
${POLICY_BODY_END}
`;
}

// Update only the managed sections of a project policy copy. A hand-written
// policy file is not generated content, so bootstrap leaves it alone instead of
// silently replacing a project contract.
export function upsertPolicyDoc(raw, facts, { date = DATE() } = {}) {
  const text = String(raw || '');
  if (text && !isGeneratedPolicy(text)) {
    return { changed: false, managed: false, content: text, reason: 'existing policy is hand-written; left alone' };
  }
  const next = renderPolicy(facts, { date, existing: text });
  return { changed: next !== text, managed: true, content: next, reason: next === text ? 'managed policy already current' : 'managed policy body refreshed; project-specific section preserved' };
}

const POINTER = `${POLICY_POINTER_START}
## Coordination policy

The canonical coordination policy is [\`docs/orchestration-policy.md\`](docs/orchestration-policy.md).
Read it before planning, dispatching, or recovering a failed task.

| Location | What belongs there |
|---|---|
| Root \`AGENTS.md\` | Shared repository rules and coordination responsibilities for agents that read it. |
| Root \`CLAUDE.md\` | Claude Code instructions pointing to the same coordination policy. |
| \`docs/orchestration-policy.md\` | The canonical, detailed policy: plan-first preparation, capability-based assignment, independent review, decision ownership, completion, failure return, escalation, and stopping conditions. |
| Backend scheduler | The actual code that detects availability, claims tasks, and dispatches work. |
| Individual task brief | Each worker’s specific assignment and acceptance criteria. |

### Plan-first preparation and dispatch

The Orchestrator owns preparation: inspect relevant code and documentation, clarify scope, write the
plan, define interfaces and acceptance criteria, and prepare bounded worker briefs. These are normal
coordination duties and do not require a direct-implementation exception. Production implementation
remains delegation-first.

For nontrivial work, record a versioned plan using this project’s planning conventions. Each executable
task must specify its objective, \`Files:\` allowlist, acceptance criteria, verification command,
dependencies, and required capabilities. Submit the plan to Hermes for feasibility, fleet eligibility,
capacity, dependency, and workspace-conflict checks. Hermes obtains JEV assessment where required by
the canonical policy and returns blocking findings and proposed assignments. The Orchestrator resolves
blocking findings and authorizes an explicit plan revision within the user-approved scope. Draft plans
and obsolete revisions must not dispatch. Existing authorization does not require repetitive human
approval.

Classify required capabilities, ambiguity, incorrect-result impact and review depth before comparing
cost or external rankings among eligible candidates. Required independent review is a separate session
and task in the dependency graph, with exact base/head evidence and re-review after material changes.
The implementer's self-check and JEV routing acceptance do not replace that review.

Hermes dispatches ready tasks from the authorized revision through the scheduler, rechecking dynamic
eligibility and ownership before execution. Workers follow their task briefs and report scope-changing
discoveries. On failure, Hermes preserves evidence and prepares recovery options with JEV as
appropriate. The Orchestrator authorizes recovery; Hermes revalidates the assignment before dispatch.
Follow \`docs/orchestration-policy.md\` for the complete workflow, approval boundaries, recovery rules,
and stopping conditions.

Automatic dispatch is allowed only for operator-approved objectives. A failure returns to the Orchestrator,
and Hermes must not retry or reassign until the Orchestrator decides. Workers stay inside their brief.

Delegation-first: the Orchestrator coordinates and integrates and does not implement production code
because a task is difficult or a worker is busy. Preparation is not implementation; queue while
capable lanes are busy. Direct implementation of production code is exception-only, with a recorded
reason, the evaluated alternatives, a concrete different approach, the exact \`Files:\` scope,
acceptance criteria, limits, verification and review. Shared permission, environment or requirement
blockers stop the task; they never justify a takeover. Merge only after required checks, reviews,
combined-behavior verification and authorization pass. When no authorized work remains, stop and show
“Objective complete — awaiting next task.”
${POLICY_POINTER_END}`;

export function policyPointer() {
  return POINTER;
}

// Put the pointer in a root instruction file without duplicating the full
// orchestrator contract. If the file already carries that contract, update the
// block instead: it already contains this table and the policy pointer.
export function upsertPolicyPointer(raw) {
  const text = String(raw || '');
  if (text.includes(ORCHESTRATOR_START)) return upsertOrchestrator(text);
  const re = new RegExp(`${POLICY_POINTER_START}[\\s\\S]*?${POLICY_POINTER_END}`);
  if (re.test(text)) return text.replace(re, POINTER);
  return `${text.replace(/\s+$/, '')}${text.trim() ? '\n\n' : ''}${POINTER}\n`;
}
