# Task: R3 — pilot one A2A review lane on codebuddy --a2a (OPERATOR DECISION before dispatch)

Type: review

## Goal
Run one real review through A2A next to the normal CLI review, and compare verdicts, before any lane
depends on A2A. Not dispatched until the operator approves: it changes live routing config and starts a
local network listener.

Files:
- data/runtimes.json
- docs/agents/fleet.json
- tasks/reviews/a2a-pilot-comparison-2026-12.md

## Plan (Orchestrator-owned config; worker writes only the comparison report)
1. Start codebuddy in A2A server mode on 127.0.0.1 with a bearer token stored in the provider vault
   (exact flag and port from `docs/research/a2a-2026-12.md`; codebuddy row says `--a2a` inbound mode).
2. `data/runtimes.json`: one allowlisted endpoint `codebuddy-a2a` → `http://127.0.0.1:<port>`, `tokenRef` to the vault entry.
3. `docs/agents/fleet.json`: add a second codebuddy lane `review (a2a)` with `runtime: "a2a"`, `a2a: "codebuddy-a2a"`,
   capabilities `["review"]`, not the default reviewer.
4. Pick one completed implementation; submit two review tasks for it: normal CLI codebuddy and the a2a lane.
5. Compare: same findings? verdict file valid? timing? write `tasks/reviews/a2a-pilot-comparison-2026-12.md`.

## Acceptance criteria
- [ ] Both reviews produce valid verdicts accepted by `readVerdicts`.
- [ ] The A2A review's artifacts were committed by the R1 bridge to its review branch.
- [ ] No token in any log, report, or coordination record.
- [ ] Comparison report with go / no-go for using A2A review lanes routinely.

## How to verify
```bash
node -e 'JSON.parse(require("fs").readFileSync("data/runtimes.json","utf8"))'
node src/cli.mjs hermes state --project agent2mind | grep -i a2a
```

## Constraints
- Loopback only. Remove the lane and stop the listener if the pilot fails.
- Depends on: R1, R2 merged; operator approval.
