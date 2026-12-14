# Brief-committed guard fix (T30)

## Scope
- `src/assessment.mjs`
- `src/brief-precheck.mjs` (guard behavior retained)
- `test/brief-committed.test.mjs`

## Change
The committed-brief exemption is private provenance, not caller package data. `normalizeTaskPackage()` drops `generatedBrief` for every input channel. Only `submitGateReview()` can pass the separate internal `generatedBrief` option to `api.submit()` after it has written the review brief in Hermes' private store directory with mode `600`; that option is persisted on the stored job so genuine review recovery can use it.

The public CLI, direct API callers, MCP, and coordination all submit task JSON through normalisation, so a `generatedBrief` field in caller data never reaches the stored task. Reassessment, retry, reassign, auto-recovery, and restart take provenance from the stored job task: genuine gate reviews retain it, while forged public packages never gain it.

## Routes traced
- **Private writer:** `submitGateReview()` → internal `api.submit(..., { generatedBrief: true })` → stored review job.
- **Public package routes:** CLI/local, package-declared or omitted channels, coordination, and MCP → `normalizeTaskPackage()` → no provenance marker.
- **Recovery routes:** explicit reassessment and retry/reassign use the stored task; scheduled reassessment calls `store.submit(job.task, ...)`; replacement reviews return through `submitGateReview()`.

## Verification
Run:

```bash
node --check src/assessment.mjs && node --check src/brief-precheck.mjs
node --test test/brief-committed.test.mjs
npm test
```
