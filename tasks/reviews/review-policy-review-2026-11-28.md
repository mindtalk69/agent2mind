# Review: reviewer pool selection (dsh, branch `agent/dsh/review-policy`)

- **Verdict: ACCEPT** (no blocking findings; three notes)
- Reviewed: base `289541a` → head `1a97a4e` (2 added files, +288/−0).
- Reviewer: codebuddy/hy3, independent of the implementer (dsh's first core task in this project). Read-only review; only the two report files were written.
- Brief: `tasks/agent-dsh-review-policy.md` (present in this worktree, committed on main at `289541a`), plus AGENTS.md "Current direction" rule 10 and `.agents/skills/karpathy-guidelines/SKILL.md`.

## What the change does

Adds a standalone pure function `pickReviewers()` (`src/review-policy.mjs:91-139`) and 11 tests (`test/review-policy.test.mjs`). The function filters fleet lanes to enabled+ready `review` lanes minus the implementer (`:15-29`), forces the `reviewerRole` agent to the front when eligible (`:94`, `:102-104`), counts 2 reviewers for `impact: 'high'` or `capabilities: ['security']` and otherwise `minReviewers` (`:96-100`), picks the second reviewer by a provider/family diversity score (`:51-58`, `:109-123`), and returns `{ reviewers: [{agent, model, why}], shortfall, reasons }` with a reported shortfall (`:125-138`). No imports, no I/O, no clock/environment reads; all inputs are guarded before use.

## Lead-note checks

1. **Rule 1 — eligible pool, implementer excluded.** `:15-29` drops non-objects, `enabled === false`, `ready === false`, lanes without a `review` capability, the implementer's agent, and duplicate agents. Test 1 asserts implementer `dsh` is excluded; test 6 asserts disabled/not-ready/core-only lanes are skipped.
2. **Rule 2 — role reviewer first.** `:94` normalizes a string or `{agent}` role, `:103` finds it in the eligible pool; test 2 asserts it is first and its `why` matches `/reviewer role/`; test 3 asserts fallback to the first eligible lane when the role itself is ineligible.
3. **Rule 3 — count.** `:97-100` implements `high || security → highImpactReviewers (default 2)`, else `minReviewers (default 1)`; tests 4, 5 and 9 cover high-impact, security-only, all three overrides, and `minReviewers: 0`.
4. **Rule 4 — second reviewer diversity.** `:51-58` scores a different known provider above a different derived family; `:112-121` selects the highest-scoring remaining lane for position 1. Test 4 asserts a different provider wins and test 8 asserts model-family fallback when providers are absent.
5. **Rule 5 — shape, never throws, shortfall visible.** The result shape is built at `:130-138`, shortfall at `:125-128`. Tests 7, 10 and 11 cover shortfall-with-reason, duplicate-agent shortfall and malformed input (six inputs, all `doesNotThrow`). Static inspection found no import, file, env, clock or network access; the only property reads are behind `isObject`/`Array.isArray`/`text` guards.
6. **Real `docs/agents/fleet.json` lane shape.** The probe against the checked-in file produced eligible lanes `[muse, agy, dsh, codebuddy]` (kimi/grok/opencode are `ready: false`, codex/qwen/copilot lack `review`). A high-impact task with implementer `dsh` and role `codebuddy` returned `[codebuddy, muse]`, shortfall 0, and the security task with implementer `codebuddy` returned `[muse, agy]` — real lanes carry no `provider` field, so the model-family fallback is used as designed.
7. **Purity / scope.** `git diff --name-status 289541a 1a97a4e` lists only the two briefed files. No `assessment.mjs`, `plan.mjs`, `server.mjs`, `roles.json` or `fleet.json` change; no new dependencies (package.json untouched).
8. **Karpathy rule 10.** Think-before-coding is recorded in the module header's purity/degradation assumptions; the code is small and single-purpose (139 lines including JSDoc), changes are surgical (two new files only), and success criteria are executable tests. No speculative configurability beyond the brief's own `minReviewers`/`highImpactReviewers` parameters.

## Findings

### Blocking

None.

### Notes

- **N-1 — `reviewerRole` is agent-id-only; a `roles.json` reviewer object is silently ignored.** `src/review-policy.mjs:11-12` and `:94` accept only a string or `{agent}`; `:103` compares it to `lane.agent`. The real `data/roles.json` reviewer is `{ provider: 'kimi', model: 'kimi-k2.7-code', reviewerPolicy: 'disabled' }` — it has no `agent` field. **Scenario:** if a caller passes `roles.roles.reviewer` directly (the natural reading of "the `reviewerRole` agent from roles.json"), `agentOf()` returns null, rule 2 never fires, and the first eligible lane (`muse`) is returned with `why: 'first eligible review lane'`. This is a note, not a defect in the brief's contract: the JSDoc (`:86`) declares `reviewerRole` to be an agent id, and even the string `'kimi'` is ineligible here because the kimi lane is `ready: false`, so AGENTS rule 4 would fall back to the next eligible lane anyway. Worth confirming the eventual caller resolves role → agent id explicitly.
- **N-2 — missing/null readiness is treated as eligible.** `src/review-policy.mjs:21` skips only literal `false`. **Scenario:** a lane `{ agent: 'x', model: 'x-1', capabilities: ['review'] }` with no `ready` key can be the sole reviewer on a high-impact task with `shortfall: 0` even though its readiness is unknown. This matches the repo's existing convention (`src/lane.mjs:14` uses `lane.ready !== false`) and every real fleet lane sets an explicit boolean, so it does not affect the current fleet.
- **N-3 — an identical-provider pair is still reported as a complete review pair.** `src/review-policy.mjs:51-58`, `:110-123`, `:125-128`. **Scenario:** a high-impact task with two eligible lanes both carrying `provider: 'anthropic'` and the same model family selects both, gives the second `why: 'second eligible review lane'`, and reports `shortfall: 0`. Rule 4 says the second reviewer "prefers" a different provider, so best-effort is a defensible reading; if the lead intends two genuinely independent reviewers as a hard requirement, this condition should be surfaced in `shortfall`/`reasons` instead.

## Checks performed

| Check | Command | Result |
| --- | --- | --- |
| Syntax | `node --check src/review-policy.mjs` | pass |
| Brief's focused tests | `node --test test/review-policy.test.mjs` | **11 tests, 11 pass, 0 fail** (117 ms) |
| Full suite | `npm test` | **1092 tests, 1092 pass, 0 fail** (43.4 s) |
| Real-shape probe | inline `node --input-type=module` loading `docs/agents/fleet.json` and calling `pickReviewers` with 4 scenarios | eligible lanes `[muse, agy, dsh, codebuddy]`; high-impact/role `codebuddy` → `[codebuddy, muse]`; security → `[muse, agy]`; spec-shape results as expected |
| Scope | `git diff --name-status 289541a 1a97a4e` | exactly 2 added files; no implementation file touched by this review |
| Brief verification | `test -s` + JSON parse of verdict file (after writing both reports) | pass |

## Areas not verified

- No caller consumes `pickReviewers` yet (`grep` over `src/`, `test/` found references only in the new module and its tests); end-to-end wiring into dispatch/assessment is out of scope and untested.
- No live provider/model verification: diversity relies on the caller-supplied `provider` or on parsing the `model` string; real `fleet.json` lanes have no `provider` field, so only the family fallback was exercised. No network calls, no Artificial Analysis/modelgrep lookups.
- No server was started; ports 7317/7417 were not touched.
- No property-based/fuzz harness beyond the six malformed inputs in test 11; exotic proxies/getters that throw on property access were not tested.
- Role-first behavior against the actual `data/roles.json` object was probed (see N-1) but not integrated: `roles.reviewer.reviewerPolicy` is currently `disabled`, so no live reviewer selection depends on it today.
