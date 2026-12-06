# Task: research A2A delivery as an alternative to agent-dispatch (quality-ladder Q7)

Type: research

## Goal
Plan `quality-ladder` revision 1, task Q7 (`tasks/quality-ladder.plan.md`). The operator asked:
"do not forget if A2A works instead of dispatch". Today Hermes dispatches workers through
`bin/agent-project` → `agent-dispatch` (`/usr/local/bin/agent-dispatch`): a git worktree per task, a
brief file, `worker_done` in a log, and branch state in `agent-dispatch list`. Find out, with
evidence, whether the Agent2Agent (A2A) protocol could carry that dispatch instead, and what it
would take.

Answer:
1. **What exists here:**
   - `src/a2a-gateway.mjs` (565 lines) and `src/a2a-approval.mjs`: what they do, and who calls them.
   - The A2A proposal flow (MCP `a2a_proposal_decide`).
   - The Hermes A2A plugin: per the operator's notes, Hermes v0.23.1 has an A2A server and client,
     disabled, and inbound must never be enabled on the coordinator Hermes.
   - Why adk-pilot (an A2A worker) was retired on 2026-12-05 after 9 gates. Check
     `tasks/ROUTING-LOG.md`, `docs/HANDOFF.md` and `git log -S adk-pilot`.
2. **Mapping.** For each thing dispatch gives us, say how A2A would provide it, or whether it
   cannot. Cover:
   - task delivery (the brief);
   - worktree and base isolation;
   - a long-running task with status;
   - `worker_done` and the result artifact (a branch or commits);
   - cancel;
   - timeout and budget;
   - failure classification (auth, credits, rate_limit, network);
   - one dispatcher per project;
   - security: inbound endpoints, auth, and which agent CLIs speak A2A today.
   Cite the A2A spec version and source URLs, with fetch dates.
3. **Recommendation:** one of keep agent-dispatch, a hybrid (for example A2A for remote agents
   only), or migrate. Give the smallest first step and the risks, and say what the operator must
   decide.

Files:
- docs/research/2026-12-06-a2a-dispatch.md

## Context
- Skills to load: none required. Use Context7 or official docs for the A2A spec. Do not rely on
  memory for protocol details.
- Read-only: do not enable any plugin, start any server, or change any config.

## Classification and review
- Required capabilities, tools, permissions and environment: research; repository read; web docs.
- Complexity and ambiguity: moderate.
- Incorrect-result impact: low. It is a report; the operator decides.
- Review depth: orchestrator review of the report.
- Base: main.

## Acceptance criteria
- [ ] The report answers 1–3. Every claim about this repo cites `file:line` or a commit. Every
      protocol claim cites a URL and fetch date.
- [ ] No other file changes.

## How to verify
```bash
test -s docs/research/2026-12-06-a2a-dispatch.md
git diff --stat main -- . ':!docs/research/2026-12-06-a2a-dispatch.md'   # must print nothing
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- Report only. No config, plugin or service changes.
