# Task: independent review b of ST1 (assessment store growth/readability)

Type: review

## Goal
Review branch `agent/codex/st1-store-growth-fix2-rfe1e13c26065df64` (head ada6635, base 88fe40c) against its briefs `tasks/assessment-store-growth.md`, `-fix.md`, `-fix2.md` and AGENTS.md "Current direction"
(karpathy-guidelines). Verdict accept or reject. The review gate's own reviews were stranded (RG2 gap), so this
standalone review replaces one of them. Write your own findings; do NOT read any other review report for this revision
first. High impact.

Files:
- tasks/reviews/st1-store-growth-r2-review-b-2026-12-01.md
- tasks/reviews/st1-store-growth-r2-review-b-2026-12-01.verdict.json

## Scope
- Inspect `git diff 88fe40c ada6635` and the surrounding code. Run the brief's "How to verify" and report the counts.
- Lead notes (re-review of a fix round: the first-round reports are `tasks/reviews/st1-store-growth-review-{a,b}-2026-12-01.md`; you may read the one you wrote; check every finding is resolved and look for regressions):
  1. Store read: is the line-by-line parse in `readAll` equivalent to the old one for incremental tail reads, the
     provisional last line (`tailUndo`), malformed lines and the fingerprint/snapshot? Any case where a record is
     applied twice, lost, or a stale provisional record survives?
  2. Error path: after a successful load, a read error now returns the cached `jobs`. Can that hide a real change (e.g.
     the file replaced by a compacted copy with a new inode while the read fails) and make the supervisor act on stale
     state? On a first load a non-ENOENT error throws: do all callers (supervisor tick, MCP `assessment_decide`,
     server `/api/assessments`, CLI) report it instead of crashing the service?
  3. Gate write: `steps.reviewGate` is now saved only when its `jobs` list changes. Does any later code rely on that
     save (e.g. `updatedAt`, lease, or the `gate.at`/reasons fields changing) for liveness or for the RG1/RQ1 paths?
  4. Are the new tests in `test/assessment-store.test.mjs` failing on main for the right reason?
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"st1-store-growth","base":"88fe40c","head":"ada6635",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none. Every
  finding heading in the report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/st1-store-growth-r2-review-b-2026-12-01.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/st1-store-growth-r2-review-b-2026-12-01.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/` (assessments store, providers, env.sh)
  or `~/.dsh/`. No servers on 7317/7417. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
