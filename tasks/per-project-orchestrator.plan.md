# Per-project orchestrator owners (agent2mind)

## Context

Today the orchestrator is one slot, hard-wired to Claude:

- `data/roles.json` holds one provider and model.
- `src/role-validate.mjs:80` refuses any provider other than anthropic or native.
- `'claude'` is the default coordinator (`src/plan.mjs:113`, copied 5 more times) and the default
  decider (`src/assessment.mjs:1931`).

The operator wants several orchestrators active at once, **with each project owned by exactly
one**. For example: opus-lead (claude) owns agent2mind, gpt-lead (codex) owns open-agent2mind,
gemini-lead (agy) owns sim-koreksi. Hermes routes a project's escalations only to that project's
owner. This delivers PRD T22 (named role profiles; `docs/prd/2026-11-27-autonomous-loop.md:127`) and
AGENTS.md rule 12 ("a GPT orchestrator runs in Codex"). It keeps the one-dispatcher-per-project
invariant.

Operator decisions (2026-12-06):

- **Minimum class:** top tier only (Opus, gpt-\*-sol, Gemini \*-pro or \*-high); JEV advisory in v1.
- **Mismatched decider:** warn and record, never block (identity can't be proven, `src/mcp-guard.mjs:12`).
- **Migration:** derive the coordinator list at read time; no fleet.json is rewritten. A project with
  no `policy.orchestrator` behaves exactly as today.

## Design

**Data model.**

- `data/roles.json` gains `orchestratorProfiles: { <name>: { agent: claude|codex|agy, provider,
  model, fallback[≤3], reasoningEffort } }` and `defaultOrchestratorProfile`.
- With neither present, an implicit `default` profile is built from `roles.orchestrator` with agent
  `claude`.
- A project picks a profile by name only: `fleet.json` `policy.orchestrator: "<name>"`.
  `policy.allowOwnerLane: true` (default false) lets the owner also hold a worker lane.

**One helper, `src/orchestrator-owner.mjs` (new).**

- `resolveOwner(fleet, roles)` returns `{profile, agent, provider, model}`. An unknown name is an
  error, never a silent fallback.
- `projectCoordinators(fleet, roles)` returns `[owner.agent, 'hermes', 'jev']`, plus any explicit
  `policy.coordinators`.
- `resolveCoordinators()` (`plan.mjs:115`) takes this default. The copies at `delegation.mjs:22`,
  `ladder.mjs:134`, `routing.mjs:19`, `capabilities.mjs:280` and `a2a-gateway.mjs:73` import it.
- The old `exclude:['claude']` stays honoured.

**Validation (`role-validate.mjs:80,120`).**

- Replace the anthropic-only rule with `RUNTIME_PROVIDERS = {claude:[anthropic,native],
  codex:[openai,azure-openai,native], agy:[google,native]}`, applied to fallbacks too.
- Add `MIN_CLASS.orchestrator` patterns in `role-capabilities.mjs`.
- On save: the name matches `^[a-z0-9-]{1,32}$`; the agent is scanned, ready, and lists the model;
  the agent is never `hermes` or `jev`.
- On project select: the profile exists, and the owner has no lane there unless `allowOwnerLane` is
  set.
- `/api/roles/save` (`server.mjs:776`) runs the validator on profiles before writing.

**Apply, per runtime and per project, with a `.agent2mind.bak.<ts>` backup at mode 600.**

- **claude:** `writeClaudeRole` (`role-apply.mjs`) gains a `file` option and writes
  `<project>/.claude/settings.json`. `~/.claude` stays for the global default.
- **codex and agy:** no config file is written. The owner's model is passed as a launch flag
  (`-m` / `AGY_FLAGS`), recorded in fleet.json.

**Escalation routing.**

- `assessment.block()` (around `:1924`) and coordination records (`coordination.mjs:247`) stamp
  `to: owner.agent` and `ownerProfile`.
- `decide()` (`assessment.mjs:1931`) and `a2a-approval.mjs:122,163`: an unset `by` becomes the
  owner's agent. An explicit non-owner `by` records a `by-mismatch` warning, shown on the dashboard.
- An orchestrator session identifies itself by `A2M_ORCHESTRATOR=<profile>`. The inbox (MCP and
  live-state) filters on it when it is set and shows everything otherwise. It stays one file.

**Contract block.** `orchestratorBlock(project)` (`orchestrator.mjs:387`) names the project's owner
profile, agent and model, and the derived coordinator list, replacing the hard-coded text at `:22`.
Callers pass the project: `context.mjs:253,289`, `scaffold.mjs:205`, `strategy.mjs:776`,
`policy.mjs:260`.

**UI.** `public/roles.js` gets a profiles list (add, edit, delete, validated) beside the
orchestrator card (`:39,585`). The project view gets a profile dropdown and an owner badge.

## Tasks (delegated through Hermes, AGENTS.md rule 13)

The orchestrator writes each brief under `tasks/` and submits it as an `objective.submitted` package.
Packages exclude grok and kimi.

| # | Task | Type | Impact | Depends on |
|---|---|---|---|---|
| T0 | agy research: does agy read AGENTS.md or GEMINI.md, and how does it pin a model per run | research | low | none |
| T1 | `orchestrator-owner.mjs`, plus de-duplicating the 6 coordinator sites and the `strategy.mjs` exclude | core | high | none |
| T2 | Profile store and runtime/provider + min-class validation | core | high (role gate) | T1 |
| T3 | Validated `/api/roles/save`, profile and project-select endpoints | api | high | T2 |
| T4 | Per-project apply (claude file option; launch-flag record for codex/agy) | core | high | T2, T0 |
| T5 | Escalation stamping, default `by`, mismatch warning, inbox filter | core | high | T1 |
| T6 | Project-aware contract block (plus the agy instruction file if T0 says so) | core | moderate | T1, T0 |
| T7 | Settings profiles UI, project dropdown, owner badge | ui | moderate | T3 |
| T8 | Docs: AGENTS.md rule 12, CLAUDE.md, PRD T22 marked done, HANDOFF, CONTEXT.md term "Orchestrator profile" | docs | low | T2–T7 |

**Review.**

- Every high-impact task gets an independent reviewer through Hermes, plus a line-by-line
  orchestrator review before the integration merge.
- Each brief carries a `Files:` allowlist (the one from the design) and a `## How to verify`
  command, for example `node --test test/role-*.test.mjs`.

## Verification (end to end, after integration)

1. `npm test` is green, and `node --check` passes on every changed file.
2. **Backward compatibility:** with no profiles in roles.json, the agent2mind project's coordinators
   are still `claude, hermes, jev`, and its contract block is unchanged apart from naming the
   default profile.
3. **Scratch project** with `policy.orchestrator: "gpt-lead"`:
   - `node src/cli.mjs context <project>` shows codex as a coordinator with no codex worker lane,
     and claude as worker-eligible;
   - the generated AGENTS.md names gpt-lead;
   - a blocked assessment's coordination record has `to: codex`.
4. `decide` with `by: claude` on that project succeeds and records `by-mismatch`.
5. Refusals: saving a profile with a flash model, `provider: anthropic` for agent codex, or agent
   `hermes`.
6. Dashboard on a scratch port (`PORT=7319`): create a profile, assign it to the project, and check
   the owner badge.
7. After merge, restart 7317 through `agent2mind-restart.path` (standing approval, check the cgroup
   first).
