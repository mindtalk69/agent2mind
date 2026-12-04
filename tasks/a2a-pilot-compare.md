# Task: AP2 — A2A pilot round 2 harness: compare a remote reviewer with the CLI gate

Type: core

## Goal
The A2A pilot (`tasks/reviews/a2a-pilot-comparison-2026-12.md`) needs a repeat on 3 reviews next to the CLI gate.
The round 1 driver was a throwaway script. Make a repeatable, tested harness in the repo: given accepted assessment
ids, send the same review to an A2A endpoint through the existing `createA2AAdapter`, save the reviewer's two
artifacts, and write one Markdown comparison against the CLI gate verdicts stored on each job.

The Orchestrator runs the harness against the loopback pilot server; the worker never starts a server, never
reads a provider key, and never calls a real endpoint (tests use a fake adapter).

Files:
- scripts/a2a-pilot-compare.mjs (new)
- test/a2a-pilot-compare.test.mjs (new)

## Classification and review
- Incorrect-result impact: moderate. A pilot tool; it changes no routing, gate or store data.
- Base: main.

## Scope
1. `scripts/a2a-pilot-compare.mjs` exports
   `async function compare({ jobs, adapter, lane, outDir, label, now = Date.now, sleep, pollMs = 2000, maxPolls = 300 })`
   and runs a CLI when executed directly
   (`node scripts/a2a-pilot-compare.mjs --url <http://127.0.0.1:port> --endpoint <name> --label <text> --out <dir> <assessment-id>...`).
   - CLI: load each job with `createAssessmentStore()` (default store, read only) `.get(id)`; build
     `createA2AAdapter({ endpoints: { [endpoint]: { url } } })` with no `tokenRef`; lane `{ runtime: 'a2a', a2a: endpoint }`.
     Unknown id or a job without `steps.reviewGate` → exit 2 with a message naming it.
   - Per job, the review task is `{ id: 'a2a-pilot-<job.task.id>', objective: 'Pilot review of <job.task.id> over A2A',
     taskType: 'review', projectRoot: job.task.projectRoot, briefText: <job.task.brief file text>,
     reviewOf: { base: reviewGate.base, head: reviewGate.head, reportPath: 'tasks/reviews/a2a-pilot-<job.task.id>-<label>.md' } }`
     (copy the shape of the existing dispatch call in `src/runtimes/a2a.mjs` `dispatch`; no new fields).
   - Dispatch, then poll `adapter.status({ ref })` until the state is not `running` or `maxPolls` is reached
     (state `timeout`). Save each artifact that has a `path` to `<outDir>/<basename of path>`; ignore unnamed ones.
     A path whose basename is not `<reportbase>.md` or `<reportbase>.verdict.json` is ignored.
   - Parse the verdict artifact with `parseVerdict` and `validateVerdict` from `src/review-verdict.mjs`.
   - Write `<outDir>/a2a-pilot-compare-<label>.md`: one row per job with task id, A2A duration in seconds, A2A
     verdict (or the error/state), A2A finding counts by severity, verdict valid yes/no, and each CLI gate
     reviewer's verdict and finding counts from `reviewGate.verdicts[].verdict`. Below the table, list every A2A
     blocking or should-fix finding (id, file:line, summary) so the Orchestrator can check it by hand.
   - Returns `{ rows, reportFile }`. Never throws for one job's failure; that row records the error.
2. No server start, no environment or vault reads, no writes outside `outDir`, no store writes.

## Acceptance criteria (each a test with a fake adapter and a temp outDir)
- [ ] Two jobs; fake adapter completes both with a report and a valid verdict artifact → two rows, both artifacts
      saved, report table lists A2A and CLI verdicts and counts.
- [ ] A fake that returns `{ state: 'failed', error: 'a2a_http_500' }` → row shows the error; the other job still runs.
- [ ] A fake that stays `running` past `maxPolls` → row state `timeout`.
- [ ] An invalid verdict JSON → `valid: no` in the row.
- [ ] An artifact with an unexpected path (`../x.md`, `other.md`) is not written.
- [ ] A blocking A2A finding appears in the list below the table.
- [ ] `sleep` and `now` are injected; the tests take under 2 s.
- [ ] `npm test` green.

## How to verify
```bash
node --check scripts/a2a-pilot-compare.mjs
node --test test/a2a-pilot-compare.test.mjs
npm test
```

## Out of scope
- The pilot server, auth, provider keys, `src/runtimes/a2a.mjs`, routing and the review gate.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. No network calls in tests.
