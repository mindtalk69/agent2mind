# Review: ppo-fu-g-docs (opencode, independent)

- Reviewer: opencode / opencode-go / glm-5.3-flash
- Base: `efea3cd993ca2c69d9c4cda6ff2662b3dc89a052`
- Head: `60106ab6003df3df9b2b09768c7ec984fb5d15ba`
- Task: `ppo-fu-g-docs` — five doc corrections (T8 notes, effort, run-2 hold diagnosis)
- Brief: `tasks/ppo-fu-g-docs.md`

## Scope check

`git diff --stat` between base and head touches exactly the seven allowed files
(`README.md`, `CLAUDE.md`, `AGENTS.md`, `GUIDE.md`, `CONTEXT.md`, `docs/HANDOFF.md`,
`docs/prd/2026-11-27-autonomous-loop.md`) and nothing else — no code, no tests.

## Correction-by-correction verification

1. **README.md comment alignment (T8 N1).** Line 420 `node src/cli.mjs orchestrator sim-koreksi`
   comment column now aligns with its neighbours in the block. Only whitespace changed. ✓
2. **PRD T20 row (T8 N2).** New wording: orchestrator profiles have a minimum-class and
   runtime-fit gate and `validateRoleAssignment` checks Anthropic runtime fit for the orchestrator
   role; live test, JEV confirmation, global-role minimum-class check and the Settings caveat card
   remain. Verified against code: `validateOrchestratorProfile` calls `meetsOrchestratorClass`
   (`src/role-validate.mjs:82`) and checks the runtime's provider list (`:74-79`);
   `validateRoleAssignment` rejects a non-Anthropic orchestrator provider (`:189-190`); the
   `/api/roles/apply` handler (`src/server.mjs:896-920`) runs no live test and no JEV; no caveat
   card exists under `public/`. Accurate. ✓
3. **CLAUDE.md line 10 (T8 N3).** Now says a project *may* name a profile and otherwise the
   implicit `default` profile applies. Matches `resolveOwner`
   (`src/orchestrator-owner.mjs:16`: `policy?.orchestrator ?? roles?.defaultOrchestratorProfile ??
   DEFAULT_PROFILE`, with the implicit `default` entry always present in `orchestratorProfiles`).
   The line is outside the generated marker block (starts at line 39) and the phrase is not
   produced by the generators, so the edit is not generator-owned. ✓
4. **Effort claude-only (T8 N4).** Added to all four required places: AGENTS.md rule 12 (line 68),
   GUIDE.md 4.12 (line 508), CONTEXT.md "Orchestrator profile" (line 26), HANDOFF 2026-12-06
   section (line 8). Matches `src/role-validate.mjs:122`
   (`effort is not supported for ${agent} profiles yet`); since `ORCHESTRATOR_RUNTIMES` covers only
   claude, codex and agy (`src/role-capabilities.mjs:11`), "codex and agy profiles refuse it" is
   exact. ✓
5. **HANDOFF run-2 hold correction (T8 N5).** The wrong item ("Hermes run-2 treats a busy
   qualified lane as ineligible") is removed and replaced with "a transient model-availability flip
   held PPO T6-fix (research: follow-up B)" (line 27-28). This matches the routing-log record
   (`tasks/ROUTING-LOG.md:370`: "T6-fix run-2 hold was a transient model-availability flip
   (not busy-lane; corrected 2026-12-06, research follow-up B)") and the follow-up B brief
   (`tasks/ppo-fu-b-availability-flip.md`: codex marked ineligible with "model gpt-6.2-sol is not
   available" at 03:38). The remaining follow-ups are regrouped under "In progress (PPO
   follow-ups)" and are not claimed done — consistent with the brief and with the routing log
   (no ppo-fu-a/c/d/e entries yet). Spot-checked the carried-over claims against code: no CSS rule
   styles the owner `.pending` badge (only `.agent-source.pending`, `public/style.css:2821`);
   `by: human` has no exemption from the by-mismatch check (`src/assessment.mjs:1956`);
   credit and auto-recovery notices emit `to: 'claude'` (`src/assessment.mjs:1253`, `:1315`);
   an explicit `default` entry shadows the implicit one (`orchestratorProfiles` spread order,
   `src/orchestrator-owner.mjs:7-10`); the CLI `policy` GEMINI.md creation has no test
   (`test/orchestrator.test.mjs` covers only the T6 contract block and bootstrap, not `policy`). ✓

## Marker blocks

No `agent2mind:orchestrator:*` or `agent2mind:lanes:*` marker line appears in the diff. The
AGENTS.md edit sits at lines 64-68, outside the marker block (98-477); the CLAUDE.md edit at
line 10, outside its block (39-418). No marker block changed.

## Tests

`npm test` → 2319 pass, 0 fail, 0 cancelled, 0 skipped.

## Findings

### N1 — run-2 hold diagnosis asserted while the research deliverable is not merged (note)

`docs/HANDOFF.md:27` states "a transient model-availability flip held PPO T6-fix" as fact, but the
follow-up B research deliverable (`docs/research/2026-12-06-model-availability-flip.md`) does not
exist yet — only the routing-log assertion (`tasks/ROUTING-LOG.md:370`) and the follow-up brief
support it, and I did not independently inspect the coordination records or service journal. The
task brief prescribed this exact wording, so the implementation matches the brief; the residual
risk is that the research could revise the cause. Severity: note.

### N2 — GUIDE.md parenthetical is hard to parse (note)

`GUIDE.md:508` reads "plus provider, model, fallback, and effort — accepted for claude profiles
only; codex and agy profiles refuse it — checked on save". The double dash-parenthetical between
the field list and "checked on save" forces a re-read. Content is correct; readability only.
Severity: note.

## Checks performed

- `git diff --stat` base→head: only the seven allowed files; no code or tests.
- `grep` for `agent2mind:orchestrator` / `agent2mind:lanes` in the diff: no marker lines changed;
  edits verified outside marker ranges in AGENTS.md and CLAUDE.md.
- Effort claim verified against `src/role-validate.mjs:121-127` and
  `src/role-capabilities.mjs:11`.
- Implicit-default claim verified against `src/orchestrator-owner.mjs:16` and `:7-10`.
- PRD T20 wording verified against `src/role-validate.mjs:82`, `:74-79`, `:189-190` and the
  `/api/roles/apply` handler in `src/server.mjs:896-920` (no live test, no JEV), and no caveat
  card under `public/`.
- Run-2 hold replacement verified against `tasks/ROUTING-LOG.md:370` and
  `tasks/ppo-fu-b-availability-flip.md`.
- Carried-over HANDOFF items spot-checked in `src/assessment.mjs` (by-mismatch, credit
  notifications), `public/style.css` (`.pending`), `src/orchestrator-owner.mjs` (default
  shadowing), and `test/orchestrator.test.mjs` (no `policy` GEMINI.md test).
- README alignment confirmed by reading the block around line 420.
- `npm test` → 0 fail.

## Unverified areas

- The root cause of the model-availability flip itself: the follow-up B research report has not
  been merged, and I did not inspect the coordination records (`assessment.local.checked`,
  `capsGeneratedAt`) or the service journal myself.
- Rendering of the docs on the dashboard or after a future doc regeneration for other projects
  (out of scope for this task).
