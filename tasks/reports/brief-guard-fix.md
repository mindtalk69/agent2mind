# Brief-committed guard fix (T30)

## Scope
- `src/assessment.mjs`
- `src/brief-precheck.mjs` (guard behavior retained)
- `test/brief-committed.test.mjs`

## Change
Hermes now marks only internally generated gate-review briefs with `generatedBrief` before local submission. The dispatch-time committed-brief precheck skips only this internal marker, allowing review briefs stored outside the project root to dispatch.

Untrusted submission channels delete any caller-provided `generatedBrief` marker before validation, so `assessment_submit` cannot bypass the committed-brief guard. Normal implementation tasks retain the existing precheck.

## Verification
Run:

```bash
node --check src/assessment.mjs && node --check src/brief-precheck.mjs
node --test test/brief-committed.test.mjs
npm test
```
