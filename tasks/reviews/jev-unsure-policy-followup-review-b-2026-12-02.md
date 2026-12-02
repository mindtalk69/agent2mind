# Review b: JEV-P1b (unsure-policy follow-up) — ACCEPT

- branch: `agent/codex/jev-unsure-policy-followup`, head `d7b6117`, base `2164dc9`
- briefs: `tasks/jev-unsure-policy-followup.md` (P1b), `tasks/jev-unsure-policy.md` (P1)
- verdict: **accept** — no blocking findings. The diff is surgical (9 lines in
  `src/assessment.mjs` + 4 tests), matches the P1b spec exactly, and closes the three
  cited gaps from the P1 reviews (muse B2, codebuddy N1, codebuddy N3 / muse B3).

Per karpathy-guidelines: the change is minimal (two expressions + tests, no new
abstractions, no adjacent refactoring), and every changed line traces to the brief.

## Findings

### B1 (note) — `src/assessment.mjs:88` — explicit `impactLevel: 'low'` now also wins when `impact` is missing/unknown
Scenario: a package `{ impact: undefined, impactLevel: 'low' }` with a JEV unsure
escalation at confidence 0.5. On base it normalized to `moderate` (held); on head the
explicit `'low'` wins and it proceeds under `policy-unsure`. This is the spec-mandated
precedence (P1b spec item 2: "an explicit impactLevel of low, moderate or high wins over
the value derived from impact, except that impact: 'high' always gives high"), and the
declarant is the Orchestrator's own package, so honoring it is correct — not fail-open.
No dedicated test row covers this combination (the table rows use no explicit
`impactLevel` except the new high test), but spec item 2 names only the high case as a
required test, and "no other change" forbids extras. No action required.

## Lead questions

1. **Can `policy-unsure` clear high-impact or objection work? No.**
   - Package `impact: 'high'` → `normalizeTaskPackage` (`src/assessment.mjs:88`) forces
     `impactLevel: 'high'` regardless of any explicit value, and the run-level
     `impactLevel` (`:845`: `t.impact === 'high' || linkedTask?.impact === 'high'`
     → `'high'`) covers both a high package and a low package linked to a high-impact
     plan task. `canProceed` (`:961`) requires `impactLevel !== 'high'`.
   - Objection: `objects` (`:955-957`) is true for non-agreeing levels with
     `confidence >= 0.4` or `inScope < 0.5`; the policy path (`:964`) requires
     `jevClass === 'unsure'`. Table rows `wrong`/0.7 and `risky`/inScope 0.3 → held.
   - JEV unavailable/error → outcome `'unavailable'`, never enters the `:952` block.
     MAI-fallback escalate carries `provider: 'mai-decision'` → the strict
     `provider === 'jev'` check (`:952`) skips it; `jevClass` stays null (dedicated
     test asserts this). A `null`-provider escalation is likewise held (new test).
   - Retry/reassess re-normalization: stored tasks keep collapsed `impact`/`impactLevel`
     (`routine`+`low` → `low` under both base and head; `high` → `high`). The reassess
     test proves a stored low package still proceeds; the inverse (high ever clearing)
     is impossible because `impact: 'high'` is preserved verbatim by normalization
     (`:106`) and always maps to `'high'`.
2. **`impactLevel`: missing/unknown → moderate; no existing package proceeds more easily;
   revision ids stable.**
   - Without an explicit `impactLevel`, head reduces exactly to base for every `impact`
     (`high`→high, `low`→low, else moderate, including missing/unknown). I compared both
     expressions over the full input space; the only deltas require an explicit
     `impactLevel`: explicit `high` on non-high impact → `high` (intended, tested), and
     explicit `low` on missing/unknown impact → `low` (was moderate; see B1, spec-intended).
     No package that used to be `routine` becomes `low` without explicitly declaring it.
   - `taskRevision` (`:165`): low still hashed; explicit-high on a routine package adds a
     novel `impactLevel: 'high'` hash input that no base revision ever contained (base
     never hashed `'high'` for non-high impact), so no collision with existing ids.
     High and plain-routine packages hash identically to base.
3. **Moderate rule matches the operator table; thresholds come from config.**
   `canProceed` (`:961-963`): low → `unsurePolicy['low'] === 'proceed'`; moderate →
   `confidence != null && confidence < unsurePolicy.moderateMaxConfidence`; high →
   never. Strict `<` means confidence exactly 0.4 holds (table row "at the cutoff" →
   held; "proceed only if confidence < 0.4" ✓). Defaults
   (`:49`, merged at `:717`) are `{ low: 'proceed', moderateMaxConfidence: 0.4,
   high: 'hold' }` and overridable (override test: low hold / moderate 0.5 proceed at
   cutoff 0.6 ✓). The `objects` literals (0.4/0.5) are unchanged per P1b spec item 3.
4. **No `writePolicy` on the policy path; event and summary name policy + numbers; hold
   path carries `jevClass`/`impactLevel`.** `store.writePolicy` (`:971`) sits only in the
   `if (accepted)` branch; `policy-unsure` has `accepted === false` and lands in the
   `else if` (`:972`) which only emits `assignment.verified` whose detail (`:976`) names
   the policy ref, p/conf/inScope/level and impact, with full `data: verification`.
   `assessmentSummary` (`:1576-1578`) prints p/conf/policy/impact. The hold block
   (`:984`) records `{ verification, jevClass: ?? null, impactLevel }` — including the
   null-provider and unavailable cases.
5. **New tests fail on base for the right reason; table coverage is complete.**
   Copied the head test file onto a pristine `2164dc9` tree: the two fail-closed tests
   fail with `expected 'awaiting-orchestrator', actual 'dispatched'` (base dispatches
   both — the exact holes muse B2 and codebuddy N1 named), while the plan-link and
   reassess tests pass on base (pre-existing behavior, now locked as regression tests —
   exactly what P1b acceptance criteria mark as non-failing). All 14 table rows from the
   P1 brief plus both operator inScope cases (`best`+low scope → unsure/proceed;
   `plausible`+low scope → unsure/proceed) are present in the table test (`:52-65`).

## Checks performed (observed output)

- `node --test test/assessment-jev-policy.test.mjs test/assessment-supervisor.test.mjs`
  on head tree: **43/43 pass**.
- `npm test` on head tree: **1662/1662 pass**.
- New test file on base tree: 21/23 pass; the 2 failures are the intended fail-closed
  cases, both `expected 'awaiting-orchestrator', actual 'dispatched'`.
- `node --check` equivalent: both suites ran the files without syntax errors (node
  --test parses/imports each file).
- `gate-push -C <worktree> tasks/jev-unsure-policy-followup.md 2164dc9 d7b6117`:
  **exit 0, verdict `accept`** (`criteria.tests: 0.88`).
- Read `git diff 2164dc9 d7b6117` in full; read head `src/assessment.mjs` normalize
  (`:86-107`), revision (`:160-167`), JEV block (`:944-986`), summary (`:1572-1580`);
  base equivalents; `src/plan.mjs` `validTaskAssessment` (unchanged, still refuses
  `policy-unsure` for `task.impact === 'high'`). Did not read the sibling review
  report. Out-of-scope files untouched (`git status` in my worktree shows only the two
  report files as new).

## Not verified

- Live JEV/MAI responses: all JEV behavior is via injected fixtures; real
  `checkDecision` output shapes (e.g. that production JEV always sets
  `provider: 'jev'`) were not re-confirmed here — the P1 review established the
  contract and the strict check is deliberately fail-closed if it ever differs.
- The `gate-push` model-scored portion (`access` criterion unscored in this run's
  output) beyond its returned `accept`.
