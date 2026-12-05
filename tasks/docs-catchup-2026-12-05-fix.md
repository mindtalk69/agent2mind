# Task: T9-docs-fix — HANDOFF advisory rule inverted; README contract summary model-neutral

Type: docs

## Goal
T9 gate (opencode S1 + N1-N2, adk-pilot S1) and T21 gate (opencode S2), 2026-12-05, on branch
`agent/muse/docs-catchup-2026-12-05`:

1. **S1, HANDOFF ~line 1552.** "failures and JEV non-`objects` outcomes are recorded `unavailable`" is
   inverted. The rule (AR6, `src/assessment.mjs`; GUIDE.md already states it): JEV unsure or unavailable →
   the advisory review proceeds; JEV `objects` or a dispatch failure → recorded `unavailable`; an advisory
   review that fails after it ran (AR4) → recorded `unavailable`. Rewrite the sentence to say exactly that.
2. **N2, HANDOFF ~line 1544.** "pi ... covers gate reviews when `muse` is JEV-held" is historical: muse no
   longer has the review capability, and pi is the reviewer role's first fallback
   (`data/roles.json`: primary opencode-go/glm-5.3-flash, fallback azure/grok-4.7, kimi-k3.1-pro). Say that.
3. **N1, GUIDE ~line 491.** Provider matching: a lane that declares a `provider` must equal the role entry's
   provider; a lane without a provider matches on model alone (`preferredReviewerLane` in
   `src/review-gate.mjs`). Add that.
4. **T21 S2, README ~lines 1034-1040.** The contract summary says "It tells Claude to:" and "use **Opus** ...
   **Sonnet** ...". Since T21 the generated contract is model-neutral: "It tells the orchestrator (the
   `orchestrator` role in `data/roles.json`; default Claude Opus) to:" and "use the **high** quality class
   (default Claude Opus) for difficult/ambiguous/high-risk planning and review, the **standard** class
   (default Claude Sonnet) for moderate". Keep the rest of the list.

Files:
- docs/HANDOFF.md
- GUIDE.md
- README.md

## Classification and review
- Incorrect-result impact: low (documentation). Base: agent/muse/docs-catchup-2026-12-05.

## Acceptance criteria
- [ ] `grep -c 'non-`objects` outcomes are recorded' docs/HANDOFF.md` is 0; the rule matches item 1.
- [ ] HANDOFF names pi as the reviewer role's first fallback, not muse's stand-in.
- [ ] GUIDE states the provider rule in item 3.
- [ ] `grep -c 'It tells Claude to' README.md` is 0 and README has no `**Opus**`/`**Sonnet**` in the contract summary.
- [ ] `npm test` green.

## How to verify
```bash
grep -n 'objects' docs/HANDOFF.md | head
grep -c 'It tells Claude to' README.md || true
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No changes outside Files. Facts from code and briefs only.
