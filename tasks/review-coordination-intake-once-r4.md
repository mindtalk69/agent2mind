# Task: independent re-review of CI1 after fix round 3 (final)

Type: review

## Goal
Review branch `agent/codex/coordination-intake-once-fix3-r08efcffa01d7aa56` (head d37d158, base bce1b9b; rounds cec1130, 67fe4b2, 7204fa3) against its brief
`tasks/coordination-intake-once.md` and fix briefs `tasks/coordination-intake-once-fix.md`, `-fix2.md`, `-fix3.md`, AGENTS.md "Current direction" (karpathy-guidelines). Verdict accept or reject.
High impact: this decides whether an Orchestrator cancel sticks and whether old submissions are re-dispatched. Write
your own findings; do NOT read any other review report for this revision first.

Files:
- tasks/reviews/coordination-intake-once-r4-review-2026-12-02.md
- tasks/reviews/coordination-intake-once-r4-review-2026-12-02.verdict.json

## Scope
- Inspect `git diff bce1b9b d37d158` and the surrounding store/supervisor code (`createAssessmentStore` readAll/submit, the
  intake loop ~1533). Run the brief's "How to verify" and report the counts (lead run: 80/80 focused, 1676/1676
  `npm test`, gate-push accept).
- Lead questions:
  1. After deploy, every existing job lacks `sourceEventId`; the legacy key is `[correlationId, taskId]`. Can a replay
     still reopen a cancelled/superseded legacy job, or re-create a finished one after a revision change? Can the legacy
     key wrongly swallow a deliberate resubmission (new event, new correlation) or a gate review / retry / reassign
     (which do not pass `sourceEventId`)?
  2. Does the delivery index stay correct across incremental reads, a full reload (inode change, compaction), the
     provisional last line (`tailUndo`), and a failed read (ST1 keeps the old cache)? Any path where `deliveries` and
     `jobs` disagree?
  3. `lastDuplicateSourceEventId` is written when a distinct event hits an existing open revision. Can that write
     repeat every tick (store growth like ST1) or race with a running job (`AssessmentRunStopped`, stale-run guard)?
  5. Scope check: the fix also changed the generic duplicate rule in `store.submit` from "not cancelled/superseded" to `!stoppedDuringRun(existing)` for every channel. Which states does that newly treat as resubmittable or as duplicate, and is any behavior change for MCP/local submits, retry, reassign or gate reviews unintended? Earlier rejects: dsh and kimi round 1 (`agent/dsh/review-coordination-intake-once-b`, `agent/kimi/review-coordination-intake-once-a`), kimi round 2 B1 receipt-after-job ordering (`agent/kimi/review-coordination-intake-once-r2-a`), dsh round 3 B1/B2 legacy fallback (`agent/dsh/review-coordination-intake-once-r3b`); muse accepted round 2 (`agent/muse/review-coordination-intake-once-r2-b`); after your own findings, check each is resolved.
  4. Do the new tests fail on bce1b9b for the right reason, and do they cover cancel-stick, revision-change, MCP
     resubmit after cancel, and two distinct events for one task?
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"coordination-intake-once","base":"bce1b9b","head":"d37d158",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none. Every
  finding heading in the report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/coordination-intake-once-r4-review-2026-12-02.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/coordination-intake-once-r4-review-2026-12-02.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read or edit `~/.config/agent2mind/`. No servers on 7317/7417. No
  external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
