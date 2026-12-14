# Brief-committed guard fix (T30)

## Scope
- `src/assessment.mjs`
- `src/brief-precheck.mjs` (guard behavior retained)
- `test/brief-committed.test.mjs`

## Change
The committed-brief exemption is private provenance, not caller package data. `normalizeTaskPackage()` drops `generatedBrief` for every input channel. Only `submitGateReview()` can pass the separate internal `generatedBrief` option to `api.submit()` after it has written the review brief in Hermes' private store directory with mode `600`; that option is persisted on the stored job so genuine review recovery can use it.

The public CLI, direct API callers, MCP, and coordination all submit task JSON through normalisation, so a `generatedBrief` field in caller data never reaches the stored task. `decide` reassess, retry, and reassign now read provenance only from `job.task.generatedBrief` on the stored job and pass it back through the private `api.submit` option. Genuine gate reviews retain the exemption; forged public packages never gain it.

The `tick` fleet-change reassessment loop is unchanged from main: it calls `store.submit(job.task, { now, reassess: reason, ...(carry ? { carry } : {}) })` directly. It therefore retains the stored marker without re-normalising paths or emitting `objective.submitted`; `carry` remains internal to `store.submit` and is not a public `api.submit` option.

## Routes traced
- **Private writer:** `submitGateReview()` → internal `api.submit(..., { generatedBrief: true })` → stored review job.
- **Public package routes:** CLI/local, package-declared or omitted channels, coordination, and MCP → `normalizeTaskPackage()` → no provenance marker.
- **Recovery routes traced:** `decide` reassess, retry, and reassign pass the private marker only when the stored job has it; scheduled reassessment reuses the stored task directly through `store.submit`; automatic recovery reaches `decide`; gate replacement creates a fresh private brief through `submitGateReview()`; plan intake submits normal package data and cannot grant provenance.
- **Tick-loop coverage:** `test/brief-committed.test.mjs` verifies a fleet-change tick reassessment for a genuine generated review brief outside `projectRoot` does not path-check or emit `objective.submitted`; its forged core counterpart remains blocked without a stored marker.
- **Not independently exercised here:** scheduled auto-recovery, gate replacement, and plan-intake were traced in `src/assessment.mjs` but are covered by their existing route tests rather than the focused brief-guard test.

## Verification
Run:

```bash
node --check src/assessment.mjs && node --check src/brief-precheck.mjs
node --test test/brief-committed.test.mjs
npm test
```
