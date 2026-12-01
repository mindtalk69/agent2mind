# Why JEV escalates with near-zero confidence (JEV-R1)

Research task JEV-R1, 2026-12-01. Question: is JEV's low confidence caused by
what Hermes sends it, by the JEV model, or by the accept thresholds?
Method: read-only streaming analysis of temp copies of
`~/.config/agent2mind/coordination.jsonl` (66 MB) and
`~/.config/agent2mind/assessments.jsonl` (322 MB); no new JEV/MS API calls, no
keys read, no prompts quoted (field presence and lengths only).

Commands used (all against `/tmp/jev-r1/` copies; store streamed, never loaded whole):

```bash
cp ~/.config/agent2mind/coordination.jsonl /tmp/jev-r1/coordination.jsonl
cp ~/.config/agent2mind/assessments.jsonl /tmp/jev-r1/assessments.jsonl
python3 /tmp/jev-r1/analyze_coord.py   # verdict/level/score distributions, condition failures, request payload stats
python3 /tmp/jev-r1/analyze_assess.py  # assessments deduped by id on latest updatedAt: provider x outcome, type, impact, overrides, MAI
python3 /tmp/jev-r1/join.py            # join completed -> requested on correlationId; Dec-01 slice
node --input-type=module -e "...jevEvidence(snap,'agent2mind',[...])..."  # enumerate null fields in live snapshot 9fc592dd479e
```

## 1. Distribution of verdicts, scores, providers, types, impacts; overrides and outcomes

### Coordination log: `jev.check.*` (all projects, 2026-11-11 .. 2026-12-01)

- Requested 384, completed 369, failed 15 (14 `api_error`, 1 `no_api_key`).
- Verdicts: **escalate 291 (78.9%)**, accept 78 (21.1%).
- Levels: best 253, plausible 26, risky 22, wrong 68. So in 279/369 (75.6%)
  JEV's top pick was best/plausible, yet most still escalated.
- Scores (n=369): probability mean 0.574 / med 0.51 (p10 0.35, p90 0.86);
  **confidence mean 0.336 / med 0.28 (p10 0.0, p90 0.76)**;
  inScope mean 0.537 / med 0.58 (p10 0.14, p90 0.86).
- Dec-01 slice: 20 completed (17 escalate, 3 accept). All 3 accepts are
  `codebuddy` single-candidate checks with a present snapshot and
  conf/inScope 0.72-0.76 / 0.81-0.91.

### Assessments log (this repo; 165 unique assessments, latest record per id)

- `steps.jev` outcomes: accept 71, escalate 54, unavailable 5, no-jev-step 35.
- Accept provenance: **orchestrator-override 44**, direct JEV accept 14,
  JEV-reviewed policy reuse 12, mai-decision fallback 1. Only ~20% of current
  accepts are direct JEV accepts; ~62% are overrides of escalates.
- By provider: jev 128 (54 escalate, 5 unavailable, 69 accept incl.
  overrides/policy), **mai-decision 1 (accept)**.
- By task type (accept / escalate): core 31/19, review 26/8, ui 5/8,
  api 5/2, tail 1/6, tests 1/6, docs 1/3, research 1/0, perf 0/1,
  migration 0/1. Tail/tests/ui escalate at the highest rates (small n).
- By impact: high 12/1, routine 59/53 (+5 unavailable). High-impact work
  almost always ends accepted, via override when JEV escalates.
- Overrides (44, all `overriddenBy` claude/orchestrator, every `jevOutcome`
  escalate): final states **accepted 19, superseded 9, cancelled 6,
  verifying 5, dispatched 2, awaiting-orchestrator 3; zero rejected/failed**.
  Superseded = replaced by a newer attempt, cancelled = plan cancelled;
  neither is an override proven wrong.
- Dec-01 overrides (6): RG1 core/high conf 0.24, RQ1 core/high,
  DSH1 api/high conf 0.0, DSH1-review review/high p 0.84 conf 0.74,
  PRD-SYNC docs/routine conf 0.18, JEV-R1 research/routine conf 0.30.
  End states: verifying, dispatched, accepted, verifying, accepted,
  dispatched. `tasks/ROUTING-LOG.md` lines 235-239 confirm RG1, RQ1,
  RQ1-follow-up, PRD-SYNC and DSH1 all **merged** ( plus independent
  review accepts); the 6th is this research task, dispatched. No Dec-01
  override was later rejected. The task statement ("every override on
  2026-12-01 turned out correct") holds in both records.
- MS Decision fallback (PRD T1): exactly 1 assessment
  (`2026-12-01T03:23`, RQ1 follow-up, core/high): provider `mai-decision`,
  model `microsoft-decision-1.1`, p=0.669, conf=0.559, outcome accept, state
  accepted; `tasks/ROUTING-LOG.md:237` confirms merged. Under the JEV rule
  (conf >= 0.6) this would have escalated.

## 2. Which accept condition fails most

Verdict rule (`src/jev.mjs:131-134`): accept iff confidence >= 0.6 AND
inScope >= 0.7 AND level in (best, plausible). All 291 escalates had full
data (no missing fields), so every failure is a genuine gate failure:

| failing gates | n | share of escalates |
|---|---|---|
| conf only | 54 | 18.6% |
| conf + inScope | 133 | 45.7% |
| conf + inScope + level | 80 | 27.5% |
| inScope only | 14 | 4.8% |
| inScope + level | 8 | 2.7% |
| conf + level | 2 | 0.7% |

- Confidence < 0.6 is involved in **269/291 (92.4%)**; inScope < 0.7 in
  235/291 (80.8%); level in 90/291 (30.9%). No escalate fails on level alone.
- **201/291 escalates (69.1%) agree with the routing choice** (level best or
  plausible) and fail only on the numeric gates. Among those 201: conf med
  0.18 (only 14 pass 0.6), inScope med 0.58 (54 pass 0.7), probability med
  0.45 (44 pass 0.6). Confidence is the binding constraint; inScope second.
- Worked example (Dec-01, grok review of DSH1, same task checked 4x):
  p 0.69->0.86, conf 0.46->0.75, inScope 0.29->0.57, level best every time,
  verdict escalate every time. Even p=0.86/conf=0.75 does not accept when
  inScope=0.57. The model repeatedly endorses the choice while refusing to
  sign it.
- Note the asymmetry the rule creates: `probability` is recorded
  (`src/jev.mjs:127`) but plays **no part** in the verdict. MAI's rule
  (`src/mai-decision.mjs:77`) is the mirror image: level + probability >= 0.6
  + inScope >= 0.7, **confidence ignored**. Only 16/291 JEV escalates would
  flip under the MAI rule (inScope still blocks the rest), including the one
  real MAI accept above.

## 3. What the payload actually contains (escalated vs accepted)

Payload construction: `src/assessment.mjs:883-891` sends
`interpretationText` (`src/assessment.mjs:584-597`), candidate
`agent/model` strings, and `jevEvidence` + lanes/agents/taskType
(`src/capability-registry.mjs:580-613`, `src/jev.mjs:162-198`). Request log
stores task/decision truncated (`src/jev.mjs:49-54`: task 2000, decision
1000 chars) plus evidence `{capabilitySnapshot, candidates: count, sha256}`.

- Task length: accept med 1374 vs escalate med 1174 chars; p90 = 2000 for the
  whole set, so **>=10% of checks are truncated** at the 2000-char cap.
  Truncation cuts the Uncertainties/Evidence tail of `interpretationText`.
- Decision text is short in both (med ~133-139 chars); not a differentiator.
- Candidate counts (requested list): accept med 3.0, escalate med 2.0; 21/384
  requests carry 0 candidates.
- Registry evidence is frequently hollow: **181/384 (47%) requests have
  `capabilitySnapshot: null`** (=> `jevEvidence` returns `{capabilitySnapshot:
  null, note: 'no capability snapshot; facts unknown', candidates: []}`,
  `src/capability-registry.mjs:581`); 90/384 report 0 evidence candidates;
  97 requests store no evidence at all (mostly <= 2026-11-18 callers, but 9 on
  11-30 and 5 on 12-01: tiny cross-project probes, e.g. 20-char tasks
  `beranda-rehabilitasi` with no agent/candidates/snapshot, all escalated
  level=wrong). Checks with a present snapshot accept far more often (Dec-01:
  3/3 accepts had `evcands >= 1` and a snapshot id; 120/291 escalates had none).
- Fields structurally prone to `'unavailable'` (`src/jev.mjs:175-196`):
  `taskType`, `capabilities`, lane `capabilities`, `provider`, `ready`,
  `health`, `capacity.{status,activeRuns,tokenHeadroom}`, `dispatchOutcomes`
  (needs routing-log history). Live check against current snapshot
  `9fc592dd479e` (87 workers, 23 models) for 8 agent2mind lanes: AA
  `codingIndex` null for 6/8, `agenticIndex` null for 8/8, context/pricing
  null for 2-3/8; one lane carries `providerFactsUnknown`. So even with a
  snapshot present, the benchmark half of the candidate facts is mostly null,
  and the prompt tells the model `null means unknown, not false`
  (`src/jev.mjs:86`, `src/capability-registry.mjs:612`) -- the model obeys by
  lowering confidence instead of blocking (conf med 0.18 on choice-agreeing
  escalates).
- `tokenHeadroom` (`src/capacity.mjs:264-297`) resolves to `unknown` unless
  provider credit/billing signals exist, feeding another `unavailable`.

## 4. Recommendations (each labelled)

**[proven] R1. Stop gating choice-agreeing checks on confidence alone.**
201/291 escalates (69%) endorse the routing choice and fail only the numeric
gates; 44 overrides + 1 MAI accept on such checks all ended merged/accepted,
zero rejected (§1). Options: (a) accept when level in (best, plausible) AND
inScope >= 0.7 AND probability >= 0.6 (the MAI rule) -- flips 16/291
immediately; (b) lower the confidence bar to ~0.3 for routine impact --
flips roughly half of the conf-only 54 plus part of the conf+inScope 133;
(c) require only 2-of-3 gates for routine tasks. Expected effect: escalate
rate 79% -> ~60-70% with (a), lower with (b)/(c), concentrated on checks the
model already agrees with. Evidence: §2 table, grok 4x-check trace, override
outcomes. Residual risk: inScope still blocks ~85% of the rest, so this alone
does not fix the hold rate.

**[proven] R2. Treat empty evidence as `unavailable`, not as low-confidence
`escalate`.** 47% of requests carry a null snapshot and 23% zero candidates;
those checks cannot pass by construction (nothing for the model to be
confident about) yet they consume a full JEV round-trip and return
near-zero-confidence escalates (e.g. conf 0.0-0.12 on the Dec-01 probe
checks). In `src/assessment.mjs:893-903`, when `jevEvidence` reports no
snapshot or zero candidates, skip the JEV call and record `unavailable`
(which already routes to the MS fallback / policy path, `src/assessor.mjs`).
Expected effect: ~1/4-1/2 of current escalates become honest
unavailable verdicts, eligible for MAI fallback instead of misleading
conf-0.0 escalates. Evidence: §3 snapshot/candidate counts; the single MAI
accept came through exactly this fallback path.

**[proven] R3. Keep `mai-decision` as the fallback and extend it to routine
review/tail/tests/ui lanes.** The only live MAI verdict (p=0.669, conf=0.559)
accepted a check JEV would have escalated, and it merged cleanly
(`tasks/ROUTING-LOG.md:237`). Those four lanes escalate at the highest rates
(tail 6/7, tests 6/7, ui 8/13, review 8/34) on low-stakes tasks. Expected
effect: converts proven-correct accepts without touching JEV thresholds.
Evidence: §1 MAI row + routing-log merge lines. This stays within current
policy (fallback already exists in `src/assessor.mjs`); making it primary for
any lane is a separate decision, not recommended on n=1.

**[hypothesis] H1. JEV is underconfident because 'unknown' dominates the
evidence.** The prompt explicitly equates null with unknown, and benchmark
facts are null for most candidates (§3), so the model hedges (conf med 0.18
even when it picks best). Test: backfill one snapshot refresh that populates
AA indices/prices for the pinned lane models, then compare conf distributions
on identical tasks. If conf rises with no verdict-quality change, the cause is
input sparsity, not the model.

**[hypothesis] H2. The `safe`/noul bar (0.7) is miscalibrated for routine
tasks.** inScope med is 0.58 on choice-agreeing escalates and it alone blocks
the p=0.86/conf=0.75 grok check (§2). The safe question
(`src/jev.mjs:92`) asks about "current capability and routing policy" with no
impact gradation, so routine and high-impact checks face the same bar.
Test: A/B 0.7 vs 0.6 on routine tasks with reviewer-accept as the gold
standard. 54/201 choice-agreeing escalates already pass inScope >= 0.7, so
threshold motion alone cannot explain the bulk -- expect modest effect.

**[hypothesis] H3. Truncation at 2000 chars hurts the checks that need
context most.** >=10% of payloads hit the cap, cutting evidence/uncertainty
lines that `interpretationText` appends last (`src/assessment.mjs:594-595`).
Test: log pre-truncation lengths per section for a week (lengths only, no
content change) and correlate with conf; if truncated checks skew lower,
raise the cap or compress the head (objective/deliverable) instead of the
tail.
