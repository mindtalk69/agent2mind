# Independent review — dsh fleet-audit follow-ups (T10a+)

Reviewer: codebuddy/hy3
Base `4e5fa45` · Head `04dfd5b` · branch `agent/dsh/fleet-audit-followups`
Brief: `tasks/agent-dsh-fleet-audit-followups.md` · rules: AGENTS.md "Current direction" #10 + `.agents/skills/karpathy-guidelines/SKILL.md`.

## Verdict

**Accept.** No blocking or should-fix findings; one note (N1). Every item in the brief is implemented and verified; the four karpathy rules are respected (changes are surgical and trace to the brief; no speculative abstractions; success criteria verified, not assumed).

Diff inspected: 4 files, +140/-31 (`src/capacity.mjs`, `src/cli.mjs`, `src/fleet-audit.mjs`, `test/fleet-audit.test.mjs`). No implementation file was touched by this review.

## Checks performed and results

| Check | Result |
| --- | --- |
| `node --check src/fleet-audit.mjs && node --check src/capacity.mjs && node --check src/cli.mjs` | 3/3 pass |
| `node --test test/fleet-audit.test.mjs` | 22 tests, 22 pass, 0 fail |
| `npm test` | 1255 tests, 1255 pass, 0 fail, 0 skipped |
| `node src/cli.mjs audit agent2mind` | exit 0; 10 lanes · 5 ok · 2 stale · 3 not routable · flags changed `2026-11-28T10:37:13.691Z` |
| Read-only check (`git status` before/after audit) | identical, clean — audit wrote no worktree file |
| Boundary probe (direct `auditFleet` calls) | equal → `block`; before → `info`; after → `block`; no flag time → `block` |

### Real audit output (`node src/cli.mjs audit agent2mind`)

```
# Fleet audit — agent2mind

Generated 2026-11-28T12:26:40.251Z · agent evidence 2026-11-28T12:25:52.955Z

Summary: 10 lanes · 5 ok · 2 stale · 3 not routable · flags changed 2026-11-28T10:37:13.691Z

| codex / core implementation | gpt-6.2-sol | gpt-6.1-sol | gpt-6.1-sol (agent-codex-review-gate-fix2) 2026-11-28 09:40 | matched (artificial-analysis, openrouter, modelgrep) | ok |
...
## codex / core implementation — ok
- **pin-live-drift** (warn): pinned gpt-6.2-sol differs from live gpt-6.1-sol; lane flags pass a model flag for gpt-6.2-sol, so the pin is enforced
- **pin-used-drift** (info): last run 2026-11-28T09:40:43.365Z on agent-codex-review-gate-fix2 used gpt-6.1-sol, not the pinned gpt-6.2-sol (run 2026-11-28T09:40:43.365Z predates the last flag change 2026-11-28T10:37:13.691Z)
```

Codex is no longer stale from the 09:40Z run, which is the stated goal of the brief.

### Brief-item walkthrough

1. **`flagsChangedAt` newest-of + missing file.** `src/cli.mjs:208-212` parses `found.fleet.updated` (finite only) and `fs.statSync(P.ENV_FILE).mtimeMs` in a `try/catch` (missing contributes nothing), then takes `Math.max`. `P.ENV_FILE` comes from `src/paths.mjs:10` (`STATE_DIR/env.sh`), not a hard-coded home path. Real inputs confirmed: `fleet.updated = 2026-11-28T05:53:27.478Z`, env mtime = `2026-11-28T10:37:13.691Z`; the audit prints the newer env time. `auditFleet` accepts ISO or ms via `timestampOrNull` (`src/fleet-audit.mjs:32-37`); both shapes are covered by tests (`test/fleet-audit.test.mjs:142,163`).
2. **Before/at/after and boundary.** `src/fleet-audit.mjs:275-284` uses strict `runAt < flagsChangedAt`. Direct probes with `run.at` one ms before, exactly equal to, and one ms after `flagsChangedAt` gave `info`, `block`, `block` respectively. With no flag time supplied the run stays `block` (old behavior preserved for existing callers). The `info` run does not make the verdict stale (`codex` → `ok` in the real audit).
3. **Time in detail and Markdown.** Every `pin-used-drift` detail now begins `last run <at> on <branch>` (`src/fleet-audit.mjs:281`), and the Markdown "Last run used" cell appends `utcMinute(last.at)` at minute precision (`src/fleet-audit.mjs:357-360,377`); test asserts `2026-11-28 09:40`.
4. **`laneFreshness` codes additive.** `src/capacity.mjs:318-332` adds `codes` parallel to `reasons` with all five codes; reason strings are byte-for-byte unchanged. Callers grepped and unaffected: `src/plan.mjs:399,631,909,937` (read `.stale`/`.reasons`), `src/cli.mjs:159,161,174-175`, `src/fleet-audit.mjs:262`, plus `test/fleet-freshness.test.mjs` and the new equivalence test. No whole-object deep equality on the freshness result exists.
5. **`verification-invalid` separate.** `src/fleet-audit.mjs:290-299` maps by code with `missing` checked before `invalid`/`old`; invalid/future `verifiedAt` now yields a distinct `verification-invalid` warn and is added to `hasVerification` (`:319`), so verdict stays `stale`. Test covers both `invalid` and future timestamps and asserts no `verification-missing` is emitted.
6. **`cutoffMs` narrowed, `--since` intact.** `src/fleet-audit.mjs:18-24` now accepts only a day count or undefined. `src/cli.mjs:194-195` converts `--since` to `Number` (or undefined) before calling `dispatchRuns`, so `--since N` still means N days. The added test confirms default 14 days, `since: 60`, and that a string shape falls back to the default.
7. **Audit writes nothing.** Only a read `statSync` was added; no `writeFile*`/`appendFile*` appears in the audit path. Worktree was clean before and after the real audit.

## Findings

### N1 (note) — exact-boundary equality is correct but not locked in by a test

`test/fleet-audit.test.mjs:133,155` covers "strictly before" (`info`) and "after" (`block`) but not `run.at === flagsChangedAt`. The implementation's strict `<` (`src/fleet-audit.mjs:277`) is correct, and my direct probe at `run.at = flagsChangedAt = 2026-11-28T10:37:13.000Z` returned `block` with no "predates" text. Scenario: a future refactor changing `<` to `<=` would flip a run dispatched at the exact flag-change instant from `block` to `info` and silently downgrade genuine drift. Adding one equality case to the existing "at or after" test would pin the boundary. Non-blocking; the lead's boundary check passes as implemented.

## Areas not verified

- The pre-existing module-level `scanAll()` in `src/cli.mjs:41` (explicitly out of scope per the brief and the PRD note) was not re-audited for its `cli-models.json` write behavior; only the audit-specific code path was checked for writes.
- No external network or live dispatch was exercised (constraint); external-evidence status in the real audit comes from the local registry snapshot only.
- `--since` was validated through the committed unit tests and CLI parsing logic, not by running a second real `audit` invocation with an explicit `--since` argument.
