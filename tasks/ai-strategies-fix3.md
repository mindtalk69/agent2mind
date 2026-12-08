# Task: AI Strategies, fix 3: MS Decision runs under the project's role (continue your branch)

Type: core

## Goal
Continue `agent/muse/ai-strategies-fix2`, your branch. The quality gate passed, and the suite is
2471 pass, 0 fail, 0 todo. Independent review: opencode accepts, pi rejects with one blocking finding.

- **pi B1 (blocking).** The decision profile now resolves against the job's project, but the MS
  Decision call still runs with the **global** `ms-decision` role.
  - `src/assessor.mjs` `withMsRole(config)` (around line 25) fills `config.role` from
    `loadRoles()` when `config.role` is undefined.
  - The `deps.jev` adapter in `src/assessment.mjs` (around line 1127) never passes a role, so a bound
    project's `ms-decision` model and settings are ignored.
  - **Fix:** in both `deps.jev(...)` call sites (assignment, around line 1609; recovery, around line
    1986), take the `ms-decision` role from the **same** roles document you already read for
    `resolveDecisionProfile`:
    - use `roleConfig(projectRoles.roles || projectRoles, 'ms-decision')`;
    - pass it to the adapter, for example as a third argument
      `jev: (input, profile, msRole) => (overrides.assess || assess)(input, { ...base, ...(profile ? { profile } : {}), ...(msRole ? { role: msRole } : {}) })`.
  - `withMsRole` already keeps an explicit `config.role`, so do not change `src/assessor.mjs`.
  - Read the roles once per call site; do not call `deps.readRoles` twice.
  - An unbound project resolves to the global roles, so its behaviour is unchanged.
  - If `roleConfig` throws, pass no role, as `withMsRole` does today.
- **Tests** (`test/assessment-strategy.test.mjs`): exercise the execution path, not only
  resolution.
  - Bind a project to a strategy whose `ms-decision.model` is `'project-ms-model'`, while the global
    roles say `'global-ms-model'`.
  - Use an injected `assess` override (or `assessMai` recorder) and drive both the assignment path
    and the recovery path.
  - Assert that the role received carries `'project-ms-model'`.
  - Add one unbound-project case that receives the global model.
  - Each test must fail on your fix2 head.
- **opencode S1 (do it, it is small).** Add a dated (2026-12-09) "AI Strategies" addendum to
  `docs/HANDOFF.md`, five bullets at most, covering:
  - the policy `reviewerPolicy` precedence over the stored role;
  - no-clobber revision publication;
  - `GET /api/roles/document`;
  - the rejection of malformed fallback entries;
  - job-scoped role reads, including MS Decision.

Files:
- src/assessment.mjs
- test/assessment-strategy.test.mjs
- docs/HANDOFF.md

## Context
- Skills to load: none.
- Never touch `data/roles.json`, `data/agents.json`, `data/providers.json` or `data/strategy.json`.
- Never use the real `~/.config` in tests.
- Commit after each finding.

## Classification and review
- Required capabilities: core. Impact: high (scheduler decision execution).
- Review: an independent reviewer through Hermes, plus an orchestrator line review.
- Base: main, continuing from `agent/muse/ai-strategies-fix2`.

## Acceptance criteria
- [ ] `git diff agent/muse/ai-strategies-fix2 -- test/` has no removed lines.
- [ ] `npm test` gives 0 fail and 0 todo. Report the counts.
- [ ] `git diff main -- data/roles.json` is empty, and `src/assessor.mjs` is unchanged from fix2.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-strategy.test.mjs
test -z "$(git diff agent/muse/ai-strategies-fix2 -- test/ | grep -E '^-[^-]')"
test -z "$(git diff agent/muse/ai-strategies-fix2 -- src/assessor.mjs)"
test -z "$(git diff main -- data/roles.json)"
npm test
```

## Recovery
- Budget: maxAttempts 1.
