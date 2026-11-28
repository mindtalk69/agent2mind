# Fix: completion-ingest review (dsh REJECT B1) + S1-S3 + N2

Type: core
Base: branch `agent/codex/completion-ingest` (your branch). Commit on top of it.
Reviews: dsh REJECT `tasks/reviews/completion-ingest-dsh-review-2026-11-28.md` (branch `agent/dsh/review-completion-ingest`);
muse accept with notes `tasks/reviews/completion-ingest-muse-review-2026-11-28.md` (branch `agent/muse/review-completion-ingest`).

Files:
- src/assessment.mjs
- src/coordination.mjs
- src/completion.mjs
- test/completion.test.mjs

## B1 (blocking, verified by the lead)
`worker.done` is not in `EVENT_TYPES` (src/coordination.mjs ~28-62); `normalizeCoordinationEvent` rejects it (~132) and `emit` ignores
the error, so production never records worker.done. Register the type (follow the existing naming and any lists that mirror it).

## S1: crash window
`claimCompletion` persists `steps.completion` before `report(...)`/`api.failure(...)` records the outcome (~1011); a restart in between
(JEV is awaited inside failure) leaves the job `dispatched` with `steps.completion` and every later tick skips it. Make the claim
recoverable: e.g. store a claim with a lease/timestamp and re-ingest when the outcome was not recorded within the lease.

## S2: tests must use the real recorder
Completion tests inject a fake `record` that accepts anything, so B1 passed. At least one test must go through the real
`normalizeCoordinationEvent` (or assert the type is registered).

## S3: pin the real case
Add the motivating case: `.agent-status` `state=done exit=0 commits=0` with a 429 "usage exceeds frequency limit" line in `.agent.log`
→ `failure()` → failureClass `rate_limit`.

## N2 (pre-existing, blocks T19 same-agent retry; same file)
`defaultDispatch` uses `agent/<agent>/<slug(task.id)>` (~480); a same-agent retry reuses that branch and agent-dispatch dies
"branch already exists" (`/usr/local/bin/agent-dispatch` ~130-131). For recovery attempts, append a deterministic attempt suffix
(e.g. `-r2`) so a retry gets a fresh branch; keep the first attempt's name unchanged. Test it.

## N1 (muse + dsh notes, optional): skip reading the log tail for non-terminal states.

## How to verify
```bash
for f in src/assessment.mjs src/coordination.mjs src/completion.mjs; do node --check $f; done
node --test test/completion.test.mjs
npm test
```

## Constraints
No other changes; no new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.

<!-- agent2mind: agent=codex branch=agent/codex/completion-ingest-fix base=agent/codex/completion-ingest -->
