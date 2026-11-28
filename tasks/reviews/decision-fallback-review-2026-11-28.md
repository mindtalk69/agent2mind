# Review: MS Decision fallback when JEV gives no verdict (PRD T1)

Date: 2026-11-28 · Base: `34fdd2937cd07fa682fed97f3db64bfe0d9aad95` · Head: `12bd8b3` · Type: review (read-only) · Reviewer: CodeBuddy (`hy3`)

Scope: `git diff 34fdd29 12bd8b3` = `src/assessor.mjs` and `test/assessor-fallback.test.mjs` (2 files, +100/-2). Brief: `tasks/agent-copilot-decision-fallback.md`. Direction: `AGENTS.md:17-63`, especially rule 3 (`AGENTS.md:30-31`, "JEV first; MS Decision only when JEV gives no verdict ... A JEV `escalate` stands") and rule 10 (`AGENTS.md:50-55` → `.agents/skills/karpathy-guidelines/SKILL.md`). No implementation file was changed by this review.

Verdict: **accept** — no blocking defects. All brief verification commands pass (1013/1013 in `npm test`), and the lead's three checks all resolve in the implementation's favor: production still falls back, JEV `escalate` is never overridden, and the injected-`checkDecision` skip is real but currently latent (one should-fix). One undocumented opt-out and one test-coverage gap are recorded below for follow-up.

---

## Assumptions (stated, not assumed away)

- "Production path" means the assessor created by `createAssessor()` with **no overrides**, reached from `src/server.mjs:340-342` (`startAssessmentSupervisor({ onReport })` only), `src/assessment.mjs:959` (`assessor || createAssessor()`), and `src/hermes-cli.mjs:37`. At `src/assessment.mjs:510` that yields `assess(input, {})` — empty config, real `checkDecision` and `assessMai`.
- "Keep shadow/`all` modes unchanged" is read as: no *new* MS fallback on the primary JEV leg. The added `fallback: false` in `primaryConfig` (`src/assessor.mjs:15`) is what preserves that, so it is not counted as a scope violation.
- The brief's opt-out list is exhaustive (`tasks/agent-copilot-decision-fallback.md:30`): `config.fallback === false` or `A2M_ASSESSOR_FALLBACK=off`. Any third opt-out is a deviation.

## Findings

### Blocking

None.

### Should-fix

#### S1 — Undocumented third fallback opt-out silently disables MS Decision for injected-`checkDecision` callers

- Evidence: `src/assessor.mjs:40-41` — `if (config.fallback === false || process.env.A2M_ASSESSOR_FALLBACK === 'off' || (config.checkDecision && !config.assessMai)) return primary;`. The third clause is not in the brief (`tasks/agent-copilot-decision-fallback.md:30`) and has no comment or note in the commit message (`12bd8b3`), despite the brief's "choose the simplest option and note it at the end" (`:59`). It also runs against karpathy rule 1 ("surface assumptions").
- Concrete scenario: a caller uses the documented JEV injection seam `createAssessor({ jev: customJev })`. `src/assessment.mjs:510` turns that into `checkDecision: overrides.jev` on the config passed to `assess()`, but does **not** supply `assessMai`. If `customJev` returns `{ ok: false, error: 'api_error' }`, `outcome` is `unavailable`, clause three is true, and `assess()` returns the bare JEV `primary` with no `fallback`/`decidedBy`. MS Decision is never consulted and the task is held as `unavailable` — contrary to `AGENTS.md:30-31`. The same mechanism is what keeps the pre-existing fake-JEV tests green today: `test/assessor.test.mjs:34-44` injects an unavailable `checkDecision` and asserts `outcome === 'unavailable'`; it stays unavailable only because no `assessMai` was injected.
- Scope of impact: **latent, not active.** No production caller passes `jev`, `assess`, or `config.assessor.checkDecision` overrides (`src/server.mjs:340`, `src/assessment.mjs:959`, `src/hermes-cli.mjs:37`; repo-wide search for `createAssessor`/`startAssessmentSupervisor` found only these plus tests). Verified by execution below: the production-shaped `assess(input, {})` call *does* fall back.
- Suggested fix (reviewer does not edit implementation): make the test-only intent explicit — add `fallback: false` to the fake-JEV configs in `test/assessor.test.mjs:15,36,41,48` / `test/h2o-decision.test.mjs:136-183` / `test/mai-decision.test.mjs:66-71` and drop the third clause; that keeps existing tests passing "unchanged" in behaviour while leaving exactly the two documented opt-outs. If the clause is retained instead, comment its purpose and add a regression test naming it, so a future injected-JEV production caller cannot silently lose the fallback.

### Notes

- **N1 — MS `escalate` is implemented but not tested.** `src/assessor.mjs:46-53` accepts `escalate` from `assessMai` and returns `decidedBy: 'ms-decision', fallback: true, primary: {...}`; I verified this with a fake `assessMai` returning `escalate` (result: `outcome: escalate`, `decidedBy: ms-decision`, `fallback: true`, `primary` present). `test/assessor-fallback.test.mjs:28-43` covers only MS `accept` and the both-unavailable case. Add one small test for MS `escalate` to close the gap against the brief's "accept/escalate" wording (`:26-28`).
- **N2 — JEV `escalate` is never overridden (lead check 3: confirmed).** `src/assessor.mjs:39` returns `{ ...primary, decidedBy: 'jev' }` for any non-`unavailable` outcome before the fallback block, so `assessMai` is unreachable for a JEV `accept`/`escalate`. `test/assessor-fallback.test.mjs:18-26` asserts the escalate case and `maiCalls === 0`; an additional probe with a JEV `escalate` plus a fake `assessMai` that would return `accept` confirmed MS was not called.
- **N3 — production path still falls back (lead check 2: confirmed).** `src/assessment.mjs:510` injects `checkDecision` only when `overrides.jev` is truthy and spreads `overrides.config?.assessor` only when provided; both are absent in every production caller. With no overrides, `assess(input, {})` sees `config.checkDecision` undefined, so the S1 clause is false. Execution with both real keys neutralized produced `outcome: unavailable`, `detail: "JEV: no_api_key; MS Decision: Azure Foundry key is unavailable"`, `fallbackDetail: "Azure Foundry key is unavailable"` — i.e. the MS branch ran.
- **N4 — combined detail string.** `src/assessor.mjs:55-61` replaces the JEV-only `detail` with `"JEV: X; MS Decision: Y"` and adds `fallbackDetail` when both are unavailable. This matches the brief (`:29`), but any consumer that compared `detail` to a raw JEV error string will see a new format. No in-repo consumer was found to depend on exact equality.
- **N5 — surgical-change check (karpathy rules 2-4).** The diff is confined to the two in-scope files; the two touched lines in the shadow branch are the minimum needed to preserve prior shadow behaviour, `replay()` is untouched, no new dependency or signature change, and the five new tests map one-to-one onto brief acceptance criteria. No over-engineering found apart from S1.

## Checks performed

- **Diff reviewed in full**: `git diff 34fdd29 12bd8b3` (+100/-2). Read `src/assessor.mjs`, `src/mai-decision.mjs`, `src/jev.mjs`, `src/provider-vault.mjs:40-60`, `src/assessment.mjs:470-559`, `src/server.mjs:338-342`, `test/assessor.test.mjs`, `test/assessor-fallback.test.mjs`; repo-wide searches for `checkDecision`, `assessMai`, `createAssessor`, `startAssessmentSupervisor` and `assessor` config wiring.
- **`node --check src/assessor.mjs`** → exit 0, no output (syntax OK).
- **`node --test test/assessor-fallback.test.mjs`** → `tests 5`, `pass 5`, `fail 0`, `cancelled 0`, `skipped 0`, `todo 0`.
- **`npm test`** (= `node --test`) → `tests 1013`, `pass 1013`, `fail 0`, `cancelled 0`, `skipped 0`, `todo 0`, ~54.5 s.
- **Existing assessor-related suites, run separately** → `test/assessor.test.mjs` 8/8, `test/mai-decision.test.mjs` 5/5, `test/h2o-decision.test.mjs` 10/10 — all unchanged and passing (brief `:39`).
- **Lead's three checks, executed explicitly:**
  1. Injected `checkDecision` with no `assessMai` → `outcome: unavailable`, `detail: "JEV key missing"`, `fallbackDetail: undefined` — skip confirmed (S1).
  2. Production-shaped `assess(input, {})` with both key sources disabled → MS branch ran, both details present — fallback confirmed (N3).
  3. Injected JEV `escalate` + fake `assessMai` → `outcome: escalate`, `decidedBy: jev`, `maiCalls: 0` — no override (N2).
  4. Injected `checkDecision` + fake `assessMai` returning `escalate` → `outcome: escalate`, `decidedBy: ms-decision`, `fallback: true`, `primary: { provider: jev, outcome: unavailable, detail }` — MS escalate path works (N1).
- **Report existence check**: `test -s tasks/reviews/decision-fallback-review-2026-11-28.md` (this file).

## Areas not verified

- **Live provider behaviour** was not part of the brief and the suites inject fakes. One early exploratory `assess(input, {})` call did use the host's real adapters because credentials were present on this host; it returned an MS Decision `escalate` and thereby incidentally corroborated N3. No other external call was made, and no diagnostic wrote any file.
- **No server was started**; ports 7317/7417 were untouched. No HTTP route, UI, `data/roles.json` config path, or dispatch path was exercised end to end.
- **No linter run**: `package.json` defines only `start`/`test`/`scan`/`plan`/`apply`/`ladder`/`context`/`project`/`lane` — there is no `lint` script. `npm test` and `node --check` were run as required.
- **Downstream consumers of the new fields** (`decidedBy`, `fallback`, `fallbackDetail`, nested `primary`, and the combined `detail`) were not traced through `src/plan.mjs` `recordTaskAssessment`, `src/assessment.mjs` `step.jev`, or the dashboard; the review checked only that the returned shape matches the brief literally.
- **The `all`/`both` and shadow modes** were reviewed statically and covered by existing passing tests (`test/h2o-decision.test.mjs:136-183`, `test/mai-decision.test.mjs:66-71`), but not re-run with a deliberately failing primary JEV to observe the exact `shadow`/`shadows` payload under the new `fallback: false` config.
