# Task: independent review a of CR1 (credit failures forwarded; dry agent skipped)

Type: review

## Goal
Review branch `agent/codex/credit-failure-forward-fix-rd22ff69f5848711c` (head 9aacd6b, base 4e696d1; CR1 be9af91 plus a
test-only fix round) against `tasks/credit-failure-forward.md` and `-fix.md` (operator decision 2026-12-02: when an
agent has no credit, Hermes forwards the task to another agent). Verdict accept or reject. High impact: recovery and
dispatch without an Orchestrator decision. Write your own findings; do NOT read any other review report first.

Files:
- tasks/reviews/credit-failure-forward-review-a-2026-12-03.md
- tasks/reviews/credit-failure-forward-review-a-2026-12-03.verdict.json

## Scope
- Inspect `git diff 4e696d1 9aacd6b` and the surrounding recovery/eligibility code (`failure()`, `decide` retry/reassign,
  `localEligibility`, `src/capacity.mjs`). Run the brief's verify and report the counts (lead run: 76/76 focused,
  1693/1693 `npm test`, gate-push accept).
- Lead questions:
  1. Budget: does `prior` now count only replacement attempts? Can a loop of automatic reassigns exceed
     `maxAttempts`? Is the first attempt and a reassessment excluded?
  2. Impact: only `credits` and `rate_limit` (route other) bypass the high-impact rule; every other class still returns
     a high-impact task to the Orchestrator. Does the replacement still go through eligibility, JEV/unsure policy and
     the review gate?
  3. Dry-agent mark: how is it stored (file, mode, backup), how long does it last, what clears it, does it survive a
     restart, and can a stale or forged mark exclude every lane or a healthy agent forever? Does it ever print a key?
  4. All lanes dry: the task is held with a reason naming them, not dispatched and not looped.
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"credit-failure-forward","base":"4e696d1","head":"9aacd6b",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict with findings (file:line, concrete scenario), checks performed and areas not verified.

## How to verify
```bash
test -s tasks/reviews/credit-failure-forward-review-a-2026-12-03.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/credit-failure-forward-review-a-2026-12-03.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/`. No servers on 7317/7417. No network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
