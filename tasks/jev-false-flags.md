# Task: JE3 — remove two false flags that make JEV doubt codex

Type: core

## Goal
Since 2026-12-03, JEV has escalated every codex routing check (confidence 0.00–0.16) while codex delivered every
task. On 2026-12-04 three live calls on the stored WQ1 payload (`worker-question-class` in
`~/.config/agent2mind/jev-payloads.jsonl`) found the cause. The evidence for the codex row, and no other
candidate, carries two false facts:

1. `observedModel: "codex-auto-review"`, `modelMatch: "differs"`, and catalog check `configuration:fail`.
   `codex-auto-review` is codex's built-in review pass, not the worker model. Session logs today: `gpt-6.2-sol` 125
   turns, `codex-auto-review` 277. `src/fleet-audit.mjs` already skips it (`CODEX_AUXILIARY_MODELS`, line 11, used
   ~154). `spendFromSessions` in `src/health.mjs` (~128-167) does not, so `lastModel` is usually the review pass.
   That value flows to `capabilities.agents[].observedModel` (src/capabilities.mjs ~255) and to the registry's
   `modelMatch` and `configuration` check (src/capability-registry.mjs ~418).
2. `conflictingFacts: ["artificial_analysis_intelligence_index"]` and `contradictions:fail`. Snapshot
   `snapshot-514f4551df66.json`, model `gpt-6-2-sol-high`:
   - `source: artificial-analysis, origin: artificial-analysis, value 55, benchmarkVersion v5`;
   - `source: openrouter, origin: artificial-analysis, value 57, benchmarkVersion null` (a republished, older copy).

   `resolveField` (src/capability-registry.mjs ~97-120) sets `conflict = values.size > 1` over every reported
   value, so one origin seen twice counts as a contradiction.

The same payload with both facts corrected: best 0.91, confidence 0.83, safe 0.70, which passes the accept rule. As
sent: risky 0.37 / best 0.34, confidence 0.03, safe 0.45. The ranking text made no difference.

Files:
- src/health.mjs
- src/capability-registry.mjs
- src/fleet-audit.mjs (only if the constant must move; see 1)
- test/health-observed-model.test.mjs (new)
- test/capability-registry.test.mjs

## Classification and review
- Incorrect-result impact: high. These facts drive the JEV routing check for every agent. Two independent
  reviewers.
- Base: main.

## Scope
1. **Helper models are not the observed model.** In `spendFromSessions`, a model listed in
   `CODEX_AUXILIARY_MODELS` still counts in `acc.models` (keep the spend view honest), but it never becomes
   `lastModel` / `lastAt` for the `codex` agent. Import the constant from `src/fleet-audit.mjs`. If that import
   creates a cycle, move the constant to `src/agents.mjs` and re-export it from fleet-audit.mjs under the same name,
   so its existing users keep working. Do not hard-code the string a second time. An agent whose only models are
   auxiliary gets `lastModel: null`, which means unknown, not differs.
2. **One origin is one voice.** In `resolveField`, group reported values by `origin` (after the existing
   republish re-mapping). Within one origin, the origin's own observation (`source === origin`) is that origin's
   value. A republished copy with a different value does not create a conflict when the origin itself reported.
   Record it as `f.republishedDiffers = [{ source, value }]` (empty array or absent when none).
   - When the origin did not report itself and two republishers of it differ, it stays a conflict: there is no
     authority to prefer.
   - Different origins with different values stay a conflict, exactly as today.
   - `f.value`, `f.benchmarkVersion` and `f.expiresAt` come from the origin's own observation when it exists.
3. Make no other change to `catalogChecks`, `modelMatch` or the JEV request; correct facts are enough.

## Acceptance criteria (each a test)
- [ ] Codex session JSONL fixtures with `turn_context` models `gpt-6.2-sol` (earlier) and `codex-auto-review`
      (later) → `byAgent.codex.lastModel === 'gpt-6.2-sol'`, and `models['codex-auto-review']` is still counted.
      Point `HOME` (or the session-dir helper) at a temp dir; do not read the real home.
- [ ] Only `codex-auto-review` turns → `lastModel === null`.
- [ ] Another agent whose model happens to be named like a non-auxiliary model is unaffected.
- [ ] Field with AA self-reported 55 (v5) and an openrouter copy with origin AA reporting 57 → `conflict === false`,
      `value === 55`, `benchmarkVersion === 'v5'`, `republishedDiffers` lists openrouter 57. The registry
      `contradictions` check passes.
- [ ] Two republishers of the same origin, origin absent, values 55 and 57 → `conflict === true`.
- [ ] Two different origins, values 55 and 57 → `conflict === true` (regression).
- [ ] Existing registry tests pass (`test/capability-registry.test.mjs`, `test/registry-review-fixes.test.mjs`);
      `npm test` green.

## How to verify
```bash
node --check src/health.mjs && node --check src/capability-registry.mjs
node --test test/health-observed-model.test.mjs test/capability-registry.test.mjs test/registry-review-fixes.test.mjs
npm test
```

## Out of scope
- JEV thresholds, the accept rule, the objects rule, a routine policy.
- Other agents' auxiliary models; add them to the list only when one is observed.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
