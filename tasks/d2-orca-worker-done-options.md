# Task: options for PRD decision D2, how agent2mind consumes Orca's worker_done (research)

Type: research · Impact: low · Unblocks: PRD T7 (Orca adapter)

## Question
`docs/prd/2026-11-27-autonomous-loop.md`, decision D2: how does agent2mind see that an Orca worker
finished (`worker_done`) **without consuming the coordinator's inbox**?
`orca orchestration check` is a FIFO: reading a delivery removes it, so the coordinator (Claude in
Orca) would never see it.

## Do
- Read how the `orca` CLI exposes orchestration state: `orca --help`, and the `orca orchestration`
  and worker subcommands' `--help`. Read-only commands only: never start, stop or message a worker,
  and never run `orchestration check` (it consumes deliveries).
- Read `src/runtime-adapter.mjs` and `src/runtimes/agent-dispatch.mjs` (adapter #1) for the
  contract T7 must satisfy: dispatch, status, done, cancel.
- Read how agent2mind already reads Orca state (`src/live-state.mjs` source `orca`, `src/orca*.mjs`
  if present).
- Write `tasks/reports/d2-orca-worker-done-options.md` with 2–4 options. For each: the mechanism
  (for example a non-consuming status or list command, a worker's own status file, a run event log,
  a separate inbox per adapter), the exact commands or files involved, whether it loses or
  duplicates deliveries, its latency, and the failure modes. End with one recommendation and the
  evidence for it. Mark every claim **verified** (with the command and its output excerpt) or
  **inferred**.

Files: tasks/reports/d2-orca-worker-done-options.md

## How to verify
```bash
test -s tasks/reports/d2-orca-worker-done-options.md && grep -c -i -E "verified|inferred" tasks/reports/d2-orca-worker-done-options.md && npm test
```
