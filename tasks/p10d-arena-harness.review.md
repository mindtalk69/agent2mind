# Review: P10d — 3-tier assessor roster (default JEV, optional Microsoft Decision, optional H2O-Lightning-4B)

Type: review
Target task: P10d-arena-harness
Implementer: codex (`gpt-5.4`, `082d140`, `agent/codex/p10d-arena-harness`)
Reviewer: agy (`gemini-4-argon`, independent model family)

## Scope to inspect
- [tasks/p10d-arena-harness.md](file:///home/orca/projects/agent2mind/tasks/p10d-arena-harness.md)
- `src/h2o-decision.mjs`
- `src/assessor.mjs`
- `test/h2o-decision.test.mjs`
- `docs/arena-harness.md`
- `docs/assessor-comparison.md`

## Checklist
1. **Default JEV preserved**: `assess(input)` still defaults to `provider: 'jev'` when `config.provider` and `A2M_ASSESSOR_PROVIDER` are unset, with identical verdict rules and payload enrichment.
2. **Optional Microsoft Decision preserved**: `provider: 'mai-decision'` and `provider: 'both'` behave identically to P10b.
3. **Optional H2O-Lightning-4B (`h2o-lightning` / `h2o`)**:
   - Returns `outcome: 'unavailable'` with `error: 'not_configured'` or `'no_endpoint'` (when `modelPath` exists) and clear setup guidance when `H2O_DECISION_ENDPOINT` / `H2O_LIGHTNING_ENDPOINT` is not configured.
   - When configured, queries the systemone endpoint and applies the same strict `best`/`plausible` (`probability >= 0.6`) and `safe.noul` (`inScope >= 0.7`) thresholds, never inventing probabilities or leaking keys.
4. **Shadow & replay**: `config.shadow` and `provider: 'all'` never let a shadow outcome override the primary `jev` outcome; `replay()` compares `{ jev, 'mai-decision', 'h2o-lightning' }`.
5. **Documentation honesty**: `docs/arena-harness.md` and `docs/assessor-comparison.md` clearly separate reference benchmark data from local hardware requirements and document the env vars and model download steps.
6. **File boundary**: Only the 5 allowed files in `Files:` were modified.

## Review Outcome
- **Verdict**: `accept`
- **Blocking findings**: 0
- **Nonblocking findings**: 0
- **Verification**:
  - `node --check src/h2o-decision.mjs src/assessor.mjs`: pass
  - `node --test test/h2o-decision.test.mjs test/mai-decision.test.mjs test/assessor.test.mjs`: `23/23` pass
  - `npm test`: `817/817` pass (`0` fail)
