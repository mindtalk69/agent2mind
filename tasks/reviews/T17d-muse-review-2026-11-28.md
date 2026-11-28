# T17d independent security review (muse) — reassessment re-check + private dispatcher copy

- Date: 2026-11-28
- Type: independent read-only review of the orchestrator's T17d follow-ups to the T17a round-2 and T17b round-3 reviews. No implementation file was changed; no server was started (7317/7417 untouched); no external network.
- Base: `0b0272a` (main). Head reviewed: `8518fa8` (`agent/claude/T17d-security`, `fix(security): T17d — reassessment re-checks untrusted paths; dispatcher runs from a private copy`).
- Diff reviewed: `git diff 0b0272a..8518fa8` in full (`src/assessment.mjs`, `src/lane.mjs`, `bin/agent-project`, `test/security-hardening-2.test.mjs`, `tasks/T17d-security-followups.task.json`, `docs/prd/2026-11-27-autonomous-loop.md`); surrounding callers traced (all `submit`/`store.submit`/`checkTaskPaths` sites in `src/assessment.mjs`, `checkProjectDispatcher`/`allowedDispatchers` in `src/lane.mjs`, the single `spawnSync` site and the `--dry-run` early return in `bin/agent-project`, `apply`/`applyPlan`/`buildPlan` in `src/provider-apply.mjs` / `src/strategy.mjs`, the `/api/providers/apply` route in `src/server.mjs`).
- Round context: T17a r2 ACCEPT with residuals S1 (homeBound tag only), S2 (symlinked-home race, fixed in T17c item 3), S3 (dispatcher TOCTOU), N1 (relative operator dispatcher, fixed in T17c item 4); T17b r3 muse ACCEPT with carried notes N2 (tick `store.submit` bypass) and N3 (check-to-spawn TOCTOU). T17d claims to close T17b-r3 N2 and T17a-r2 S3, and to document the P.HOME assertion as a deliberate non-fix.

## Verdict

**ACCEPT.** Both reachable gaps are closed with no regression I could reproduce, and both documented non-fixes are judged sound below. An untrusted job can no longer be resubmitted with swapped paths by the supervisor tick, a trusted job flows exactly as before, and the checked dispatcher file can no longer be swapped after the check because what runs is a private 0700 copy made after the check. No blocking and no should-fix findings; three notes.

## Item disposition (each probed, not just read)

1. **Supervisor reassessment re-check (`src/assessment.mjs:1230-1238`, closes T17b-r3 N2).** The tick's step-2 loop now re-runs the same `checkTaskPaths` rule as `api.submit` for untrusted-channel jobs before `store.submit` resubmits them, and additionally requires the canonical paths to still equal the stored ones; anything else is `block`ed as `reassessment refused` with the orchestrator as the only way out. Replayed end to end (probes R1–R3 under `/tmp`, repo untouched):
   - R1: `mcp` job qualified, brief then symlinked outside the project + fleet rewritten → `tick` triggers nothing, job lands in `awaiting-orchestrator` matching `/reassessment refused/`. Previously this resubmitted the poisoned task.
   - R2: same setup without touching the brief → `tick` triggers exactly one reassessment (`fleet assignment changed`), i.e. the normal path is byte-for-byte the old behavior.
   - R3: `local`-channel job with the same poisoning → `tick` still resubmits (trusted operator origin skips the check, exactly as before). No legitimate-operator regression: in-process/`hermes-cli` submissions default to `local` and never enter the new branch.
   - The dispatch-time re-check (`:816-822`) is unchanged and still gates on the same canonical-equality rule, so a job held at tick also could not have dispatched.
2. **Private dispatcher copy (`src/lane.mjs:63-74`, used `bin/agent-project:227-233`, closes T17a-r2 S3).** Order is check → re-check → copy → spawn: the re-check (`:220-222`) still runs first, `privateDispatcherCopy(dispatcher)` copies the checked realpath, and `spawnSync` runs the copy. Verified:
   - R4: post-check swap of the source file leaves the copy's content at the checked bytes; copy file and its fresh `mkdtemp` dir are both mode `0700`; `cleanup()` removes the dir.
   - R5: missing source fails closed (`ok:false`, `/cannot copy dispatcher/`) with no leftover `a2m-dispatch-*` dir (the `catch` cleans the just-created dir).
   - R6: a dispatcher that exits 3 and one that SIGKILLs itself both return through `spawnSync` (status/signal) with the copy already cleaned up — cleanup sits synchronously after `spawnSync` and before the status branches, and covers the fail and killed paths because `spawnSync` does not throw on child failure.
   - No operator-path behavior change: the copy branch runs only under `projectChosen` (fleet-supplied dispatcher with no `--dispatcher`/`AGENT2MIND_DISPATCH` override); operator values spawn exactly as before (`copy` stays `null`), the single `spawnSync` site is shared, and `--dry-run` returns (line 182) before any of this. `dispatcherHasAgent`/`validateLane` read content only, unaffected.
   - The copy-vs-source equality check reads the live file *after* copying and fails closed on mismatch, so a swap inside the copy window refuses instead of running a mix. A swap after the equality check is irrelevant — the spawn target is already the copy.
3. **Documented non-fix: unconditional `P.HOME` assertion at the shared writer (PRD line 111).** Judged sound, and the naive version would be actively wrong, not merely unnecessary:
   - `apply()` (`src/provider-apply.mjs:68-94`) serves two writers: homeBound-tagged provider changes *and* untagged strategy changes (`env.sh`, per-project `fleet.json`/docs, `src/strategy.mjs:505,582-599`) that `applyPlan` (`:638-644`) wraps under the *owned* `defaultTarget()`. R7 replayed both in `/tmp`: a temp-home owned target's inside-write succeeds and an untagged outside-`P.HOME` strategy-style write under an owned target succeeds — both legitimate today. A blanket `insideDir(P.HOME, …)` assertion on owned entries would refuse the second whenever `AGENT2MIND_PROJECT_ROOTS` points outside the agent home (supported and used by tests throughout `test/`), and would break the repo's own `test/security-apply-containment.test.mjs:57-70`, which applies through temp-home owned targets and asserts the inside write lands.
   - No current route produces an attacker-controlled untagged provider change: the `/api/providers/apply` route (`src/server.mjs:1184-1192`) builds its preview via `plan()` (tags every provider change) from `resolveTarget` (downgrades non-HOME self-appliers), and strategy changes come from validated `buildPlan` output. The T17a-r2 S1 scenario needs a hand-built preview passed directly to `apply()` — unreachable from HTTP/MCP/coordination. The PRD's stated real fix (split the provider writer from the strategy writer) is the correct shape; doing the one-liner instead would trade a real regression for no reachable threat.

## Findings

No blocking findings. No should-fix findings.

### Notes

**N1 — P.HOME assertion deliberately not added; naive form would regress, real form is a refactor.** `src/provider-apply.mjs:74` still gates only on the caller-supplied `homeBound` tag. Per item 3 above this is the right call for this task: the one-line assertion breaks `applyPlan` project writes and the suite's temp-home flows, and no route delivers an untagged attacker change today. Carries forward as known hardening (split writers), not as a defect in this diff.

**N2 — tick keeps its own `store.submit` path; now guarded by the same rule, not merged into `api.submit`.** `src/assessment.mjs:1230` re-checks in place rather than routing through `api.submit` as the T17c PRD row once suggested. Behavior is verified equivalent (R1/R2), and the in-place form preserves the `{ reassess: reason }` resubmit semantics; merging would be churn for no security gain. Nit: the `src/mcp-guard.mjs:6` header ("`api.submit` calls this for them, so every route into the assessor is covered") is now slightly stale — the tick calls `checkTaskPaths` directly too. One-line comment touch-up, optional.

**N3 — private copy closes the content-swap race; residual is the documented shared-user limit.** The copy defeats swapping the checked file, which was the whole T17a-r2 S3 race. What remains — a same-Linux-user actor writing the 0700 copy dir, or a SIGKILL between copy and cleanup leaving one `/tmp` dir — is inside the shared-user threat boundary already stated in `src/mcp-guard.mjs:11-14` and adds no capability beyond it. `os.tmpdir()` follows operator-controlled `TMPDIR`, not project content, so a project cannot steer the copy location. Choosing a copy over fd/`fexecve` is also the portable call (`spawnSync` cannot fd-exec); no finding.

## Checks performed

- Read the full `0b0272a..8518fa8` diff and every surrounding caller listed in the header.
- Independent probes in `/tmp/t17d-review-probes.mjs` (repo untouched, `git status --short` clean after): R1 tampered-untrusted tick held; R2 unchanged-untrusted tick resubmits; R3 trusted tick resubmits despite poisoned paths; R4 copy isolation + `0700` + cleanup; R5 missing-file fail-closed with no litter; R6 failing (`exit 3`) and killed (`kill -9 $$`) dispatchers cleaned up; R7 temp-home inside-write plus untagged outside-HOME strategy write both succeed today. 7/7 PASS.
- `node --test test/security-hardening-2.test.mjs` → **3 tests, 3 pass, 0 fail**.
- `npm test` → **1222 tests, 1222 pass, 0 fail, 0 skipped, 0 cancelled**.

## Areas not verified

- No live JEV/TypeSafe, real `agent-dispatch` spawn (beyond scratch shell scripts via the copy path), provider CLI, or external service was called; dispatch behavior past argv construction is covered by reading plus the R6 scratch-spawn probes.
- No HTTP server or daemon supervisor was started; `/api/providers/apply` coverage is via the underlying `plan`/`apply` calls, as in prior rounds.
- Whether any production `assessments.jsonl` currently holds a pre-fix poisoned row was not checked; T17d fails closed on such rows at tick (held, not dispatched), same as T17b-r3 did at authorize.
- Symlink-flip timing *between* the tick re-check and a later dispatch re-check, multi-account `AGENT2MIND_AGENT_HOME` layouts, and Windows path behavior were not exercised.
