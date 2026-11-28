# Task: the server never blocks on agent/git child processes (PRD T13)

Type: perf

## Goal
`/api/state` builds its state with a synchronous `scanAll()` (src/scan.mjs ~485) that runs, per agent,
`<bin> --help`, `--version` and the models command (`execFileSync`, 5-6 s timeouts) and `git branch`
per project, plus `spawnSync('ps')` in src/capacity.mjs and `spawnSync('git')` in src/activity.mjs.
While that runs, every other request waits: measured 2026-11-27 on 127.0.0.1:7417, a cold
`/api/roles` (reads one small file) took 8.5 s, warm 2 ms. Make the server stay responsive while a
scan refreshes.

Files:
- src/scan.mjs
- src/capacity.mjs
- src/activity.mjs
- src/server.mjs
- test/scan-async.test.mjs

## Classification and review
- Required capabilities: core, perf (Node ESM, child_process, node:test). No new dependency.
- Complexity and ambiguity: moderate; keep the CLI's synchronous behavior working.
- Incorrect-result impact: moderate: state shape regressions break the dashboard and MCP.
- Review depth: moderate. Independent reviewer: codebuddy/hy3 in a separate task.
- Base: 34fdd29

## Scope
- In scope:
  - An async scan path (`scanAllAsync` or equivalent) using `execFile` (promise form) with the same
    timeouts and argument arrays, bounded concurrency, and the same result shape as `scanAll()`.
  - Async variants for the `ps` read in capacity.mjs and the git reads in activity.mjs used by state.
  - In server.mjs, the state cache serves the last snapshot immediately and refreshes in the
    background (stale-while-revalidate); concurrent refresh requests share one in-flight refresh.
    First request with no snapshot may wait for the first scan.
  - Keep `scanAll()` (sync) for src/cli.mjs; do not change its output.
- Out of scope - do NOT touch:
  - src/assessment.mjs (another task), src/cli.mjs, other sync call sites (scaffold, install-service,
    tooling, mcp-register, admin actions run on explicit operator actions), UI files.

## Acceptance criteria
- [ ] Test: with an injected slow runner (e.g. 2 s per call), a request to a cheap route during a
      refresh answers in < 200 ms.
- [ ] Test: async scan returns the same shape/fields as the sync scan for the same fake inputs.
- [ ] Two simultaneous `?refresh=1` requests start one scan, not two.
- [ ] No `shell: true`; argument arrays unchanged; timeouts kept.
- [ ] `npm test` green; `node --check` on each changed file.
- [ ] Report before/after timing of cold `/api/roles` measured against a locally started server on a
      spare port (not 7317/7417).

## How to verify
```bash
for f in src/scan.mjs src/capacity.mjs src/activity.mjs src/server.mjs; do node --check $f; done
node --test test/scan-async.test.mjs
npm test
```

## Review evidence
- Report: changed call sites, timings, test counts, limitations.
- Reviewers inspect the diff; blocking vs nonblocking; do not modify implementation files.

## Recovery
- Budget: project default (maxAttempts 2). Unknown cause with no commits: reassign.

## Constraints
- No new dependencies. Do not change public function signatures; adding new async exports is allowed.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
- If something is ambiguous, choose the simplest option and note it at the end.

<!-- agent2mind: agent=codex branch=agent/codex/async-scan base=34fdd29 -->
