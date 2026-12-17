# Task: a quality-gate lease whose owning process is dead can be taken over at once

Type: core

## Goal
`startQualityGate` (`src/assessment.mjs`, ~line 1535) sets a gate lease of `timeoutMs * 4 + 60_000`
(81 minutes with the 20-minute gate timeout) and never renews it. A lease owned by a different
assessor blocks the gate until it expires (`lease?.owner !== qualityGateOwner && Date.parse(lease.until) > now`).
Each service process builds a fresh owner id `${os.hostname()}:${process.pid}:${randomUUID()}`
(`qualityGateOwner`, ~line 1266). A restart therefore orphans every running gate for up to 81 minutes:
on 2026-12-17 the 22:55 restart left T2 in `verifying` with no reviewer dispatched until 00:13, and the
merge had to go through on the orchestrator's review alone.

Fix: when the lease owner is on this host and its pid is no longer alive, the lease counts as expired.

Files:
- src/assessment.mjs
- test/quality-gate-lease.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: node, core
- Skills to load: none
- Complexity and ambiguity: moderate
- Incorrect-result impact: high (this is the recovery path of the review gate; a wrong takeover runs one gate twice, a missing takeover leaves a job stuck)
- Review depth: orchestrator line by line plus an independent reviewer
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main
- Head or immutable artifact: fill at review handoff

## Scope
- In scope (`src/assessment.mjs`; patterns to copy: the existing `lease` checks at ~line 1538 and the
  `overrides.now` injection in `deps`):
  - A small pure helper `leaseOwnerDead(owner, { host = os.hostname(), alive })` that parses the owner id
    `<host>:<pid>:<uuid>` (split from the right so a host containing `:` still parses), returns `true`
    only when the host equals `host`, the pid is a positive integer, and `alive(pid)` is false;
    returns `false` for anything it cannot parse (a lease it cannot read stays honoured until it expires).
  - `deps.pidAlive = overrides.pidAlive || ((pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } })`
    (EPERM means the process exists; only ESRCH means dead).
  - In `startQualityGate`, honour another owner's unexpired lease only when `!leaseOwnerDead(lease.owner, { alive: deps.pidAlive })`.
    When the helper says dead, take the lease exactly as an expired one is taken today (same
    `stage(job, 'qualityGate', { status: 'running', lease: ... }, { ifCurrent })` path, so two assessors
    racing for the takeover still run the gate once).
  - Do not change the lease length and do not add renewal; that is a larger change.
- Tests (`test/quality-gate-lease.test.mjs`, reuse `fixture`): inject `pidAlive` through the assessor
  overrides in `assessorFor`.
  1. A job in `verifying` whose gate lease is owned by `${os.hostname()}:424242:<uuid>` with `until` 80 minutes ahead, `pidAlive` false: the next tick runs the gate (calls the injected `runQualityGate`) once.
  2. Same lease, `pidAlive` true: the gate does not run before `until` (existing behaviour).
  3. Owner on another host (`otherhost:424242:<uuid>`), `pidAlive` false: still honoured until `until`.
  4. Unparseable owner (`garbage`): still honoured until `until`.
  5. Two assessors sharing the store, dead owner: the gate runs once (copy the existing two-assessor test).
  6. `pidAlive` throwing `EPERM`-style (returns true) is covered by 2; add one unit test of the default probe with `process.pid` (alive) and a pid just above the kernel maximum, such as 4194305 (dead).
- Out of scope - do NOT touch:
  - the job-level lease (`claim`, 5 minutes), `claimCompletion`, the gate's timeout or `qualityConfig`, review dispatch, `public/`, `bin/`
  - the live assessment store; tests use temp dirs only

## Acceptance criteria
- [ ] A gate lease owned by a dead pid on this host is taken over on the next tick and the gate runs exactly once
- [ ] A lease owned by a live pid, another host, or an unparseable owner is honoured until it expires, as today
- [ ] No other behaviour of the gate changes; existing tests pass unchanged

## How to verify
```bash
node --test test/quality-gate-lease.test.mjs test/quality-gate.test.mjs test/hold-first-failure.test.mjs
node --check src/assessment.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Dependencies, assumptions and known limitations:
  - Same-host only; a gate started on another host stays blocked until `until` (not a case on this single-server deployment).
  - Pid reuse: if the dead owner's pid is reused by another process before the next tick, the lease stays honoured until it expires, which is today's behaviour.
  - The service environment must be allowed to signal the pid (`kill -0`); EPERM is treated as alive.
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
