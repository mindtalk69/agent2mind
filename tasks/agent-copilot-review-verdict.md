# Task: structured review verdict file and validator (PRD T25)

Type: core

## Goal
Reviews are Markdown today; the orchestrator reads them by eye. Define a machine-readable verdict that every
review writes next to its report, and a validator, so the loop can accept on a clean verdict (PRD R4, R6).

Files:
- src/review-verdict.mjs
- test/review-verdict.test.mjs
- docs/review-verdict.md

## Classification and review
- Capabilities: core. Impact: moderate (the loop will trust this). Reviewer: agy, separate task. Base: a47bc56

## Scope
- In scope:
  - Schema (document it in docs/review-verdict.md with one full example):
    `{ "verdict": "accept"|"reject", "reviewer": "<agent>/<model>", "task": "<id>", "base": "<sha>", "head": "<sha>",
    "findings": [ { "id": "B1", "severity": "blocking"|"should-fix"|"note", "file": "<repo path>", "line": <int|null>,
    "summary": "<one line>" } ], "checks": ["<command> -> <result>"], "unverified": ["<area>"] }`
  - `parseVerdict(text)` → `{ ok, verdict, errors }`; `validateVerdict(obj)` with rules: verdict enum; a `reject` must
    have at least one blocking finding; an `accept` must have none; ids unique; severity enum; base/head look like
    git shas (7-40 hex); file paths relative (no leading `/`, no `..` segment).
  - `verdictPathFor(reportPath)` → same name with `.verdict.json`.
  - `isCleanAccept(verdict)` → accept with no blocking findings (should-fix allowed).
- Out of scope - do NOT touch: existing review reports, assessment.mjs, plan.mjs, server.mjs, UI.

## Acceptance criteria
- [ ] Tests for every rule (valid accept, valid reject, reject without blocking, accept with blocking, bad severity,
      duplicate id, absolute/.. path, bad sha, malformed JSON). [ ] `npm test` green; `node --check`.

## How to verify
```bash
node --check src/review-verdict.mjs
node --test test/review-verdict.test.mjs
npm test
```

## Constraints
Zero dependencies (no JSON-schema library). Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.

<!-- agent2mind: agent=copilot branch=agent/copilot/review-verdict base=a47bc56 -->
