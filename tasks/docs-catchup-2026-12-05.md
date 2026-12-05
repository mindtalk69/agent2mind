# Task: T9-docs — README, GUIDE and HANDOFF catch up with the 2026-12-05 changes

Type: docs

## Goal
PRD T9 (docs part). These merged changes are not yet in the user docs. Describe each where the file already
covers that area; read the merged code or briefs named here for the facts, do not invent behavior.

| Change | Merge | Source |
|---|---|---|
| Advisory reviews: an advisory reviewer that fails is recorded `unavailable` on the gate (AR4); advisory reviews are never held for JEV unsure/unavailable, JEV `objects` or a dispatch failure records `unavailable` (AR6); only gate-created local reviews count as advisory (AR6-fix/fix2); dispatch failure text carries the detail (AR6-notes) | 4b916f8, 4ff47fd, a7ff43c | tasks/advisory-review-*.md, docs/HERMES.md |
| Router pins: `routerModels` in `data/agents.json` (copilot `fusion`, `auto`); lane re-verify accepts any later run for a router pin; audit `router-pin` info finding | b4a1cfb, 1330ebb | tasks/router-pin-*.md |
| Reviewer role: the gate's first reviewer and replacements follow the `reviewer` role in `data/roles.json` (primary + fallback, matched on lane model and provider); fleet audit `## Reviewers` section with `reviewer-role-unmatched`, `reviewer-shortfall`; `credit-mark` finding for agents with an open Hermes credit mark | ba067c1, e170b67 | tasks/reviewer-role-*.md |

Where:
1. `GUIDE.md`: the review gate / audit / roles sections (for example "Keep assignments fresh and
   reviewable" ~line 77 and "4.11 Configure role models" ~line 438). Also fix ~line 851 "It does not run the
   dispatch queue. No retries, no scheduling" — the assessment supervisor dispatches authorized packages
   through Hermes and retries per the recovery policy (PRD T9); say that instead.
2. `README.md`: only if it lists features or counts these change (keep it short).
3. `docs/HANDOFF.md`: machine state as of 2026-12-05 in the existing sections ("Machine facts", "Decisions
   and why", "Open items"): reviewer role = opencode-go/glm-5.3-flash, fallback azure/grok-4.7 (pi),
   kimi-k3.1-pro (codebuddy); pi has a review lane (azure/grok-4.7); muse has no review capability
   (5 JEV holds); codebuddy on kimi-k3.1-pro (Tencent hy models return 400); copilot on fusion; adk-pilot
   advisory reviewer on Azure OpenAI gpt-6.1-sol with fallback gpt-6-astra, under evaluation until
   2026-12-19 or 10 gates (`tasks/reviews/adk-pilot-evaluation-2026-12.md`). Remove open items these
   facts close; do not delete unrelated items.

Files:
- README.md
- GUIDE.md
- docs/HANDOFF.md

## Classification and review
- Incorrect-result impact: low (documentation). Base: main.

## Acceptance criteria
- [ ] GUIDE.md describes advisory `unavailable`, the no-hold rule and its local-only trust condition, the
      reviewer role (primary/fallback, provider match), the audit Reviewers section and `credit-mark`, and
      router pins.
- [ ] `grep -c "does not run the dispatch queue" GUIDE.md` is 0.
- [ ] HANDOFF.md carries the 2026-12-05 facts above.
- [ ] No secret, key, token or email in the diff; `npm test` green (codebase/docs tests).

## How to verify
```bash
grep -c "does not run the dispatch queue" GUIDE.md || true
grep -nE "reviewer role|credit-mark|routerModels|unavailable" GUIDE.md | head
npm test
```

## Out of scope
- CLAUDE.md and AGENTS.md (T21 owns them), code changes, other projects.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No changes outside Files. Plain, factual English; match each file's existing style.
