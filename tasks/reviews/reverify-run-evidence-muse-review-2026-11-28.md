# Review: reverify-run-evidence (agent/codex/reverify-run-evidence @ 8901bf6 vs base 5f20fa3)

**Verdict: ACCEPT** — no blocking findings. Every brief clause is implemented and verified by running.
**Reviewer:** muse/spark · **Task:** reverify-run-evidence · **Base:** 5f20fa3 · **Head:** 8901bf6
**Brief:** `tasks/agent-codex-reverify-run-evidence.md` (on main) · **Worker:** codex

## Scope kept

`git diff 5f20fa3 8901bf6 --name-status` touches exactly the three brief-listed files:
`M src/cli.mjs`, `M src/lane.mjs`, `A test/lane-reverify.test.mjs`. No
`src/fleet-audit.mjs`, `src/capacity.mjs`, or fleet.json changes (verified: name-status
shows only those three; `git status --short` in this worktree is clean apart from these
two report files). No new dependencies. Surgical per karpathy rule 3: the helper
`readLaneRunEvidence` (`src/cli.mjs:35-48`) reuses `runFleetAudit` instead of
copy-pasting its worktree-root/home/cutoff computation, exactly as the brief demands.

## What passes (verified by running, not by reading)

- `node --check src/cli.mjs && node --check src/lane.mjs` — clean.
- `node --test test/lane-reverify.test.mjs` — **6/6 pass** (newest-match incl. at-cutoff,
  older-than-cutoff refused, no-cutoff path, keep-pin-after-flag-change with backup +
  `verifiedBy`, refuse-without-write, no-flag old behaviour, advertised-pin old behaviour,
  no-pin old behaviour).
- `npm test` — **1307/1307 pass**, 0 fail, 0 skipped, 0 todo (56 s). The lead-noted
  1306/1307 scan-async flake (`test/scan-async.test.mjs:65`, "parallel model listings
  preserve all cache entries") did not reproduce here — this run had no parallel load,
  consistent with the lead's "passes alone" note.
- Dry proof on this host, no writes (inline `node -e` probe replicating
  `readLaneRunEvidence` against the real agent2mind fleet, never `--reverify`):
  lane `copilot` pin `mai-code-2`, flags `"--model mai-code-2"`,
  `flagsChangedAt: 2026-11-28T10:37:13.691Z`, 6 copilot runs loaded, newest match
  `agent-copilot-store-cache-fix @ 2026-11-28T10:38:51.677Z` with
  `modelsUsed {"mai-code-2": 18}` → `pinRunEvidence` returns
  `{"branch":"agent-copilot-store-cache-fix","at":"2026-11-28T10:38:51.677Z","used":"mai-code-2"}`.
  Matches the lead's dry proof to the second. The five older runs used `gpt-6.1-terra` /
  `gpt-6-luna` and are correctly skipped (`used !== pin`).
- Side effects: `readLaneRunEvidence` calls `runFleetAudit` with `refreshCredits`
  defaulting to `false` (`src/audit-schedule.mjs:24`), so credits are a cache read via
  `readProviderCredits` (`src/provider-credit.mjs:91`) — no refresh, no writes; the
  narrowed fleet (`lanes: [lane]`) only limits which agents' runs load, and `found` is
  spread-copied, never mutated. `validateLane`'s new `runEvidence?.used !== model`
  escape (`src/lane.mjs:221`) only fires when evidence was found, so the advertised-pin
  and no-pin paths are byte-for-byte the old behaviour (covered by tests 4–6).
- Flag parsing (same regex as the committed code, probed directly): `--model mai-code-2`,
  `-m mai-code-2`, double/single-quoted pins, and trailing flags all match; `-m
  mai-code-2-extra`, `--model mai-code-2x`, `--modelx mai-code-2`, `--model fusion`,
  and empty flags correctly do not. Alternation order (`--model` before `-m`) prevents
  `--model X` from mis-parsing.
- No-write-on-refusal: `process.exit(2)` precedes `backupFile`/`writeFileSync`, with the
  exact brief error string; the committed test asserts the file is byte-identical and no
  backup exists.
- Lead's gate-push notes confirmed as false positives: the diff's only "new file" is
  `test/lane-reverify.test.mjs`, which the brief's Files list explicitly requires; the
  diff contains no `.skip(`/`.only(`/todo markers (grep hits are only `process.exit`
  lines) and `npm test` reports `skipped 0, todo 0`.

## Findings

### N1 (note) — `--model=<pin>` (`=` form) does not trigger the run-evidence path
**File:** `src/cli.mjs:170`

The gate regex requires whitespace after `--model`/`-m`, so lane flags written as
`--model=mai-code-2` fall through to the old path and a reverify would save the
configured model (`fusion`), replacing the pin. The audit's own `flagsEnforcePin`
(`src/fleet-audit.mjs:203-206`) accepts the `=` form, so the two checks disagree.

Concrete scenario: operator sets lane flags to `--model=mai-code-2` (same pin, `=`
spelling) → `lane --reverify` skips evidence lookup → writes `model: fusion`. Not
blocking: the brief specifies only the space form, the real copilot lane uses
`"--model mai-code-2"`, and widening the regex would exceed the brief. Flagging so a
follow-up can align the two regexes if the `=` spelling ever appears in a lane.

### N2 (note) — timestamp ties keep the first run in input order
**File:** `src/lane.mjs:116`

When two runs share the same `at`, `(evidence && at === newest)` keeps whichever came
first. `dispatchRuns` sorts newest-first, so the kept run is deterministic, and equal
timestamps for the same agent are near-impossible in practice. The brief says "the
newest run" without a tie rule, so this is a faithful reading — noted only because a
future reader may wonder whether the `continue` is a bug. It is not.

## Checks performed

`node --check` on both changed files; `node --test test/lane-reverify.test.mjs` (6/6);
full `npm test` (1307/1307, 0 skipped); read-only dry proof of `pinRunEvidence` on the
real copilot lane (output quoted above); flag-regex edge probe (11 cases); diff
name-status + skip-marker grep; `readLaneRunEvidence` side-effect trace through
`runFleetAudit`/`readProviderCredits`.

## Areas not verified

- A live `lane --reverify` against the real fleet.json (forbidden by the brief — never
  run; the temp-project CLI tests cover the write path instead).
- Re-running `gate-push`/JEV on this head (rely on the lead's log reading plus the
  diff-level confirmation above).
- External model evidence for `mai-code-2` (out of scope; the whole point of run
  evidence is that the scan cannot list it).
