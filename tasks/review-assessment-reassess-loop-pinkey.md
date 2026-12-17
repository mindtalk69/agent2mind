# Review (read-only): supervisor M1 pin-key fix (high-impact core)

Type: review. You write only a verdict file under tasks/reviews/; do not edit implementation files.
Range: `86a1e85..ede46ab` on branch `agent/codex/assessment-reassess-loop-pinkey` (codex wrote it). Brief it implements: tasks/assessment-reassess-loop-pinkey.md. Your earlier verdict, whose should-fix (M1) this closes:
tasks/reviews/assessment-reassess-loop-headroom-agy-review-2026-12-17.verdict.json. The diff is small: the `fleetPins` block in `tick()` now builds, per agent, `{ pinned, byLane }` and looks up the proposal's lane.
Files: tasks/reviews/assessment-reassess-loop-pinkey-agy-review-2026-12-17.verdict.json

## Re-run your own probes against this head
1. Your original reproduction: one agent with two lanes in both orders (unpinned `core` before pinned `review`, and the reverse). With the proposal on the unpinned lane, a `currentModel` switch inside the cooldown reassesses at once in BOTH orders. With the proposal on the pinned lane, a `currentModel` switch starts no eligibility check at all.
2. Semantics: `pinned = !!lane.model` (null, empty string and missing are unpinned) matches what the previous code and `checkLocalEligibility` treat as pinned (`lane.model || agent.currentModel`). Check a lane with `model: ''`.
3. Lookup rules: `namedLane` is a non-empty string `proposal.lane`; then `byLane.get(proposal.lane)`, else the agent-wide `pinned`. Probe: duplicate lane names where one is pinned (any pin governs); a proposal naming a lane that no longer exists in the fleet (`undefined`, so no `model-switched` check: judge whether that is right, given that a lane rename changes `fleet.hash` and already reassesses); a proposal lane `''` against named lanes; an agent absent from the fleet.
4. Cache: the lookup is built once per `fleet.hash` per tick and not per job. A fleet change between ticks (new hash) rebuilds it; two jobs with different projects (different fleets) in one tick never share a stale map.
5. Regression: the headroom-exhausted and proposal-unconfirmed reasons and their precedence, the memo keys, the cooldown, the report key and the race check are untouched in the diff; the 20 earlier reassess-loop and headroom tests and the 277 assessment tests pass.
6. Cost: steady and divergent per-tick medians at 200 qualified jobs (codex reports 5.83 to 5.68 ms and 5.77 to 5.54 ms); confirm they do not rise, and that the per-hash build is not per job.
7. Tests: 5 new tests (orchestrator: 5/5, cases 1, 3 and 4 fail on main's assessment.mjs, 2 and 5 pass on both), full suite 2971/2971. Judge whether any case is vacuous (would pass with the old keying by accident).

## Output
Verdict JSON: verdict accept|reject, findings (blocking/should-fix/note), checks performed, unverified areas.
