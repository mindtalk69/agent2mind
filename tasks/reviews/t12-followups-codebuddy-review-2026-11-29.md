# T12 follow-ups — independent review (codebuddy)

**Verdict: accept.** All three brief items are implemented, scoped to the two allowed files, and verified green. The backup-induced fail-closed behavior in a read-only `data/` directory is correct for this brief; it is a deliberate, brief-sanctioned change, not a regression. Two non-blocking notes below.

- Reviewer: `codebuddy/hy3`
- Base `e750ce3` → head `7284d89` (`agent/copilot/t12-followups`)
- Brief: `tasks/agent-copilot-t12-followups.md` (committed on main at `e750ce3`)
- Direction reviewed against: AGENTS.md rule 10 + `.agents/skills/karpathy-guidelines/SKILL.md` (four rules)
- Diff inspected: `git diff e750ce3 7284d89` — only `src/strategy.mjs` and `test/strategy-removed.test.mjs` changed, matching the `Files:` allowlist.

## Findings

### N1 (note) — Fail-closed on a read-only strategy directory is correct here

`src/strategy.mjs:721` calls `backupFile(file)` before the atomic write. With a `0555` parent directory containing a `0600` `strategy.json` that still has `removed: ['grok']`, `backupFile` → `fs.copyFileSync` throws `EACCES` (a new backup file cannot be created), so `writeStrategyAtomic` exits before creating any temp file. `pruneRemovedAfterApply` propagates the raw error; `applyPlan` catches it at `src/strategy.mjs:767` and returns `applied: false` with `could not clear the removal markers...: Error: EACCES...`, leaving the marker pending on disk. `loadStrategy` swallows the same write failure at `src/strategy.mjs:110`, but its in-memory prune still applies for that load. The r4 test was rewritten accordingly at `test/strategy-removed.test.mjs:116`–`135` (mode still asserted `0600`; read-only case now asserts `EACCES` and an unchanged file).

Judgment: this is the right outcome. Brief item 1 states explicitly that "a failed backup throws (same as a failed write: the callers already report or swallow it)", and the callers behave exactly as the brief predicted. The r4 review (`tasks/reviews/t12-r4-codex-review-2026-11-29.md:15`) accepted either persistent cleanup *or* "report an incomplete Apply if the cleanup fails" — r5 added the reporting, so the `applied: false` report satisfies that requirement even though the marker is not cleared. Silently skipping the backup to keep the in-place fallback would instead violate the repository rule "Writes get backups" (AGENTS.md:533) and the brief, and would rewrite a config the operator locked the directory against. The tradeoff should be explicit: the r4 "prune succeeds in a read-only directory" capability is intentionally gone; a restored lane can be re-removed until the directory is writable again, but Apply now says it failed. Restoring that old capability would require amending brief item 1 to skip backup on `EACCES`/`EPERM`/`EROFS`, not a code-only change.

### N2 (note) — Writer comment no longer describes the fallback path

The comment at `src/strategy.mjs:714`–`716` still says that when the directory refuses a new file the strategy "is written in place instead (r4 B1); a failure of both throws". With `backupFile(file)` now first at line 721, that directory case fails at the backup before the temp-file rename is ever attempted, so the in-place fallback is unreachable in precisely the scenario the comment names. Code and tests are correct; the comment is now misleading about the main behavior under review. Worth a one-line correction, not a blocker.

## Brief acceptance criteria

| Criterion | Result |
|---|---|
| `writeStrategyAtomic` backs up an existing file first (mode 600); new file gets no backup | Pass — `src/strategy.mjs:721` calls `backupFile` before the tmp write; `src/backup.mjs:8`–`15` returns `null` for a missing target and chmods the copy `0600`. Verified by the new e2e test (`test/strategy-removed.test.mjs:169`–`172`). |
| `pruneRemovedAfterApply` error text contains the fs code | Pass — `src/strategy.mjs:747`–`748` uses `fs.readFileSync` in a try/catch and throws `cannot read <file>: <code or message>`; shared `read()` at line 13 is untouched. |
| Two new tests; existing tests still pass | Pass — `strategy-removed.test.mjs` now has 12 tests (10 existing + 2 e2e), 12/12 pass. The r4 test was updated for the new fail-closed semantics, not deleted. |
| Tests never write into repo `data/`; temp dirs cleaned | Pass — tests set `AGENT2MIND_DATA`/`AGENT2MIND_STATE` to `os.tmpdir()` before importing the modules (`test/strategy-removed.test.mjs:8`–`14`); `git status --short data/` printed nothing after the full suite and `find data -name '*agent2mind.bak*'` found none. |
| `npm test` green; `node --check src/strategy.mjs` | Pass — see counts below. |
| Out-of-scope files untouched | Pass — `git diff --name-only e750ce3 7284d89` lists only the two allowed files; `saveStrategy`, `loadStrategy` prune logic, `src/backup.mjs`, and real `data/` are unchanged. |

## Checks performed

- `node --check src/strategy.mjs` — exit 0.
- `node --test test/strategy-removed.test.mjs` — **12 tests, 12 pass, 0 fail, 0 skip** (was 10 before this diff).
- `npm test` — **1364 tests, 1364 pass, 0 fail, 0 cancelled, 0 skipped** (`node --test`, Node v22.23.3).
- `git diff --check e750ce3 7284d89` — clean. `git status --short data/` — empty before and after the suite; no `*.agent2mind.bak.*` under `data/`.
- Backups land only in the temp state dir; each automatic prune (`loadStrategy:109`, `pruneRemovedAfterApply:759`) produces at most one `0600` backup and is one-shot per removal marker, so accumulation is negligible — acceptable per lead note 2. Confirmed read-error codes survive both paths: `test/strategy-removed.test.mjs:139` (`ENOENT` in the thrown message) and `:188` (`could not clear.*ENOENT` in `applyPlan` errors). Confirmed the non-permission write path still throws without truncating (`test/strategy-removed.test.mjs:137`–`151`): `backupFile` runs before any destructive write, so a failed write leaves the original intact and now also leaves a recovery copy.
- Karpathy rules: think-before-coding (the brief resolves the fail-closed tradeoff explicitly), simplicity (one added import, one call, a two-line read change), surgical (no adjacent refactoring; only the r4 assertion was updated because the brief changes that behavior), goal-driven with a verify step (two targeted regression tests plus the full suite). No scope widening.
- No lint script exists in `package.json`; `node --check` is the available syntax gate.

## Unverified

- Live dashboard/CLI Apply against a real `data/`; the review used `node:test` fixtures in a temp state dir and read the call paths for the HTTP/CLI routes.
- Power-loss durability and concurrent strategy writes from separate processes.
- Did not re-run the rewritten r4 test against base `e750ce3` (kept the worktree read-only); its behavior is verified at head only.
- File-size-limit (`EFBIG`) truncation scenario from r5 B3 was covered by the retained test and code inspection, not re-probed with a live `ulimit` fixture.
