# Review (read-only): supervisor S1 follow-up, headroom exhausted and unpinned currentModel switch (high-impact core)

Type: review. You write only a verdict file under tasks/reviews/; do not edit implementation files.
Range: `869bdc7..a34608e` on branch `agent/codex/assessment-reassess-loop-headroom` (codex wrote it). Brief it implements: tasks/assessment-reassess-loop-headroom.md. Your earlier verdict on the parent change, whose S1 this closes:
tasks/reviews/assessment-reassess-loop-fix-agy-review-2026-12-16.verdict.json. The diff is small: `snapshotReadyModels` becomes `snapshotReadyAgents` (adds `currentModel` and `headroomExhausted`) and the suspected-loss test in `tick()` gets three reasons.
Files: tasks/reviews/assessment-reassess-loop-headroom-agy-review-2026-12-17.verdict.json

Note: Hermes also started an automatic review gate on this branch (a84a994d38ec93e6). It did not review anything: codebuddy exited 0 with "429 Credits exhausted" and opencode and pi failed to start. Treat yours as the only independent review.

## Re-run your own probes against this head
1. Headroom: proposed agent's `capacity.tokenHeadroom` flips to `exhausted` with the capabilities hash unchanged, inside the cooldown, on a `qualified` dispatch-authorization job: reassessed on the next tick and moved to a fallback or blocked. `null`/missing headroom and a `busy` status must NOT reassess. Recovery (headroom back to ok) recomputes once.
2. Unpinned lane: `currentModel` switches away from `proposal.model` while the old model is still advertised: reassessed at once. A pinned lane must not be affected by a `currentModel` change.
3. **Multi-lane edge (my concern, judge the severity):** the pin map is `new Map(fleet.lanes.map((lane) => [lane.agent, lane.model]))`, keyed by agent only, while the proposal and shortlist entries carry a `lane` name. With two lanes for one agent, one pinned and one not, the last lane wins. Build that fleet, switch `currentModel`, and state whether it gives a false positive (one extra memoized check, harmless) or a false negative (the switch is missed until the cooldown ends). Say whether it should be keyed by `proposal.lane`.
4. **Robustness:** `fleet.lanes.map` runs inside `tick()`. Confirm `readFleet` always returns an array for `lanes` when `fleet.ok`, so a fleet file with a missing, null or non-array `lanes` cannot throw in the supervisor loop (compare the normalisation near line 879 with the unguarded `fleet.lanes.length` in `checkLocalEligibility`). Test a malformed fleet.
5. Storm guard: a persistent condition (exhausted for 20+ ticks, a model-switch the full check does not confirm, a verified unadvertised pin) runs the full eligibility check once per job and key, not every tick. Check the three memo keys (`:headroom-exhausted`, `:proposal-unconfirmed`, `:model-switched`), their precedence (headroom first), that memo entries are evicted when the job changes, and that alternating snapshots do not grow memory without bound. Check the `fleetPins` per-tick cache is keyed correctly and cannot serve a stale fleet after `fleet.hash` changes.
6. Regression: every earlier trigger still fires (fleet change, registry version, TTL, capacity freed, eligible-set change, named override, lost proposed model); report-key and race-check behaviour untouched; the 14 earlier reassess-loop tests and 272 assessment tests pass.
7. Cost: report the steady and divergent per-tick medians at 200 qualified jobs (codex reports 5.59 to 5.53 ms and 5.62 to 5.61 ms) and confirm they do not rise.
8. Tests: 6 new tests (orchestrator: 6/6, 3 fail on main's assessment.mjs, 3 are guard cases that pass on both), full suite 2954/2954.

## Output
Verdict JSON: verdict accept|reject, findings (blocking/should-fix/note), checks performed, unverified areas.
