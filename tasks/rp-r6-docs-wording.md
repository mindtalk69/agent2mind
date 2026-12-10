# Task: two wording fixes from the R6 docs review

Type: docs

## Goal
Review of rp-r6-docs (opencode, accept) left two notes:
1. `GUIDE.md`: the Needs-operator text says each count opens the review gate "for that scope";
   all three counts run the same handler and open the Architecture review gate unscoped. Say that.
2. `README.md` around line 893: "Selecting an invalid reviewer profile holds the review gate"
   reads loosely against the pick endpoint, which refuses an unknown profile with 400 (R5 6a). State
   both: the endpoint refuses unknown names; a profile that becomes invalid later (deleted or
   edited in roles.json) holds the review gate at run time — check `src/reviewer-profile.mjs` and
   the review-gate code for the actual runtime behaviour before writing it.

Files:
- GUIDE.md
- README.md

## Classification and review
- Capabilities: docs. Complexity: routine. Incorrect-result impact: low.
- Review: independent reviewer through Hermes. Base: main.

## Acceptance criteria
- [ ] Both sentences match the code; no other text changes.

## How to verify
```bash
git diff --stat main -- GUIDE.md README.md
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- Docs only.
