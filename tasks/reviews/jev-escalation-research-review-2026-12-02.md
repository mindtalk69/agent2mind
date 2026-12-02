# Independent review: JEV-R1 escalation research

**Verdict: reject.** Reviewed `agent/muse/jev-escalation-research` at head `93569ed`, base `8bde75b`, against `tasks/jev-escalation-research.md` and the JEV-P1 brief in `tasks/jev-unsure-policy.md`.

The main descriptive finding is supported at the level of individual JEV checks: confidence is the most frequently failed accept condition. The raw `201/291` arithmetic is also correct. The report is not yet a reliable basis for JEV-P1, however: its override evidence is misstated, one expected effect is arithmetically wrong, two recommendations are labelled proven despite contradictory or insufficient evidence, and it quotes a complete probe task despite the brief's prohibition on full prompts.

## Reproduction method

I streamed the original read-only snapshots still present in `/tmp/jev-r1/`: `coordination.jsonl` (66,573,759 bytes) and `assessments.jsonl` (322,224,940 bytes). These have the sizes and timestamps of the research run. I also independently streamed the current permitted logs with a `2026-12-01T06:55:28Z` cutoff; that reproduced the original coordination totals. No API calls, network access, servers, credential reads, or source-file writes were used.

Assessments were deduplicated by `id`, retaining the record with the latest `updatedAt`, matching `analyze_assess.py`. For the payload audit, I paired each request with its terminal event in file order by `correlationId`; every request had exactly one terminal event, all 369 completions matched, and no requests remained unmatched.

## Numbers reproduced

- Coordination: 384 requested, 369 completed, 15 failed (14 `api_error`, 1 `no_api_key`); 291 escalates and 78 accepts. Levels were 253 `best`, 26 `plausible`, 22 `risky`, and 68 `wrong`.
- Scores match to the report's rounding: probability mean 0.574/median 0.51, confidence mean 0.336/median 0.28, and inScope mean 0.537/median 0.58. December 1 has 20 completions: 17 escalates and 3 accepts.
- Every gate combination matches: confidence only 54; confidence+inScope 133; confidence+inScope+level 80; inScope only 14; inScope+level 8; confidence+level 2. Thus confidence fails in 269/291, inScope in 235/291, and level in 90/291.
- The raw choice-agreeing set is exactly 201/291 = 69.1%. Its medians and pass counts also reproduce: confidence 0.18 with 14 passing, inScope 0.58 with 54 passing, and probability 0.45 with 44 passing at 0.6.
- The counterfactual MAI rule accepts 16 of the 291 JEV escalates. Request-wide payload counts reproduce: 181/384 with absent or null snapshot evidence, 90 with zero evidence candidates, 97 with no evidence object, and 21 with zero requested candidates. Task-length p90 is 2,000; 82/384 requests (21.4%) are at the cap. The 120/291 escalates without a snapshot also reproduce.
- Assessments: 165 unique IDs; 71 accepts, 54 escalates, 5 unavailable, and 35 without a JEV step. Accept provenance is 44 overrides, 14 direct JEV accepts, 12 policy reuses, and 1 MAI fallback. Task-type and impact accept/escalate counts match.
- All 44 override states match: 19 accepted, 9 superseded, 6 cancelled, 5 verifying, 2 dispatched, and 3 awaiting-orchestrator. Six December 1 overrides and the single MAI result (high-impact `core`, probability 0.669, confidence 0.559, accepted) reproduce. Routing-log lines 235-239 record the five cited merges; the research task itself was still dispatched.

## Findings

### B1 — blocking: R1 falsely claims all overrides were choice-agreeing and ended merged/accepted

`docs/research/jev-escalations-2026-12-01.md:145` says "44 overrides + 1 MAI accept on such checks all ended merged/accepted." Joining the 44 overridden assessments to their JEV completions gives 33 on `best`/`plausible` levels and 11 on objecting levels. Their states are those listed above: only 19 were accepted; 25 were superseded, cancelled, verifying, dispatched, or awaiting-orchestrator. Zero rejected/failed does not prove that pending, cancelled, or superseded routing choices were correct. This contradicts §1 and invalidates the claimed proven safety evidence for R1.

### B2 — blocking: R1's expected effects contain arithmetic and gate-logic errors

At `docs/research/jev-escalations-2026-12-01.md:147-151`, option (a) is said to flip 16/291 checks while moving the overall escalate rate from 79% to roughly 60-70%. Sixteen flips instead leave 275/369 escalates, or **74.5%**. Option (b) says lowering only the confidence threshold flips part of the 133 confidence+inScope failures; by definition those still fail inScope, so confidence-only threshold motion cannot flip them. These errors materially overstate the proposed policy's effect.

### B3 — blocking: R2's "cannot pass by construction" premise is contradicted by accepted checks

`docs/research/jev-escalations-2026-12-01.md:156-160` treats absent/null snapshot or zero-candidate evidence as inherently unable to pass. In the same snapshot, 78 completed accepts include 31 with no evidence object and 28 with explicit null-snapshot evidence: 59 accepts without a snapshot. Skipping such calls may be a deliberate fail-closed policy, but it is not a proven consequence of the data, and the expected conversion to MAI fallback is unmeasured. The recommendation must be relabelled and its tradeoff stated.

### B4 — blocking: R3 generalizes one unrelated MAI outcome as proven

`docs/research/jev-escalations-2026-12-01.md:169-177` recommends extending MAI for routine review/tail/tests/ui and calls the resulting accepts "proven-correct." The sole MAI observation is one high-impact `core` task. There are no MAI observations for those four routine task types. Review also escalated only 8/34 times, lower than the overall assessment escalation rate, so it is not evidence of one of the highest-escalating groups. The existing fallback's behavior on JEV `unavailable` does not establish MAI quality on JEV `escalate`. This is a hypothesis requiring a stored-corpus replay or shadow comparison, not a proven recommendation.

### B5 — blocking: a complete task prompt is quoted

`docs/research/jev-escalations-2026-12-01.md:121-124` quotes the complete 20-character text of the tiny cross-project probe tasks while also giving its length. The brief explicitly requires field presence and lengths only and prohibits full prompts. The text is not reproduced here. I found no email address, API key, bearer token, private-key block, key fragment, or long hex digest in the report.

### S1 — should-fix: 201/291 is check-level, not deduplicated by assessment/run

`docs/research/jev-escalations-2026-12-01.md:86` uses all 291 completed escalate rows; no assessment-ID/run deduplication is performed. The 369 completions represent 282 correlation IDs. Taking the latest completion per correlation gives 208 escalates, of which 148 agree with the route (**71.2%**, not 69.1%). Confidence still fails most: 191 versus 160 inScope and 60 level failures. Thus the condition ranking is robust, but the headline must say "checks," not imply unique assignments, and should include the deduplicated sensitivity result. Completion events lack an explicit assessment ID/run, so correlation ID is a proxy rather than a perfect run-level key.

### S2 — should-fix: the provider totals omit one JEV accept

`docs/research/jev-escalations-2026-12-01.md:42-43` reports 128 JEV assessments with 69 accepts. The reproduced total is **129 JEV assessments: 70 accepts, 54 escalates, and 5 unavailable**, plus one MAI accept. This follows both from the raw outcome total (71+54+5=130) and from accept provenance (44+14+12=70 non-MAI accepts).

### S3 — should-fix: payload medians use the last request for a correlation, including later requests

`docs/research/jev-escalations-2026-12-01.md:111-116` comes from `join.py`, which indexes one request per `correlationId` and overwrites it on every repeat. A completion can therefore be paired with a later request rather than its own input. Deterministic streaming request→terminal pairing changes accept/escalate task-length medians to **1,418/1,325** (reported 1,374/1,174) and requested-candidate medians to **3/3** (reported 3/2). The overall request counts and evidence-presence groups are unaffected, but these accept-versus-escalate comparisons need correction.

## Implication for JEV-P1

The evidence supports prioritizing the confidence gate for investigation. It does not validate JEV-P1's exact object/unsure cutoffs (`confidence >= 0.4`, `inScope < 0.5`) or its low/moderate proceed rules. Those thresholds should remain explicit operator policy with the brief's tests, not be cited as experimentally established by this report. In particular, an override that was not rejected is not equivalent to a measured correct routing decision.

## Checks performed

- Confirmed the reviewed diff adds only the research report; `git diff --check 8bde75b..93569ed` passed.
- Re-read source citations from the `93569ed` blobs, including the accept rule, MAI rule, request truncation, payload construction, and hold path.
- Streamed both original JSONL snapshots and independently recomputed the counts above.
- Checked the cited routing-log merge rows and JEV-P1's threshold/impact requirements.
- Scanned the report for credential and account patterns and manually reviewed its quoted examples.
- Ran the required file-presence and JSON-parse verification after writing this review.

## Unverified

- The historical live registry snapshot's per-lane null benchmark counts (`6/8`, `8/8`, and related figures) were not reconstructable from the two JSONL snapshots.
- H1-H3 causal explanations and the safety of any replacement threshold were not experimentally tested; there is no A/B result or independent routing-quality label set.
- A literal assessment-ID/run deduplication of every coordination completion is impossible from the completion schema alone; S1 uses latest-per-correlation as a sensitivity check.
