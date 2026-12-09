# Task: AI Strategies HANDOFF addendum, two wording corrections

Type: docs

## Goal
Both reviewers of `ai-strategies-fix3` (pi S1, opencode S1) found two inaccurate bullets in the
"2026-12-09 — AI Strategies addendum" section of `docs/HANDOFF.md`. That work is merged on main.
Correct only these two bullets:

1. "The plan policy's recorded `reviewerPolicy` takes precedence..."
   - Say instead: the **strategy revision's** `policy.validation.reviewerPolicy` takes precedence
     over the stored reviewer role when a bound project's roles resolve, in both directions.
   - The stored revision itself is not changed.
2. "Strategy revisions publish with no-clobber semantics: saving an existing name is refused..."
   - Say instead: saving into an existing strategy publishes the next `rev-N.json`, and never
     overwrites an existing revision file (link-based, with a retry on a collision).
   - Only creating a strategy whose name already exists is refused.

Files:
- docs/HANDOFF.md

## Context
- Skills to load: none.
- Change nothing else in the file.

## Classification and review
- Required capabilities: docs. Impact: low.
- Review: an independent reviewer through Hermes.
- Base: main.

## Acceptance criteria
- [ ] `git diff main -- docs/HANDOFF.md` changes only those two bullets.
- [ ] `grep -n "plan policy's" docs/HANDOFF.md` and `grep -n "saving an existing name is refused" docs/HANDOFF.md` print nothing.

## How to verify
```bash
! grep -n "plan policy's\|saving an existing name is refused" docs/HANDOFF.md
test "$(git diff main --numstat -- docs/HANDOFF.md | awk '{print $1+$2}')" -le 4
```

## Recovery
- Budget: maxAttempts 1.
