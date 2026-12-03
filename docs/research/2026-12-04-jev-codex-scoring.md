# JV1 — why JEV never accepts codex: measurement and recommendation

Date: 2026-12-04. Window studied: 2026-12-03 → 2026-12-04 UTC.
Sources: `jev.check.completed` events in `~/.config/agent2mind/coordination.jsonl`,
distinct jobs in `~/.config/agent2mind/assessments.jsonl`,
probe runs of `scripts/jev-input-probe.mjs` (9 live systemone calls, budget was 12).
No production code was changed. No secret appears in this report or in probe output.

## TL;DR

JEV is not measuring capability. It ranks codex **best** in 29 of 42 Dec 3–4 checks
and still escalates every one, because its confidence is ~0.05 and the accept rule
(`src/jev.mjs` ~131-134) demands confidence ≥ 0.6 **and** inScope ≥ 0.7 **and**
level best/plausible. Truncation is not the cause (payloads are ~1–2.5k tokens
against a documented 32k budget), task type is not the cause (every non-codebuddy
review check escalates too), and reordering/trimming the input does not fix it
(tested live: trimmed scores *worse*). The confidence gap tracks uncertainty
markers in the input (unavailable external evidence, lane caveats), and verdicts
are unstable across snapshots: a codebuddy review check that accepted on Dec 3
(0.82/0.76/0.83) escalates today (0.53/0/0.70).

## H1 — truncation: REFUTED

Premise: systemone reads only ~the first 512 tokens, so the proposed agent's facts
— allegedly at the end of a large state — are never read.

What the code actually sends (`src/jev.mjs` `checkDecision` ~74-95):

- `state.task` sliced to 20,000 chars, `state.decision` to 10,000, `candidates`
  to 20 entries, `state.evidence` through `decisionEvidence()` capped at
  **12,000 chars** of JSON (`budgetEvidence`, `src/jev.mjs` ~202-240; throws past it).

Measured wire sizes (probe `--sizes`, rebuilt through the real `assess()` with a
stub transport, production caps/snapshots):

| job (agent) | task | decision | evidence as sent | wire total |
|---|---|---|---|---|
| store-lock-stale-race-fix (codex) | 1849 ch / ~462 tok | 164 ch | 3214 ch / ~804 tok | 5248 ch / ~1312 tok |
| review-gate-pre-dispatch-hold (codex) | 1909 ch / ~477 tok | 164 ch | 3214 ch | 5308 ch / ~1327 tok |
| review-gate-pre-dispatch-hold-fix (codex) | 1744 ch / ~436 tok | 164 ch | 3214 ch | 5084 ch / ~1271 tok |
| review-ff09322d8b8135b9 (codebuddy) | 1483 ch / ~371 tok | 160 ch | 2797 ch / ~699 tok | 4456 ch / ~1114 tok |
| review-a9f57aff65e67b8c (codebuddy) | 1557 ch / ~389 tok | 160 ch | 2797 ch | 4531 ch / ~1133 tok |
| review-assessment-store-lock-wait-a, 3 candidates (codebuddy) | 1071 ch / ~268 tok | 168 ch | 8709 ch / ~2177 tok | 10023 ch / ~2506 tok |

Tokens ≈ chars/4 throughout. Task-section split for a codex job: Objective ~21,
Deliverable ~10, Acceptance ~54, Capabilities ~12, Constraints ~82,
Dependencies ~5, **Proposed ~19**, Evidence ~236, Uncertainties ~26 tokens.

Documented systemone limits (fetched 2026-12-04):

- 64k tokens per request, **32k for state plus the longest question**
  ([omnimux TypeSafe docs](https://docs.omnimux.ai/en/api-reference/text-series/typesafe/systemone),
  [jevaiguide](https://jevaiguide.com/jev-api/),
  [support-intake recipe](https://www.alphonseautomation.com/recipes/jev-support-intake-routing?from=%2F%23library));
  long-context header raises both to 256k/128k
  ([alphasignal](https://alphasignal.ai/news/typesafe-ai-s-jev-1-14-brings-vision-and-256k-context-to-typed-decisions)).
- No 512-token limit was found in any of these sources; the "Laya ~512 tokens"
  premise could not be confirmed and looks like a misreading.

Largest measured state (~2.5k tokens) uses **under 8% of the 32k budget**.
Two sub-claims are also refuted structurally: the proposed agent's facts are
*present* on the wire (a per-lane row of ~1.9k chars, the `Proposed:` task line,
the `candidates` entry), and the full capability matrix is *never* sent —
`decisionEvidence()` (`src/jev.mjs` ~162-198) uses `agents` only for per-lane
lookup and serializes shortlist-lane rows, so the H4 `shortlist` variant is a
wire no-op (confirmed: identical 3214-char evidence both ways).

Caveat: Dec 3–4 snapshots are not retained, so the rebuild uses live snapshots
(a Dec 3 quirk such as a larger routing-log history cannot be reproduced exactly).

## H2 — task-type confound: REFUTED

Split of the 144 matched Dec 3–4 `jev.check.completed` events
(agent | taskType | impactLevel → n / accepts):

| agent | core\|high | core\|routine\* | review\|routine | review\|moderate/high | research\|routine |
|---|---|---|---|---|---|
| codex | 32 / 0 | 10 / 0 | — | — | — |
| codebuddy | — | — | 23 / **21** | — | — |
| muse | 1 / 0 | 1 / 0 | 15 / 1 | 0 / 0 | 3 / 0 |
| opencode | — | — | 25 / 0 | — | — |
| dsh | — | — | 7 / 0 | — | — |
| agy | — | — | 5 / 0 | — | — |
| grok | — | 2 / 0 | 1 / 0 | — | — |
| kimi | — | — | — | 3 / 0 | — |
| goose | 2 / 0 | 5 / 0 | — | — | — |
| omp | 2 / 0 | 1 / 0 | — | — | — |
| qwen | 2 / 0 | 1 / 0 | — | — | — |
| copilot | — | 3 / 0 | — | — | — |

\* `impactLevel` falls back to the stored `impact` label for older rows.

Assignment is confounded (codex gets core, codebuddy gets review), but type does
not explain the gap: within **review|routine**, codebuddy accepts 21/23 while
all other agents combined accept **1/53** (muse 1/15, opencode 0/25, dsh 0/7,
agy 0/5, grok 0/1). Within **core**, *no* agent is accepted (codex 0/42,
goose 0/7, omp 0/3, qwen 0/3, copilot 0/3, muse 0/2, grok 0/2). The pattern is an
agent×task interaction — only codebuddy+review accepts — not task type alone.

## H3 — classification artifact: CONFIRMED, small

Rule (`src/assessment.mjs` ~1416-1422): an escalate becomes `objects` (held for
the operator) when JEV does **not** rank the pick best/plausible **and**
(`confidence >= 0.4` **or** `inScope < 0.5`). So an `inScope` of 0.45 with
confidence 0.05 is `objects`, blocking the unsure-policy path that would
otherwise let a moderate task proceed.

Event level (42 codex escalates): 29 rank codex `best` (rejected purely by the
conf/inScope thresholds), 13 `risky`. Of the 13, 4 come *only* from
`inScope < 0.5` (confidence < 0.4), of which **3** sit in the narrow
`inScope ∈ [0.4, 0.5)` with `confidence < 0.2` band named in the hypothesis.

Distinct-job level (34 codex jobs with a JEV step Dec 3–4): `unsure` 30,
`objects` **3** (`credit-classifier-precise-fix` 0.07/0.45,
`override-survives-key-change-fix` 0.24/0.49,
`review-gate-pre-dispatch-hold` 0.08/0.47, as conf/inScope). Narrow band: 2 jobs.

So the artifact is real but explains ~7–10% of codex escalates. The dominant
mechanism is the accept thresholds, not the objects rule.

## H4 — ordering / evidence quality: REFUTED as a lever

Same codex decision (`review-gate-pre-dispatch-hold-fix`), three live input
shapes, production caps/snapshots (calls 6–8 of 9; key file only checked for
readability, never printed):

| variant | verdict | level | prob | conf | inScope |
|---|---|---|---|---|---|
| (a) as-is | escalate | best | 0.45 | 0.03 | 0.57 |
| (b) decision + proposed facts first, task → 1500 ch | escalate | **risky** | 0.37 | 0.01 | 0.50 |
| (c) agents reduced to shortlist | escalate | best | 0.44 | 0.00 | 0.55 |

Trimming the task text flipped `best` → `risky` and lowered every score;
(c) is wire-identical to (a) (see H1), so its jitter (conf 0.03 → 0.00) is pure
JEV noise. Input shape does not rescue the verdict — fuller context scores
slightly *better*. Do not reorder/trim; it costs signal.

Two stability observations from the remaining calls:

- Repeat of (a) minutes later: best / 0.50 / 0.08 / 0.58 vs 0.45 / 0.03 / 0.57.
  Verdict and level stable, scores jitter in a narrow band.
- codebuddy review baseline (`review-a9f57aff65e67b8c`, accepted Dec 3 at
  0.82/0.76/0.83): **escalates today**, best / 0.53 / 0.00 / 0.70. Same agent
  and task type, different snapshots/history → opposite verdict, with confidence
  collapsing 0.76 → 0. A discarded probe run with `caps=null` even ranked this
  decision `wrong`, showing how much the verdict depends on input completeness
  rather than on the worker. (5 of the 9 calls ran before the probe's caps
  fallback was fixed; only the 4 production-faithful calls above are citable
  for H4 — the total stays within the 12-call budget.)

## What actually distinguishes the inputs

codex task text carries ~236 tokens of `Evidence:` plus ~26 of `Uncertainties:`
vs codebuddy's ~67 + ~7: the codex lane's external evidence is largely
`unavailable` (modelgrep/AA have no exact entry for the pinned model), and the
decision string says so explicitly ("External evidence was unavailable for this
candidate"). JEV's `safe` (inScope) question answers ~0.5 for these rows, and
confidence sits at ~0.05. That matches the task statement's medians
(0.43 / 0.05 / 0.54) and the codebuddy contrast (0.78 / 0.71 / 0.83): JEV is
scoring *input certainty*, and codex core inputs are full of unknowns — while
delivery history (SL1, RG4, OV2, SL2, RG6…) says capability is fine, and the
codebuddy accepts went to a lane whose model returned HTTP 400.

## Recommendations (ranked by expected effect)

1. **Cover the missing external evidence for pinned lane models (medium effect,
   low risk).** Where `gatherEvidence` (`src/assessment.mjs` ~1352-1370, via
   `src/model-evidence.mjs`) returns `unavailable` for the proposed lane, the
   decision text advertises the gap and confidence craters. Pre-warm/refresh the
   evidence cache for each fleet lane's pinned model and record the
   `fetchedAt`; when a model genuinely has no catalog entry, say which fact is
   missing instead of the blanket "unavailable" line. Probe support: codex
   Evidence/uncertainty sections (~260 tokens) vs codebuddy's (~74).
2. **Log wire payload size + hash on every check, and replay nightly (enabler,
   no behavior change).** `src/jev.mjs` `checkDecision` already hashes evidence
   for the request event (~53); add the same for the completed event plus the
   four section sizes the probe prints, and run a nightly
   `replay()` (`src/assessor.mjs` ~96) over fixed payloads. This turns the next
   "why did confidence collapse" into a lookup and quantifies JEV drift before
   any threshold is touched. Probe support: repeat-as-is jitter; codebuddy
   accept→escalate flip across snapshots.
3. **Narrow the `objects` rule (small effect, low risk).** In `src/assessment.mjs`
   ~1420, require *both* signals (`confidence >= 0.4 && inScope < 0.5`) instead
   of *either*, so a lone soft `safe` answer with near-zero confidence stays
   `unsure` and moderate tasks keep the unsure-policy path. Expected: ~3–4 of
   42 codex-style escalates reclassified per H3 counts. Needs a JEV re-run on
   those 3 jobs before merging.
4. **Do NOT reorder/trim the state (negative expected effect).** H4 shows
   trimming degrades the ranking (best→risky) and the shortlist variant cannot
   change the wire at all. If payload size ever becomes a concern, cut from the
   routing-log history tail inside `budgetEvidence`, never from the task text.
5. **If operator load is the problem, prefer a scoped routine policy over
   looser thresholds (medium effect, needs operator sign-off).** The unsure
   policy (`UNSURE_POLICY_DEFAULTS`, `src/assessment.mjs` ~56) already lets
   moderate/low `unsure` escalates proceed; 10 codex routine/moderate checks
   would have been candidates. Extending a JEV-reviewed policy to a named set of
   core|moderate routine tasks keeps high-impact core held while unblocking the
   queue — but it widens the auto-accept surface, so treat it as a policy
   decision, not a code fix.

## Risks of a looser check

- The codebuddy precedent: 21 accepts went to a lane whose model returned
  HTTP 400 on every call. Any threshold relaxation must be paired with a
  readiness precondition (the `canRunConfiguredModel`/`ready` facts JEV is
  instructed to respect), or the check will bless workers that cannot run.
- Confidence-0 accepts: today's codebuddy baseline shows inScope 0.70 with
  confidence 0.00. A rule that leans on inScope alone would accept that.
- High-impact core must stay operator-held: 32/42 codex checks are core|high,
  and the unsure policy already (correctly) refuses to proceed there. Loosening
  the global accept rule would auto-dispatch exactly the tasks with the worst
  incorrect-result impact.
- JEV answers drift: same payload jitters, same agent+type flips across
  snapshots. A threshold tuned on Dec 3–4 data may misbehave on Dec 10 data;
  recommendation 2 is the precondition for any tuning.

## Live-call ledger (9 of 12 used)

| # | job | variant | verdict / level / prob / conf / inScope | caps |
|---|---|---|---|---|
| 1 | review-gate-pre-dispatch-hold-fix (codex) | as-is | esc / best / 0.47 / 0.04 / 0.56 | missing (probe bug) |
| 2 | same | trimmed | esc / best / 0.39 / 0.00 / 0.48 | missing |
| 3 | same | shortlist | esc / best / 0.48 / 0.09 / 0.58 | missing |
| 4 | review-a9f57aff65e67b8c (codebuddy) | as-is | esc / **wrong** / 0.69 / 0.24 / 0.40 | missing |
| 5 | hold-fix (codex) | as-is repeat | esc / best / 0.50 / 0.08 / 0.58 | missing |
| 6 | hold-fix (codex) | as-is | esc / best / 0.45 / 0.03 / 0.57 | production |
| 7 | same | trimmed | esc / risky / 0.37 / 0.01 / 0.50 | production |
| 8 | same | shortlist | esc / best / 0.44 / 0.00 / 0.55 | production |
| 9 | a9f57aff65e67b8c (codebuddy) | as-is | esc / best / 0.53 / 0.00 / 0.70 | production |

H4 cites #6–#8; #9 is the stability observation. #1–#5 are superseded (probe
read caps from the checkout instead of the state dir; fixed since) except as
evidence that incomplete inputs rank worse (#4 → `wrong`).

## Reproduce

```bash
node --check scripts/jev-input-probe.mjs
node scripts/jev-input-probe.mjs --sizes | head -40
npm test
```

`--live` makes one systemone call per invocation (see ledger above for the
calls already spent). The probe sets `AGENT2MIND_COORDINATION=off` and passes
temp-file `recordOptions`, so probe calls never touch the assessment store or
the coordination log; `--sizes` performs no network calls at all.
