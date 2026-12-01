# Independent review B — JEV-R2 empty capability evidence

- **Verdict: accept**
- **Task:** `jev-empty-evidence`
- **Base:** `5d0355f`
- **Head:** `11aab99` (`agent/grok/jev-empty-evidence-fix3b-rfb9298adc2267572`)
- **Reviewer:** `kimi/kimi-code/k3.1-pro`
- **Impact reviewed:** high; this is on the routing-assignment approval path.

I independently inspected the base-to-head diff and the surrounding implementation, without reading another review report. The change is limited to `src/assessor.mjs` and the three test files named by the fix rounds.

## Findings

None. I found no blocking, should-fix, or note findings.

## Lead questions

### 1. No-evidence routing cannot pass without an independent decision

`capabilityEvidenceGap` implements the corrected rule at `src/assessor.mjs:13-24`: any evidence object with a `capabilitySnapshot` key is skipped when the snapshot is null/empty, even if lane or task-type fields are present, or when no candidate has `registered: true`. Extra routing/failure-advice fields no longer bypass the check. A non-empty snapshot with at least one registered candidate still calls JEV at `src/assessor.mjs:53-57`.

The resulting primary has `ok: false`, `outcome: 'unavailable'`, and `error: 'no_evidence'` at `src/assessor.mjs:58-66`. The downstream routing gate is decisive: `src/assessment.mjs:893-904` accepts only a result with both `ok === true` and `outcome === 'accept'`; every unavailable or escalation result becomes `awaiting-orchestrator` before authorization or dispatch. High-impact work also cannot reuse a routine cached policy because of the guard at `src/assessment.mjs:874-878`.

Concrete scenarios:

- **High impact, no snapshot, fallback disabled:** `src/assessor.mjs:68` returns the unavailable JEV primary without calling MS. The routing gate holds the assignment as `awaiting-orchestrator`; it cannot dispatch or become accepted automatically.
- **High impact, no registered candidate, MS unavailable or throwing:** `src/assessor.mjs:70-91` converts an unavailable/throwing fallback to an unavailable overall result. The same routing gate holds it. An MS `escalate` is also held rather than accepted.
- **Shadow/`both`/`all` mode, no evidence, shadow accepts:** the recursive primary config explicitly sets `fallback: false` at `src/assessor.mjs:39-50`. The shadow result is nested under `shadow`/`shadows`; the top-level primary remains unavailable, so the routing gate still holds it.
- **No evidence, enabled MS fallback accepts:** this does have an independent decision. The result is marked `decidedBy: 'ms-decision'` at `src/assessor.mjs:75-83`, as required by the brief. If a malformed fallback result says `accept` but lacks `ok: true`, the routing gate still refuses it.

The new unit tests exercise disabled fallback (`test/assessor-fallback.test.mjs:199-218`), environment-disabled fallback (`test/assessor-fallback.test.mjs:241-269`), and shadow mode with an accepting shadow but unavailable primary (`test/assessor-fallback.test.mjs:220-239` in the reviewed head). I found no path that auto-accepts a high-impact assignment with neither JEV nor MS acceptance.

### 2. Failure advice remains advice, not new recovery authority

The failure call spreads the same `jevEvidence` shape at `src/assessment.mjs:1101-1110`, so the no-evidence skip correctly applies there too. Its result is stored in `recommendation.jev` at `src/assessment.mjs:1120`; it is not converted into a routing acceptance.

Recovery authority is computed independently at `src/assessment.mjs:1094-1096`: automatic recovery requires remaining pre-authorized budget, a non-high-impact task, and an eligible pre-authorized route. The result-reporting paths at `src/assessment.mjs:1134-1150` preserve that distinction.

Concrete scenario: a high-impact worker failure has no registry evidence and MS fallback returns `accept`. The recommendation can record that fallback outcome, but `auto` remains false because the task is high impact, and the job ends `awaiting-orchestrator`. For non-high-impact work, an automatic retry/reassignment can still occur only under the existing pre-authorized recovery policy; that behavior does not depend on the JEV/MS advice and is unchanged by this diff.

### 3. Fixture changes preserve the tests' stated purposes

- `test/assessment.test.mjs:63-76` adds a minimal registry snapshot registering the fixture lanes. The default at `test/assessment.test.mjs:92`, second-runner fixture at `:115`, and rate-limit runner at `:676` restore valid capability evidence so those unrelated dispatch/restart/recovery tests still reach the behavior named by their titles.
- The explicit missing-snapshot test keeps its explicit null override and original assertions at `test/assessment.test.mjs:483-489`; disabling fallback only prevents an unstubbed MS call.
- The snapshot-values test at `test/assessment.test.mjs:491-526` is strengthened, not weakened: it now checks the registered candidate's model, reasoning, readiness, caveats, catalog facts, and logged outcomes, then separately proves an absent worker causes zero JEV calls and records `no_evidence` with fallback disabled.
- `test/assessor.test.mjs:137-192` adds only the registered snapshot fixture required by the new rule. Its original assertions for qualified state, provider/model identity, nullable probability, confidence, timestamp, policy reuse, unknown assessor behavior, and exactly one JEV call remain intact.
- The new fallback tests cover null/empty snapshots, empty/unregistered candidates, registered candidates, evidence without the `jevEvidence` shape, routing-shaped evidence, disabled fallback, and shadow mode. I found no assertion removed merely to make the new behavior pass.

## Checks performed

The commands were run from a temporary archive of exact commit `11aab99`; no implementation or test file in this review worktree was modified.

```bash
node --check src/assessor.mjs
node --test test/assessment.test.mjs test/assessor-fallback.test.mjs test/assessor.test.mjs test/jev.test.mjs test/jev-evidence.test.mjs test/mai-decision.test.mjs
npm test
```

Results:

- Syntax check: passed.
- Combined brief/fix-round targeted suites: **80 tests, 80 passed, 0 failed**, 0 cancelled/skipped/todo.
- Full `npm test`: **1,597 tests, 1,597 passed, 0 failed**, 0 cancelled/skipped/todo.
- `git diff --check 5d0355f 11aab99`: passed.
- Diff scope: only `src/assessor.mjs`, `test/assessment.test.mjs`, `test/assessor-fallback.test.mjs`, and `test/assessor.test.mjs`.
- Manually traced both `src/assessment.mjs` JEV call sites, the acceptance/hold gate, recovery authorization, and `jevEvidence` in `src/capability-registry.mjs:580-613`.

## Not verified

- No live JEV or MS calls, external network access, real registry contents, or real worker dispatches were exercised, as required by the review constraints. Provider behavior was verified through injected/mocked results and code inspection.
- No live high-impact dispatch was attempted; the held outcomes were established from the mocked pipeline tests and the unconditional acceptance/hold gate described above.
