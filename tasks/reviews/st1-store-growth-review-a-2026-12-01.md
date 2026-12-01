# Independent review: ST1 assessment store growth

**Verdict: accept**

- Branch: `agent/codex/st1-store-growth`
- Base: `88fe40c`
- Head: `bb2b73f`
- Reviewer: grok/grok-4.7
- Brief: `tasks/assessment-store-growth.md`
- Diff: `src/assessment.mjs` and `test/assessment-store.test.mjs` only (`+140/−23`)

No blocking findings. The jobs-list guard stops the write the brief names, the line parser matches the previous reader on the cases below, and a first-load read error is thrown with the file path. Two notes record residual behavior the brief either requires or leaves unchanged.

### N1 — a failed reread keeps the last snapshot (note)

`src/assessment.mjs:275`

After a successful load, any error other than `ENOENT` returns the cached `jobs` and leaves `snapshot` in place. That is what the brief asks for: a later read error must not replace a loaded store with an empty map.

Reproduced with the base store and the head store on the same bytes. The store had loaded `{id:"live", state:"verifying"}`. The path was then replaced, by rename, with a new inode containing `{id:"live", state:"cancelled"}` and `{id:"fresh"}`, and that new file was mode `000`. Head `list()` returned the verifying job and did not throw. Base `list()` returned `[]`. After the replacement was made readable (`0600`), the next head `list()` loaded `cancelled` and `fresh`. A readable rename with a new inode reloads on the first `list()` (the existing cache test, and the same harness). `ENOENT` still clears the cache on both sides.

For as long as the read keeps failing, a supervisor tick keeps using that frozen map. This catch does not log. A compaction that cannot be opened (mode `000`, or a directory left at the path) stays invisible until a later read succeeds. The directory case is what the new test locks in.

### N2 — a finished advisory review still appends every tick (note)

`src/assessment.mjs:1395`

The new guard writes `steps.reviewGate` only when the `jobs` ids or their order differ. The verdict save below that guard is unchanged, which is what the brief requires.

Measured on head. A routine task with reviewer policy `advisory` and one review brought to `verifying` with a clean verdict stayed `verifying` (`requiresReview` is false, so the loop neither accepts nor blocks). Three further ticks appended 3 records for that implementation, one per tick.

That skipped save is not a liveness signal:

- `updatedAt` is written only inside `put`. Nothing in `src/assessment.mjs` reads it to expire a job or renew a lease. The qualified-job TTL uses `reportedAt`. The RQ1 capacity-freed requeue still runs only for `state === 'qualified'` and is outside this diff.
- The skipped patch is `{ steps: { reviewGate } }`. It does not set `lease`. Lease reclaim applies to `queued` and `running`.
- `gate.at` is stamped when the gate is staged. The old every-tick save copied that same `at`. Nothing reads `reviewGate.at`.
- The `reasons` copied by that save are the stored selection reasons. Per-tick failure strings are computed afterward and passed to `block()`, which still runs for a gated review that fails or finishes with reasons. RG1 accept-from-hold reads `steps.reviewGate.jobs`. Those ids are written on the tick the list changes, which is before `block()`, and `block()` keeps `steps`.

Default policy `automatic` with a routine task never enters this loop (`review-gate.test.mjs` dispatches 0 reviewers). The incident shape, a gated parent whose review stays `qualified`, is the new test: five ticks add one implementation record.

## Store read

Parsing with `Buffer#indexOf(10)` matches the old `toString` plus `split('\n')` for the cases the brief names. A 41-check harness fed the base store and the head store the same bytes: complete lines, blank lines, malformed lines, records with no id, duplicate ids (last write wins, one map entry), a provisional last line, that provisional torn and then restored to the previous record, a UTF-8 character split across two reads, and three incremental chunks. The job maps matched. `test/assessment-store-cache.test.mjs` (7 tests) passed on head, including truncation, a same-inode rewrite, a same-mtime rewrite, and unlink.

The fingerprint short-circuit hashes the same bytes. `fingerprint()` uses only the last 4096 bytes, so an incremental chunk of at least 4096 bytes has the same hash as `concat(probe, data)`. A 5000-byte append followed by a small append matched the base store. A shorter chunk still concatenates the probe.

No harness case applied a committed record twice, dropped a completed record, or kept a stale provisional after a successful read. The previous provisional is undone before completed lines are applied. A tail that is still incomplete is applied once, and `tailUndo` stores the pre-provisional value. A reload replaces the map, so an old provisional does not survive a new inode or a shrink.

## First-load errors

A missing file still returns `[]` on both sides. A directory, or a mode `000` file, on the first `list()` throws `cannot read assessment store <path>: ...`.

- `createAssessor().tick()` throws that error. `startAssessmentSupervisor().kick()` catches it, sets `status().last` to `{ok:false, error:<message including the path>}`, and leaves `status().running` true.
- `createAssessor().decide()` throws the same error, so the result is not `{error:"unknown assessment"}`.
- MCP `tools/call` (`mcp/capabilities.mjs:688`) catches and returns the message as a tool error. That process stays up. The handler is unchanged from `88fe40c`. This path was not executed.
- `GET /api/assessments` reads inside the supervisor worker (`src/server.mjs:442`), which posts `error.message` to the parent. The HTTP handler (`src/server.mjs:1604`) answers 500 with that message. Not executed.
- CLI `hermes state`, `tick`, and `decide` (`src/hermes-cli.mjs:57-78`) do not catch. The one-shot process exits with the exception, and the message names the file. Not executed: `src/cli.mjs` loads the scanner before the hermes branch.

## Tests against the base

The new test file was copied onto a tree of `88fe40c`. Result: 1 pass, 4 fail.

- Qualified review across five ticks: fail, `5 !== 1`. The base writes one implementation record per tick.
- Record set past the stubbed string limit: fail, `list()` is `[]`. The whole-buffer `toString` throws and the old catch returns an empty map.
- Missing store: pass. `ENOENT` still returns `[]`.
- Directory on first load: fail, no exception. `list()` returns `[]`.
- Directory after a successful load: fail, `[]` instead of `[{id:"cached"}]`. The old catch drops the cache.

On head those five pass.

## Checks

- `git diff --name-status 88fe40c bb2b73f`: only the two files in the brief.
- `node --check src/assessment.mjs` on head: ok.
- `node --test test/assessment-store.test.mjs test/reviewer-gate.test.mjs test/review-gate.test.mjs` plus `test/assessment-store-cache.test.mjs` on head: 93 pass, 0 fail (new store file 5, cache file 7, the two review-gate files 81).
- `npm test` on head, with `AGENT2MIND_STATE` set to an empty temp directory so the live assessments file was not opened: 1593 pass, 1 fail. The failure is `legacy binding migration is pure, idempotent and preserves explicit pairs` in `test/provider-registry.test.mjs` (`path escapes target home`). `provider-registry.mjs` is outside the diff. The redirected state path is outside the default target home, so `targetPath` throws. The same file re-run without that variable: 35 pass, 0 fail.
- Differential harness: 41 checks, 0 mismatches. The intentional error-path differences (first-load throw, keep-on-later-failure) were asserted on their own.
- Karpathy: the edit stays on the two requested behaviors. The line loop, the staged commit, and the jobs-id compare are what the brief asks for. No new dependency, no record-format change, no compaction.

## Unverified

- The HTTP server and the MCP process were not started.
- `node src/cli.mjs hermes` was not run.
- The live assessments file was not read. The large-file test is about 2MB with `Buffer#toString` stubbed above 1MB.
- A single JSON line big enough to throw from `toString` was not built. After a successful load, that throw would take the N1 path.
