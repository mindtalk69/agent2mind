# Independent review — fleet-audit-followups (dsh, head 04dfd5b)

- task: fleet-audit-followups
- plan: tasks/agent-dsh-fleet-audit-followups.md (brief, on main)
- base: 4e5fa45, head: 04dfd5b (read-only review; only the two report files written)
- difficulty: moderate
- impact: moderate (audit severity downgrades blockers to info; a wrong call hides real drift)
- model: Sonnet-equivalent review
- worker: dsh / deepseek-v4-pro
- reviewer: muse (this report — independent session, own probes, own verdict)
- files: src/fleet-audit.mjs, src/capacity.mjs, src/cli.mjs, test/fleet-audit.test.mjs
- delegation: n/a (review task)
- JEV: unavailable (no JEV tool in this session; diff-gate style checks done by hand)
- Hermes: n/a
- external: unavailable (no network per constraints)
- skills: karpathy-guidelines (read; used as the rule-10 lens below)

## Verdict: ACCEPT — no blocking findings

The branch implements all four brief items, stays inside the four listed files, follows
karpathy-guidelines rule 10 (surgical, minimal, verified), and the full suite is green
(1255 pass / 0 fail). The headline bug is fixed against live data: `codex` no longer reads
as current drift from the 09:40Z run.

## What I checked (each lead note, with evidence)

1. **flagsChangedAt = newest of fleet.updated and ENV_FILE mtime; missing file ignored.**
   [cli.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-fleet-audit-followups/src/cli.mjs)
   builds `flagTimes` from `Date.parse(found.fleet.updated)` (skipped when NaN) and
   `fs.statSync(P.ENV_FILE).mtimeMs` inside try/catch ("a missing env file contributes
   nothing"), taking `Math.max`, else `null`. `P.ENV_FILE` comes from `src/paths.mjs:10`
   (`STATE_DIR/env.sh`), not hard-coded. Corroborated live: `fleet.updated`
   `2026-11-28T05:53:27.478Z`, env mtime `2026-11-28T10:37:13.691Z`, report summary
   `flagsChangedAt: 2026-11-28T10:37:13.691Z` — the max, as specified.
2. **Run before flagsChangedAt -> info; at/after -> block; boundary (equal) -> block.**
   [fleet-audit.mjs:275-285](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-fleet-audit-followups/src/fleet-audit.mjs)
   uses strict `<` (`runAt < flagsChangedAt`), so an equal timestamp stays `block`.
   My own probes (not the branch's tests): equal `10:37:13.000Z` -> `block`/`stale`;
   1 ms before -> `info`/`ok`; `flagsChangedAt: null` or `"garbage"` -> `block`
   (safe default); same-model run -> no finding; epoch-ms flags accepted and normalised
   to ISO in the summary. The branch's committed tests cover before/after with the exact
   T10a timestamps (09:40:43Z run vs 10:37:13Z flags).
3. **Time shown in detail and Markdown.** Every `pin-used-drift` detail names the run time
   (`last run ${last.at} on ${branch} ...`), appending
   `(run <at> predates the last flag change <flagsChangedAt>)` for the info case.
   `auditMarkdown` renders the Last-run cell as `<model> (<branch>) <UTC minute>`
   via `utcMinute` (e.g. `gpt-6.1-sol (agent-codex-review-gate-fix2) 2026-11-28 09:40`),
   and the summary line prints `· flags changed <ISO>` when present. Both confirmed in
   the real `node src/cli.mjs audit agent2mind` output below.
4. **laneFreshness codes additive and parallel; existing callers unaffected.**
   [capacity.mjs:318](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-fleet-audit-followups/src/capacity.mjs)
   adds `codes` alongside unchanged `reasons` (same strings, same stale logic) and returns
   both. Grep shows all other callers (`src/cli.mjs:159`, `src/plan.mjs:399,631,909,937`)
   read only `.stale` / `.reasons` / `.liveModel` — none touches `.codes`, so they are
   unaffected. `test/fleet-freshness.test.mjs` (existing capacity tests) passes unchanged
   inside the green full suite. My probe: clean lane returns `codes: []`; every reason has
   exactly one parallel code.
5. **verification-invalid separate.** `fleet-audit.mjs` maps freshness by code
   (`freshnessReason('verification-…')`), emits `verification-invalid` as its own `warn`
   finding (no longer folded into `verification-missing`), and `hasVerification` includes
   it so the lane verdict is still `stale`. Committed test covers invalid-string and
   future `verifiedAt`.
6. **cutoffMs narrowed without breaking --since.** `cutoffMs` now accepts only a number
   of days or undefined (default 14); the audit caller in `cli.mjs` coerces `--since` to
   `Number` or `undefined`, so the only production caller is unaffected. `dispatchRuns`
   has no other callers (grep). Committed test pins the new behaviour (`since: '60'`
   falls back to the default window).
7. **Audit still writes nothing.** `src/fleet-audit.mjs` contains no write/mkdir/rename
   calls (grep); the audit block in `cli.mjs` does `statSync` + `console.log` only.
   (The `writeFileSync` in `cli.mjs` is the pre-existing lane-reverify path, untouched.)

## Karpathy lens (AGENTS.md rule 10)

- Think before coding: n/a for review, but the branch's choices match the brief exactly.
- Simplicity: `timestampOrNull` / `utcMinute` are minimal; `cutoffMs` deleted
  unrequested input shapes instead of adding flexibility. No speculative code.
- Surgical: diff touches only the four brief-listed files; every hunk traces to scope
  items 1–4. No adjacent refactors.
- Goal-driven: committed tests reproduce the T10a scenario (info) and its mirror
  (block), plus codes/invalid/cutoff cases.

## Findings

### N1 (note) — src/fleet-audit.mjs:277: unparseable run time defaults to block
An old run record whose `at` is missing/unparseable can never satisfy `predates`
(`Number.isFinite(runAt)` fails), so a mismatched model on such a run stays `block`.
That is the conservative, correct default (never downgrade on missing evidence), so this
is a note, not a defect. Scenario: `{at: null, modelsUsed: {other: 5}}` vs pin `m`
-> `pin-used-drift` `block`. Verified by probe (`null-flags`/`bad-flags` cases above
both yield `block`).

No should-fix or blocking findings. No out-of-scope edits found.

## Checks performed

- `node --check` on `src/fleet-audit.mjs`, `src/capacity.mjs`, `src/cli.mjs` — pass.
- `node --test test/fleet-audit.test.mjs` — 22 pass / 0 fail (includes the 4 new tests).
- `npm test` — 1255 pass / 0 fail / 0 skipped.
- `node src/cli.mjs audit agent2mind` (text) — codex row shows
  `gpt-6.1-sol (agent-codex-review-gate-fix2) 2026-11-28 09:40` with an `info`
  `pin-used-drift` ("predates the last flag change 2026-11-28T10:37:13.691Z");
  summary prints `flags changed 2026-11-28T10:37:13.691Z`.
- Same audit as `--json` — codex verdict `ok` with
  `pin-live-drift:warn, pin-used-drift:info`; i.e. codex is **no longer stale from the
  09:40Z run**, as the brief requires. (The first text run in this session briefly
  showed `live-unknown`/`not-routable` because `data/capabilities.json` was being
  regenerated by a background scan at that moment; the re-run with the snapshot present
  confirms the real verdict. Environmental race, not a code issue.)
- Boundary/edge probes via `auditFleet` directly: equal-time -> block; 1 ms before ->
  info; null/garbage `flagsChangedAt` -> block with `summary.flagsChangedAt: null`;
  same-model run -> no `pin-used-drift`; epoch-ms flags accepted.
- Grep: all `laneFreshness` callers use only `.stale`/`.reasons`; no writes in
  `fleet-audit.mjs` or the cli audit block.

## Unverified

- T31 env-regeneration provenance (the 10:37:13Z timestamp itself) — taken from the
  brief; the live env-file mtime corroborates it but I did not audit T31.
- Behaviour under a `fleet.updated` newer than the env mtime (code takes the max, but
  no live setup exercised that ordering).
- Live-model scan path (`capabilities.json` refresh) — out of scope for this branch.
