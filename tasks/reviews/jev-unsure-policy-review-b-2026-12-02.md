# Independent review b — JEV-P1 proceed-under-policy (2026-12-02)

- task: jev-unsure-policy
- branch: `agent/codex/jev-unsure-policy-r2-r6887f85fcd8f49b`
- base: 43beba2, head: 3fa1824
- brief: `tasks/jev-unsure-policy.md` (operator table 2026-12-01, inScope decision 2026-12-02)
- reviewer: independent; no other review report for this revision was read
- verdict: **accept** (no blocking findings; 3 notes)

## Scope inspected

- `git diff 43beba2 3fa1824` (3 files: `src/assessment.mjs`, `src/plan.mjs`,
  `test/assessment-jev-policy.test.mjs`)
- Head code via `git show 3fa1824:<path>`: `normalizeTaskPackage` (~88),
  `taskRevision` (~148), JEV hold/policy block (~944-985), `assessmentSummary`
  (~1570), `validTaskAssessment` (`src/plan.mjs` ~446)
- Real assessor behavior: `src/assessor.mjs` `assess` (provider stamping,
  MAI fallback), `src/jev.mjs` `checkDecision` (fields on a well-formed reply)

## Findings

### B1 (note) — `src/assessment.mjs:955`: non-agreeing level with low/null confidence and inScope >= 0.5 classifies unsure

Scenario: JEV returns `escalate` with `level: 'wrong'`, `confidence: null`
(`best.confidence` absent, which `src/jev.mjs:129` permits), `inScope: 0.65`,
package impact low. Then `objects` is false (`null >= 0.4` is false,
`0.65 < 0.5` is false), so `jevClass` is `unsure` and a low task is dispatched
under `policy-unsure`. This is exactly what brief spec item 2 says
("objects only if ... and (...); unsure otherwise"), and a well-formed JEV
reply always carries `inScope` (a missing one is a `malformed_reply` error,
which stays held), so the window is narrow. Flagged so the operator knows the
table's "JEV objects → hold" row is implemented as the brief's numeric
definition, not as "any non-agreeing level". No change requested.

### B2 (note) — `src/assessment.mjs:951`: `provider == null` enters the policy path

Scenario: a custom `assess` override (or a future assessor) returns `escalate`
with no `provider` field. It is treated as JEV and can clear via `policy-unsure`.
Through the real `assess` (`src/assessor.mjs`) every outcome is provider-stamped
(`jev` / `mai-decision` / `h2o-lightning`), so today the guard is equivalent to
`provider === 'jev'`; the `== null` arm only fires for injected assessors
(i.e. tests). A strict `=== 'jev'` check would fail closed. No change requested;
noted for the next touch of this guard.

### B3 (note) — run-level coverage gaps: linked plan-task high impact, moderate + objects

- `src/assessment.mjs:844` (`linkedTask?.impact === 'high'` forces `high`) has
  no run-level test: no submitted package in the new file carries
  `planId`/`planTaskId` against a high-impact plan task. The plan-gate half is
  unit-tested (`validTaskAssessment` refuses `policy-unsure` for high,
  `src/plan.mjs:446`), but the run half (escalate + unsure + linked-high →
  `awaiting-orchestrator`) is not.
- No run case pairs moderate impact with an objecting check (e.g. moderate +
  level `wrong` + conf 0.7 → held). The outcome there is overdetermined
  (`objects` → held regardless of the confidence rule) and classification is
  pinned via the low+objects rows, so this is coverage polish, not a behavior
  risk.
- Suggested (non-blocking): one run test submitting with `planId`/`planTaskId`
  into a planStore holding a high-impact linked task, asserting held +
  `impactLevel: 'high'`; one moderate + confident-objection → held case.

## Lead questions

1. **High impact / objection / unavailable / MAI-fallback reach the policy path?**
   No, except the spec-literal B1 residual.
   - Package `impact: 'high'` → `impactLevel 'high'` (`:88`); linked plan task
     high → `high` (`:844`); `canProceed` requires `impactLevel !== 'high'`
     (`:960`). Pinned by "high even with zero confidence → held".
   - Objection (`level` risky/wrong with conf ≥ 0.4 or inScope < 0.5) →
     `objects` (`:955`) → held. Pinned by "low with a confident objection" and
     "low with a scope objection".
   - `unavailable`/error never enters the `:951` block (outcome must be
     `escalate`). Pinned by "unavailable JEV → held".
   - MAI-fallback escalate carries `provider: 'mai-decision'` (stamped by
     `assessMai` via `src/assessor.mjs:38-77`), failing the `:951` guard →
     held with `jevClass: null`. Pinned by the fallback test.
   - Retries/reassess resubmit normalized packages (`route ... retry/reassess`,
     `submit({ ...job.task })`); re-normalization is level-stable (high stays
     high, routine+low stays low, anything else moderate) and a linked plan
     task is re-read live at `:844`. A pre-upgrade package (no `impactLevel`)
     re-normalizes to moderate, never low — the safe direction.
2. **`impactLevel` / `taskRevision`.** Missing or unknown impact → moderate
   (`:88-89` else-branch; pinned by "missing impact" and "unknown impact"
   rows). No pre-existing package becomes low: low requires an explicit
   `impact: 'low'` or `routine` + `impactLevel: 'low'`, which only head-written
   packages carry. `taskRevision` spreads `impactLevel` only when `'low'`
   (`src/assessment.mjs` head ~157), so high/routine revision ids are
   byte-identical to base; only low gains a distinction (confirmed: the new
   revision test's two ids collide on base, differ on head).
3. **Moderate rule and thresholds.** Code (`:960-962`): moderate proceeds only
   if `confidence != null && confidence < unsurePolicy.moderateMaxConfidence`;
   low proceeds iff `unsurePolicy.low === 'proceed'` with no confidence gate —
   exactly the operator table (pinned: conf 0.3 → dispatched, conf 0.5 and the
   0.4 cutoff → held, low + conf 0.8 + best → dispatched). Defaults come from
   `UNSURE_POLICY_DEFAULTS` (`{ low: 'proceed', moderateMaxConfidence: 0.4,
   high: 'hold' }`, `:49`) merged under `deps.config.assessor.unsurePolicy`
   (`:716`); the override test repins changeability.
4. **No write / events / summary / hold data.** `store.writePolicy` is called
   only inside `if (accepted)` (`:970`); a `policy-unsure` verification has
   `accepted === false`, so nothing is written (pinned: 0 calls, policies
   `{}`). The `policy-unsure` arm emits `assignment.verified` whose detail
   names the policy ref and the JEV numbers and whose data is the full
   verification record (`:971-979`). `assessmentSummary` renders
   `JEV escalate (unsure) p=… conf=…, proceeded under jev-unsure-policy
   (impact <level>)`, matching the brief verbatim. The hold path adds
   `jevClass` and `impactLevel` to the block data (`:984-986`).
5. **Base behavior and coverage.** The 19 new tests fail 19/19 on 43beba2 with
   behavioral assertion failures (`testCodeFailure`/`ERR_ASSERTION`: held
   instead of dispatched, revision-id collision, plan-gate accept instead of
   refuse) — no import or structural errors. Every table cell is pinned
   (low/unsure→proceed, low/objects→hold, moderate/unsure+conf<0.4→proceed,
   moderate/unsure+conf≥0.4→hold, high→hold for any unsure check) plus both
   operator inScope cases (best+low-scope→unsure→proceed,
   plausible+low-scope→unsure→proceed), unavailable, missing/unknown impact,
   null confidence, cutoff exclusivity, config override, MAI fallback,
   no-writePolicy, plan gate, and revision distinction. Gaps are the two B3
   run-level cases (note severity).

## Karpathy check

Surgical: 56 lines across 2 source files, every line tracing to a brief item;
no adjacent refactoring. No speculative abstraction: the named config defaults
are brief spec item 4. Style matches the surrounding code.

## Checks performed

- `node --test test/assessment-jev-policy.test.mjs
  test/assessment-supervisor.test.mjs test/assessment-decide-guards.test.mjs`
  on the head tree: **67/67 pass**.
- `npm test` on the head tree: **1658/1658 pass**.
- New test file against the base tree (43beba2 + new test file only):
  **19/19 fail**, all `testCodeFailure`/`ERR_ASSERTION` (right reason).
- `node --check` on head `src/assessment.mjs`, `src/plan.mjs`,
  `test/assessment-jev-policy.test.mjs`: pass.
- `gate-push -C . tasks/jev-unsure-policy.md 43beba2 3fa1824 --dry`:
  `{"verdict":"dry-ok",...}` (offline scope/test-deletion/`.skip` checks).

## Unverified

- Full model-scored gate-push verdict (no external network per task
  constraints; offline checks pass).
- Live JEV behavior (tests use injected `jev`/offline fixtures only).
- B3 paths at run level (linked plan-task high impact; moderate + objects);
  covered by unit-tested gates, not end to end.
- Long-run/retry behavior beyond the unit tests (e.g. revision supersede across
  an upgrade boundary).
