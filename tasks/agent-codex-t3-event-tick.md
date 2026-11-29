# Task: event-driven assessment supervisor (PRD T3)

Type: perf

## Goal
`startAssessmentSupervisor` (src/assessment.mjs ~1336-1358) only ticks on a 30 s interval (`ASSESSMENT_DEFAULTS.tickMs`)
plus a 4 s warm-up. A finished worker or a new submission therefore waits up to 30 s before Hermes acts (R6: "no idle
wait"). The queued re-tick already exists (`running` / `pending`). Add event triggers that call the same `tick`, and
keep the interval as the fallback.

Files:
- src/assessment.mjs
- test/assessment-supervisor-events.test.mjs (new file)

## Scope
- In scope (only inside `startAssessmentSupervisor` plus small private helpers next to it):
  1. Watch the assessment store's directory (`path.dirname(a.deps.store.file)`) with `fs.watch` (non-recursive) and
     kick on changes to the store file name (`hermes submit`, MCP and other processes append there).
  2. After every tick, refresh one `fs.watch` per worktree directory of jobs in state `dispatched`
     (`<projectRoot>/../.worktrees/<project>/<branch with / replaced by ->` - reuse whatever path helper
     `deps.readRunStatus` uses; find it, do not re-derive differently) and kick when `.agent-status` changes. Close
     watchers of jobs that left `dispatched`.
  3. Debounce kicks (one tick per 250 ms burst). The supervisor's own writes to the store will also fire the watcher:
     a kick while `running` only sets `pending`, so at most one follow-up tick runs; make sure a tick that changed
     nothing does not start an endless self-trigger loop (e.g. ignore store events for ~250 ms after our own tick ends,
     or compare the store size/mtime with what the tick left).
  4. Any watcher error (ENOENT, EMFILE, unsupported) is swallowed and that source falls back to the interval;
     `stop()` closes every watcher. `status()` adds `watching: { store: bool, worktrees: n }`.
  5. Options for tests: `startAssessmentSupervisor({ ..., watch = fs.watch, debounceMs = 250 })`.
  6. Tests with an injected fake `watch` and a fake assessor (`tick` counter): a store event → exactly one tick after
     the debounce; 5 events in a burst → one tick; an event during a running tick → one follow-up, not a loop; a
     dispatched job's worktree watcher is created and closed when the job leaves `dispatched`; watcher error → no
     throw, interval still works; `stop()` closes all watchers.
- Out of scope - do NOT touch: `tick()` itself, src/server.mjs (it already runs the supervisor in a worker), the
  store format, any other file.

## Acceptance criteria
- [ ] Tests above pass; existing assessment tests pass.
- [ ] Report: start the supervisor against a temp store (no real dispatch) and show that appending a job line leads to
      a tick in well under 30 s (print timestamps).
- [ ] `npm test` green; `node --check src/assessment.mjs`.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-supervisor-events.test.mjs
npm test
```

## Constraints
No new dependencies. Do not start servers on 7317/7417; tests that spawn `src/server.mjs` pass
`A2M_FLEET_AUDIT: 'off'`. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + codebuddy.
