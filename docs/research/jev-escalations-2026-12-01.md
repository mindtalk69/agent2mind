# Why JEV escalates with near-zero confidence (JEV-R1)

Research task JEV-R1, regenerated 2026-12-02. Question: is JEV's low confidence caused by
what Hermes sends it, by the JEV model, or by the accept thresholds?
Method: read-only streaming analysis by one committed script (no new JEV/MS API calls, no
keys read, no prompts quoted; field presence and lengths only):

All numbers: `node docs/research/jev-escalations-2026-12-01.mjs`, cutoff `2026-12-02T06:42:53.212Z`.

```bash
node docs/research/jev-escalations-2026-12-01.mjs \
  [--coordination <path>] [--assessments <path>] [--before <ISO ts>]
```

Defaults stream `~/.config/agent2mind/coordination.jsonl` and
`~/.config/agent2mind/assessments.jsonl` line by line (never loaded whole) and print one
JSON object. Every number below carries its key in that output, e.g. `[k:corpus.jevRequested]`.
`--before` defaults to the pinned cutoff and restricts rows to `at`/`updatedAt <= ts`,
so the default run reproduces the numbers below even after the logs grow; an explicit
`--before` re-cuts the logs to a different slice. Corpus of this revision: first JEV event
[k:corpus.firstAt] `2026-11-11T06:10:33.927Z`, last event [k:corpus.lastAt]
`2026-12-02T06:42:18.132Z`, script run [k:generatedAt].

Bases: `rawRows` = every `jev.check.completed` row, no dedupe; `latestPerCorrelation` =
latest completion per correlation id (log order; completion rows carry no assessment id or
run, so correlation is a proxy, not a perfect run-level key); `pairedRequestCompletion` =
each completion paired FIFO in log order with its own request on the same correlation;
`latestPerAssessmentId` = latest `assessments.jsonl` record per id on `updatedAt`.
Wherever the report gives a per-project claim, the script carries the same key with a
`project` / `byProject` breakdown.

Scope: §2-§3 coordination numbers are fleet-wide (all projects in the log). Assessment
numbers are given fleet-wide AND agent2mind-only; per-task-type conclusions for this repo
use the agent2mind subset.

## 1. Distribution of verdicts, scores, providers, types, impacts; overrides and outcomes

### Coordination log: `jev.check.*`, fleet-wide, 2026-11-11 .. 2026-12-02

- Requested [k:corpus.jevRequested] 514, completed [k:corpus.jevCompleted] 499, failed
  [k:corpus.jevFailed] 15 (14 `api_error`, 1 `no_api_key` [k:corpus.failedErrors]).
  Every request pairs with its terminal in log order: paired completions
  [k:pairing.pairedCompletions] 499, unpaired requests [k:pairing.unpairedRequests] 0,
  unpaired completions [k:pairing.unpairedCompletions] 0.
- By project, requested: agent2mind 235, bais-malware 94, sapa-bnn 75, orca 24,
  agent2mind-orca 1, unparseable/missing project 85 [k:corpus.reqByProject]; completed:
  agent2mind 234, bais-malware 82, sapa-bnn 74, orca 24, agent2mind-orca 1, missing 84
  [k:corpus.compByProject].
- Verdicts: **escalate [k:verdicts.escalate] 395 (79.2%), accept [k:verdicts.accept] 104
  (20.8%)**. By project [k:verdicts.byProject]: agent2mind 201/33, sapa-bnn 44/30,
  bais-malware 71/11, orca 23/1, agent2mind-orca 1/0, missing-project 55/29.
- Levels: best 366, plausible 26, risky 27, wrong 68+12=80 [k:levels.best/plausible/risky/wrong].
  So in 392/499 (78.6%) [k:levels.agree/agreeShare] JEV's top pick was best/plausible,
  yet most still escalated.
- Scores (n=499 [k:scores.n]): probability mean 0.572 / med 0.51 (p10 0.35, p90 0.85);
  **confidence mean 0.335 / med 0.27 (p10 0.0, p90 0.76)**;
  inScope mean 0.542 / med 0.59 (p10 0.15, p90 0.85) [k:scores.probability/confidence/inScope].
- Latest full day 2026-12-01: completed 92 (78 escalate, 14 accept), requested 93
  [k:byDate]. Latest (partial-day) slice 2026-12-02: completed 58 (43 escalate, 15
  accept), requested 58 [k:latestDateSlice.date/completed/escalate/accept/requested].
  All 15 of the 12-02 accepts had a present snapshot; 14 were single-candidate checks
  (13 `codebuddy`, 1 `opencode`) and one 3-candidate `codebuddy` check, conf 0.61-0.89,
  inScope 0.73-0.88 [k:latestDateSlice.accepts].

### Assessments log, fleet-wide AND agent2mind-only (267 unique ids, latest record per id)

- Corpus: [k:assessments.lines] 4336 lines, [k:assessments.ids] 267 ids:
  agent2mind 165, bais-malware 57, sapa-bnn 43, agent2mind-orca 2
  [k:assessments.idsByProject].
- `steps.jev` outcomes (basis: latest record per assessment id): accept 141, escalate
  79, unavailable 5, no-jev-step 42 [k:assessments.outcome/noJevStep]. By project
  [k:assessments.outcomeByProject]: agent2mind 110/34/0 (+21 no-jev-step), sapa-bnn
  0/28/1 (+14), bais-malware 31/16/4 (+6), agent2mind-orca 0/1/0 (+1)
  [k:assessments.noJevStepByProject].
- Accept provenance (same basis): **orchestrator-override 88**, direct JEV accept 40,
  JEV-reviewed policy reuse 12, mai-decision fallback 1 [k:assessments.provenance].
  Agent2mind-only: 76 / 33 / 0 / 1 [k:assessments.provenanceAgent2mind]. About 62%
  fleet-wide (88/141) and 69% agent2mind-only (76/110) of current accepts are overrides
  of escalates; only ~28-30% are direct JEV accepts.
- By routing step (same basis): `via` jev 124, orchestrator-override 88, policy 12,
  missing/`null` 1 (the MAI row) [k:assessments.via]. N1: the stored `provider` field
  is present as `jev` on 193 rows, as `mai-decision` on 1 row, and **missing on 31 rows**
  (their outcomes: escalate 29, unavailable 1, accept 1)
  [k:assessments.providerJevStored/providerMai/providerMissing/providerMissingOutcomes].
  This report imputes the 31 missing-provider rows as JEV (the round-1 method); the split
  above is stated so the imputation is checkable instead of silent.
- By task type, accept / escalate. Fleet [k:assessments.byType]: core 44/26, review
  72/25, ui 5/8, api 12/3, tail 1/6, tests 2/6, docs 4/3, research 1/0, perf 0/1,
  migration 0/1. Agent2mind-only [k:assessments.byTypeAgent2mind]: review 67/23, core
  23/10, api 8/1, ui 5/0, docs 4/0, tests 2/0, research 1/0 (no tail/perf/migration
  rows). The highest escalate rates are tail (6/7), tests (6/8) and ui (8/13)
  fleet-wide -- on the agent2mind subset ui is 5/0 and tests 2/0 with no tail rows,
  so that signal belongs to the other projects, not this repo.
- By impact. Fleet [k:assessments.byImpact]: high 45/8, routine 96/71. Agent2mind-only
  [k:assessments.byImpactAgent2mind]: high 45/8, routine 65/26 -- all high-impact rows
  are agent2mind. High-impact work almost always ends accepted, via override when JEV
  escalates.
- Overrides (88 total [k:assessments.overrides.total]: agent2mind 76, bais-malware 12
  [k:assessments.overrides.byProject]; every `jevOutcome` escalate). Joining each
  overridden assessment to its JEV completions on (correlationId, probability,
  confidence) matches 88/88 with 0 ambiguous [k:assessments.overrides.joinMatched/joinAmbiguous]:
  73 on choice-agreeing (best/plausible) levels, 15 on objecting (risky/wrong) levels
  [k:assessments.overrides.agree/object]; agent2mind-only 65/11
  [k:assessments.overrides.agreeAgent2mind/objectAgent2mind]. Final states
  [k:assessments.overrides.states]: **accepted 50, verifying 13, cancelled 11,
  superseded 9, awaiting-orchestrator 4, dispatched 1; zero rejected/failed**.
  Agent2mind-only: 49/13/8/2/3/1 [k:assessments.overrides.statesAgent2mind].
  Superseded = replaced by a newer attempt, cancelled = plan cancelled; neither is an
  override proven wrong. A non-rejected override is not a measured correct routing
  decision, so the overrides corroborate R1 but do not prove it is safe.
- Overrides by date [k:assessments.overrides.byDate]: the latest full day 2026-12-01
  has 24 rows (2026-12-02 has 26 on a partial day; 2026-11-30 has 9):

| task id | type / impact | p | conf | state |
|---|---|---|---|---|
| `review-rq1-followup-second-b` | review / high | 0.58 | 0.30 | verifying |
| `review-dsh1-second` | review / high | 0.84 | 0.74 | verifying |
| `dsh-provider-binding` | api / high | 0.40 | 0.00 | accepted |
| `prd-status-sync` | docs / routine | 0.46 | 0.18 | accepted |
| `dsh-base-url-default` | api / high | 0.33 | 0.00 | cancelled |
| `jev-empty-evidence` | core / high | 0.50 | 0.14 | accepted |
| `review-dsh-base-url-default-a2` | review / high | 0.44 | 0.09 | verifying |
| `review-dsh-base-url-default-b` | review / high | 0.32 | 0.00 | verifying |
| `jev-escalation-research` | research / routine | 0.55 | 0.30 | accepted |
| `jev-empty-evidence-fix2` | core / high | 0.69 | 0.43 | accepted |
| `dsh-base-url-default-fix` | api / high | 0.48 | 0.21 | cancelled |
| `review-dsh-base-url-default-r2-a` | review / high | 0.36 | 0.00 | verifying |
| `review-dsh-base-url-default-r2-b` | review / high | 0.51 | 0.30 | verifying |
| `review-st1-store-growth-a` | review / high | 0.79 | 0.66 | verifying |
| `jev-empty-evidence-fix3b` | core / routine | 0.70 | 0.46 | accepted |
| `dsh-base-url-default-fix2` | api / high | 0.48 | 0.25 | cancelled |
| `review-st1-store-growth-b2` | review / high | 0.38 | 0.05 | verifying |
| `review-jev-empty-evidence-b2` | review / high | 0.68 | 0.44 | verifying |
| `review-st1-store-growth-r2-a` | review / high | 0.79 | 0.69 | verifying |
| `capabilities-credit-isolation` | tests / routine | 0.93 | 0.89 | accepted |
| `queued-authorization-survives` | core / high | 0.37 | 0.00 | accepted |
| `review-queued-authorization-survives-a` | review / high | 0.89 | 0.82 | accepted |
| `review-queued-authorization-survives-b` | review / high | 0.53 | 0.21 | accepted |
| `queued-authorization-survives-fix` | core / routine | 0.75 | 0.57 | accepted |

  (S2: the two names an earlier draft listed first for 2026-12-01 -- RG1
  `review-gate-no-findings-prose` core/high conf 0.24 and the RQ1 requeue-loop rows --
  are 2026-11-30 override rows in [k:assessments.overrides.byDate], not 2026-12-01.
  Merge status was rechecked only for `tasks/ROUTING-LOG.md:235-237` (RG1, RQ1, RQ1
  follow-up, all merged); the end states above are the assessments-log states, not a
  merge audit.)
- MS Decision fallback (PRD T1): exactly 1 assessment row [k:assessments.maiRows]:
  `assessment-requeue-loop-followup`, core/high, provider `mai-decision`, p=0.669,
  conf=0.559, state accepted, at 2026-12-01. Under the JEV rule (conf >= 0.6) this would
  have escalated.

## 2. Which accept condition fails most

Verdict rule (`src/jev.mjs:131-134`): accept iff confidence >= 0.6 AND
inScope >= 0.7 AND level in (best, plausible). All 395 escalates had full data
[k:escFieldsComplete], so every failure is a genuine gate failure:

| failing gates | n [k:gates.*] | share of escalates |
|---|---|---|
| conf only | 69 | 17.5% |
| conf + inScope | 195 | 49.4% |
| conf + inScope + level | 97 | 24.6% |
| inScope only | 24 | 6.1% |
| inScope + level | 8 | 2.0% |
| conf + level | 2 | 0.5% |

- Confidence < 0.6 is involved in **363/395 (91.9%)** [k:gates.confFails/confFailShare];
  inScope < 0.7 in 324/395 (82.0%) [k:gates.inScopeFails/inScopeFailShare]; level in
  107/395 (27.1%) [k:gates.levelFails/levelFailShare]. No escalate fails on level alone.
- **288/395 escalates (72.9%) agree with the routing choice** (level best or plausible)
  and fail only on the numeric gates [k:agreeRaw.escalates/share] (basis: raw completed
  checks; no assessment-id or run dedup). Sensitivity check on latest completion per
  correlation id (385 correlations; completion rows carry no assessment id or run, so
  correlation is a proxy, not a perfect run-level key): 211/285 escalates agree
  **(74.0%)** [k:latestPerCorrelation.correlations/escalates/agree/agreeShare].
  Condition ranking is robust either way (latest-per-correlation: confidence fails in
  261, inScope in 228, level in 74 [k:latestPerCorrelation.confFails/inScopeFails/levelFails]).
  Among the raw 288: conf med 0.195 (only 24 pass 0.6), inScope med 0.58 (69 pass 0.7),
  probability med 0.46 (70 pass 0.6) [k:agreeRaw.confMed/confGe060/inScopeMed/inScopeGe070/probMed/probGe060].
  Confidence is the binding constraint; inScope second.
- Worked example (most-checked correlation [k:mostChecked.completions/projects/agents/firstAt/lastAt]:
  13 completions, bais-malware, agents opencode/qwen/codex, first
  `2026-11-23T08:07:50.352Z`, last `2026-11-23T10:42:53.229Z`).
  Levels are NOT all best -- risky, best x3, wrong x2, best, wrong, best, wrong x4 --
  task lengths vary (bulk ~1314-1357 with 213/243/344 short rows), and one row accepts
  [k:mostChecked.rows]:

| # | verdict | level | p | conf | inScope | taskLen |
|---|---|---|---|---|---|---|
| 1 | escalate | risky | 0.31 | 0.05 | 0.56 | 1321 |
| 2 | escalate | best | 0.52 | 0.25 | 0.66 | 1314 |
| 3 | escalate | best | 0.55 | 0.35 | 0.61 | 1314 |
| 4 | escalate | best | 0.62 | 0.46 | 0.66 | 1314 |
| 5 | escalate | wrong | 0.55 | 0.11 | 0.23 | 1356 |
| 6 | escalate | wrong | 0.50 | 0.03 | 0.20 | 1357 |
| 7 | escalate | best | 0.79 | 0.63 | 0.55 | 243 |
| 8 | escalate | wrong | 0.52 | 0.07 | 0.21 | 1357 |
| 9 | accept | best | 0.86 | 0.81 | 0.83 | 1455 |
| 10 | escalate | wrong | 0.59 | 0.16 | 0.11 | 213 |
| 11 | escalate | wrong | 0.60 | 0.19 | 0.24 | 1357 |
| 12 | escalate | wrong | 0.56 | 0.16 | 0.26 | 1357 |
| 13 | escalate | wrong | 0.73 | 0.61 | 0.10 | 344 |

  (S3: the earlier draft described a 4x grok re-check all at level best; the reproducible
  most-checked trace is mixed-level and mixed-length.) Row 9 shows the gates passing
  together; rows 7 (inScope 0.55 blocks despite conf 0.63) and 13 (inScope 0.10 blocks
  despite conf 0.61) show inScope binding on its own. The model repeatedly endorses the
  choice while refusing to sign it.
- Note the asymmetry the rule creates: `probability` is recorded
  (`src/jev.mjs:127`) but plays **no part** in the verdict. MAI's rule
  (`src/mai-decision.mjs:77`) is the mirror image: level + probability >= 0.6
  + inScope >= 0.7, **confidence ignored**. Only 17/395 JEV escalates would flip under
  the MAI rule (all 17 fail confidence only [k:maiRule.flips/flipsByGate]), leaving
  378/499 escalates (**75.8%** [k:maiRule.remainingEscalates/remainingShare]), of which
  inScope still blocks 324 [k:maiRule.remainingInScopeFails] -- including the 195
  conf+inScope double failures, which no confidence-bar motion can ever flip.

## 3. What the payload actually contains (escalated vs accepted)

Payload construction: `src/assessment.mjs` sends `interpretationText`, candidate
agent/model strings, and `jevEvidence` + lanes/agents/taskType. Request log stores
task/decision truncated (task 2000, decision 1000 chars) plus evidence
`{capabilitySnapshot, candidates: count, sha256}`.

- Task length (basis: each completion paired with its own request FIFO in log order;
  all 499 completions paired, 0 unmatched [k:pairing.pairedCompletions/unpairedCompletions]):
  accept med 1534 vs escalate med 1291 chars [k:pairing.taskLenMedAccept/taskLenMedEscalate];
  p90 = 2000 for the whole paired set, and 102 paired rows sit exactly at the cap, so
  **>=20.4% of checks are truncated** at the 2000-char cap [k:pairing.taskLenP90All/taskLenTrunc2000].
  Truncation cuts the Uncertainties/Evidence tail of `interpretationText`. (A naive
  one-request-per-correlation join overwrites repeats and reports 1534/1197;
  per-completion pairing is the correct basis [k:pairing.naiveTaskLenMedAccept/naiveTaskLenMedEscalate].)
- Decision text is short in both (med ~133-136 chars); not a differentiator
  [k:pairing.decisionMedAccept/decisionMedEscalate].
- Candidate counts (requested list, same per-completion pairing basis): accept med 3.0,
  escalate med 2.0 [k:pairing.candMedAccept/candMedEscalate]; 29/514 requests carry 0
  candidates [k:snapshot.reqZeroCandidates]. (The naive join reports 2.5/2.0
  [k:pairing.naiveCandMedAccept/naiveCandMedEscalate].)
- Registry evidence is frequently hollow: **189/514 requests (36.8%) have no usable
  snapshot** (105 with no evidence object, 84 with an explicit null snapshot
  [k:snapshot.reqNoEvidence/reqNullSnapshot]; 325 present [k:snapshot.reqSnapshotPresent]);
  90/514 report 0 evidence candidates [k:snapshot.reqZeroEvidenceCands].
  B1 correction: checks with a present snapshot do NOT accept more often. Paired
  escalates with no snapshot are 128/395 (72 no evidence object + 56 null snapshot
  [k:snapshot.pairedEscNoSnapshot/pairedEscNoSnapshotNoEv/pairedEscNoSnapshotNull]),
  and paired accepts with no snapshot are 59/104 (31 + 28
  [k:snapshot.pairedAccNoSnapshot/pairedAccNoSnapshotNoEv/pairedAccNoSnapshotNull]).
  The accept rate is 45/312 (14.4%) when a snapshot is present and 59/187 (31.6%) when
  it is not [k:snapshot.pairedWithSnapshot/pairedWithSnapshotAccepts/acceptRateWithSnapshot/acceptRateNoSnapshot].
  An earlier draft had the direction backwards (and the wrong 100/291 escalate count);
  the 12-02 slice (15/15 accepts with snapshot) is too small to reverse the full-corpus
  picture.
- The no-evidence rows are not all tiny `wrong`-level probes (S4). By completion date
  [k:noEvidenceByDate]: 2026-11-30 has 9 pairs (7 `wrong`, 1 `best`, 1 `risky`),
  task lengths 17-216, confidences 0,0,0,0.04,0.19,0.34,0.39,0.54,0.63; 2026-12-01 has
  12 pairs (all 12 `wrong`), task lengths 20-265, confidences 0,0,0,0,0.04,0.09,0.09,
  0.12,0.15,0.15,0.22,0.28. Early no-evidence rows (2026-11-11..11-17) are mostly
  high-confidence `best` checks from older callers, not probes.
- Fields structurally prone to `'unavailable'` (code mechanism, not a script count):
  `taskType`, `capabilities`, lane `capabilities`, `provider`, `ready`, `health`,
  `capacity.{status,activeRuns,tokenHeadroom}` -- the prompt tells the model `null`
  means unknown, not false, so the model obeys by lowering confidence instead of
  blocking (conf med 0.195 on choice-agreeing escalates [k:agreeRaw.confMed]).
- `tokenHeadroom` resolves to `unknown` unless provider credit/billing signals exist,
  feeding another `unavailable`.

## 4. Recommendations (each labelled)

**[supported] R1. Stop gating choice-agreeing checks on confidence alone.**
288/395 raw completed escalates (72.9%; 211/285, 74.0% latest per correlation)
[k:agreeRaw.escalates/share/latestPerCorrelation.agree/agreeShare] endorse the routing
choice and fail only the numeric gates. Override evidence is weaker than previously
stated: joining the 88 overridden assessments to their JEV completions gives 73 on
best/plausible levels but 15 on objecting (risky/wrong) levels, and only 50/88 ended
accepted -- the rest are verifying (13), cancelled (11), superseded (9),
awaiting-orchestrator (4) or dispatched (1), with zero rejected/failed
[k:assessments.overrides.agree/object/states]. A non-rejected override is not a measured
correct routing decision, so the overrides corroborate but do not prove safety.
Options: (a) accept when level in (best, plausible) AND inScope >= 0.7 AND probability
>= 0.6 (the MAI rule) -- flips 17 immediately, all confidence-only, leaving 378/499
escalates (**75.8%**) [k:maiRule.flips/flipsByGate/remainingShare]; (b) lower the
confidence bar to ~0.3 for routine impact -- flips at most part of the conf-only 69, of
which 36 already sit at/above 0.3 [k:assessments.confOnly], and none of the 195
conf+inScope double failures, which still fail inScope no matter where the confidence
bar sits; (c) require only 2-of-3 gates for routine tasks. Expected effect:
concentrated on checks the model already agrees with, but modest -- inScope still blocks
324/378 (85.7%) of what remains after (a) [k:maiRule.remainingInScopeFails], so this
alone does not fix the hold rate. Evidence: §2 gate table, most-checked trace, corrected
override join. N2: the routine-impact slice of the 69 conf-only escalates is
unmeasured -- completion rows carry no impact field -- so (b)'s "for routine impact"
cannot be sized from this corpus.

**[supported] R2. Treat empty evidence as `unavailable`, not as low-confidence
`escalate`.** 189/514 requests (36.8%) carry no usable snapshot and 90/514 report zero
evidence candidates [k:snapshot.reqNoEvidence/reqNullSnapshot/reqZeroEvidenceCands],
yet they consume a full JEV round-trip and return near-zero-confidence escalates (12-01
no-evidence confs run 0-0.28 [k:noEvidenceByDate]). Empty evidence does not make passing
impossible by construction: 59/104 completed accepts had no snapshot -- 31 with no
evidence object, all completed 2026-11-11..11-17 on older callers, plus 28 with an
explicit null snapshot on 11-27..11-29
[k:snapshot.pairedAccNoSnapshotNoEv/accNoSnapshotNoEvByDate/pairedAccNoSnapshotNull/accNoSnapshotNullByDate]
-- so skipping such calls is a deliberate fail-closed policy choice, not a proven
consequence of the data. In `src/assessment.mjs`, when `jevEvidence` reports no snapshot
or zero candidates, skip the JEV call and record `unavailable` (which already routes to
the MS fallback / policy path). Tradeoff: each skip saves a round-trip and avoids a
misleading conf-0.0 escalate, but gives up the direct-accept path that historically
accepted 59 checks without a snapshot. Expected conversion to MAI fallback is unmeasured
-- a large share of current escalates would become `unavailable` verdicts (128/395
paired escalates lack a snapshot [k:snapshot.pairedEscNoSnapshot]), but how many MAI
then accepts is unknown. Evidence: §3 snapshot/candidate counts; the single MAI accept
came through exactly this fallback path.

**[unproven] R3. Keep `mai-decision` as the fallback; extending it to routine
review/tail/tests/ui lanes is unproven.** The only live MAI verdict (p=0.669,
conf=0.559) accepted a high-impact **core** check JEV would have escalated, and it
merged cleanly [k:assessments.maiRows]. There are zero MAI observations on the four
routine lanes this would extend to, and review -- 72 accepts / 25 escalates fleet-wide
(25.8% escalate vs 35.9% overall) [k:assessments.byType], 67/23 agent2mind-only (25.6%
vs 23.6% overall, i.e. slightly *above* this repo's average) [k:assessments.byTypeAgent2mind]
-- is not evidence of one of the highest-escalating groups on either basis. (S1: an
earlier draft wrote "8 accepts"; the script basis §1 uses gives 72.) The existing
fallback's behavior on JEV `unavailable` says nothing about MAI quality on JEV
`escalate`. What would prove it: MAI decisions on review/tail/tests/ui samples -- a
stored-corpus replay of past JEV escalates from those lanes through `mai-decision`, or a
shadow comparison running MAI alongside JEV with reviewer-accept as the gold standard.
This stays within current policy (fallback already exists); making it primary for any
lane is a separate decision, not recommended on n=1.

For this repo (agent2mind subset) specifically: core escalates at the highest rate
(10/33, 30.3%), review sits near the average (23/90, 25.6%), and the routine lanes
ui/tests/api/docs/research show 1 escalate in 21 JEV-step assessments
[k:assessments.byTypeAgent2mind]. R1/R2 act on fleet-wide gate behavior that reproduces
on agent2mind rows too; R3's lane extension has no supporting evidence in either basis.

**[hypothesis] H1. JEV is underconfident because 'unknown' dominates the evidence.**
The prompt explicitly equates null with unknown, and benchmark facts are null for most
candidates (§3), so the model hedges (conf med 0.195 even when it picks best
[k:agreeRaw.confMed]). Test: backfill one snapshot refresh that populates the pinned
lane models' indices/prices, then compare conf distributions on identical tasks. If conf
rises with no verdict-quality change, the cause is input sparsity, not the model.

**[hypothesis] H2. The `safe`/noul bar (0.7) is miscalibrated for routine tasks.**
inScope med is 0.58 on choice-agreeing escalates [k:agreeRaw.inScopeMed] and it alone
blocks the most-checked rows at p=0.79/conf=0.63 (inScope 0.55) and p=0.73/conf=0.61
(inScope 0.10) [k:mostChecked.rows]. Test: A/B 0.7 vs 0.6 on routine tasks with
reviewer-accept as the gold standard. 69/288 choice-agreeing escalates already pass
inScope >= 0.7 [k:agreeRaw.inScopeGe070], so threshold motion alone cannot explain the
bulk -- expect modest effect.

**[hypothesis] H3. Truncation at 2000 chars hurts the checks that need context most.**
>=20.4% of paired payloads sit exactly at the cap [k:pairing.taskLenTrunc2000], cutting
evidence/uncertainty lines that `interpretationText` appends last. Test: log
pre-truncation lengths per section for a week (lengths only, no content change) and
correlate with conf; if truncated checks skew lower, raise the cap or compress the head
instead of the tail.
