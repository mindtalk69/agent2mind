# adk-pilot advisory reviewer — evaluation window

Operator decision 2026-12-05: evaluate the A2A advisory reviewer `adk-pilot` over the **next 10 gates or until
2026-12-19, whichever comes first**, then decide: keep advisory, promote to a blocking reviewer, or retire
(stop the service, disable the lane, keep the A2A code).

Setup at start: Azure OpenAI (fender-2765, Responses API), gpt-6.1-sol with fallback gpt-6-astra, loopback
with bearer auth. The window counts from the first gate after AR6 (advisory reviews no longer JEV-held) is
merged.

## Baseline (before the window, on Gemini)
| Gate | Model | Result | vs CLI reviewers |
|---|---|---|---|
| AR2-fix | gemini-4-hydrogen | accept, no findings | agrees (opencode + muse accept) |
| AR3 | gemini-4-hydrogen | accept, N1 empty a2a name, N2 dispatcher overwrite | agrees; found 2 real issues the CLI reviewers missed (fixed in AR5) |
| AR5 | gemini-4-hydrogen | none: JEV-held, cancelled at decision | — |
| AR4 | gemini-4-hydrogen | none: remote "Agent execution failed" | — |
| RP1 | gemini-4-hydrogen | none: JEV-held, cancelled at decision | — |

## Window
| # | Date | Gate (task) | Model that answered | adk-pilot result | CLI reviewers | Unique real findings | Time |
|---|---|---|---|---|---|---|---|
| 1 | 2026-12-05 | RP1-notes (router-pin-notes) | gpt-6.1-sol | accept, no findings | opencode accept (N1, N2 notes) | 0 | 24 s |
| 2 | 2026-12-05 | AR6-notes (advisory-review-notes) | gpt-6.1-sol | accept, no findings | agy accept, no findings | 0 | 25 s |
| 3 | 2026-12-05 | RR1 (reviewer-role-audit) | gpt-6.1-sol | accept, no findings | opencode accept (N1-N3 notes) | 0 | 29 s |
| 4 | 2026-12-05 | RR2 (reviewer-role-audit-notes) | gpt-6.1-sol | accept, no findings | opencode accept with S1 should-fix (tests read the real 50 MB journal) + N1-N2 | 0 (missed S1) | 28 s |
| 5 | 2026-12-05 | RR2-fix (reviewer-role-audit-notes-fix) | gpt-6.1-sol | accept, no findings | opencode accept, no findings | 0 | 25 s |
| 6 | 2026-12-05 | T21 (orchestrator-contract-neutral) | gpt-6.1-sol | accept, no findings | opencode accept with S1 (CLAUDE.md intro) + S2 (README Opus/Sonnet) | 0 (missed S1, S2) | 24 s |
| 7 | 2026-12-05 | T9-docs (docs-catchup-2026-12-05) | gpt-6.1-sol | accept with S1 (HANDOFF advisory rule inverted) | opencode accept with the same S1 + N1-N2 | 0 (S1 shared with opencode) | ~25 s |
| 8 | 2026-12-05 | T21-fix (orchestrator-contract-neutral-fix) | gpt-6.1-sol | accept, no findings | opencode accept (N1 PRD row) | 0 | ~25 s |
| 9 | 2026-12-05 | T9-docs-fix (docs-catchup-2026-12-05-fix) | gpt-6.1-sol | accept, no findings | opencode accept (N1-N2 notes) | 0 | ~25 s |

## Decision criteria
- **Keep / promote**: answers on most gates (unavailable ≤ 2 of 10) and finds real issues the CLI reviewers
  miss on at least 2 gates, with no false blockers.
- **Retire**: mostly agrees with nothing new, or unavailable on more than 3 of 10.
- A real external A2A agent can replace it on the same lane at any time.

## Decision (operator, 2026-12-05)
Retire after gate 10. After 9 gates: answered 9/9 (~25 s), 0 unique findings, 3 real issues missed (RR2 S1,
T21 S1, T21 S2), 1 shared (T9 S1); keep/promote needs at least 2 unique findings, which gate 10 cannot reach.
Retire = stop and disable `adk-pilot-reviewer.service`, disable the `review (advisory)` lane in
`docs/agents/fleet.json` (keep the A2A code and the lane entry for a future external A2A agent).

## Closed 2026-12-05 — retired at 9 gates (operator)
Gate 10 could not change the outcome, so the evaluation closed at 9 gates. `adk-pilot-reviewer.service` stopped and
disabled (`systemctl --user`); fleet lane `review (advisory)` set `enabled: false`; gates now pick no advisory
reviewer. Kept: the A2A runtime adapter and gateway code, the roster entry, the lane entry (for a future external
A2A agent), `~/adk-pilot/` and its vault binding. To revive: `systemctl --user enable --now adk-pilot-reviewer.service`
and set the lane `enabled: true`.
