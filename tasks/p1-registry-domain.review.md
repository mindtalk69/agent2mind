# Review: P1 — registry domain (Target + Model + Binding)

Type: review

## Goal
Independently review branch `agent/codex/p1-registry-domain` against the P1 brief. Report blocking findings, nonblocking suggestions, checks performed and unverified areas. Do not modify implementation files.

Base: `main` (11be16b)
Head: `agent/codex/p1-registry-domain` (387af1f)
Implementer: codex / gpt-6.1-sol
Reviewer: muse / muse-spark-1.3 (different model family)

Files:
- src/provider-registry.mjs
- test/provider-registry.test.mjs
- package-lock.json

## What P1 had to deliver
- `Target = {id, account, home, providersPath, statePath, appliesItself}`
- `Model = {id, providerId, deployment, wireApi, source, verifiedAt}`
- `Binding = {agent, target, mode: native|provider, providerId, modelId, fallback[]}`
- load/save for targets, models and bindings
- migration of existing `strategy.agents[*].provider` entries to the default target, idempotent
- pure resolve helpers the adapters will use in P2
- no code path renders outside the resolved target home
- existing provider tests still pass

## Scope boundary
In scope: only src/provider-registry.mjs, src/provider-kinds.mjs, test/provider-registry.test.mjs.
Anything else changed in the branch is a scope finding — including a generated package-lock.json.

## How to verify
```bash
cd /home/mlk/agent2mind
git diff main...agent/codex/p1-registry-domain
git log --oneline main..agent/codex/p1-registry-domain
cd /home/mlk/.worktrees/agent2mind/agent-codex-p1-registry-domain && npm test
```

## What to check
- [ ] Legacy behaviour: a strategy with no bindings resolves exactly as before
- [ ] Migration is pure (does not mutate input) and idempotent
- [ ] Explicit bindings win over migrated ones, including explicit native
- [ ] Target path helpers reject escapes and relative homes
- [ ] `resolveProvider` keeps its return shape for existing callers
- [ ] Model/provider/binding validation rejects malformed records
- [ ] The new tests assert behaviour, not implementation details
- [ ] Out-of-scope files changed (package-lock.json) are flagged
- [ ] Anything claimed but not actually verifiable is called out

## Acceptance criteria for the review
- [ ] Every finding is labelled blocking or nonblocking, with file and line
- [ ] Checks performed are listed with the exact commands and their real output
- [ ] Unverified areas are stated (for example: adapters still use HOME until P2, so "no render outside target home" is only structurally guaranteed here)
- [ ] No implementation file is modified

## Constraints
- Read-only: do not edit, commit or push anything

## Recorded review outcome (2026-11-21)
- **Reviewer:** `muse` (`muse-spark-1.3`, `agent/muse/p1-registry-domain-review`)
- **Outcome:** `accept` (0 blocking findings, 8 nonblocking observations `N1`–`N8`; `N2`/`N3`/`N4` addressed in P2 `49674a4`)
- **Diff verified:** `src/provider-registry.mjs` (+156 lines), `test/provider-registry.test.mjs` (+46 lines); generated `package-lock.json` dropped in `b33b763`

- Quote the real test output; do not summarise it as "tests pass" without the count
