# Independent review: ST1 assessment store growth (fix rounds 1–2)

**Verdict: accept**

- Branch: `agent/codex/st1-store-growth-fix2-rfe1e13c26065df64`
- Base: `88fe40c`
- Head: `ada6635` (`bb2b73f` store growth, `7dd7028` fix round 1, `ada6635` fix round 2)
- Reviewer: grok/grok-4.7
- Briefs: `tasks/assessment-store-growth.md`, `tasks/assessment-store-growth-fix.md`, `tasks/assessment-store-growth-fix2.md`
- Diff: `src/assessment.mjs`, `test/assessment-store.test.mjs`, `test/assessment-store-cache.test.mjs` (`+187/−30`)

No blocking findings. The line parser matches the previous reader on incremental tails, a provisional last line, malformed lines, and the fingerprint. A first-load read error is thrown with the file path, and callers report it. The review-gate jobs list and the verdict/notes pair are saved only when they change. One note records a compaction-window write that the reload rule then treats as a full replacement.

## Prior findings

- kimi B1 (blocking, ENOENT after a successful load cleared the cache): fixed. After `list()` has loaded a file, `unlink` keeps those jobs (`src/assessment.mjs:274`). A new inode is read from offset 0. `test/assessment-store.test.mjs` and the renamed cache test cover that.
- grok N2 (note, verdict save on every `verifying` advisory tick): fixed. The save at `src/assessment.mjs:1389` runs only when `JSON.stringify({ verdicts, notes })` differs from the stored pair. The new test measures 0 implementation records across 3 further ticks. On `88fe40c` the same test added 6 (two records per tick: the jobs save and the verdict save).
- grok N1 (note, a failed reread keeps the last snapshot): this is now the required behavior for every error, `ENOENT` included. The silent window remains and is described below; it is not a missed fix.

## Store read

`readAll` finds each `\n` with `Buffer#indexOf` and decodes one line. Complete lines are staged in `updatedJobs` and applied only after the parse finishes, so a throw leaves `jobs`, `snapshot`, `tail`, and `tailUndo` as they were.

A side-by-side harness fed the `88fe40c` store and the `ada6635` store the same bytes. The job maps matched for complete lines, blank lines, malformed lines, records with no id, duplicate ids (last write wins), a provisional last line, that provisional torn and then restored, a UTF-8 character split across reads, eighty small appends, a 5000-byte append, and a small append after it. On an incremental read the previous provisional is undone before the newly completed lines are applied, then the new tail is applied once. A reload replaces the map, so an old provisional does not survive a new inode or a shrink. After a directory was put at the path and then removed, a restored provisional committed with one newline stayed one record, and an incomplete prefix completed once.

`fingerprint()` hashes only the last 4096 bytes. `fingerprintData` therefore uses `data` alone when `data.length >= 4096`, and `concat(probe, data)` otherwise. Those hashes match. The 5000-byte append case matched the base store.

## Error path

`src/assessment.mjs:274`: if `snapshot` is set, or the error is `ENOENT`, `readAll` returns the cached `jobs` and leaves `snapshot`, `tail`, and `tailUndo` in place. A first load with `ENOENT` still returns `[]`. Any other first-load error throws `cannot read assessment store <path>: <message>`.

A read that fails after a successful load does hide a newer file until a later read succeeds. Reproduced on head: load `{id:"cached"}`, rename the file aside, and put a directory at the path. `list()` returned the cached job. Restoring the file and appending `{id:"added"}` then returned both. Mode `000` after a load also kept the cache; `chmod 0600` plus an append was visible on the next `list()`. A readable rename with a new inode reloads on the first `list()`. There is no log on the kept-cache path. That is the behavior the fix brief requires. The supervisor keeps ticking on that map for as long as the read keeps failing.

A write in that missing-file window is the case in N1.

Callers on a first load of a directory at the store path:

- `createAssessor().tick()` throws the path error. `startAssessmentSupervisor().kick()` catches it, sets `status().last` to `{ok:false, error:<message including the path>}`, and leaves `status().running` true.
- `createAssessor().decide()` throws the same error. The result is not `{error:"unknown assessment"}`.
- MCP `tools/call` `assessment_decide` (`mcp/capabilities.mjs:688`) stayed up and returned `isError: true` with `cannot read assessment store <path>: path is a directory`.
- CLI `hermes state`, `hermes tick`, and `hermes decide` each exited 1. stderr is the thrown error and names the file. These are one-shot processes.
- `GET /api/assessments` reads inside the supervisor worker (`src/server.mjs:436-444`), which posts `error.message`. The HTTP handler (`src/server.mjs:1604`) answers 500 with that message. The worker's tick catch is the same one exercised by `kick()`. This HTTP process was not started.

A duplicate `submit` of a task already in a warm cache, after `unlink`, returned `duplicate: true` and did not recreate the file. `list()` still returned the cached id.

## Gate write

`src/assessment.mjs:1366` saves `steps.reviewGate` only when the `jobs` ids or their order differ. `src/assessment.mjs:1389` saves `verdicts` and `notes` only when that pair's JSON differs. Accept and block after those saves are unchanged.

Nothing later uses the skipped save as a heartbeat:

- `updatedAt` is written inside `put`. The qualified-job TTL uses `reportedAt`. The capacity-freed requeue (RQ1) still runs only for `state === 'qualified'`, outside this loop.
- The skipped patch is `{ steps: { reviewGate } }`. It does not set `lease`. Lease reclaim applies to `queued` and `running`.
- `gate.at` is stamped when the gate is staged (`stage()` adds `at`). Later ticks copy the stored gate. Nothing reads `reviewGate.at`.
- Per-tick failure strings are a local array passed to `block()`, which still runs for a gated review that fails or finishes with reasons. `block()` keeps `steps`.
- RG1 accept-from-hold reads `steps.reviewGate.jobs` (`src/assessment.mjs:1178`). Those ids are written on the tick the list changes, which is before `block()`. `test/reviewer-gate.test.mjs` "an assessment on review hold requires explicit authority and a matching review reference" passed on head.

`readVerdicts` (`src/review-gate.mjs:146`) returns a stable object for an unchanged report: `jobId`, the parsed verdict, `ok`, `reportMd`, and `errors`. A JSON round-trip of that shape compares equal, so an unchanged report does not fail the guard. The record-count test stubs `readVerdicts` with a constant object.

## Tests against the base

`test/assessment-store.test.mjs` from `ada6635` was run on a tree of `88fe40c`. Result: 1 pass, 6 fail.

- Qualified review across five ticks: fail, `5 !== 1`. The base writes one implementation record per tick.
- Unchanged advisory verdict across three further ticks: fail, `6 !== 0`. Each of those ticks appended the jobs save and the verdict save.
- Record set past the stubbed 1 MB `toString` limit: fail, `list()` is `[]`. The whole-buffer decode throws and the old catch returns an empty map.
- Missing store: pass. `ENOENT` still returns `[]`.
- Unlink after a load: fail, `[]` instead of `[{id:"cached"}]`.
- Directory on first load: fail, `Missing expected exception`.
- Directory after a load: fail, `[]` instead of `[{id:"cached"}]`.

On head those seven pass, and the cache file's removal assertion now expects the cached record until a new file appears.

### N1 — a write while the path is missing replaces the cache with that write (note)

`src/assessment.mjs:283`

After a successful load, `readAll` keeps the cache while the path is missing (`src/assessment.mjs:274`). `write` still uses `fs.appendFileSync`, which creates a file when the path is absent. That file is a new inode and contains only the record just written. The next `readAll` takes the reload branch and assigns `jobs = updatedJobs` (`src/assessment.mjs:256`), dropping every cached job the write did not contain.

Reproduced on head. The store had loaded `{id:"a"}` and `{id:"b"}`. The file was unlinked, with a hard link holding the old inode. `list()` still returned both. `put({id:"a", n:2})` created a new file. The following `list()` returned only `a`, and the new file's only record was that put.

A duplicate `submit` of an id already in the warm cache does not take this path: it returns `duplicate: true` and does not create a file. A real append does. During compaction that append is any gate save, `block()`, or other `put` in the gap. The same tick's later `list()` then runs on the reduced map. The brief requires a new inode to reload from offset 0, and the new tests lock that in, so this is the specified reload applied to a file the store just created.

## Checks

- `git diff --name-status 88fe40c ada6635`: the three files named across the three briefs. No other paths.
- `node --check src/assessment.mjs` on head: ok.
- `node --test test/assessment-store-cache.test.mjs test/assessment-store.test.mjs` on head: 14 pass, 0 fail.
- `node --test test/reviewer-gate.test.mjs test/review-gate.test.mjs` on head: 81 pass, 0 fail.
- `npm test` on head, with `HOME`, `AGENT2MIND_AGENT_HOME`, and `AGENT2MIND_STATE` set under an empty temp directory: 1596 pass, 0 fail.
- New store tests on `88fe40c`: 1 pass, 6 fail, with the assertion messages above.
- Differential harness against `88fe40c`: job maps matched on the read cases in "Store read". Intentional differences (first-load throw, keep-on-later-failure, unlink keeps the cache) were asserted on their own.
- Caller probes on head, store path set to a directory under a temp home: supervisor `kick()` stays up; MCP `assessment_decide` returns the path error and stays up; CLI `hermes state`, `tick`, and `decide` exit 1 with the path error.
- Karpathy: the production edit is the line parser, the staged commit, the keep-or-throw catch, and the two comparisons the briefs name. The `data.length >= 4096` fingerprint shortcut hashes the same bytes as the old `concat(probe, data)`. Fix round 2 changes one assertion and the test name in `test/assessment-store-cache.test.mjs`. No new dependency, no record-format change, no compaction.

## Unverified

- The HTTP server was not started, so `GET /api/assessments` was not requested. The worker catch and the route catch were read.
- The live `~/.config/agent2mind/assessments.jsonl` was not opened. The large-file test is about 2 MB with `Buffer#toString` stubbed above 1 MB.
- A real review-worktree `readVerdicts` was not timed for extra records. The guard is covered by the stubbed three-tick test, and the existing review-gate tests on head still accept and block from real verdict files.
- No other review report for `ada6635` was read.
