# Task: independent review b of JEV-R2 (no capability evidence -> unavailable, MS fallback)

Type: review

## Goal
Review branch `agent/grok/jev-empty-evidence-fix3b-rfb9298adc2267572` (head 11aab99, base 5d0355f) against the briefs
`tasks/jev-empty-evidence.md` and its fix rounds `tasks/jev-empty-evidence-fix.md`, `-fix2.md`, `-fix3.md`, and
AGENTS.md "Current direction" (karpathy-guidelines). Verdict accept or reject. The gate's reviews are stranded (RG2
gap), so this standalone review replaces one. Write your own findings; do NOT read any other review report first.
High impact: this changes how routing assignments are approved.

Files:
- tasks/reviews/jev-empty-evidence-review-b-2026-12-01.md
- tasks/reviews/jev-empty-evidence-review-b-2026-12-01.verdict.json

## Scope
- Inspect `git diff 5d0355f 11aab99` and the surrounding code: `assess` in `src/assessor.mjs`, the two JEV call sites
  in `src/assessment.mjs` (~886 routing, ~1105 failure advice), `jevEvidence` in `src/capability-registry.mjs`.
  Run the brief's "How to verify" and report the counts.
- Lead notes:
  1. Rule: any `evidence` with a `capabilitySnapshot` key and (snapshot missing OR no `registered: true` candidate)
     skips JEV and becomes `unavailable`/`no_evidence`, then the MS fallback. Is there a path where this lets a
     high-impact assignment through without any independent check (e.g. fallback disabled, MS unavailable, shadow
     mode)? It must still end held, never auto-accepted.
  2. Failure advice (~1105) now also skips JEV on empty evidence. Is that output still safe (advice only)?
  3. Tests: do the changed fixtures in `test/assessment.test.mjs` and `test/assessor.test.mjs` still test what their
     names say, or did any assertion get weakened to pass?
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"jev-empty-evidence","base":"5d0355f",
  "head":"11aab99","findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,
  "summary":"..."}],"checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept
  has none. Every finding heading in the report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/jev-empty-evidence-review-b-2026-12-01.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/jev-empty-evidence-review-b-2026-12-01.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/`. No servers on 7317/7417. No
  external network or live JEV/MS calls.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
