# Task: route escalations to the project's orchestrator owner

Type: core

## Goal
This is task T5 of the per-project orchestrator plan (`tasks/per-project-orchestrator.plan.md`), on
top of T1 (`src/orchestrator-owner.mjs`). Today every "Awaiting Orchestrator decision" goes to one
implicit Claude, and `decide()` / proposal decisions default `by` to `'claude'`.

After this task:
- each held assessment names its project's owner (`to`, plus `data.ownerProfile`);
- a decision with no `by` is attributed to that owner;
- a decision by someone else is accepted but flagged `by-mismatch` (operator decision 2026-12-06:
  warn, never block; identity cannot be proven, `src/mcp-guard.mjs:12`);
- an orchestrator session can filter its inbox to its own projects.

With no profiles configured, the owner is `claude`, exactly as today.

Files:
- src/assessment.mjs
- src/a2a-approval.mjs
- src/coordination.mjs
- mcp/capabilities.mjs
- test/orchestrator-routing.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: moderate.
- Incorrect-result impact: high. This is decision authority: a wrong owner sends escalations to
  the wrong lead, or loses them.
- Review depth: high-impact.
- Independent reviewer: a separate session chosen by Hermes, plus an orchestrator line review.
- Base: main after T1 merged.

## Scope
- In scope:
  1. **Owner lookup in `src/assessment.mjs`.** A helper `projectOwner(job)` uses the existing
     `readProjectFleet(job.task.projectRoot)` (around line 774). When the fleet is ok, it returns
     `resolveOwner(fleet.policy || {})`. Otherwise, or when not ok, it returns the default
     (`resolveOwner({})`); it never throws.
  2. **`block()` (line 1257).** When `requires` includes `orchestrator-decision`, the emitted
     record carries `to: owner.agent` and `data.ownerProfile: owner.profile`. Thread this through
     `report`/`emit` as an extra field; do not change other states.
  3. **`decide()` (around line 1928).**
     - Replace `by = by || 'claude'` with: when `by` is empty, use `owner.agent`.
     - When `by` is non-empty, does not match `owner.agent` (case-insensitive), and does not start
       with `hermes`, add `data.byMismatch: { by, owner: owner.agent, profile: owner.profile }` to
       the `orchestrator.decision` emit, and include ` (by-mismatch: owner is <agent>)` in its
       detail.
     - The decision itself proceeds unchanged.
  4. **`src/a2a-approval.mjs`.** `approveProposal` / `rejectProposal` (lines 122 and 163): the
     default `by` becomes the owner of the proposal's project. Resolve it with `resolveOwner` on
     the fleet at `tenantRoot(project)`, falling back to `'claude'` when unreadable. An explicit
     `by` is unchanged.
  5. **Inbox filter in `src/coordination.mjs`.** `readCoordinationInbox({ file, limit, owner })`:
     when `owner` is a non-empty string, keep only events whose `to` equals it, or whose `to` is
     empty or `hermes`. Default (no owner) is today's behaviour.
  6. **`mcp/capabilities.mjs` `coordination_inbox` (line 403).** Pass
     `owner: process.env.A2M_ORCHESTRATOR_AGENT || undefined`. Document the env var in the tool
     description: "set by an orchestrator session to see only its projects".
  7. **New `test/orchestrator-routing.test.mjs`**, using temp project roots with a fleet.json and
     an explicit roles object or temp roles file; mirror existing assessment test setup. Cover:
     - a held assessment in a `gpt-lead` (codex) project emits `to: 'codex'` and
       `ownerProfile: 'gpt-lead'`;
     - with no profile, `to: 'claude'`;
     - `decide` with no `by` records `by: 'codex'` and no mismatch;
     - `decide` with `by: 'claude'` succeeds and records `byMismatch`;
     - `by: 'hermes (review gate)'` gives no mismatch;
     - inbox filter on owner;
     - an unreadable fleet falls back to claude.
- Out of scope - do NOT touch: `src/orchestrator-owner.mjs`, `src/role-*.mjs`, `src/server.mjs`,
  `src/live-state.mjs` labels, `public/`, existing test assertions.

## Acceptance criteria
- [ ] All the cases above pass; existing tests unchanged and green; `npm test` is green.
- [ ] No behaviour change when no project selects a profile.
- [ ] `node --check` passes on the changed files.

## How to verify
```bash
for f in src/assessment.mjs src/a2a-approval.mjs src/coordination.mjs mcp/capabilities.mjs; do node --check $f || exit 1; done
node --test test/orchestrator-routing.test.mjs test/coordination.test.mjs test/orchestration-policy.test.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff.
- Reviewers inspect the diff and surrounding context; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files. Write
  `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: maxAttempts 1. High-impact task failures return to the Orchestrator.

## Constraints
- No new dependencies. Match existing style; no unrelated refactors.
