# Task: stop the qualified-job reassessment loop in the assessment supervisor

Type: core, impact high (assessment supervisor, shared by every project). Worker: codex or goose per `docs/agents/fleet.json`; independent review required.
Files: `src/assessment.mjs`, one new test file `test/assessment-reassess-loop.test.mjs` (copy the harness of `test/assessment-override-carry.test.mjs`), `tasks/reports/assessment-reassess-loop.md`.

## Evidence (orchestrator, read-only, 2026-12-16)
Job `asm-tokens-css-6e3f03e7583387a3` (project `open-agent2mind`, task `tokens-css`) sits in state `qualified` with `requires: ["dispatch-authorization"]`.
Every supervisor tick (about 4 s) it is resubmitted: runs 49960 to 49985 in the last 3 MB of `~/.config/agent2mind/assessments.jsonl`, and each new
run records `reassessReason: "model availability or capabilities changed"` (`src/assessment.mjs:2878`, `capsHash !== local.capsHash`). The proposal also
changes between runs (muse "rank #3, 4 eligible lanes", then "rank #4, 5 eligible lanes", then codex). Each run re-runs local check, evidence, and a JEV check
(`jev.check.*`, alternating `escalate` and, from a stale caller, 402). Consequences: about 50,000 runs, `coordination.jsonl` at 1.5 GB (11,752 of the last
11,816 events are this one task, which also evicted other projects from the 1000-event window), `assessments.jsonl` back to 1.99 GB one day after it was compacted to 67 MB,
JEV credit burn, and a job that can never settle for its authorization.

## Required behaviour
1. Find which input of `capabilitiesHash` (`src/assessment.mjs:878`: per-agent `enabled`, `ready`, `dispatchable`, `currentModel`, available model ids) differs between two
   consecutive ticks on the live snapshot (`readCapabilitiesSnapshot`), using a read-only copy of the store and the snapshot; name it in the report. Do not guess.
2. Fix the root cause so a `qualified` job is reassessed only when an input that matters to ITS decision changed: its proposed agent/model, or the eligible set for its
   task capabilities, not any flapping lane. Keep the documented triggers (fleet assignment, registry version, TTL, capacity freed).
3. Safety net regardless of cause: an availability-driven reassessment of the same job is allowed at most once per cooldown (config `ASSESSMENT_DEFAULTS.reassessCooldownMs`,
   default 5 min), and a reassessment that yields an identical proposal and verification writes no new run record and emits no `jev.check.requested`.
4. A held or `qualified` job waiting on `dispatch-authorization` must emit at most one `supervision.report` per state change, not one per tick.
5. Do not change verdict semantics, recovery budgets, orchestrator-override carry, or JEV policy. Do not stop or edit the live job; do not edit the real store.

## Acceptance (executable)
- New tests with injected `readCaps` and fake JEV: (a) a flapping unrelated lane does not reassess a qualified job (fails on main); (b) the proposed lane going unavailable does;
  (c) the cooldown limits repeated availability reassessments, with a fake clock; (d) an identical re-assessment adds no run record or JEV call; (e) `requires: dispatch-authorization`
  produces one report per state change over 50 ticks. Each of (a), (c), (d), (e) fails on current `main`.
- `node --check src/assessment.mjs`, `node --test test/assessment-*.test.mjs`, `bash -lc 'npm test'` all pass; no existing assertion changed or weakened.
- Report: the flapping input (item 1), before/after run counts over 50 simulated ticks, and what was left alone.

## How to verify
`node --check src/assessment.mjs && node --test test/assessment-reassess-loop.test.mjs test/assessment-*.test.mjs && bash -lc 'npm test'`
