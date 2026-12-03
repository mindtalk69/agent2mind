# Task: OV2 — an override names the agent it authorizes; a different proposal is refused

Type: core

## Goal
On 2026-12-03 SL1 was held (JEV unsure) with codex proposed. Between the hold and `decide authorize` the
proposal changed to omp, and `decide authorize` (src/assessment.mjs line ~1616) recorded the override with
`namedAgent: proposed.agent` — omp, an agent the Orchestrator never meant to authorize (AGENTS.md rule 14
covers codex/goose only). The run-time check (line ~1100) only compares the override with the proposal at run
time, so had the proposal stayed omp, omp would have been dispatched on an override written for codex.

Files:
- src/assessment.mjs
- src/hermes-cli.mjs
- mcp/capabilities.mjs
- test/assessment-override-agent.test.mjs

## Classification and review
- Incorrect-result impact: high (authorization boundary). Two independent reviewers.
- Base: main **after SL1 and RG4 merge** (they change src/assessment.mjs).

## Scope
1. `decide({ decision: 'authorize', agent, model })`: `agent` is required for authorize. It must equal
   `job.steps.local.proposed.agent` (and `model`, when given, the proposed model); otherwise refuse with
   `{ ok:false, error:'proposal_changed', detail:'held for <a>/<m>, authorize named <x>' }` and change nothing.
   The override stores the named agent/model from the request.
2. The hold summary for a JEV escalation names the proposed agent/model (it already shows them in `line()`;
   keep that) and the CLI `hermes state` output includes `proposed: <agent>/<model>`.
3. CLI: `hermes decide <id> --decision authorize --agent <id> [--model <id>] --note …`; missing `--agent` →
   usage error. MCP `assessment_decide`: add `agent` and `model` properties; authorize without `agent` → error.
4. Investigate (no behaviour change): record in the commit message why the proposal for the same task
   flipped between codex and omp across runs (ranking inputs that changed). If it is a defect, describe it;
   do not fix it here.

## Acceptance criteria (each a test)
- [ ] Authorize naming the proposed agent → override stored with that agent; run dispatches it.
- [ ] Proposal changed before authorize → `proposal_changed`, job unchanged, still awaiting-orchestrator.
- [ ] Authorize without `agent` → error (store API, CLI and MCP).
- [ ] Existing override tests updated to pass `agent`; `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/hermes-cli.mjs && node --check mcp/capabilities.mjs
node --test test/assessment-override-agent.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Update AGENTS.md rule 14's command example only via the
  Orchestrator (not in this task).
