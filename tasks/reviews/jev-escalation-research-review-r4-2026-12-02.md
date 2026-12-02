# JEV-R1 re-review r4 (fix round 3)

**Verdict: accept.**

Reviewed `agent/muse/jev-escalation-research-fix3` at `ae1767a` against base `8bde75b`. The branch adds `docs/research/jev-escalations-2026-12-01.md` and `docs/research/jev-escalations-2026-12-01.mjs`. A default run pins cutoff `2026-12-02T06:42:53.212Z`, the report states that cutoff, and every cited key resolves to the same value. Kimi's B1-B5 and S1-S3, grok r2's B1-B2, S1-S4 and N1-N2, and codebuddy r3's B1, S1, S2 and N1 are resolved in the current text. Two notes below do not change the labelled recommendations.

The fix3 delta against `b308b0c` is only the cutoff pin, the within-cutoff line count, the agent2mind ui/tests wording, and the most-checked level sentence.

## Notes

### N1 most-checked length is tied

`docs/research/jev-escalations-2026-12-01.md:181`. Two correlations have 13 completions. The script keeps the first in log order (`length >`, not `>=`). That trace matches the table: bais-malware, agents opencode/qwen/codex, levels risky / best x5 / wrong x7, one accept, task lengths 1321, 1314, 1314, 1314, 1356, 1357, 243, 1357, 1455, 213, 1357, 1357, 344. The other correlation is also bais-malware, agents codex/goose/opencode, 13 escalates, levels risky 1 / best 4 / wrong 8, from `2026-11-23T09:33:49.942Z` to `2026-11-23T13:19:47.178Z`. The printed table is reproducible. The report does not say the length is tied.

### N2 early no-evidence confidence is mixed

`docs/research/jev-escalations-2026-12-01.md:258`. Pairs dated 2026-11-11 through 2026-11-17 with no evidence object: 73 rows, 59 at level best, 34 with confidence >= 0.6, 34 that are both. The best-level share is a majority. The high-confidence share is 34/73. The same paragraph's 2026-11-30 and 2026-12-01 confidence lists match the log exactly. R2's cited snapshot counts stand without this adjective.

## Prior findings

Kimi (head `93569ed`): the override join is now 73 choice-agreeing and 15 objecting, with states 50 accepted, 13 verifying, 11 cancelled, 9 superseded, 4 awaiting-orchestrator, 1 dispatched, and zero rejected or failed. R2 states that 59 accepts had no snapshot and treats skipping those calls as a policy choice. R3 is labelled unproven. The report does not quote a probe payload. Latest-per-correlation and FIFO pairing are named bases, and the 31 rows with no stored provider are disclosed (193 stored `jev`, 1 `mai-decision`, missing outcomes 29 escalate / 1 unavailable / 1 accept).

Grok r2 (head `d32c7b0`): paired accept rates are 45/312 (14.4%) with a snapshot and 59/187 (31.6%) without; no-snapshot escalates are 128/395. Assessment ids are split by project (agent2mind 165, bais-malware 57, sapa-bnn 43, agent2mind-orca 2). Fleet review is 72/25 and agent2mind review is 67/23. The 2026-12-01 override table has 24 rows and matches `assessments.overrides.byDate` in order; `review-gate-no-findings-prose` (conf 0.24) and the requeue-loop override rows are on 2026-11-30. The most-checked trace is mixed level and mixed length. No-evidence pairs on 2026-11-30 are 9 (levels 7 wrong, 1 best, 1 risky; lengths 17-216; confidences through 0.63) and on 2026-12-01 are 12 (all wrong; lengths 20-265; confidences through 0.28). N2 is stated: completion rows have no impact field, and 36 of the 69 confidence-only escalates already sit at or above 0.3.

Codebuddy r3 (head `b308b0c`): `DEFAULT_BEFORE` is `2026-12-02T06:42:53.212Z` (`jev-escalations-2026-12-01.mjs:20`) and the report states it at line 8. The byte-identical claim is gone. The live log has grown past the pin (22 `jev.check.*` rows and 129 assessment lines after the cutoff); the default run still prints the cited corpus. An explicit `--before 2026-11-12T00:00:00.000Z` returns 23 requested and 23 completed, so the flag still overrides the default. `assessments.lines` is 4336, equal to parsed lines with an id and `updatedAt` at or before the cutoff (4465 nonempty lines in the file today, 0 without an id). Agent2mind ui is 5/0 and tests 2/0, and `byTypeAgent2mind` has no tail row. The level sentence is risky, best x3, wrong x2, best, wrong, best, wrong x4 (13 rows, 7 wrong), matching `mostChecked.rows`.

## What the keys compute

`rawRows` counts every in-window `jev.check.completed` row. Gate buckets on the 395 escalates sum to 395, and all 395 have level, probability, confidence and inScope. `latestPerCorrelation` keeps the last completion per correlation in log order (385 correlations, 285 escalates, 211 choice-agreeing). `pairedRequestCompletion` walks the log once per correlation, FIFO, and a failed terminal consumes a request: 499 paired completions, 0 unpaired requests, 0 unpaired completions. `latestPerAssessmentId` keeps the latest record per id by `updatedAt` inside the cutoff (267 ids). Per-project objects exist for requests, completions, verdicts, ids, outcomes, no-jev-step, provenance, task type, impact, and overrides. The null `via` row is the single `mai-decision` accept.

Verdict rule at base `src/jev.mjs:131-134` is confidence >= 0.6 and inScope >= 0.7 and level in (best, plausible). Probability is selected at `src/jev.mjs:127` and stored at `:139`; the verdict does not read it. The MAI rule at `src/mai-decision.mjs:77` is level in (best, plausible) and probability >= 0.6 and inScope >= 0.7. Log truncation is `src/jev.mjs:49-50` (task 2000, decision 1000). `decisionEvidence` (`src/jev.mjs:173-192`, called at `:27`) fills missing taskType, capabilities, lane capabilities, provider, ready, health, and capacity status / activeRuns / tokenHeadroom with `unavailable`. `interpretationText` at base `src/assessment.mjs:584-596` puts Evidence and Uncertainties last, so a 2000-character cut removes that tail. The JEV call at base `src/assessment.mjs:883-890` sends that text, candidate strings, and `jevEvidence` plus taskType, capabilities, lanes and agents.

Recommendations: R1 supported, R2 supported, R3 unproven, H1-H3 hypothesis. Each recommendation cites keys. The opening scope paragraph states that coordination counts are fleet-wide and that assessment counts are given fleet-wide and agent2mind-only. None is labelled proven. An independent agent2mind slice of the same escalates is 201 rows, 155 choice-agreeing (77.1%), confidence failing on 182, inScope on 181, and level on 46, which is the same ordering the fleet table shows. That slice is not a printed key.

`levels.wrong` is 80. The prose "68+12" is the previous corpus's wrong count plus the 12 added when the window grew. The script emits one `wrong` bucket. The cited total matches.

Cited key `generatedAt` is the run timestamp. The report points at the key and does not freeze a value. All 95 `[k:...]` tokens resolve (132 leaves). No cited key is missing or unequal to the default-run JSON.

## Spot-checks (independent stream, separate counters)

Cutoff `2026-12-02T06:42:53.212Z`. Counts only; no task text retained.

- `corpus.jevRequested` / `jevCompleted` / `jevFailed`: 514 / 499 / 15, errors 14 `api_error` and 1 `no_api_key`. First `2026-11-11T06:10:33.927Z`, last `2026-12-02T06:42:18.132Z`.
- `verdicts` 395 / 104. `levels` 366 / 26 / 27 / 80. Score summaries match mean, median, p10 and p90 for probability, confidence and inScope (n=499).
- Gate buckets 69, 195, 97, 24, 8, 2. Confidence failures 363, inScope 324, level 107. Choice-agreeing escalates 288, medians 0.195 / 0.58 / 0.46, pass counts 24 / 69 / 70. `assessments.confOnly.ge030` is 36.
- `latestPerCorrelation` 385 / 285 / 211, failures 261 / 228 / 74. MAI-rule flips 17, remainder 378.
- FIFO medians: task length 1534 / 1291, decision 133 / 136, candidates 3 / 2, 102 rows at length 2000.
- Snapshot classes 105 / 84 / 325. Paired no-snapshot escalates 128 (72 + 56), accepts 59 (31 + 28), with-snapshot accepts 45/312.
- `assessments.lines` 4336, ids 267, outcomes 141 / 79 / 5, no-jev-step 42, overrides 88 with join 88 / 0 / 73 / 15. Every override's `jevOutcome` is escalate. The 2026-12-01 table matches all 24 rows. The MAI row rounds to p 0.669 and conf 0.559 on 2026-12-01, state accepted.
- `byTypeAgent2mind` has ui 5/0, tests 2/0, and no tail entry. Fleet high-impact 45/8 equals the agent2mind high-impact pair.
- Completion objects have no assessment-id or run field (0 of 514 terminals). Every in-window JEV timestamp has millisecond form, so the string cutoff compare does not reorder them.

## Leak scan

Report and script: no email, `sk-` token, bearer token, private-key block, or 40- or 64-character hex digest. Quoted strings of length >= 40 are the run command, key citations, and the evidence field list. The script prints ids, enums, and numbers. It does not print task or decision text, prompt text, or the evidence hash.

## Unverified

- Per-candidate null rates for benchmark fields inside historical registry snapshots. H1 asserts that pattern. The script does not count it. Provider directories and key files were not read.
- Whether a lower confidence bar or inScope bar would be a safe routing change. No replay or A/B was run.
- Merge correctness beyond the wording of `tasks/ROUTING-LOG.md` lines 235-237 at base `8bde75b`, which record the three named rows as merged.
- Row-level scores on the second 13-completion correlation. Only its project, agents, verdict counts, and level counts were tallied.
