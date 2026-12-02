# Independent re-review: JEV-R1 after the fix round

**Verdict: reject.** Reviewed `agent/muse/jev-escalation-research-fix` at head `d32c7b0`, base `8bde75b` (first version `93569ed`), against `tasks/jev-escalation-research.md`, `tasks/jev-escalation-research-fix.md`, and the JEV-P1 brief `tasks/jev-unsure-policy.md`.

The main check-level finding holds. Confidence is the accept condition that fails most, and `201/291` (69.1%) is the right raw count of escalates whose level is `best` or `plausible`. The fix round corrected the round-1 arithmetic it was given. Two claims a policy would use are still false: checks with a snapshot do not accept more often, and the assessment section is not this repo.

## Reproduction

Coordination events at or before `2026-12-01T06:49:50.147Z` in the live log match the research snapshot `/tmp/jev-r1/coordination.jsonl` (66,573,759 bytes): 384 requested, 369 completed, 15 failed. The live log has since grown to 513 requested / 498 completed. Those later rows are outside this report.

The live `assessments.jsonl` has been compacted (4,315 lines, 266 ids). It is not the corpus the report measured. Assessment counts below are from `/tmp/jev-r1/assessments.jsonl` (322,224,940 bytes, 57,938 lines, 165 ids), deduped by `id` on latest `updatedAt`. Completions were paired with requests FIFO by `correlationId` in log order: 384/384 terminals matched, 0 left over.

`level` is the model's rating of the proposed assignment (`src/jev.mjs` criteria `wrong|risky|plausible|best` at base `8bde75b`), so "agrees with the routing choice" means that rating is `best` or `plausible`.

## Numbers reproduced

- Coordination: 384 / 369 / 15 (14 `api_error`, 1 `no_api_key`). Verdicts 291 escalate, 78 accept. Levels 253 `best`, 26 `plausible`, 22 `risky`, 68 `wrong` (279/369 = 75.6% best or plausible).
- Scores on 369 completions, with the report's percentile indexes: probability mean 0.574 / median 0.51 (p10 0.35, p90 0.86); confidence mean 0.336 / median 0.28 (p10 0.0, p90 0.76); inScope mean 0.537 / median 0.58 (p10 0.14, p90 0.86).
- Gate table matches: conf only 54, conf+inScope 133, conf+inScope+level 80, inScope only 14, inScope+level 8, conf+level 2. Confidence fails in 269/291, inScope in 235/291, level in 90/291. No level-only failure. All 291 escalates have level, probability, confidence, and inScope.
- Raw choice-agreeing escalates: 201/291 = 69.1%. Among them, confidence median 0.18 with 14 at or above 0.6, inScope median 0.58 with 54 at or above 0.7, probability median 0.45 with 44 at or above 0.6.
- Latest completion per correlation: 282 correlations, 208 escalates, 148 choice-agreeing (71.2%). Failures: confidence 191, inScope 160, level 60.
- MAI rule (level in best/plausible, probability >= 0.6, inScope >= 0.7) flips 16 of 291. Remaining escalates 275/369 = 74.5%. All 16 fail confidence only. Lowering confidence cannot flip the 133 conf+inScope rows. Of the 54 conf-only rows, 32 have confidence >= 0.3 and 20 have confidence >= 0.4. That split is not limited to routine impact: completion rows have no impact field.
- Request payload: 97 with no evidence object, 84 with an explicit null snapshot, 181 with no usable snapshot, 90 with `evidence.candidates == 0`, 21 with an empty candidate list. Task-length cap: 82/384 requests have length 2000. The report's ">=10%" bound is true; the exact share is 21.4%.
- FIFO pairing medians: accept/escalate task length 1418/1325, candidate count 3/3. Decision-text medians 137/136, inside the report's ~133-139. The naive last-request join gives task-length medians 1374.5/1174 and candidate medians 3/2. The report's parenthetical 1374 is that accept median rounded down by 0.5.
- Accepts with no snapshot: 59/78 = 31 with no evidence object (all dated 2026-11-17 or earlier) + 28 with an explicit null snapshot (2026-11-27 through 2026-11-29).
- December 1 completions: 20 (17 escalate, 3 accept). The 3 accepts are `codebuddy`, one candidate, snapshot present, confidence 0.72/0.74/0.76, inScope 0.81/0.84/0.91.
- On the unfiltered 165 ids, outcome counts match the report: accept 71, escalate 54, unavailable 5, no JEV step 35. Accept provenance: 44 overrides, 14 direct, 12 policy, 1 `mai-decision`. Type and impact accept/escalate rows match §1, including review 26/8. Override states: accepted 19, superseded 9, cancelled 6, verifying 5, dispatched 2, awaiting-orchestrator 3. Every override has `jevOutcome` escalate. Joined to completions on correlation plus probability and confidence: 33 `best`, 11 objecting (9 `wrong`, 2 `risky`).
- The one MAI row is `assessment-requeue-loop-followup`, core/high, p=0.669, conf=0.559, state accepted. `tasks/ROUTING-LOG.md:237` records that follow-up as merged. Confidence 0.559 fails the JEV 0.6 bar.
- Source citations checked at `8bde75b` match the verdict rule (`src/jev.mjs:131-134`), the MAI rule (`src/mai-decision.mjs:77`), truncation (`src/jev.mjs:49-54`), `interpretationText` (`src/assessment.mjs:584-597`), the JEV call (`src/assessment.mjs:883-891`), `jevEvidence` (`src/capability-registry.mjs:580-613`), and `tokenHeadroom` (`src/capacity.mjs:264-297`). R2's "skip the call" cite `src/assessment.mjs:893-903` is the post-call outcome branch.

## Numbers that differ

- Paired escalates with no snapshot: 120/291 (64 with no evidence object, 56 with a null snapshot). The report says 100/291. The pre-fix report said 120, which matched.
- Accept rate with a snapshot: 19/190 = 10.0%. Accept rate without a snapshot: 59/179 = 33.0%. The report says checks with a snapshot accept far more often.
- The 165 assessments are four projects: agent2mind 63, bais-malware 57, sapa-bnn 43, agent2mind-orca 2. The section title says this repo.
- The 9 no-evidence requests on 2026-11-30 and 5 on 2026-12-01 are not all ~20-character `level=wrong` probes. Lengths run from 17 to 265. Levels are 12 `wrong`, 1 `best`, 1 `risky`. December 1 confidences on those five rows are 0, 0.04, 0.12, 0.28, and 0.09.
- The four December 1 `grok` completions on one correlation are not one task at `level=best` on every row. Scores and task lengths are in S3.
- The six assessments whose override timestamp is 2026-12-01 are not the six names in §1. Identities are in S2.

## Could not check

- Per-lane null benchmark counts on snapshot `9fc592dd479e` (6/8 coding index, 8/8 agentic index, and the related nulls). That snapshot is not in this repo. `~/.config/agent2mind/providers/` was not read.
- Whether the 322 MB assessment snapshot was edited after it was copied. The live assessment file no longer holds those 57,938 lines, so it cannot confirm them. The coordination snapshot does match the live log up to the report's last event.
- H1-H3. No A/B, replay, or reviewer-label set was run.
- A literal assessment-id dedupe of coordination completions. Those events have no assessment id or run. The report's correlation proxy is the one that was recomputed.

## Lead answers

1. Confidence fails most often (269/291 raw escalates; 191/208 latest per correlation). `201/291` uses raw completed escalate rows as both numerator and denominator: 201 with level `best` or `plausible`, 291 escalates. It is not deduped by assessment or run. The report says so, and the latest-per-correlation figure 148/208 (71.2%) matches.
2. R1, R2, and R3 are labelled, and R1 names gates and thresholds. R1's override evidence and §1's task-type rates describe the four-project set while the heading says this repo (B2). R1(b)'s "routine impact" cut is not measured on the 54 conf-only rows (N2). R3's review accept count does not match §1 (S1). The JEV-P1 table (object when level is bad and confidence >= 0.4, or inScope < 0.5; moderate proceeds only when confidence < 0.4) is not a result in this report. The report treats that kind of safety claim as unproven, which is the right strength.
3. No API key, key fragment, account email, bearer token, or full task prompt is in the report. The probe text the first review rejected is gone. Two short source-template fragments remain (`null means unknown`, the safe-question phrase). They are citations of `src/jev.mjs`, not logged payloads.

## Findings

### B1 — blocking: snapshot presence does not raise the accept rate, and 100/291 is the wrong escalate count

`docs/research/jev-escalations-2026-12-01.md:135` says checks with a present snapshot accept far more often, and line 137 says 100/291 escalates had no snapshot. FIFO pairing gives 120/291 escalates with no snapshot (64 no evidence object, 56 explicit null). Accepts with no snapshot are 59/78, which the report states correctly. The accept rate is 19/190 (10.0%) when a snapshot id is present and 59/179 (33.0%) when it is not. December 1's 3/3 accepts-with-snapshot slice is too small to reverse that. R2 cites §3 for this evidence. The pre-fix report's 120 matched the log; the fix replaced it with 100.

### B2 — blocking: the assessment section is four projects, not this repo

`docs/research/jev-escalations-2026-12-01.md:36` says "this repo; 165 unique assessments". Those 165 ids are agent2mind 63, bais-malware 57, sapa-bnn 43, and agent2mind-orca 2. `analyze_assess.py` does not filter `project`. The coordination section is explicitly all projects; this heading is the one JEV-P1 would read as local.

Agent2mind's latest records are accept 40, escalate 9, no JEV step 14, unavailable 0. Overrides are 32, not 44: 25 on `best`/`plausible` and 7 on objecting levels. States are accepted 18, verifying 5, cancelled 3, superseded 2, dispatched 2, awaiting-orchestrator 2. The other 12 overrides are bais-malware (8 choice-agreeing, 4 objecting; 7 superseded, 3 cancelled, 1 awaiting-orchestrator, 1 accepted), which is where most of the 9 superseded and 6 cancelled counts come from.

Agent2mind accept/escalate by type: core 10/3, review 21/6, ui 5/0, api 1/0, tests 1/0, docs 1/0, research 1/0. Tail, perf, and migration do not appear. "Tail/tests/ui escalate at the highest rates" is a property of the other projects (tail 1/6, tests 0/6, ui 0/8 there). High-impact 12 accept / 1 escalate is entirely agent2mind; that one row survives the filter.

The round-1 correction (33/44 choice-agreeing, 19/44 accepted) is true for the unfiltered 44 and false as a description of this repo.

### S1 — should-fix: R3's review accept count contradicts §1

`docs/research/jev-escalations-2026-12-01.md:199` says review is "8 accepts / 8 escalates in 34 JEV-step assessments". On the same unfiltered basis §1 uses, review is 26 accepts / 8 escalates, and 26+8=34. The escalate rate 8/34 is below 54/130, so the "lower rate" sentence survives on that basis. The accept numerator does not. On agent2mind alone, review is 21 accepts / 6 escalates in 27 JEV-step assessments (6/27), which is above that project's overall escalate rate (9/49).

### S2 — should-fix: two of the six December 1 overrides are the wrong tasks

`docs/research/jev-escalations-2026-12-01.md:55` lists RG1 (core/high, conf 0.24) and RQ1 (core/high) as the first two December 1 overrides. The six rows whose `steps.jev.at` falls on 2026-12-01 are:

| task id | type / impact | p | conf | state |
|---|---|---|---|---|
| `review-rq1-followup-second-b` | review / high | 0.58 | 0.30 | verifying |
| `review-gate-held-review` | core / high | 0.52 | 0.17 | dispatched |
| `dsh-provider-binding` | api / high | 0.40 | 0.00 | accepted |
| `review-dsh1-second` | review / high | 0.84 | 0.74 | verifying |
| `prd-status-sync` | docs / routine | 0.46 | 0.18 | accepted |
| `jev-escalation-research` | research / routine | 0.55 | 0.30 | dispatched |

The state sequence matches the report. DSH1, the DSH1 review, PRD-SYNC, and this research task match. RG1 is `review-gate-no-findings-prose`: override at `2026-11-30T17:20:25Z`, p=0.48, conf=0.24, latest state `accepted` on 2026-11-30. RQ1's requeue-loop overrides are also timestamped 2026-11-30. `tasks/ROUTING-LOG.md:235-239` does record RG1, RQ1, the RQ1 follow-up, PRD-SYNC, and DSH1 as merged. That log fact is separate from which assessments were overridden on December 1.

### S3 — should-fix: the grok trace is four checks, not one task at level best

`docs/research/jev-escalations-2026-12-01.md:97` says one DSH1 review task was checked 4 times and the level was `best` every time, with p 0.69→0.86, conf 0.46→0.75, inScope 0.29→0.57. The only December 1 grok correlation with four completions is:

| order | level | p | conf | inScope | task length |
|---|---|---|---|---|---|
| 1 | wrong | 0.56 | 0.04 | 0.36 | 1307 |
| 2 | best | 0.69 | 0.46 | 0.29 | 148 |
| 3 | best | 0.84 | 0.70 | 0.46 | 1307 |
| 4 | best | 0.86 | 0.75 | 0.57 | 1306 |

Row 2 is a different payload length from the other three, and row 1 is `wrong`. The single claim that p=0.86, conf=0.75, inScope=0.57 still escalates is true of row 4. R1 cites this trace as evidence.

### S4 — should-fix: the November 30 and December 1 no-evidence rows are not all 20-character wrong-level probes

`docs/research/jev-escalations-2026-12-01.md:133` says the 9 no-evidence requests on 2026-11-30 and the 5 on 2026-12-01 are tiny probes (task text about 20 characters), with no agent, no candidates, and no snapshot, all escalated at `level=wrong`. The count 9 and 5 is right, and every one of those 14 completed as an escalate with no agent, no candidates, and no evidence object. Task lengths on the 30th are 216, 176, 67, 71, 114, 117, 36, 17, 21. On December 1 they are 265, 20, 20, 20, 72. Levels are 12 `wrong`, 1 `best`, 1 `risky`. Line 177's "conf 0.0-0.12 on the Dec-01 probe checks" misses the December 1 no-evidence row at confidence 0.28 (the five confidences are 0, 0.04, 0.12, 0.28, 0.09).

### N1 — note: 31 of the 129 "jev" rows have no stored provider

`docs/research/jev-escalations-2026-12-01.md:43` counts 129 JEV assessments (70 accept, 54 escalate, 5 unavailable) plus one MAI accept. Stored `provider` on the 130 JEV-step rows is `jev` 98, missing 31, `mai-decision` 1. The 129 figure appears when a missing provider is imputed as `jev` (the round-1 method, and what the fix brief asked to publish). Outcome totals 54 and 5 are stored on `via == jev` regardless. The report's basis line does not say 31 providers were imputed.

### N2 — note: the routine-impact slice of the 54 conf-only escalates is unmeasured

`docs/research/jev-escalations-2026-12-01.md:166` offers a confidence bar near 0.3 for routine impact and says it flips at most part of the 54 conf-only escalates. The 54 is a coordination-row count. Those rows have no impact. 32 of them have confidence >= 0.3. How many of those 32 are routine is not in the report.

## Round-1 findings

- B1 resolved on the unfiltered 44: 33 `best` / 11 objecting, 19 accepted, and the other states match. B2 above is the remaining scope error.
- B2 resolved: 275/369 = 74.5%, and a confidence-only change cannot flip a conf+inScope failure.
- B3 partly resolved: 59/31/28 and the "policy choice, not proven" wording match. The escalate-side count beside that claim was changed from 120 to 100 (B1).
- B4 partly resolved: R3 is labelled unproven and names the replay or shadow comparison that would promote it. The "8 accepts" figure is new and wrong (S1).
- B5 resolved. No full probe text, and the secret scan below is empty.
- S1 resolved. Both bases are stated; 148/208 and 191/160/60 match.
- S2 resolved under the imputation in N1.
- S3 resolved. Paired medians are 1418/1325 and 3/3.

## Checks performed

- `git diff --name-only 8bde75b d32c7b0` is only `docs/research/jev-escalations-2026-12-01.md`. `git diff --check` passed.
- Streamed the research coordination snapshot and the live coordination log up to the snapshot's last `jev.check` timestamp. Counts match.
- Streamed the research assessment snapshot, deduped 165 ids, and split them by `project`.
- Paired all 384 requests to terminals in file order. Recomputed gate table, both dedupe bases, MAI flips, payload medians, and the override join (44/44 matched on probability and confidence).
- Checked the cited routing-log rows 235-239 and the MAI task id against that follow-up line.
- Checked the cited source lines on the `8bde75b` blobs.
- Scanned the fixed report for `sk-` tokens, account emails, bearer tokens, PEM blocks, and hex strings of length 32 or more. None.

## Unverified

- Historical per-lane nulls on registry snapshot `9fc592dd479e`.
- H1-H3 causal tests, and any claim that a replacement threshold is safe.
- Assessment-id dedupe of coordination completions. The schema has no assessment id; correlation is the proxy.
- The assessment snapshot against today's live file. That file has been compacted and is a different corpus.
