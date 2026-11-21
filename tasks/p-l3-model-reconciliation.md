# Task: P-L3 — lane model reconciliation with Apply

Type: core

## Goal
Reconcile per-project `lane.model` pins with `Apply` (`src/strategy.mjs`) and `src/plan.mjs`: when `Apply` (`mergeFleet` / `applyPlan`) changes a lane's pinned model, mark the affected lane stale (clearing its `verifiedAt` and `verified` stamps) so it cannot silently take high-impact work until re-verified; ensure `validatePlan`, `assignmentForTask`, and `node src/cli.mjs lane` report the model mismatch and staleness reason clearly while allowing routine work to proceed with an advisory.

Files:
- src/plan.mjs
- src/strategy.mjs
- src/cli.mjs
- test/lane-model-reconciliation.test.mjs

## Classification and review
- Complexity: moderate; model pin reconciliation across `mergeFleet`, `plan.mjs`, and `lane` CLI.
- Incorrect-result impact: high — prevents an unverified model swap from taking high-impact tasks.
- Review depth: high-impact; independent reviewer from a different model family than codex.
- Base: `main` after P-L2 merge

## Behavior
1. **Apply marks changed model pins stale (`src/strategy.mjs`)**:
   - In `mergeFleet(existingRaw, generated)`:
     - When an existing lane had a `model` and the newly generated lane changes that model (`(prev.model ?? null) !== (l.model ?? null)`), clear `merged.verifiedAt` (`delete merged.verifiedAt`) and set `merged.verified = null` (do not stamp today's date as `verified` when the model just changed without a live re-verification!), and record `merged.staleReason = \`model changed from \${prev.model} to \${l.model}; reverify required\``.
     - When the model did NOT change (`(prev.model ?? null) === (l.model ?? null)`), preserve `prev.verifiedAt` and `prev.verified` (and remove any stale `staleReason` once `verifiedAt` is present).
2. **Eligibility & Plan Validation (`src/plan.mjs`)**:
   - Ensure `validatePlan` overlays `lane.model`, `lane.verifiedAt`, and `lane.staleReason` from `fleet.lanes` onto `workers` without overwriting `worker.liveModel` (when `worker.liveModel` is not explicitly set on `worker`, preserve `worker.liveModel ?? worker.capacity?.liveModel ?? null`, never defaulting `liveModel` to `lane.model`).
   - When `lane.model` differs from `liveModel`:
     - High-impact task: worker is ineligible (`workerEligible` returns `false`), and `validatePlan` emits a blocking finding (`no-eligible-lane`) naming the lane, configured `lane.model`, `liveModel`, and mismatch reason.
     - Routine task: worker remains eligible (`assignment.status === 'assigned'` or `'queued'`), and `validatePlan` emits an advisory `lane-stale` finding naming the lane and model mismatch reason.
3. **Lane CLI output (`src/cli.mjs`)**:
   - In `node src/cli.mjs lane <project> [--lane <name>] [--json]`:
     - Expose `modelMismatch: !!(freshness && picked.lane?.model && freshness.liveModel && picked.lane.model !== freshness.liveModel)` and `staleReason: freshness?. stale ? freshness.reasons.join('; ') : null` in the JSON view and text output.
     - When `--reverify` is passed, clear any `picked.lane.staleReason` alongside updating `picked.lane.model = observed.model.value` and `picked.lane.verifiedAt = new Date().toISOString()`.

## Acceptance criteria
- [ ] a lane whose live model differs from `lane.model` is ineligible for high-impact work until re-verified
- [ ] an Apply (`mergeFleet` / `applyPlan`) that changes a pinned model marks the affected lanes stale (clearing `verifiedAt`)
- [ ] routine tasks proceed with an advisory (`lane-stale`) instead of blocking
- [ ] the `lane` CLI shows `model`, `verifiedAt`, `liveModel`, and the mismatch/stale reason
- [ ] Existing tests and lint still pass

## How to verify
```bash
node --check src/plan.mjs src/strategy.mjs src/cli.mjs
node --test test/lane-model-reconciliation.test.mjs test/fleet-freshness.test.mjs test/plan.test.mjs
npm test
```

## Constraints
- No new dependencies.
- Do not commit `package-lock.json`.
