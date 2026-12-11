# Stall fix 6: linear `readAssignmentRecords` dedupe

Date: 2026-12-11. Parent profile: `tasks/reports/ql-perf-live-feed-profile.md` §3/§5 item 1.

## Change

`src/delegation.mjs` only. The two-log path deduplicated with
`rows.filter((row, index) => rows.findIndex(...) === index)` — O(n²) in
`JSON.stringify` calls. It now serializes each row once and keeps the first
occurrence through a `Set`:

```js
let unique = rows;
if (targets.length > 1) {
  const seen = new Set();
  unique = [];
  for (const row of rows) {
    const key = JSON.stringify(row);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }
}
```

Same `JSON.stringify(row)` key, same first-occurrence order before the stable
`at` sort, same final order. Single-file reads keep every row, including
repeats, as before. Signature and return shape unchanged; `src/server.mjs`
untouched.

## Result (3,000-row fixture, mirrored in both logs, median of 3 calls)

| Build | Median read time | Verdict |
|---|---|---|
| Base (old O(n²)) | ~6,856–6,890 ms | seconds, as profiled |
| This branch (linear) | ~21–53 ms | well under the 300 ms budget |

`test/assignment-records-dedupe.test.mjs` covers: (a) equivalence with an
embedded copy of the old algorithm (mirrored duplicates, in-file repeats,
equal `at`, rows without `at`); (b) single-file reads keep repeats;
(c) the 3,000-row scale assertion above. `test/delegation.test.mjs` still
passes and `npm test` is green.

## Raw command output

New code (this branch), two consecutive runs:

```
$ node /tmp/a2m-bench-dedupe.mjs && node /tmp/a2m-bench-dedupe.mjs
rows=3000 runs_ms=53.2,29.4,54.8 median_ms=53.2
rows=3000 runs_ms=44.3,20.7,19.9 median_ms=20.7
```

Old code (fix stashed, i.e. base `src/delegation.mjs`), two consecutive runs:

```
$ git stash push -- src/delegation.mjs && node /tmp/a2m-bench-dedupe.mjs && node /tmp/a2m-bench-dedupe.mjs; git stash pop
Saved working directory and index state WIP on agent/muse/ql-perf-assignment-dedupe: bc4d2a8 briefs: stall fix 6 assignment dedupe, stall fix 7 live-feed payload
rows=3000 runs_ms=10072.2,6856.5,6820.8 median_ms=6856.5
rows=3000 runs_ms=6889.9,6824.5,8036.7 median_ms=6889.9
On branch agent/muse/ql-perf-assignment-dedupe
Changes not staged for commit:
  (use "git add <file>..." to update what will be committed)
  (use "git restore <file>..." to include in what will be committed)
	modified:   src/delegation.mjs

Untracked files:
  (use "git add <file>..." to include in what will be committed)
	test/assignment-records-dedupe.test.mjs

no changes added to commit (use "git add" and/or "git commit -a")
Dropped refs/stash@{0} (accac4b2a25b2d2dc6b3cea1429412b5ba838c4e)
```

(The bench script builds the same 3,000-record fixture as the scale test,
writes it to both logs, and prints per-run and median milliseconds over
3 `readAssignmentRecords()` calls.)
