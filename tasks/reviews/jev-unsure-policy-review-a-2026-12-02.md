# Independent review A — JEV-P1 (proceed under policy when JEV is unsure)

- Reviewer: codebuddy / hy3
- Base: `43beba2` · Head: `3fa1824` (`agent/codex/jev-unsure-policy-r2-r6887f85fcd8f49b1`)
- Brief: `tasks/jev-unsure-policy.md` (operator table 2026-12-01, inScope decision 2026-12-02), AGENTS.md "Current direction" items 3 and 10
- **Verdict: accept** (no blocking findings; three notes)

I inspected `git diff 43beba2 3fa1824` and the surrounding code at the head revision (the worktree is at the base commit, so head code was read from `git show 3fa1824:...`). I did not read any other review report for this revision before writing these findings.

## Checks performed

| Check | Result |
|---|---|
| `node --test test/assessment-jev-policy.test.mjs test/assessment-supervisor.test.mjs test/assessment-decide-guards.test.mjs` (head, isolated archive) | **67/67 pass**, 0 fail |
| `npm test` (head, isolated archive) | **1658/1658 pass**, 0 fail |
| `node --check src/assessment.mjs src/plan.mjs test/assessment-jev-policy.test.mjs` at head | clean |
| New test file against `43beba2` (with only the test file copied in) | **19/19 fail for the intended reasons** (see Q5) |
| `gate-push -C . tasks/jev-unsure-policy.md 43beba2 3fa1824 --dry` | `dry-ok`, scope clean, `asked: "tests"`; live model stage not run (no external network allowed). Lead reports gate-push accept. |
| Manual harness: plan task `impact: 'high'` + package `impact: 'low'`, JEV escalate `(level best, conf 0.2, inScope 0.9)` | held (`awaiting-orchestrator`), `jevClass: unsure`, `impactLevel: high`, 0 dispatches |
| Manual comparison of `normalizeTaskPackage`/`taskRevision` head vs base | high/routine revision ids identical; low is newly distinguished; re-normalization stable for high/routine/low/missing/unknown |

Tests were run from temporary archives of the two commits; no implementation or test file in the worktree was modified.

## Lead questions

### Q1 — Can `policy-unsure` clear high impact, an objection, unavailable/error, or an MAI fallback escalate?

No, for every path checked.

- **Package `impact: 'high'`: held.** `normalizeTaskPackage` keeps `impact: 'high'` and sets `impactLevel: 'high'` (`src/assessment.mjs:88`, `:105`); the run recomputes high from `t.impact` (`src/assessment.mjs:844`), and `canProceed` requires `impactLevel !== 'high'` (`src/assessment.mjs:960`). Test row "high even with zero confidence" (`conf 0`, `level best`) is held.
- **Linked plan task `impact: 'high'`: held.** `src/assessment.mjs:844` ORs `linkedTask?.impact === 'high'` into the level. My harness packaged a low-impact task linked to a high-impact plan task `T1`; JEV was stubbed to escalate at conf 0.2 with `level: 'best'` and the job stayed in `awaiting-orchestrator`, block data `impactLevel: 'high'`, no dispatch. `assessmentSummary` also reports the recorded high level. The plan gate is a second barrier: `taskAssessmentRequired` is true for high impact and `validTaskAssessment` rejects `via: 'policy-unsure'` on `task.impact === 'high'` (`src/plan.mjs:446`, reached from `:606` and `:908`).
- **Retry / reassess re-normalization: cannot downgrade.** `normalizeTaskPackage` preserves low via `t.impact === 'routine' && t.impactLevel === 'low'` (`src/assessment.mjs:89`), so `decide('reassess')`'s `{ ...job.task }` resubmit (`src/assessment.mjs:1236`) and the recovery resubmit (`:1254`) keep the level. I confirmed `taskRevision(normalizeTaskPackage(normalized.task)) === taskRevision(normalized.task)` for all five impact inputs. A package that lost `impactLevel` would fall back to `moderate` (stricter), not to low.
- **Objections: held.** `objects` is `!agrees && (confidence >= 0.4 || (inScope != null && inScope < 0.5))` at `src/assessment.mjs:954-956`. Test rows cover `level wrong / conf 0.7` and `level risky / inScope 0.3 / conf 0.2`; both are held with `jevClass: 'objects'`. Per the 2026-12-02 decision, `best`/`plausible` with low scope or high confidence is `unsure` and can proceed, as the tests assert.
- **Unavailable/error: cannot reach the policy path.** The classification is gated on `verification.outcome === 'escalate'` (`src/assessment.mjs:951`); `assess()` maps no-key, API error, silence and evidence gaps to `outcome: 'unavailable'` (`src/assessor.mjs:53-68`). The unavailable test is held with `jevClass: null`.
- **MAI/H2O fallback escalate: cannot reach the policy path.** The same block requires `provider === 'jev' || provider == null`, and both fallback providers set their own `provider` (`src/mai-decision.mjs:40`, `src/h2o-decision.mjs:23`). The MAI-fallback test is held with `jevClass: null`. `provider == null` is only reachable through an injected `assess`/`jev` override; production `assess()` always stamps `provider: 'jev'` for a JEV verdict.

### Q2 — `impactLevel` behavior and revision ids

Missing/unknown impact → `moderate` (`src/assessment.mjs:88-89`); tests cover both "missing impact" (held at conf 0.5) and "unknown impact" (proceeds at conf 0.3). No package producer in this repository uses `impact: 'low'` or a raw `impactLevel` (only test fixtures and the new tests do), so no previously `routine` in-tree package silently becomes `low`; the new low behavior applies to newly authored packages, which is the intent of the brief. `taskRevision` adds `impactLevel` only when it is `low` (`src/assessment.mjs:164`), and the head-vs-base comparison confirms high/routine ids are byte-identical while low gains a new distinction. See N1 for the one inconsistent-input case.

### Q3 — Table fidelity and thresholds

The table is implemented literally at `src/assessment.mjs:959-965`: low uses `unsurePolicy.low === 'proceed'`; moderate requires `confidence != null && confidence < unsurePolicy.moderateMaxConfidence`; high is excluded by the first conjunct. Defaults are named in `UNSURE_POLICY_DEFAULTS` (`:49`) and merged into `deps.config.assessor.unsurePolicy` (`:712-718`); the override test (`test/assessment-jev-policy.test.mjs:110-114`) proves both `low: 'hold'` and `moderateMaxConfidence: 0.6` take effect. Test rows cover conf 0.3 proceed, conf 0.5 hold and the exact 0.4 boundary hold. The objection constants 0.4/0.5 are literals (N2).

### Q4 — Policy write, event, summary, hold data

`writePolicy` remains only inside `if (accepted)` (`src/assessment.mjs:968-970`), where `accepted` is computed from the raw JEV verdict before the policy rewrite; `policy-unsure` therefore never writes a reusable routine policy. The dedicated test also asserts two JEV calls and an empty policy store. The policy branch emits `assignment.verified` with `detail` containing `jev-unsure-policy/2026-12-01`, `p=`, `conf=`, `inScope=` and `level=` (`:971-977`), and `assessmentSummary` emits `JEV escalate (unsure) p=… conf=…, proceeded under jev-unsure-policy (impact …)` (`:1575-1577`). The hold path still uses the original reason text and adds `jevClass` and `impactLevel` to the blocked data (`:980-984`); the unavailable case reports `jevClass: null`.

### Q5 — New tests on base and coverage

All **19** new tests fail on `43beba2`: the proceed rows fail at `assert.equal(job.state, 'dispatched')` because the base holds every JEV escalation; the hold rows fail on the missing `job.task.impactLevel`; the revision test fails because base gives low and moderate the same id; the plan-gate test fails because base accepts `policy-unsure` for a high-impact task. Those are the intended missing-feature failures, not import or fixture errors.

The table loop (`test/assessment-jev-policy.test.mjs:50-64`) covers every brief row, both operator inScope cases (`best`/inScope 0.3, `plausible`/inScope 0.2), the exact cutoff, missing/unknown/missing-confidence impacts, a low package with high confidence, plus config override, no-`writePolicy`, MAI fallback and plan-gate tests. Coverage gaps are noted in N3.

## Findings

### N1 — explicit package `impactLevel: 'high'` is ignored when `impact` is routine (note)

`src/assessment.mjs:88-89` derives the level almost entirely from `t.impact` and only consults `t.impactLevel` for the `routine + low` retry case. Scenario: a package `{ impact: 'routine', impactLevel: 'high' }` reaches JEV, which escalates with `level: 'best'`, `confidence: 0.2`, `inScope: 0.9`; the code records `impactLevel: 'moderate'` and dispatches under `policy-unsure`, although the package's explicit impact level says high. No in-tree producer sets `impactLevel` independently (the brief's canonical high marker is `impact: 'high'`), and such a package is internally inconsistent, so this is a note rather than a blocking finding. If external packages are allowed to carry `impactLevel` as a first-class field, the derivation should honour a valid `high` (fail closed) rather than silently downgrading it.

### N2 — objection thresholds are hardcoded while the proceed threshold is configurable (note)

`src/assessment.mjs:955` uses literal `0.4` and `0.5` for the objection class, while the moderate proceed rule at `:961` reads `unsurePolicy.moderateMaxConfidence`. Scenario: an operator sets `moderateMaxConfidence: 0.6` (the test at `test/assessment-jev-policy.test.mjs:110` does), then a moderate task escalated at `confidence: 0.5`, `level: 'risky'`, `inScope: 0.9` is still classified `objects` and held. That matches spec item 2's literal objection definition and fails closed, so it is not a defect; it is a documentation/config-surface caveat for the operator who was told the thresholds live in `unsurePolicy`.

### N3 — two authorization paths are verified manually but not by automated tests (note)

`test/assessment-jev-policy.test.mjs:50` exercises table rows with package impact only. Scenario A: a low-impact package linked to a plan task with `impact: 'high'` depends on `src/assessment.mjs:844` to force a hold; my stubbed harness confirmed it, but no committed test does. Scenario B: a reassess that re-normalizes a low package depends on `src/assessment.mjs:89` and `:164` to preserve `impactLevel: 'low'` and its revision; I confirmed stability directly, but the only committed revision test (`test/assessment-jev-policy.test.mjs:126`) compares low with moderate rather than re-normalizing low. Adding these two rows would lock down the fail-closed behavior for future edits.

## Unverified

- Live `gate-push` model stage (asks a `tests` question over the network): prohibited by the no-external-network constraint. I ran only its offline scope stage (`--dry`); the lead's "accept" result is reported, not independently reproduced.
- Real JEV/MS Decision/H2O endpoints: all verdicts in my runs were injected stubs; provider routing was verified by reading `src/assessor.mjs` and the provider modules, not by live calls.
- Production task packages outside this repository: no in-tree producer sets `impact: 'low'` or `impactLevel`; external packages could differ (N1).
- Dashboard rendering of the new `assignment.verified` detail and summary text beyond the string assertions in the tests.
- No servers were started on 7317/7417; `~/.config/agent2mind/` and `/etc/jev/` were not read.

## Conclusion

The implementation follows the operator table, keeps high-impact and objection escalations held, never writes a routine policy from `policy-unsure`, records the policy and JEV numbers, and passes all supplied tests. The three notes do not block acceptance.
