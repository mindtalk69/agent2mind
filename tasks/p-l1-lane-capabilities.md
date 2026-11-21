# Task: P-L1 — lane capabilities & generalist opt-in

Type: core

## Goal
Require every lane to declare `capabilities` (non-empty array of capability strings) or an explicit `generalist: true` opt-in, and refuse to assign a typed task to a lane that does not cover its required capabilities. Expose per-capability coverage and explicit generalist status in `src/lane.mjs` and `node src/cli.mjs lane`.

Files:
- src/plan.mjs
- src/lane.mjs
- src/cli.mjs
- test/lane-capabilities.test.mjs
- test/fleet-freshness.test.mjs

## Classification and review
- Complexity: moderate; capability eligibility check + lane coverage reporting.
- Incorrect-result impact: high — an undeclared lane silently matching every task defeats capability-based routing.
- Review depth: high-impact; independent reviewer from a different model family than codex.
- Base: `main` (`e287065`)

## Note on scope
`src/cli.mjs` and `test/fleet-freshness.test.mjs` are included in `Files:` because the acceptance criteria require `node src/cli.mjs lane` to print per-capability coverage and generalist opt-in, `fleetFor` in `src/cli.mjs` builds the worker list from `fleet.json`, and `test/fleet-freshness.test.mjs` constructs a synthetic `codex` worker fixture that must declare `capabilities: ['core']` under the new rule.

## Behavior
1. **Capability requirement in `workerEligible` (`src/plan.mjs`)**:
   - A task's required capabilities are `list(task.capabilities)` (falling back to `list(task.taskType)` as `normalizeTask` already does).
   - A worker/lane covers a required capability list when either:
     - `worker.generalist === true` (explicit generalist opt-in), OR
     - `caps` (`list(worker.capabilities ?? worker.capability)`) is non-empty AND every required capability in `task.capabilities` is in `caps`.
   - When `task.capabilities` is non-empty and the worker has neither `generalist === true` nor a non-empty `capabilities` array covering `task.capabilities`, `workerEligible` returns `false`.
2. **Blocking finding in `validatePlan` (`src/plan.mjs`)**:
   - When `fleet?.lanes` is provided alongside `workers`, overlay `capabilities: lane.capabilities` and `generalist: lane.generalist === true` onto matching workers (alongside `model`, `verifiedAt`, `freshnessDays`).
   - When `assignment.status === 'unassigned'`, the `no-eligible-lane` blocking finding must name the missing capability (e.g. `${task.id} has no eligible lane for ${(task.capabilities || []).join(', ') || task.taskType || 'the stated work'}`), and if lanes exist but lack declared capabilities (undeclared and not `generalist: true`), mention that undeclared non-generalist lanes are ineligible.
3. **Per-capability coverage in `src/lane.mjs` and `src/cli.mjs`**:
   - In `src/lane.mjs`:
     - Export `KNOWN_CAPABILITIES = Object.freeze(['core', 'ui', 'api', 'tests', 'perf', 'tail', 'docs', 'migration', 'research', 'review'])` (matching `TYPES` in `src/ladder.mjs`).
     - Export `laneCoverage(fleetOrLanes, capabilities = KNOWN_CAPABILITIES)` returning `{ coverage: { [cap]: boolean }, byCapability: { [cap]: string[] }, undeclared: string[], generalists: string[] }`:
       - Only considers lanes with `enabled !== false`, `ready !== false`, and `dispatchable !== false`.
       - A lane covers `cap` if `lane.generalist === true` or `(Array.isArray(lane.capabilities) && lane.capabilities.includes(cap))`.
       - `undeclared` lists agents whose lanes have neither non-empty `capabilities` nor `generalist === true`.
     - In `validateLane`, include `capabilities: Array.isArray(row.capabilities) ? row.capabilities : []`, `generalist: row.generalist === true`, and `coverage` (from `laneCoverage(found.fleet)`) on the returned result, and add a warning if the selected lane has neither `capabilities.length` nor `generalist === true`.
   - In `src/cli.mjs`:
     - In `cmd === 'lane'`, include `capabilities: r.lane?.capabilities || []`, `generalist: !!r.lane?.generalist`, and `coverage: r.coverage` in `--json` output, and print:
       - `capabilities: generalist (explicit opt-in)` when `r.lane?.generalist` is true, or `capabilities: <list>` / `capabilities: (none declared — ineligible for typed tasks)`
       - `coverage: <cap=yes/no ...>` across the project's lanes.
     - In `workplan` `fleetFor(plan)`, pass `capabilities: Array.isArray(lane.capabilities) ? lane.capabilities : []` and `generalist: lane.generalist === true` on both `fleet.lanes` and `workers`.

## Acceptance criteria
- [ ] a lane with no `capabilities` and no `generalist: true` flag is ineligible for any typed task
- [ ] a project whose lanes miss a task capability gets a blocking `no-eligible-lane` finding naming the capability
- [ ] `node src/cli.mjs lane <project>` prints per-capability coverage for the project and explicit generalist status
- [ ] explicit `generalist: true` opt-in satisfies capability matching and is visible in CLI output
- [ ] Existing tests and lint still pass

## How to verify
```bash
node --check src/plan.mjs src/lane.mjs src/cli.mjs
node --test test/lane-capabilities.test.mjs test/fleet-freshness.test.mjs test/plan.test.mjs
npm test
```

## Constraints
- No new dependencies.
- Do not commit `package-lock.json`.
