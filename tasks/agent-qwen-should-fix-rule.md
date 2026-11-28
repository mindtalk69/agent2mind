# Task: document the should-fix rule and the verdict file requirement (PRD T29)

Type: docs

## Goal
The orchestrator decided case by case whether a review's should-fix goes back to the worker or becomes a follow-up.
Write the rule into the canonical policy and the brief template so every agent applies it the same way.

Files:
- docs/orchestration-policy.md
- tasks/TEMPLATE.md

## Classification and review
- Capabilities: docs. Impact: low-moderate. Reviewer: agy, separate task. Base: a47bc56

## Scope
- In scope:
  - In `docs/orchestration-policy.md` § "Resolve findings and re-review the new revision" (~line 434), add the rule:
    blocking → send back to the same worker (re-review required); should-fix that is small and inside the brief's
    `Files:` → send back (lead may accept without a full re-review when the fix is exactly the reviewer's suggestion,
    and records that); otherwise a follow-up task linked to the review; notes → recorded only.
  - Same section: every review writes a structured verdict `tasks/reviews/<name>.verdict.json` (schema in the PRD T25
    row of `docs/prd/2026-11-27-autonomous-loop.md`; `docs/review-verdict.md` once it exists).
  - In `tasks/TEMPLATE.md` "Review evidence": one line pointing reviewers to the verdict file.
- Out of scope - do NOT touch: any other section, code, AGENTS.md, CLAUDE.md.

## Acceptance criteria
- [ ] Diff limited to those sections; wording consistent with AGENTS.md "Current direction". [ ] `npm test` green
      (policy tests read these files).

## How to verify
```bash
npm test
git diff --stat a47bc56 -- docs/orchestration-policy.md tasks/TEMPLATE.md
```

## Constraints
Docs only. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.

<!-- agent2mind: agent=qwen branch=agent/qwen/should-fix-rule base=a47bc56 -->
