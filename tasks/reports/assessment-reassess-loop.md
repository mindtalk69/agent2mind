# Qualified assessment reassessment loop

## Live evidence

I copied a bounded tail of the assessment journal and both capability snapshots to a private temporary directory. I used `readCapabilitiesSnapshot` and `capabilitiesHash` on the copies and matched both generated timestamps and hashes to consecutive qualified runs of `asm-tokens-css-6e3f03e7583387a3` on December 16, 2026.

| Run | Snapshot source | Generated at (UTC) | Hash | Eligible lanes |
| --- | --- | --- | --- | --- |
| 50285 | Review worktree `agent-opencode-review-ae77234991d93db2-opencode/data/capabilities.json` | 15:49:50.398 | `9589f674d675502d` | 4 |
| 50286 | Dashboard checkout `agent2mind/data/capabilities.json` | 15:51:21.229 | `76ac1bb33827af13` | 5 |

The snapshots alternated in the shared journal. The task-relevant hash input was **agent membership**. The dashboard snapshot included Aider, whose assigned `azure/gpt-5.5` UI lane was eligible for `tokens-css`. The review snapshot omitted Aider, so local eligibility recorded “not in the machine scan.” Both of these runs proposed Muse, had the same fleet hash and registry version, and finished waiting for dispatch authorization.

The dashboard snapshot also included Freebuff, Cursor and Kiro. Among agents present in both snapshots, these hash inputs differed when moving from the review snapshot to the dashboard snapshot.

| Input | Agent | Review snapshot → dashboard snapshot |
| --- | --- | --- |
| `ready` | `adk-pilot` | false → true |
| `currentModel` | `pi` | `grok-4.7` → `z-ai/glm-5.3:free` |
| `currentModel` | `opencode` | `opencode-go/glm-5.3-flash` → `opencode/subq-savant-1.4-free` |
| `currentModel` | `goose` | `gpt-6-luna` → `gpt-5.6-terra` |
| `currentModel` | `cline` | `deepseek-v4.1-flash-1017` → `glm-5.3-flash` |
| `currentModel` | `copilot` | `fusion` → `mai-code-2` |
| Available model entries | `pi` | `grok-4.7` replaced by `gpt-6.1-sol` |
| Available model entries | `cline` | `deepseek-v4.1-flash-1017` replaced by `subq-savant-1.4` |
| Available model entries | `copilot` | `fusion` with unknown availability removed |
| Available model entries | `adk-pilot` | `gpt-6-astra` and `gpt-6.1-sol` added |

Shared agents had identical hashed `enabled` and `dispatchable` values. The evidence identifies what each caller read. The live job, stores and services were inspected read-only.

## Supervisor behavior

The fleet-wide capability hash prompts a local check. The supervisor compares the proposed agent and model and the unordered set of eligible agent and model pairs. It reapplies the stored evidence ranking and any named override before the comparison. Matching decision inputs leave the existing run and verification intact without a journal append or JEV request. A changed eligible set can still warrant reassessment with the same proposed agent.

A five-minute cooldown for benign availability changes is stored with the job and carried into subsequent runs. A snapshot index checks the stored proposal in constant time per job. The full eligibility check confirms a lost proposal before bypassing the cooldown, including when the model may still be usable through a verified pin. A capacity waiter moves immediately to reassessment when a present snapshot yields a blocked result. Fleet assignment, registry version, expiry and freed capacity trigger reassessment independently.

The submit lock compares the expected job ID, run, state and update timestamp. A journal reload can rebuild an equivalent record while a competing reassessment changes its run. Reporting deduplicates repeated dispatch-authorization waits by state and requirements. Hold and escalation notices also account for the proposed agent and model, summary and JEV verdict.

JEV verdict semantics, decision-provider policy, recovery budgets, dispatch authorization and named override carry were left alone.

## Verification

The same tests ran against a temporary archive of `main` (`826cc3e`) and against the patch. Each simulation advanced a fake clock four seconds per tick. Run and JEV counts exclude the initial qualification. Report counts include it.

| 50-tick simulation | New runs before → after | New JEV requests before → after | Reports before → after |
| --- | ---: | ---: | ---: |
| Unrelated lane flaps | 50 → 0 | 50 → 0 | 51 → 1 |
| Eligible backup flaps, same proposal | 50 → 1 | 50 → 1 | 51 → 1 |
| Proposal flaps, then all lanes become unavailable, with cooldown disabled to exercise reporting | 50 → 50 | 49 → 49 | 51 → 2 |

Five regression cases failed on `main`. Loss of the proposed lane already triggered a reassessment there and continues to do so. The new tests also check cooldown persistence across assessor instances and exact journal equality when the evidence-ranked proposal and eligible set match.

- `node --check src/assessment.mjs` passed.
- `node --test test/assessment-reassess-loop.test.mjs test/assessment-*.test.mjs` passed all 258 tests.
- `bash -lc 'npm test'` passed all 2,867 tests.

## Review findings

| Finding | Change | Regression proof |
| --- | --- | --- |
| B1 | Bypass the availability cooldown for a confirmed lost proposal or a blocked capacity waiter. | Benign flaps leave the run alone. Losing the proposed model moves to the fallback within the cooldown, even when a hidden model disappears with the same hash. Removing the remaining agent blocks the job. Exhausting all credit blocks a capacity waiter. |
| B2 | Key hold reports on state, requirements, agent, model and a hash of the summary and JEV verdict fields. | A changed verdict for the same proposal, a changed proposal and a changed blocking reason each reach the inbox. Repeating the same hold suppresses the supervision report and inbox delivery. |
| S1 | Reapply evidence ranking to every non-empty shortlist, including a local queue. | A temporarily busy, evidence-ranked job keeps its dispatch-authorization requirement when an unrelated lane changes. |
| S2 | Check the expected record version by value under the submit lock. | Two ticks use separate stores and race across a forced mtime reload. One replacement record is queued. |
| N1 | Cache availability comparisons per qualified record and capability hash, with a separate entry when the snapshot cannot confirm the proposed model. A new record version discards the memo. Capacity waiters use live checks. | Two jobs each check a divergent hash once across repeated and alternating ticks. Reassessing one job makes only that job check the hash again. |

### Per-tick cost

Measured on Node v22.23.3 using the December 16, 2026 16:22:46 UTC capability snapshot with 20 agents, four assigned lanes, and temporary journals of qualified dispatch-authorization waiters. The divergent snapshot flips readiness for one unassigned agent. The timers cover the whole supervisor tick with no external calls and with initial journal parsing outside the measurement. The steady-state figures are medians of 31 ticks after eight warm-up ticks. The first divergent tick is listed separately as a single measurement.

| Qualified jobs | Base matching median | Base divergent median | Fixed first divergent tick | Fixed steady divergent median |
| ---: | ---: | ---: | ---: | ---: |
| 10 | 1.26 ms | 18.07 ms | 28.16 ms | 1.32 ms |
| 50 | 2.30 ms | 81.51 ms | 87.20 ms | 2.11 ms |
| 200 | 5.79 ms | 320.47 ms | 340.89 ms | 5.72 ms |

The base (`416cae8`) checked every job on every divergent tick. The fix checked each job on the first divergent tick and performed zero additional eligibility checks across the following 38 ticks at each job count.

### Fix 1 verification

All eight added regression tests failed against an archive of `416cae8` for the expected assertion. The six original tests passed there. All fourteen reassessment-loop tests pass with the fix.

- `node --check src/assessment.mjs` passed.
- `node --test test/assessment-reassess-loop.test.mjs test/assessment-*.test.mjs` passed all 266 tests.
- `bash -lc 'npm test'` passed all 2,875 tests.
- `git diff --check` passed.

Independent re-review follows through the orchestrator’s review gate.

### S1 closed

Exhausted token headroom and a changed current model on an unpinned lane now get separate availability memo keys. The existing eligibility check confirms whether the proposal was lost before the cooldown can be bypassed.

The first three cases below failed on `main` (`1626808`). The guard cases already passed there. All six pass with the fix.

- Exhausted headroom replaces the proposal inside the cooldown with the same capability hash.
- An unpinned model switch replaces the proposal while the old model is advertised.
- Headroom suspicion checks once across 20 ticks and recovery checks once.
- Null headroom and busy status keep the proposal inside the cooldown.
- A pinned model stays proposed when currentModel switches.
- A verified unadvertised pin is checked once per hash as snapshots alternate.

At 200 qualified jobs, median steady tick time was **5.59 → 5.53 ms** for a matching snapshot and **5.62 → 5.61 ms** for a divergent snapshot. The benchmark used Node v22.23.3, 20 fixture agents, four lanes, on-disk fleet reads, and a temporary journal for each version. Each median covers 401 interleaved ticks per version after 50 warm-up ticks. Both versions ran zero steady-state eligibility checks in either scenario.

### M1 closed

The supervisor checks pins by agent and proposal lane. Any pin among matching lanes governs. Older proposals without a lane name use all lanes for the agent. The supervisor builds the lookup once per fleet hash per tick.

All five cases pass with the fix. Cases 1, 3, and 4 failed against `main` (`afaa543`).

1. Unpinned core reassesses inside the cooldown when listed before pinned review.
2. Unpinned core reassesses inside the cooldown when listed after pinned review.
3. Pinned review skips the model-switch check when listed before unpinned core.
4. A legacy proposal without a lane name uses the pin on a mixed agent.
5. Removing the fleet pin enables model-switch reassessment on the new fleet hash.

At 200 qualified jobs, median steady tick time was **5.83 → 5.68 ms** for a matching capability hash and **5.77 → 5.54 ms** after a current-model switch on an agent with pinned review and unpinned core lanes. The benchmark used Node v22.23.3, 20 fixture agents, four lanes, on-disk fleet reads, and identical copies of a temporary journal. Each median covers 601 interleaved ticks per version after 80 warm-up ticks. In each scenario the patch avoided 200 eligibility checks during warm-up, and both versions ran zero eligibility checks during measurement.

The syntax check and all three focused suites passed. The assessment suite passed 277 tests and `npm test` passed 2,971 tests.

## Known limits accepted at merge (orchestrator, 2026-12-16, agy fix1 re-check: accept)
- N1 (note): within one unchanged qualified run the memo keeps one small entry per distinct hash key until the 6-hour TTL reassessment; it has no size cap.
- N2 (note): `previousWait` is written transiently on queued records and stripped in `report()`; a terminal path that bypasses `report()` (advisory review dispatch failure via `saveRun`) could leave it on the saved record.
- Not verified: two live supervisor daemon processes on one shared `assessments.jsonl` (dual in-process stores and file-replacement probes were used).

## Known limits accepted at merge of the S1 follow-up (orchestrator, 2026-12-17, agy review: accept)
- A fleet file whose `lanes` is a literal JSON `null` throws at `src/assessment.mjs` line 875; this predates the follow-up.
- Not verified: two live supervisor daemons on one shared `assessments.jsonl`.
