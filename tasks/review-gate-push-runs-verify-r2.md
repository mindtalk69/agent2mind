# Task: re-review of GP1 after its fix round

Type: review

## Goal
Review branch `agent/muse/gate-push-runs-verify-fix-rda02eba79884ca5c` in the **sim-koreksi** repo (`/home/orca/projects/sim-koreksi`, head 2fcb59e; round 1 2fb3e11,
base 60533d4) against its briefs `/home/orca/projects/sim-koreksi/tasks/gate-push-runs-verify.md` and `-fix.md` (round 1 rejects: `agent/dsh/review-gate-push-runs-verify-a2`, `agent/kimi/review-gate-push-runs-verify-b` in this repo; check each finding is resolved). Use
`git -C /home/orca/projects/sim-koreksi ...` to read it. `gate-push` is the pre-push gate for every repo on this server
(installed by the operator at `/usr/local/bin/gate-push`). Verdict accept or reject. High impact. Write your own
findings; do NOT read the other review for this revision first.

Files:
- tasks/reviews/gate-push-runs-verify-r2-review-2026-12-03.md
- tasks/reviews/gate-push-runs-verify-r2-review-2026-12-03.verdict.json

## Scope
- Inspect `git -C /home/orca/projects/sim-koreksi diff 60533d4 2fcb59e` (`docs/agents/gate-push`, `docs/agents/gate-push.test.sh`).
  Run the brief's verify from a checkout of that head (e.g. its worktree
  `/home/orca/projects/.worktrees/sim-koreksi/agent-muse-gate-push-runs-verify-fix-rda02eba79884ca5c`): `bash -n docs/agents/gate-push && bash docs/agents/gate-push.test.sh`
  (lead run: syntax ok, 18/18).
- Check: the verify block is parsed only from the brief's `## How to verify` bash fence; it runs only when the worktree
  HEAD equals `<head>` (else exit 2); timeout and exit codes are right; `--dry`/`--payload` never run it; output tail
  is truncated and JSON-escaped; the JSON log line keeps its existing fields; the new skip regex still catches
  `.skip(`/`.only(`/` xit(`/`xdescribe(` and no longer matches `process.exit(`; no existing flag or exit code changed.
  Note any security concern of running the verify command (it is the Orchestrator-written brief run against the agent's
  code, which the lead already does by hand).
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"gate-push-runs-verify","base":"60533d4","head":"2fcb59e",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none.
- Out of scope, do NOT touch: anything in the sim-koreksi repo, `/usr/local/bin`, `/var/log/jev`, `/etc/jev`.

## Acceptance criteria
- [ ] A verdict with findings (file:line, scenario), checks performed and areas not verified.

## How to verify
```bash
test -s tasks/reviews/gate-push-runs-verify-r2-review-2026-12-03.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/gate-push-runs-verify-r2-review-2026-12-03.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. No network, no key, no sudo.
