# Task: JE2 — keep what JEV was sent, and replay it to measure drift

Type: core

## Goal
JV1 (`docs/research/2026-12-04-jev-codex-scoring.md`) found that JEV's answers drift. The same payload sent twice
minutes apart scored confidence 0.03, then 0.08. A codebuddy review accepted on Dec 3 (0.82/0.76/0.83) escalates today
(0.53/0.00/0.70). We cannot tell input change from JEV change, because the exact payload is not kept: the
request event stores only an evidence hash. Before anyone tunes thresholds, we need the payload kept and a replay
that compares old and new answers. This task changes no routing behaviour.

Files:
- src/jev.mjs
- src/cli.mjs
- test/jev.test.mjs

## Scope
1. **Keep the payload.** In `checkDecision` (`src/jev.mjs`), after a completed reply, append one line to
   `$AGENT2MIND_STATE/jev-payloads.jsonl` (resolve it the way `src/coordination.mjs` resolves its state dir; env override
   `AGENT2MIND_JEV_PAYLOADS`, value `off` disables). Write it mode 0600. Fields:
   `{ ts, taskId, agent, correlationId, sha256, sizes: { task, decision, candidates, evidence, total }, payload, result: { verdict, level, probability, confidence, inScope } }`.
   `payload` is the exact JSON body sent, **without** the authorization header (the key is never in the body; assert it
   in a test). Keep the file bounded: when it passes 500 lines, rewrite it with the newest 400 (atomic rename).
   A write failure must not fail the check (log one stderr line).
2. **Sizes on the event.** Add `sha256` and `sizes` to the `jev.check.completed` event data.
3. **Replay.** `node src/cli.mjs jev replay [--limit N] [--task <id>] [--dry]`: reads the newest N (default 5, max 20)
   payload lines, re-sends each **unchanged** through the same HTTP call (factor the fetch-and-parse out of `checkDecision`
   so both use it; replay must not record coordination events or append payload lines). It prints one row per payload:
   `taskId agent | old verdict/level/prob/conf/inScope | new … | Δconf ΔinScope`, then mean |Δconf| and how many verdicts
   or levels flipped. `--dry` prints what would be sent (sizes and sha only) and makes no call.
4. No timer or scheduler. Whether to run replay nightly is the operator's decision.

## Acceptance criteria (each a test, with a stubbed fetch)
- [ ] A completed check appends one payload line with the fields above; the file is mode 0600; the body has no key.
- [ ] `AGENT2MIND_JEV_PAYLOADS=off` → nothing written; a write error → check still returns its result.
- [ ] 501 lines → file trimmed to the newest 400.
- [ ] `jev.check.completed` data carries `sha256` and `sizes`.
- [ ] Replay sends the stored payload byte-for-byte, writes no coordination event and no payload line, and reports
      deltas and flips correctly; `--dry` makes no fetch call.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/jev.mjs && node --check src/cli.mjs
node --test test/jev.test.mjs
npm test
node src/cli.mjs jev replay --dry --limit 3
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. The key never appears in the file, in events or in output.
- Do not change the accept rule or any JEV threshold.
