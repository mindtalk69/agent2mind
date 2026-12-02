# Task: independent re-review of RC1 after fix round 3

Type: review

## Goal
Review branch `agent/grok/review-consistency-no-findings-prose-fix3-rd4b38021183af72b` (head 8eba3b0, base f36c63c; RC1 1bdf934, fix 8145bc2, fix2 810deaa, fix3 8eba3b0) against its brief
`tasks/review-consistency-no-findings-prose.md` and fix briefs `tasks/review-consistency-no-findings-prose-fix.md`, `-fix2.md`, `-fix3.md`, AGENTS.md "Current direction" (karpathy-guidelines). Verdict accept
or reject. The change loosens a fail-closed check in the review gate, so it gets a second review besides the gate's own.
Write your own findings; do NOT read any other review report for this revision first.

Files:
- tasks/reviews/review-consistency-no-findings-prose-review-r4-2026-12-02.md
- tasks/reviews/review-consistency-no-findings-prose-review-r4-2026-12-02.verdict.json

## Scope
- Inspect `git diff f36c63c 8eba3b0` and the whole of `consistent()` in `src/review-gate.mjs`. Run the brief's "How to
  verify" and report the counts (lead run: 85/85 focused, 1616/1616 `npm test`, gate-push accept). Earlier rejects: kimi B1/B2 (`agent/kimi/review-consistency-no-findings-prose-b`) , dsh D1/D2 (`agent/dsh/review-consistency-no-findings-prose-r2`) and muse H1/H3 (`agent/muse/review-consistency-no-findings-prose-r3`); read them after writing your own findings and check every finding is resolved. The rule is now word-based by design; over-rejecting ordinary prose fails closed and is acceptable.
- Lead questions:
  1. Can a report that declares findings (by ID, heading, bullet, table row or a severity phrase) now pass as
     consistent with `findings: []`, or a report with findings pass against a verdict with none? Try adversarial lines:
     `No findings. But B1 below is blocking.`, `None. See S-1.`, `No findings! [N1]`, a declaration followed by a
     heading-level finding, multiple declaration lines, a declaration outside the Findings section.
  2. Does the unanchored ID test on the trailing prose reject ordinary prose too often (e.g. `utf8`, `sha256`,
     `node22`)? That fails closed, so note it, but say whether it would have held the real report in the brief.
  3. Are the four new assertions failing on f36c63c for the right reason?
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"review-consistency-no-findings-prose","base":"f36c63c","head":"8eba3b0",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none. Every
  finding heading in the report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/review-consistency-no-findings-prose-review-r4-2026-12-02.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/review-consistency-no-findings-prose-review-r4-2026-12-02.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/`. No servers on 7317/7417. No external
  network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
