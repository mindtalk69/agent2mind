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

A five-minute availability cooldown is stored with the job and carried into subsequent runs. The submit lock checks that the qualified record is still current, so concurrent ticks cannot both replace it. Fleet assignment, registry version, expiry and freed capacity still trigger reassessment independently. Reassessment retains the prior wait state and its requirements so a repeated authorization wait or hold does not emit another `supervision.report`.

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

Independent review is pending through the orchestrator’s review gate.
