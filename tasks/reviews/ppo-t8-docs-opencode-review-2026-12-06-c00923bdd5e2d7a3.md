# Review — ppo-t8-docs (opencode)

- **Reviewer:** opencode/opencode-go/glm-5.3-flash
- **Task:** ppo-t8-docs — document per-project orchestrator owners (AGENTS rule 12, CLAUDE.md,
  CONTEXT terms, PRD T22, HANDOFF, README, GUIDE)
- **Base:** dfd3283ec7c9e801c6b6a53d1780673400b84c2f
- **Head:** c23335ce6bc50f5acbffdd7897effc776cff3007
- **Diff scope:** docs-only; 7 files (AGENTS.md, CLAUDE.md, CONTEXT.md, GUIDE.md, README.md,
  docs/HANDOFF.md, docs/prd/2026-11-27-autonomous-loop.md), +63/−12.

## What the diff does

Updates the docs to describe the per-project orchestrator owners that PPO T0–T7 already merged into
this tree (the base commit contains the T0–T7 code; the diff touches no source file):

- **AGENTS.md rule 12** — replaces the "Planned: named role profiles" text with the implemented
  per-project owner model (profiles in `data/roles.json`, `policy.orchestrator`, derived
  coordinators, `node src/cli.mjs orchestrator <project>`).
- **CLAUDE.md** — one-paragraph lead-map update to match rule 12.
- **CONTEXT.md** — Coordinator term now names the project's owner agent; new **Orchestrator
  profile** glossary entry.
- **GUIDE.md 4.12** — operator walkthrough of profile creation, project-row selection, Apply and
  the launch command.
- **README.md** — Apply writes `<project>/.claude/settings.json` for a claude owner (list item 8);
  the `orchestrator` CLI line in the command list.
- **docs/HANDOFF.md** — new 2026-12-06 section (implementation summary, use-it steps, follow-ups)
  and the old "still open from T22" note flipped to done.
- **docs/prd** — T22 row marked Done 2026-12-06 with the T0–T7 sub-item list.

## Checks performed

Every normative statement was checked against the code in this tree (all verified):

- Profiles (agent claude/codex/agy, provider, model, fallback, reasoningEffort) in `data/roles.json`,
  validated on save by `src/role-validate.mjs` `validateOrchestratorProfile`: runtime↔provider fit
  (`ORCHESTRATOR_RUNTIMES`), top-tier minimum class (`ORCHESTRATOR_MIN_CLASS`, "top tier only"
  operator decision), agent installed/ready with the model listed. ✓
- Project picks a profile by name in `fleet.json` `policy.orchestrator`
  (`src/strategy.mjs` mergeFleet lines 440–498, including `allowOwnerLane`; `null` clears). ✓
- Implicit `default` profile from the orchestrator role, agent claude
  (`src/orchestrator-owner.mjs` `orchestratorProfiles`/`resolveOwner`); an explicit `default`
  profile shadows the implicit one (spread order) — matches the follow-up list. ✓
- Coordinators derived at read time `[owner, hermes, jev]` in `src/orchestrator-owner.mjs`
  `defaultCoordinators`; nothing rewritten. ✓
- CLI `node src/cli.mjs orchestrator <project>` (src/cli.mjs:115–135) prints the launch command with
  `A2M_ORCHESTRATOR_AGENT` set (`src/role-apply.mjs` `orchestratorLaunchCommand`: claude no flag,
  codex `-m`, agy `--model`). ✓
- Apply writes the project `.claude/settings.json` with backup for a claude owner; codex/agy are
  skipped with `launch-flag` (`applyProjectOwner`, `projectOwnerDrift`, strategy.mjs:789/923). ✓
- Generated contract block names the owner in CLAUDE.md/AGENTS.md and GEMINI.md is written for an
  agy owner (`src/orchestrator.mjs` `orchestratorBlock` owner line; strategy.mjs GEMINI.md branch;
  `src/cli.mjs` policy command creates GEMINI.md for agy). ✓
- API: `GET`/`POST /api/roles/orchestrator-profiles` (delete refused when default or selected),
  `POST /api/projects/<name>/orchestrator` (profile string or null, validates via
  `validateProjectOrchestrator`), `/api/roles/save` preserves
  `orchestratorProfiles`/`defaultOrchestratorProfile` (src/server.mjs:807–890). ✓
- Escalations and supervision reports go to the project's owner (`src/assessment.mjs`
  `projectOwner` + `emitReport` to `owner.agent`); `decide` defaults `by` to the owner; a non-owner
  `by` records `byMismatch`, never blocks. ✓
- Follow-ups verified in the code: credit (`markCreditFailure`) and auto-recovered notices still
  hard-code `to: 'claude'`; `by: human` hits by-mismatch (should be exempt, per routing-log);
  no CSS rule targets the owner `.pending` badge (style.css only styles `.agent-source.pending`);
  explicit `default` shadows the implicit profile; the CLI `policy` GEMINI.md creation
  (src/cli.mjs:996–1000) has no test coverage. All six match the routing-log PPO T5b follow-up
  line verbatim. ✓
- PRD T22 "Done 2026-12-06 (PPO T0–T7 merged)" — all merges present in history (T0 4b9d3ef, T1
  9060125, T2 1254898, T3 a713ecc, T5 350e16f, T5b 771a9dc, T6 c57add8, T4 6296714, T7 d1003d2). ✓
- "No generated marker block changed": every edit sits outside `agent2mind:orchestrator` /
  `agent2mind:lanes` markers in AGENTS.md (markers at 97/476/604/621) and CLAUDE.md (39/418/477/494);
  marker positions unchanged between base and head. ✓
- Guide numbering: new section is `### 4.12`, after 4.11 as referenced by HANDOFF. ✓
- **npm test** — 2319 pass, 0 fail (30.9 s). ✓

## Findings

### N1 — README CLI list comment column misaligned (note)
README.md:420 — the new `node src/cli.mjs orchestrator sim-koreksi  # …` line puts its comment
several columns left of the aligned comment column used by the neighbouring `policy`/`bootstrap`
lines. Cosmetic only.

### N2 — PRD T20 row's role-validate.mjs note is now imprecise (note)
docs/prd/2026-11-27-autonomous-loop.md:125 — "src/role-validate.mjs has no JEV or minimum-class
gate" was accurate at 2026-11-30 but as a file-level claim it is now stale: T22's profile
validation added a minimum-class and runtime-fit gate to that file (`validateOrchestratorProfile`).
T20's own gap (live test + JEV gate for the `/api/roles/apply` role check) genuinely remains, so
the row is not wrong about what is still open — the sentence is just no longer precise about the
file. Touching T20 was outside this task's scope.

### N3 — CLAUDE.md "each project names a profile" overstates (note)
CLAUDE.md:10 — a project with nothing configured runs the implicit `default` profile; it does not
"name" one. HANDOFF documents the implicit default correctly, so the lead map alone slightly
overstates. Cosmetic wording.

### N4 — GUIDE 4.12 implies effort applies to every profile agent (note)
GUIDE.md:507 — "(agent claude, codex or agy, plus provider, model, fallback and effort — checked on
save)". Effort is validated for claude profiles only (`src/role-validate.mjs:122` rejects effort
for codex/agy with "effort is not supported for … profiles yet"). The field list reads as if all
four fields apply to all three agents.

## Unverified areas

- The follow-up "Hermes run-2 treats a busy qualified lane as ineligible" — I confirmed it is
  recorded verbatim in the routing log (ROUTING-LOG.md:370, PPO T5b) and that the general path
  queues busy lanes (`localEligibility`), but I did not reproduce the specific run-2
  blocked-instead-of-queued behaviour; it is cited as an open follow-up, not as implemented
  behaviour, so the docs make no claim requiring proof.
- The dashboard's rendered Settings UI (profiles form, owner dropdown) was reviewed in
  `public/app.js` source only, not driven in a browser.
- `applyProjectOwner`/`writeClaudeRole` behaviour on a live project `.claude/settings.json` was
  verified from code and tests, not executed against a real project directory in this session.

## Verdict

Docs-only change; every behavioural statement matches the merged T0–T7 code; no generated marker
block changed; follow-ups are listed and traceable; `npm test` green (2319/2319). Four note-level
nits, none blocking. **Accept.**
