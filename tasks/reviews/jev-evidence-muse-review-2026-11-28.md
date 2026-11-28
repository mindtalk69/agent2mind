# Independent review: codex jev-evidence (base 91df8b8, head 4c160b4)

Verdict: **accept**. No blocking findings. One non-blocking note (N1).

## Scope checked

- `git diff 91df8b8 4c160b4 --stat`: exactly two files, both in the brief's
  Files list — `src/jev.mjs` (+60/-5) and `test/jev-evidence.test.mjs` (+179, new).
  `src/assessment.mjs`, thresholds, UI and other modules untouched, per the brief's
  out-of-scope rule.
- Read-only review; only the two report files were written.

## What the change does (matches the brief, items 1-4)

1. **Both evidence halves reach JEV.** `decisionEvidence` now spreads the allowlisted
   registry keys (`capabilitySnapshot`, `candidates`, `project`, `superseded`, `note`)
   alongside the lane summary, and `checkDecision` builds the request from
   `decisionEvidence(evidence)` instead of raw `JSON.stringify(evidence).slice(0, 12000)`.
   Base demonstrably dropped every candidate fact whenever `lanes`/`taskType` were present
   (base `decisionEvidence` returned only `taskType`/`capabilities`/`lanes`); head keeps them.
   Side benefit: the snapshot-only path now sends valid budgeted JSON instead of a
   possibly-truncated 12k slice, and the coordination-log sha256 now hashes what JEV was
   actually shown, making the "audited against the same facts" comment true.
2. **Lane rows carry `pinnedModel` (fleet pin next to live `model`) and declared
   `capabilities`**, each falling back to `'unavailable'` when missing.
3. **History matches by lane type** via `canonicalTypes` from `src/ladder.mjs`, keeping the
   exact-match clause too. Spot-checked against `TYPES`: `core implementation` -> `core`,
   `core fix` -> `core,tail`, `core (roster)` -> `core`, `review & second opinion`/`review` ->
   `review`, `docs` -> `docs`. So `core fix` rows now count for a `core implementation` lane
   while `docs` rows correctly do not — exactly the behavior the new tests pin.
4. **Nothing else changed.** Thresholds (`0.6`/`0.7`, `best`/`plausible`), verdict rules,
   endpoint (`https://api.typesafe.ai/v1/systemone`), and both question wordings are
   byte-identical to base; the `best` instructions already named the candidate fact fields,
   which now actually exist in the payload.

## Budget behavior (12k)

- Normal evidence passes through untouched (`fits()` fast path, no clone).
- Trim order is least-useful-first: `note`, candidate `untested`/`caveats`, history
  `files`/`note`, lane `health`, then per-lane history down to the latest outcome, then
  `dispatchOutcomes`/`capacity`, then candidate verbose fields
  (`reasoning`/`loggedOutcomes`/`facts`/`providerFactsUnknown`/`catalogFacts`/`catalogChecks`/`staleFacts`/`conflictingFacts`).
- `canRunConfiguredModel`/`ready`/`modelMatch` (and `worker`/`configuredModel`) are never
  trimmed; an irreducible oversize throws `RangeError` rather than sending partial safety
  evidence. Deliberate, tested, and the honest choice for a routing gate.
- Local probe on head with production-shaped evidence: 577 chars, top-level keys
  `capabilitySnapshot,candidates,taskType,capabilities,lanes`, safety triple intact.

## Secret safety (lead checklist item)

- Payload keys are all non-secret: snapshot version, candidate benchmark/pricing/context
  facts, lane pin/live model names, provider names, readiness booleans, numeric
  `tokenHeadroom` (headroom number, not a credential), routing-log outcomes.
- `projectRoot` (a local filesystem path) is consumed for history lookup but never
  forwarded — the spread allowlist excludes it.
- The JEV key travels only in the `Authorization` header; the coordination log records
  `{capabilitySnapshot, candidates: count, sha256}`, not evidence contents.
- Nothing in the larger payload can carry keys, tokens, or env values.

## Karpathy guidelines (AGENTS.md rule 10)

Surgical (every changed line traces to the brief; no adjacent refactors), simple (one
projection function plus one trim helper, no new abstractions or dependencies), goal-driven
(new tests define the contract: red on base shape, green after).

## Verification (observed output)

- `node --check src/jev.mjs` — passes.
- `node --test test/jev-evidence.test.mjs` — 9/9 pass (intact registry+lane payload with
  sha256 audit match; pin-vs-live split; type-matched/sorted/limited history; three budget
  trims preserving safety facts; lane-only budget; irreducible-throws; 2x oversized
  mixed/registry-only staying valid).
- `npm test` — 1135/1135 pass, 0 fail.

## Findings

- N1 (note, `src/jev.mjs:202`): the irreducible-oversize `RangeError` propagates to the
  `checkDecision` caller. Both `src/assessment.mjs` call sites wrap the call in try/catch
  (routing check degrades to `unavailable`); the dashboard `validate-assignment` path in
  `src/server.mjs` awaits without a local catch. Reachable only with pathological input
  (kilobyte-scale scalar names, as in the test), never with production evidence — no action
  required, noted for completeness.

## Not verified

- Live JEV API before/after (paid endpoint, no external network here). The lead's A/B
  (codex wrong->best, conf 0->0.48, inScope 0.16->0.62; codebuddy escalate->accept,
  0.60/0.85; qwen inScope 0.21->0.73) is consistent with the root-cause fix — before, the
  `best` instructions asked JEV to judge from facts the payload never contained — but I did
  not re-run it.
- Replay against the real `tasks/ROUTING-LOG.md` beyond the fixture log in the new tests.
