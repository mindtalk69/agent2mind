# Task: scan coalesce fix 2 — explicit refresh stays fresh, correct the base scan count, trace comment

Type: core

## Goal
On branch `agent/goose/ql-perf-scan-coalesce-fix`, `safeRefreshCapabilities()` (`src/server.mjs` ~line
317) returns `cache.value.capabilities` when the cache is younger than `BACKGROUND_STATE_TTL_MS`.
That fast path is right for the 60 s registry tick. But the operator-triggered
`POST /api/capabilities/profiles/refresh` (~line 754) also calls it, so an explicit refresh can
now return capabilities up to 60 s old. The original brief required explicit refresh paths to stay
unchanged.

## Also from the review of the first fix (opencode, reject)
- **B1:** the report's base row counts `node`/`git` shim hits. Those come from the ~60 s codex
  rate-limit poll and the TokenEconomizer `ls-remote` cache, not from scans. With empty project
  roots, `scanAllAsync` spawns neither of them. Remeasure the base with a **measurement-only**
  copy of the base:
  - Create a worktree under `/tmp` at `5b1fa14`.
  - Apply the same `A2M_SCAN_TRACE` append in `refreshState()` there. Change nothing else.
  - Run the same 3-minute window with one dispatch subscriber and the default TTLs.
  - Do not commit anything from that worktree, and remove it afterwards.
  Replace the base row and the shim prose in the report. Keep the after row and both CPU figures,
  which the review called sound, or re-run them in the same session for a like-for-like pair.
  State the project-roots setting used for both runs.
- **N2:** add a one-line comment on the trace `catch {}`: `best-effort: a trace failure must not
  fail the refresh`.

## Change
- Change the signature to `safeRefreshCapabilities({ fresh = false } = {})`. When `fresh` is set, skip
  the cache fast path and call `refreshState()` as the code at base `5b1fa14` did.
- The manual route `POST /api/capabilities/profiles/refresh` calls
  `safeRefreshCapabilities({ fresh: true })`.
- The post-config-write callers (~lines 769, 804, 1199) already clear `cache` first. Leave them as
  they are.
- The 60 s interval (`setInterval(... safeRefreshCapabilities().then(registryTick) ..., 60000)`)
  stays cached.

## Acceptance
- A test in `test/scan-coalesce.test.mjs`: run with `A2M_SCAN_TRACE`, the default
  `A2M_BACKGROUND_STATE_TTL_MS` (60000), and the capability registry **on**. Copy whatever
  `A2M_CAPABILITY_REGISTRY` and no-network setup the existing tests need. After a warm
  `/api/state`, `POST /api/capabilities/profiles/refresh` adds one trace line, meaning a fresh
  scan. If the registry cannot run offline in a test, assert the same thing by another observable
  path, and explain why in the test comment.
- Existing scan-coalesce tests still pass. `npm test` is green.

## Constraints
- Never read or write `~/.config/agent2mind`. No new dependency. No other behaviour change.

Files: src/server.mjs, test/scan-coalesce.test.mjs, tasks/reports/ql-perf-scan-coalesce.md

## How to verify
```bash
node --check src/server.mjs && node --test test/scan-coalesce.test.mjs && ! grep -q -E 'n/a|shim' tasks/reports/ql-perf-scan-coalesce.md && npm test
```
