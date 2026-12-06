# Task: doc corrections after the per-project orchestrator plan (PPO follow-up G)

Type: docs

## Goal
Fix these review notes and corrections. Every statement must match `main`.
1. **`README.md`.** Align the comment column of the `node src/cli.mjs orchestrator <project>` line
   with its neighbours (T8 review N1).
2. **PRD `docs/prd/2026-11-27-autonomous-loop.md` T20 row.** The claim "src/role-validate.mjs has no
   JEV or minimum-class gate" is now imprecise. Orchestrator profiles have a minimum-class and
   runtime-fit gate; the live test and JEV confirmation gaps remain (T8 review N2).
3. **`CLAUDE.md` line 10.** "each project names a profile" overstates it. Say instead that a project
   may name a profile, and that otherwise the implicit default applies (T8 review N3).
4. **Effort.** Reasoning effort is accepted for claude profiles only; codex and agy profiles refuse
   it (`src/role-validate.mjs`). Say so wherever profile fields are listed: AGENTS.md rule 12,
   GUIDE.md 4.12, CONTEXT.md "Orchestrator profile", and the HANDOFF 2026-12-06 section (T8 review
   N4).
5. **HANDOFF correction.** The follow-up "Hermes run-2 treats a busy qualified lane as ineligible" is
   wrong. The record shows codex was ineligible because "model gpt-6.2-sol is not available" in the
   capability snapshot at 03:38. Replace that item with: "a transient model-availability flip held
   PPO T6-fix (research: follow-up B)". Also update the items that follow-ups A, C, D and E resolve.
   Mark them "in progress (PPO follow-ups)" only; do not claim them done.

Files:
- README.md
- CLAUDE.md
- AGENTS.md
- GUIDE.md
- CONTEXT.md
- docs/HANDOFF.md
- docs/prd/2026-11-27-autonomous-loop.md

## Scope
- In scope: the five corrections only. Never change generated marker blocks.
- Out of scope - do NOT touch: code and tests.

## Classification and review
- Required capabilities, tools, permissions and environment: docs.
- Complexity and ambiguity: low.
- Incorrect-result impact: low to moderate.
- Review depth: orchestrator review of every line.
- Base: main.

## Acceptance criteria
- [ ] Each correction is made; no marker block is changed; `npm test` gives 0 fail.

## How to verify
```bash
npm test
```

## Recovery
- Budget: maxAttempts 1.
