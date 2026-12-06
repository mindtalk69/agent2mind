# Task: document per-project orchestrator owners (PPO T8)

Type: docs

## Goal
This is task T8, the last task of the per-project orchestrator plan
(`tasks/per-project-orchestrator.plan.md`). T0–T7 are merged. Bring the lasting docs in line with
what shipped. Every claim must match the code on `main`. Cite file paths. Never describe planned
behaviour as done.

What shipped:
- **Profiles.** `data/roles.json` can hold `orchestratorProfiles` and `defaultOrchestratorProfile`
  (T1, T2).
  - Each profile has an `agent` (claude, codex or agy), `provider`, `model`, `fallback` and
    `reasoningEffort`.
  - An implicit `default` profile is built from `roles.orchestrator`, with agent claude.
  - `src/role-validate.mjs` checks runtime↔provider (`ORCHESTRATOR_RUNTIMES` in
    `src/role-capabilities.mjs`) and the top-tier minimum class (`ORCHESTRATOR_MIN_CLASS`).
- **Owner and coordinators.** A project picks a profile by name in `fleet.json`
  `policy.orchestrator`. `src/orchestrator-owner.mjs` `resolveOwner` / `defaultCoordinators`
  derive the owner and the coordinator list at read time: `[owner agent, hermes, jev]`. Nothing is
  rewritten.
- **Escalations and reports.** Escalations and every supervision report are addressed `to` the
  project's owner (T5, T5b). A `decide` without `by` defaults to the owner. A non-owner `by` is
  recorded as `byMismatch`, never blocked. `A2M_ORCHESTRATOR_AGENT` filters the MCP inbox.
- **Generated docs.** The contract block in generated CLAUDE.md, AGENTS.md and GEMINI.md names the
  owner. GEMINI.md is written for an agy owner (T6). With nothing configured, the block is unchanged.
- **API.** `GET`/`POST /api/roles/orchestrator-profiles` and `POST /api/projects/<name>/orchestrator`
  (T3). `null` clears the owner. `/api/roles/save` preserves profiles.
- **Apply.** Apply carries `policy.orchestrator` and `allowOwnerLane` into fleet.json, and an
  explicit clear wins. For a claude owner it writes the model into `<project>/.claude/settings.json`,
  with a backup. Codex and agy owners get their model as a launch flag.
  `node src/cli.mjs orchestrator <project>` prints the launch command (T4).
- **Settings UI.** A profiles section in Settings; an owner dropdown and badge per project, with
  "pending Apply" (T7).

Files:
- AGENTS.md
- CLAUDE.md
- CONTEXT.md
- docs/prd/2026-11-27-autonomous-loop.md
- docs/HANDOFF.md
- README.md
- GUIDE.md

## Scope
- In scope:
  1. **`AGENTS.md` rule 12 (line 60).**
     - Replace the "Planned: named role profiles…" sentence with the shipped behaviour: profiles, a
       project picks one by name, one owner per project, several owners across projects.
     - Add that the coordinator list is derived from the owner, and that the owner session should
       be started with the CLI `orchestrator` command so `A2M_ORCHESTRATOR_AGENT` is set.
     - Keep the "never edit by hand" sentence.
  2. **`CLAUDE.md` line 10.** One sentence: the orchestrator is per project (profile in
     `fleet.json`), with a pointer to AGENTS.md rule 12. Do **not** edit the generated block between
     the `agent2mind:orchestrator` markers or the lanes table.
  3. **`CONTEXT.md`.**
     - Add the term **Orchestrator profile**: a named orchestrator configuration (agent, provider,
       model, fallback, effort) in `roles.json`; a project selects one; that project's **owner**.
       _Avoid_: calling a profile a lane, or saying "the orchestrator" without the project.
     - Update **Coordinator** (line 15): the coordinators are the project's owner agent plus Hermes
       and JEV. The default owner is Claude.
  4. **PRD `docs/prd/2026-11-27-autonomous-loop.md` T22 row (line 127).** Mark it **Done
     2026-12-06** with the merged tasks (T0–T7). Note that Hermes per-profile config was not part of
     this plan and remains open, if the row lists it.
  5. **`docs/HANDOFF.md`.**
     - Add a dated section at the top, "2026-12-06 — Per-project orchestrator owners", covering
       what shipped, how to use it (create a profile in Settings → pick it per project → Apply →
       run `node src/cli.mjs orchestrator <project>`), and backward compatibility.
     - List these open follow-ups:
       - Hermes run-2 treats a busy qualified lane as ineligible;
       - `by: human` is flagged as by-mismatch;
       - credit and auto-recovery notices still go to claude;
       - no CSS for the owner `.pending` class;
       - an explicit `default` profile shadows the implicit one;
       - missing tests for the CLI `policy` GEMINI.md creation.
     - In "Next session: per-role configuration" (line 1793), mark the orchestrator part done.
     - Add one more follow-up: clearing an owner cleans only `fleet.json`; the project's
       `.claude/settings.json` keeps the last profile's model (T4 review N1).
  6. **`README.md`.** Add `<project>/.claude/settings.json` (claude owner only, with a backup) to
     the "What it writes" list, and add `node src/cli.mjs orchestrator <project>` to the commands.
     (T4 review S1.)
  7. **`GUIDE.md`.** Add a short section, "Per-project orchestrator owners": create a profile in
     Settings → pick it on the project row → Apply → run the CLI `orchestrator` command. Note
     that the owner dropdown shows "pending Apply" until Apply runs.
- Out of scope - do NOT touch: code, tests, generated marker blocks, other docs.

## Classification and review
- Required capabilities, tools, permissions and environment: docs.
- Complexity and ambiguity: low. The facts are listed above. Verify each one against the code.
- Incorrect-result impact: moderate. These are the lasting rules agents follow.
- Review depth: orchestrator review of every changed line.
- Base: main.

## Acceptance criteria
- [ ] Every statement matches `main`. No marker block is changed. `npm test` is green (the docs
      lint tests included).

## How to verify
```bash
git diff --stat main -- AGENTS.md CLAUDE.md CONTEXT.md README.md GUIDE.md docs/
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- Plain, short sentences. Match each file's existing style.
