# Review: JEV sees the evidence it is asked to judge (PRD T23)

Date: 2026-11-28  
Base: `91df8b8`  
Head: `4c160b4`  
Branch: `agent/codex/jev-evidence`  
Brief: `tasks/agent-codex-jev-evidence.md`  
Reviewer: agy/gemini-3.8-flash (independent session/task)  
Verdict: **accept**

---

## 1. Executive Summary

This review evaluates branch `agent/codex/jev-evidence` against its brief `tasks/agent-codex-jev-evidence.md` and `AGENTS.md` "Current direction" (Rule 10, Karpathy Guidelines). The implementation addresses the root cause of JEV's accept rate collapse (from ~74% to ~0%) where candidate safety and capability facts were stripped whenever lane or task information was present.

The changes in `src/jev.mjs` (+55, -5) and `test/jev-evidence.test.mjs` (+179, -0) successfully ensure that:
1. Both registry candidates (`capabilitySnapshot`, `candidates` with `canRunConfiguredModel`, `ready`, `modelMatch`, `facts`, etc.) and lane summaries are delivered to JEV within the 12,000-character payload limit.
2. Candidate safety facts (`canRunConfiguredModel`, `ready`, `modelMatch`) are never trimmed or dropped; irreducible oversized payloads fail fast with `RangeError` instead of producing partial/truncated JSON.
3. Routing history matching uses `canonicalTypes` from `src/ladder.mjs`, bridging fleet lane names (`core implementation`, `review & second opinion`) to routing log types (`core`, `core fix`, `review`).
4. Lane rows explicitly include declared `capabilities` and `pinnedModel` next to the live agent model.
5. No credentials, tokens, or environment secrets can enter the JEV payload.
6. Scoring thresholds, verdict evaluation logic, system endpoint, and question wording remain untouched.

All verification commands and the full project test suite pass cleanly (`1135/1135` tests in `npm test`). The verdict is **accept** with zero blocking findings.

---

## 2. What the Brief Asked

1. **Root Cause 1 — Candidate Fact Dropping**: In `src/jev.mjs`, when `lanes` or `taskType` were present in evidence, `snapshotOnly` evaluated to `false`, and `decisionEvidence` only projected `{ taskType, capabilities, lanes }`. Production callers in `src/assessment.mjs` pass both `jevEvidence(...)` and lane metadata, causing all candidate capability/safety facts to be discarded while `questions.best` instructed JEV to evaluate those very facts.
2. **Root Cause 2 — History Vocabulary Mismatch & Missing Lane Metadata**: History matching relied on exact equality `r.lane === lane.lane`. `ROUTING-LOG.md` stores short category types (`core`, `review`, `docs`), while fleet definitions use descriptive lane labels (`core implementation`, `review & second opinion`). Consequently, `dispatchOutcomes` was uniformly reported as `unavailable`. Furthermore, lane rows omitted declared `capabilities` and `pinnedModel`.
3. **Scope & Budget**:
   - Send both lane summaries and registry candidates/capability snapshot within the 12k budget.
   - Trim optional/verbose fields first; never drop `canRunConfiguredModel`, `ready`, or `modelMatch`.
   - Match history by agent and canonical lane types (`canonicalTypes`).
   - Do NOT touch thresholds, verdict rules, endpoint, or question wording beyond pointing at existing fields.
   - Out of scope: `src/assessment.mjs`, UI, thresholds, and other modules.

---

## 3. What the Diff Does

### `src/jev.mjs` (55 additions, 5 deletions)

- **Import**: Added `canonicalTypes` from `./ladder.mjs`.
- **Payload Unification**: In `checkDecision`, computes `shownEvidence = decisionEvidence(evidence || {})` and sets `evidenceJson = evidence && typeof evidence === 'object' && Object.keys(evidence).length ? JSON.stringify(shownEvidence) : null`. This eliminates raw character slicing (`.slice(0, 12000)`) on raw unbudgeted input, ensuring valid JSON serialization and matching hashes in coordination logs.
- **Evidence Projection in `decisionEvidence`**:
  - Incorporates `capabilitySnapshot`, `candidates`, `project`, `superseded`, and `note` into the returned object alongside `taskType`, `capabilities`, and `lanes`.
  - In lane mapping, matches history using:
    ```javascript
    const types = canonicalTypes(lane.lane);
    const history = rows?.filter((r) => r.agent === lane.agent
      && (r.lane === lane.lane || canonicalTypes(r.lane).some((type) => types.includes(type))))
      .sort((a, b) => a.date.localeCompare(b.date)).slice(-limit);
    ```
  - Includes `pinnedModel: lane.model ?? 'unavailable'` and `capabilities: lane.capabilities?.length ? lane.capabilities : 'unavailable'`.
- **Deterministic Budget Management (`budgetEvidence`)**:
  - Checks if `JSON.stringify(evidence).length <= 12000`. If so, returns evidence as-is without copying or mutation.
  - If oversized, clones via `structuredClone(evidence)` and marks `evidence.truncated = true`.
  - Executes tiered shedding of optional fields:
    1. Removes `note` from evidence, `untested` and `caveats` from candidates, `files` and `note` from history, and `health` from lanes.
    2. Progressively trims older dispatch outcomes per lane down to the latest outcome (`dispatchOutcomes.shift()`).
    3. Removes lane `dispatchOutcomes` and `capacity`, followed by candidate `reasoning`, `loggedOutcomes`, `facts`, `providerFactsUnknown`, `catalogFacts`, `catalogChecks`, `staleFacts`, and `conflictingFacts`.
  - Strictly preserves candidate core identifiers and safety fields: `worker`, `configuredModel`, `observedModel`, `modelMatch`, `canRunConfiguredModel`, `ready`, and `dispatchable`.
  - If payload remains >12k after all optional fields are stripped, throws `RangeError` to reject invalid payloads rather than transmitting truncated JSON.

### `test/jev-evidence.test.mjs` (179 additions, 0 deletions)

Adds 9 targeted unit tests using Node's native test runner (`node:test`) and mock fetch:
1. `production-shaped registry and lane evidence both reach JEV intact`
2. `lane rows distinguish pinned and live model and include declared capabilities`
3. `history matches agent and canonical lane types, sorts dates and honors the limit`
4. `verbose lane history is trimmed before measured candidate facts`
5. `oversized measured facts can be omitted without dropping false or unknown safety facts`
6. `lane-only evidence respects the same budget`
7. `irreducible oversized safety evidence fails rather than sending partial JSON`
8. `oversized mixed evidence stays valid within 12k without losing candidate safety facts`
9. `oversized registry-only evidence stays valid within 12k without losing candidate safety facts`

---

## 4. Verification and Checks Performed

### 1. Static and Syntax Checks
- Inspected full diff `git diff 91df8b8 4c160b4` across both modified files.
- `node --check src/jev.mjs` executed cleanly with exit code 0.

### 2. Unit and Regression Test Suites
- `node --test test/jev-evidence.test.mjs`:
  - 9 tests executed, 9 passed, 0 failed (duration ~250ms).
- Full repository test suite (`npm test`):
  - 1135 tests executed across all test suites, 1135 passed, 0 failed, 0 skipped (duration ~44.8s).

### 3. Replay on Fixed Routing Decisions
Replayed the 3 decisions from `tasks/ROUTING-LOG.md` (2026-11-28) using actual fleet configuration (`docs/agents/fleet.json`) and history:

| Decision | Base Payload Size | Head Payload Size | Candidate Count | History Matches | Pinned Model / Capabilities Present |
|---|---|---|---|---|---|
| `codex/core` | 1,873 chars | 11,947 chars | 7 | 5 | Yes (`gpt-6.2-sol` / `core, docs, migration, research`) |
| `codebuddy/review` | 1,869 chars | 11,176 chars | 7 | 5 | Yes (`hy3` / `review`) |
| `qwen/docs` | 849 chars | 7,467 chars | 3 | 3 | Yes (`Qwen3.8-Flash` / `core, docs`) |

All three replayed decisions strictly adhere to the 12,000-character budget. On head, JEV receives candidate safety facts and properly resolved lane history.

### 4. Lead Live A/B Verification
The lead's live A/B testing on the live JEV API confirmed the concrete impact of these changes:
- `codex/core`: evaluation shifted from `wrong` to `best` (confidence 0 -> 0.48, inScope 0.16 -> 0.62).
- `codebuddy/review`: evaluation shifted from `escalate` to `accept` (confidence 0.60, inScope 0.85).
- `qwen/docs`: inScope score increased from 0.21 to 0.73.

### 5. Security and Confidentiality Audit
Checked that no sensitive data (API keys, tokens, environment variables) can enter `payload.state.evidence`:
- `decisionEvidence` filters keys against an explicit allowlist: `['capabilitySnapshot', 'candidates', 'project', 'superseded', 'note']`.
- `lanes` mapping constructs fixed-shape objects with explicit public fields (`agent`, `lane`, `model`, `pinnedModel`, `capabilities`, `provider`, `ready`, `health`, `capacity`, `dispatchOutcomes`).
- API keys (`TYPESAFE_API_KEY`) and internal file paths are confined to headers and authorization logic.

### 6. Non-Regression of Existing Gates
- Scoring criteria (`wrong`, `risky`, `plausible`, `best`), safe criteria (`noul`), verdict rules (`confidence >= 0.6 && inScope >= 0.7 && (level === 'best' || level === 'plausible')`), API endpoint (`https://api.typesafe.ai/v1/systemone`), and timeouts remain unchanged.

---

## 5. Karpathy Guidelines Review (AGENTS.md Rule 10)

1. **Think Before Coding**:
   - The implementation precisely targets the two identified root causes (evidence dropping in `decisionEvidence` and string mismatch in history matching) without speculative architecture.
2. **Simplicity First**:
   - Reuses existing `canonicalTypes` helper from `src/ladder.mjs` instead of creating redundant matching logic.
   - `budgetEvidence` implements a clean progressive trimming loop (50 LOC) with zero external dependencies.
3. **Surgical Changes**:
   - Modified only `src/jev.mjs` (+55, -5) and added unit tests in `test/jev-evidence.test.mjs`.
   - Left `src/assessment.mjs`, thresholds, and server routes untouched.
4. **Goal-Driven Execution**:
   - Every acceptance criterion in the brief was mapped to executable unit tests covering both positive paths and edge cases (e.g. oversized safety evidence, history trimming, registry-only evidence).

---

## 6. Findings

### Blocking
None.

### Should-fix
None.

### Notes

#### N1 — Disciplined `budgetEvidence` trimming preserves candidate safety facts
- **File**: [src/jev.mjs:202](file:///home/orca/projects/.worktrees/agent2mind/agent-agy-review-jev-evidence/src/jev.mjs#L202)
- **Summary**: Disciplined `budgetEvidence` trimming preserves measured candidate safety facts while shedding optional metadata down to 12k characters.
- **Scenario**: When evidence payloads exceed 12,000 characters, optional fields (`note`, `caveats`, `untested`, verbose history, `health`, catalog facts) are systematically shed. `canRunConfiguredModel`, `ready`, and `modelMatch` are never deleted. If safety facts alone exceed 12k characters, a `RangeError` is thrown, preventing transmission of corrupted or partial JSON.

#### N2 — History lookup bridges fleet lane names to ROUTING-LOG types via `canonicalTypes`
- **File**: [src/jev.mjs:178](file:///home/orca/projects/.worktrees/agent2mind/agent-agy-review-jev-evidence/src/jev.mjs#L178)
- **Summary**: History lookup bridges fleet lane names to ROUTING-LOG types via `canonicalTypes`, populating `dispatchOutcomes`.
- **Scenario**: Previously, fleet lanes named `core implementation` failed exact string matching (`r.lane === lane.lane`) against log rows recorded as `core` or `core fix`. By checking `canonicalTypes(r.lane).some((t) => types.includes(t))`, historical dispatches are correctly associated with the lane and sorted by date.

#### N3 — Lane summaries expose pinned model and declared capabilities
- **File**: [src/jev.mjs:185](file:///home/orca/projects/.worktrees/agent2mind/agent-agy-review-jev-evidence/src/jev.mjs#L185)
- **Summary**: Lane summaries now expose `pinnedModel` and declared `capabilities` alongside live agent runtime properties.
- **Scenario**: JEV now observes both what the project configured for the lane (`lane.model` and `lane.capabilities`) and what the live agent is running (`agent.currentModel` and `agent.ready`), resolving discrepancies during assignment evaluation.

#### N4 — Payload security confirmed
- **File**: [src/jev.mjs:171](file:///home/orca/projects/.worktrees/agent2mind/agent-agy-review-jev-evidence/src/jev.mjs#L171)
- **Summary**: Payload security confirmed: only allowlisted snapshot metadata and explicitly projected lane properties are included.
- **Scenario**: Key extraction via `Object.fromEntries` against an explicit allowlist and manual mapping of lane properties guarantee that no process environment variables, authentication tokens, or internal credentials can leak into the outbound JEV payload.

---

## 7. Areas Not Verified

- **Direct Live JEV API Calls from This Environment**: Local review execution utilized mocked fetch and replay evaluations to avoid consuming paid JEV API calls, in accordance with the brief instructions. Live before/after comparisons were performed and validated independently by the lead.
- **Server Ports**: Ports 7317 and 7417 were not bound during this review session, respecting sandbox constraints.

---

## 8. Conclusion

The branch `agent/codex/jev-evidence` resolves the defect cleanly, robustly, and surgically without introducing any regressions or out-of-scope modifications.

**Verdict**: **accept**
