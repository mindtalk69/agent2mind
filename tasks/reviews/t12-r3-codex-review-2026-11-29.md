# T12 round-three independent review

**Verdict — reject.** Rescan docs can carry out a pending removal while leaving its marker active. A subsequent Apply can delete the restored lane.

Reviewer `codex/gpt-6.2-sol`. Reviewed `a962b50..f4d5f64` on `agent/claude/t12-assignment-source` against `tasks/T12-assignment-source.task.json`, the Codex round-two report at `f093273`, and the dsh round-two report at `d65322f`. The review covered `54d74be`, `c50d259`, and the `policy` merge resolution.

## Findings

### B1 — blocking — Rescan docs leaves a completed removal active

`src/scaffold.mjs:275` now passes pending removal IDs to the Rescan docs merge. The Rescan endpoint writes that fleet through `bootstrapApply` at `src/server.mjs:1120`. The write at `src/scaffold.mjs:386` leaves the marker in strategy. Regular Apply reconciles the marker after a successful write at `src/strategy.mjs:737`.

I reproduced the round-two B1 failure through this new write path. In a checked temporary project with `opencode` and `codex` on disk, I staged a `codex` removal through the same assignment and save functions used by Projects. Rescan docs succeeded and wrote a fleet with only `opencode`. The saved strategy still contained `removed: ["codex"]`. I restored the original fleet before another scan. The next strategy load saw `codex` present, and regular Apply deleted the restored lane. The same Rescan on `a962b50` kept `codex` and left the removal pending for regular Apply.

Keep pending removals for regular Apply, or reconcile the marker immediately after Rescan successfully writes the fleet. The fixed lane table can use the resulting fleet in either case.

## Round-two follow-up

| Item | Result |
| --- | --- |
| Codex B1 | Regular Apply consumes the marker on a successful fleet write and preserves it when drift causes a refusal. Rescan docs reproduces the stale-marker failure above. |
| Codex B2 / dsh S1 | Rescan generated both tables from the fleet it wrote. A fixture with a changed model, an added lane, and a kept lane produced three matching rows and a concurrency limit of two. See `src/scaffold.mjs:316`. |
| Codex B3 | Using the project inventory scanner, a pending marker survived missing, malformed, and wrong-shape fleet files. After repair, the next plan still proposed the pending removal. See `src/strategy.mjs:95`. |
| Codex S1 | An unlisted lane with legacy `dispatches: true` migrated to `usedHere: true` when `usedHere` was omitted or null. An explicit false survived. See `src/strategy.mjs:443`. |
| dsh S2, N2, N3 | The PRD records T12 as fixed, the brief and strategy comment describe persistence, and the `policy` merge removed the unused declaration. See `docs/prd/2026-11-27-autonomous-loop.md:117`, `tasks/T12-assignment-source.task.json:12`, and `src/cli.mjs:865`. |

## Checks performed

- Ran the brief’s full verification chain on an archive of `f4d5f64` with Node v22.23.3. The focused tests passed **27/27** and `npm test` passed **1,359/1,359**, with zero failures, skips, or cancellations. `node src/cli.mjs plan` exited 0 and reported three planned temporary-home changes. The archive emitted a Git metadata diagnostic because it had no `.git` directory.
- Verified the merged `node src/cli.mjs policy policy-fixture --yes` on a temporary copy of the pinned ten-lane fleet. Both generated tables listed all ten lane IDs in fleet order and used the stored concurrency limit. The fleet file was byte-identical afterward.
- Inspected `git show 54d74be c50d259` and `git diff a962b50 f4d5f64 -- src/ test/`. The fix commits fit the implementation brief’s allowlist. `git diff --check` passed for the fix commits and the merged source, tests, and public files. The full merged-range whitespace check flagged a Markdown hard break in an unrelated notices review brought in from main. The package has no lint script. `node --check` passed on the changed JavaScript files.
- Ran fixture probes for the successful and refused Apply writes, both Rescan tables, the restoration sequence at both revisions, scanner recovery, and legacy history. Verification writes were confined to temporary files. Test listeners used loopback and the network guard blocked ports 7317 and 7417 and external addresses.

## Unverified

- Live browser interactions and production configuration writes. The Rescan and Apply probes exercised the same functions as the HTTP routes in a temporary project.
- Live providers, JEV, and worker dispatch.
