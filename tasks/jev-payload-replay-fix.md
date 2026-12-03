# Task: JE2b — the payload log follows the coordination log's isolation (tests wrote to the real state dir)

Type: core

## Goal
JE2 (`agent/codex/jev-payload-replay`, ac769ad) passed its gate (opencode accept, notes only). But running `npm test` from
its worktree wrote **14 fixture lines** (`"task":"Implement parser"`, `taskId: null`) into the real
`~/.config/agent2mind/jev-payloads.jsonl`. `payloadLogPath()` (src/jev.mjs ~21) uses `STATE_DIR` unless
`AGENT2MIND_JEV_PAYLOADS` is set. The existing tests that call `checkDecision` (7 files) isolate the coordination log,
not this new file. The coordination log has no such lines, so the existing isolation works and the payload log must follow it.
(The lead removed the 14-line file.)

Files:
- src/jev.mjs
- src/cli.mjs
- test/jev.test.mjs

## Scope
1. Resolve the payload log from the same source as the coordination record of that check:
   - `AGENT2MIND_JEV_PAYLOADS` set: use it (`off` disables), as now;
   - else `AGENT2MIND_COORDINATION === 'off'`: disabled;
   - else `coordination.recordOptions.file` given: `path.join(path.dirname(file), 'jev-payloads.jsonl')`;
   - else the directory of `defaultCoordinationLog()` (`src/coordination.mjs`, honours `AGENT2MIND_COORDINATION_LOG`).
   Export `defaultCoordinationLog` from `src/coordination.mjs` only if it is not already exported; if that needs an edit
   outside Files, compute the same path in jev.mjs from the same env vars instead.
   `jev replay` reads from the same default path.
2. N1 (opencode): CLI usage says `--limit` is capped at 20.
3. N3 (opencode): replay prints each row as it completes (not only at the end).

## Acceptance criteria
- [ ] Test: with `AGENT2MIND_COORDINATION_LOG` pointing at a temp dir and no payload override, the payload line lands in
      that temp dir, not in STATE_DIR.
- [ ] Test: `AGENT2MIND_COORDINATION=off` → no payload file written.
- [ ] Regression check: the verify block below leaves no `~/.config/agent2mind/jev-payloads.jsonl`.
- [ ] JE2 tests still pass; `npm test` green.

## How to verify
```bash
rm -f ~/.config/agent2mind/jev-payloads.jsonl.probe; test ! -e ~/.config/agent2mind/jev-payloads.jsonl
node --check src/jev.mjs && node --check src/cli.mjs
npm test
test ! -e ~/.config/agent2mind/jev-payloads.jsonl && echo "no real payload file"
```

## Constraints
- Base: `agent/codex/jev-payload-replay`. No changes outside Files. No new dependencies. The key never appears in the file or output.
