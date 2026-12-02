# Independent review: ST1b store follow-ups

- **Reviewer:** `kimi/kimi-code/k3.1-pro`
- **Task:** `store-followups`
- **Base:** `a4dcdff`
- **Head:** `7b01e3a` (`agent/codex/store-followups`)
- **Brief:** `tasks/store-followups.md`
- **Verdict:** **ACCEPT** — no blocking or should-fix findings.

## Scope and implementation

`git diff a4dcdff 7b01e3a` changes exactly the three brief-listed files: `src/assessment.mjs`, `src/hermes-cli.mjs`, and `test/assessment-store.test.mjs` (+118/−43). `git diff --check` is clean. No dependency or unrelated behavior change was introduced.

- `src/assessment.mjs:351-366` opens an existing snapshot for append without `O_CREAT`. An `ENOENT` then produces the exact required missing-store error, while a store with no snapshot retains `O_CREAT` for its first write.
- `src/hermes-cli.mjs:37-85` wraps assessor construction and every store-using subcommand. The catch flattens embedded newlines, writes one `hermes: <message>` line to stderr, and exits 1 without a stack.
- `src/cli.mjs:53` already delegates `node src/cli.mjs hermes ...` directly to `src/hermes-cli.mjs`; therefore the tick path is covered without changing the out-of-scope file.

The change is surgical and uses Node's existing numeric open flags rather than adding a helper, dependency, or broader refactor, consistent with the Karpathy guidelines.

## Behavior checks

### Missing store and first write

- `test/assessment-store.test.mjs:114-127` loads two jobs, moves the file away, and proves `put` throws the exact named error, creates no replacement, and reads both original jobs after restoration.
- `test/assessment-store.test.mjs:107-112` proves a never-created store still accepts and persists its first write.
- A direct probe against base `a4dcdff` reproduced the original defect: after loading and moving the store, the next `put` recreated it and a subsequent read saw only the new one-record partial store. The head regression test covers precisely this path.

### Supervisor survival

`test/assessment-store.test.mjs:129-148` moves a loaded store with a queued job and kicks the real supervisor. It confirms `status().running === true`, `last.ok === false`, the partial-store error in `last.error`, and no recreated file. This matches the existing catch at `src/assessment.mjs:1792-1800`; the kick resolves rather than crashing the supervisor.

### Clean CLI errors

Beyond the committed state/list/get/tick test, I spawned every store-using `hermes-cli` subcommand against a temporary directory used as `AGENT2MIND_ASSESSMENTS`:

- `submit --task <valid-task> --no-run`
- `run missing-job`
- `tick`
- `state`
- `state missing-job`
- `failure missing-job --summary failed --stopped`
- `decide missing-job --decision accept`

Every case exited 1, produced empty stdout, and emitted exactly `hermes: cannot read assessment store <file>: path is a directory\n`. Each stderr result was one line with no stack frames.

### Re-indentation and preserved CLI behavior

`git diff -w a4dcdff 7b01e3a -- src/hermes-cli.mjs` leaves only the new `try`/`catch`; the command bodies are unchanged apart from indentation. I also compared isolated base/head CLI sequences after normalizing timestamps and pinning the fixture correlation ID:

- empty-store `tick`;
- successful `submit --no-run`;
- `state` list and `state <id>` show;
- successful `decide --decision cancel` and missing-job `decide`;
- `tick` after cancellation.

For every sequence, base and head had identical exit status, stdout, and stderr. Expected statuses remained 0 for the successful commands and 1 for the ordinary missing-job decision error.

## Test and gate results

- `node --check src/assessment.mjs`, `src/hermes-cli.mjs`, and `test/assessment-store.test.mjs`: all pass on the archived head.
- `node --test test/assessment-store.test.mjs test/assessment.test.mjs`: **64 tests, 64 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**.
- `npm test`: **1684 tests, 1684 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**.

### N1 (note) — `test_skipped` is a gate false positive

The changed test contains no `test.skip`, `describe.skip`, `it.skip`, `skip()`/`todo()`, or `{ skip: ... }` directive. Both TAP runs independently report `skipped 0`. The re-indented `process.exit(` calls in `src/hermes-cli.mjs` do contain the gate's `xit\(` substring, confirming the lead's explanation. This is not a skipped test or a product defect; the gate-push command itself was not rerun.

## Unverified areas

- No live supervisor service or real operator store was touched; supervisor behavior was verified through its isolated `kick()` regression scenario.
- No real worker dispatch, provider request, server, network access, or non-Linux filesystem behavior was exercised; none is required for this scoped change.
