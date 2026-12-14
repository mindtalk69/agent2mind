# Fix: brief-guard exemption must be reachable only from Hermes' private gate-review path

Type: core · Impact: high · Base: `agent/goose/review-brief-guard-fix`

Files: src/assessment.mjs, test/brief-committed.test.mjs, tasks/reports/brief-guard-fix.md

## What the independent review found (pi: REJECT)
Verdict: `tasks/reviews/review-brief-guard-fix-pi-review-2026-12-14.verdict.json`. Keep the idea; fix the trust model.
- **B1 (blocking, src/assessment.mjs ~266 and ~2046, src/hermes-cli.mjs:119-122):** `normalizeTaskPackage` keeps a caller-supplied
  `generatedBrief`, and `submit` deletes it only for untrusted channels. The public CLI reads arbitrary JSON and calls
  `assessor.submit(pkg, { channel: 'local' })`, so an ordinary `taskType: core` package with `generatedBrief: true` bypasses
  `briefCommitted` without going through `submitGateReview`. Direct `api.submit` calls keep the marker too when the package
  declares `channel: 'local'` or omits the channel (default local). Reassessment of such a forged non-review task preserves the
  marker and dispatches again. pi reproduced it with the real CLI (`--no-run`: state `queued`).
- **S1 (should-fix, test/brief-committed.test.mjs ~78):** the positive test hand-writes a file, adds `generatedBrief: true` and submits
  it with `channel: 'local'`, so it pins the over-broad permission and never runs `submitGateReview`.

## Change
1. **No caller-supplied marker on any public path.** `normalizeTaskPackage` must not carry a `generatedBrief` (or equivalent) from
   caller JSON, for every channel including `local`, the CLI and omitted-channel submits.
2. **Private provenance only.** The exemption is granted by `submitGateReview` through a private, non-package route (for example an
   internal option to `api.submit`/`store.submit` that is never reachable from the CLI, MCP or coordination, or a module-private
   `WeakSet`/symbol of generated tasks), not by a field in the task JSON.
3. **Recovery keeps genuine reviews working.** Reassess, retry, reassign, auto-recovery and restart of a genuine generated-review job
   must still dispatch (the brief stays outside the root), taking the provenance from the **stored job**, never from resubmitted caller
   JSON. A forged non-review package that tries to smuggle the marker must lose it on reassess.
4. Tests (replace the hand-marked positive test):
   - a real completed-implementation gate review reaches `submitGateReview` with the real `briefCommitted` and dispatches with the
     outside-root brief at mode 600;
   - negative, each asserting the marker is absent in the stored task and zero dispatch calls: CLI/local `core` package carrying the
     marker, package-declared `channel: 'local'`, omitted channel, coordination and MCP packages declaring local;
   - reassessment of a genuine generated review still dispatches; reassessment of a forged package does not gain the exemption.
   The existing uncommitted-brief tests stay unchanged.
5. Update `tasks/reports/brief-guard-fix.md` with the trust model you chose and the routes you traced.

## Acceptance
- `bash -lc 'npm test'` has 0 failures. No existing assertion edited, no skips, no new job states.
- The new negative tests fail against the current head `edc1a5c`-era source (state how you checked).

## How to verify
```
node --check src/assessment.mjs && node --check src/brief-precheck.mjs
node --test test/brief-committed.test.mjs
bash -lc 'npm test'
```
