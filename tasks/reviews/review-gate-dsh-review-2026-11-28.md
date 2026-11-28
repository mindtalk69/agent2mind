# Independent review: codex review-gate (PRD T27)

- Reviewer: `dsh/deepseek-flash`, 2026-11-28
- Branch: `agent/codex/review-gate`, head `7c7d9b9`, base `9726d23`
- Brief: `tasks/agent-codex-review-gate.md` (committed on main at the base)
- Scope: read-only review; wrote only this file and the verdict JSON
- Verdict: **reject** — 2 blocking, 2 should-fix, 2 notes

## What was reviewed

`git diff 9726d23 7c7d9b9` is 3 files, +571/−8, and every changed file is in the
brief's `Files:` allowlist: `src/review-gate.mjs` (new), `src/assessment.mjs`,
`test/review-gate.test.mjs`. No implementation file outside the allowlist was
touched, `package.json`/lockfiles are unchanged, and the diff adds no secret and
no new dependency (`node:child_process`/`node:util` are builtins).

The core behaviour matches the brief on the paths I exercised: `reviewersFor`
maps the `roles.json` reviewer (provider/model, no agent id) onto a lane before
`pickReviewers`; the implementer is excluded; high impact/security request two;
`reviewTaskFor` carries the original objective/acceptance/files, the implementer
branch as `base`, `dependsOn`, the two report paths, `hermes (review gate)`
authorization and `channel: local`; the gate records `steps.reviewGate` and uses
a deterministic review id so ticks, restarts and concurrent supervisors submit a
given review once; clean, schema-valid, report-consistent accepts go through
`decide('accept', { by: 'hermes (review gate)', note: 'review:<id> accept' })`;
reject/invalid/inconsistent/missing/failed reviews go to
`awaiting-orchestrator` with reasons; `disabled` does nothing; `advisory` never
accepts or blocks; `automatic` is high-impact/security only; `mandatory` covers
every non-review task. Accept does not merge or push. The supervisor default
dispatch is now asynchronous (`execDispatch`/`execAsync`) and the old synchronous
`defaultDispatch` fallback is preserved for direct callers. The T6 ingestion,
T19 recovery and T0 queue-drain interactions are exercised by the tests.

## Findings

### B1 — Stale/copied verdicts are accepted: base/head are never checked against the reviewed attempt (blocking)

File: `src/review-gate.mjs:118` (also `src/review-gate.mjs:24-30`)

`readVerdicts` checks the verdict's `task` (line 118), `reviewer` (line 119) and
report consistency (line 120), but never checks that `verdict.base`/`verdict.head`
are the implementation attempt's base/head. The report path is
`tasks/reviews/<task>-<reviewer>-review-<date>.md` (line 24); the attempt hash is
only in the review **job id** (lines 26-27), so a recovery review on the same day
reuses the same report path. The comment at line 25 ("recovery never reuses an old
review") is therefore not enforced.

Concrete scenario: implementation T27 attempt 1 finishes and its
`tasks/reviews/T27-muse-review-2026-11-28.md` and `.verdict.json` are clean.
Attempt 2 (a recovery) finishes the same day; the reviewer copies the prior clean
report and verdict onto the new review branch instead of writing new findings.
`readVerdicts` reads the new worktree, finds the task/reviewer match and the
report/JSON consistent, and returns `ok: true`; the gate calls `decide('accept')`
for attempt 2 even though the verdict's `head` is attempt 1's commit. This is the
same "copied verdict" class T27 exists to stop, just with both files copied.

Evidence: a direct `readVerdicts` probe with a review worktree whose
`HEAD` is `9999999` and a verdict `{base:"1111111", head:"2222222"}` returns
`{ok:true, errors:[]}`. The test `all high-impact reviewers ...` also accepts
`bbbbbbb`/`aaaaaaa` without checking the branch SHA.

Suggested fix: compare `verdict.head` to the reviewed implementation branch head
(and `base` to its merge-base), or make the report/verdict path attempt-specific;
treat a mismatch as an invalid verdict and hold the implementation in
`awaiting-orchestrator`.

### B2 — High-impact reviewer selection bypasses the routing policy that the dispatch gate applies (blocking)

File: `src/assessment.mjs:1118` (policy check at `src/assessment.mjs:357-358`,
selection at `src/review-gate.mjs:13-18`)

The gate builds the reviewer pool from all fleet lanes that `pickReviewers`
considers eligible by `capabilities` (line 1118 filters only
`policy.exclude`/`dispatchable`). The review job is then dispatched through
`runJob` -> `localEligibility`, which applies `caps.policy.rules[taskType]` at
line 357-358. Those two sources disagree for `agy`: `docs/agents/fleet.json`
declares `agy` with `capabilities: ["ui","review"]`, but
`data/routing-policy.json`/`data/capabilities.json` `rules.review` is
`["kimi","codebuddy","grok","muse","dsh"]` and omits `agy`.

Concrete scenario (simulated against the real `docs/agents/fleet.json` and
`data/capabilities.json`, temp store, fake dispatch, `reviewerPolicy:
"mandatory"`, high-impact task): `reviewersFor` selects `muse` + `agy`. The
muse review dispatches; the agy review is held with
`no assigned lane is eligible for this task` because
`ineligible: agy ... "routing policy does not allow it for review"`. After the
second tick the implementation is `awaiting-orchestrator` with
`review ... failed: ... no assigned lane is eligible`, instead of being
auto-accepted on two clean reviews. The branch therefore does not meet the lead
note "2 reviewers for high impact/security" end-to-end in this project.

Suggested fix: pass `fleet.lanes` already filtered by the same review routing
policy to `reviewersFor` (or let `localEligibility` skip the legacy
`allowedByPolicy` check for `task.reviewOf`, whose reviewer was already selected
by capability); add a test with a real `caps.policy.rules.review` that omits a
capability-declared reviewer.

### S1 — Notes non-blocking heading is parsed as a blocking section (should-fix)

File: `src/review-gate.mjs:76` (section assignment at line 81)

For a heading without an id, the `explicit` regex at line 76 searches the whole
heading for a severity word. `## Notes (non-blocking)` contains the substring
`blocking`, so `explicit` becomes `blocking` and line 81 sets `section =
"blocking"`. Note bullets under that heading are then recorded as blocking.

Concrete scenario: a clean accept report written in the existing house style
`tasks/reviews/completion-ingest-muse-review-2026-11-28.md:52`
(`## Notes (non-blocking)` followed by `- N1 — ...`) with a JSON `N1` note. The
gate returns `consistent(...) === false`, logs
`report/verdict findings inconsistent`, and sends an otherwise clean review to
`awaiting-orchestrator` instead of accepting it.

Suggested fix: require the severity for a no-id heading to be a parenthetical/
bracket label (as for the id case), and treat `non-blocking`/`nonblocking` as a
non-severity phrase; a plain "Notes" heading should map to `note`.

### S2 — Findings in a table or prose are invisible, so a clean JSON can be accepted (should-fix)

File: `src/review-gate.mjs:69-70` (final comparison at `src/review-gate.mjs:89-90`)

The parser only recognises `##`-`######` headings and `-`/`*`/`+` bullets. A
finding written as a table row (`| S1 | should-fix | ... |`) or as prose is not
added to the map. If the JSON then has `findings: []`, the map size 0 equals the
JSON count 0 and `consistent` returns `true` — the exact 2026-11-28 class (a clean
JSON contradicting the report) is missed for that report format.

Concrete scenario: a report with a findings table containing an `S1` should-fix
and a verdict `{verdict:"accept", findings:[]}`; `consistent` returns `true`, so
the gate can call `decide('accept')`. The reviewer brief tells reviewers to use
`### <id> — ... (<severity>)`, which is handled, but the gate should fail closed
on a report that contains a finding-like table/prose rather than silently
accepting it.

Suggested fix: require a report with no JSON findings to state explicitly "no
findings" and reject other finding-like content (table rows, `S\d`/`B\d` text),
or parse table rows as findings.

### N1 — The blocking path can overwrite a concurrent cancel/accept (note)

File: `src/assessment.mjs:1162`

The verdict-read path re-reads the job and checks it is still `verifying` before
`saving`/accepting (lines 1154-1155, covered by the cancel-race test). The
failure path at line 1162 (`block(job, reasons.join('; '), ...)`) uses the job
snapshot from line 1138 without re-reading. If another supervisor/orchestrator
cancels or accepts the implementation between the `store.list()` snapshot and
this `block`, the gate writes `awaiting-orchestrator` over that terminal state.
A re-read with `state === 'verifying'` (as in the verdict path) would close it.

### N2 — ID-looking bullets in non-findings sections are treated as findings (note)

File: `src/review-gate.mjs:73` (severity fallback at line 85)

Any bullet that starts with an id-shaped token is treated as a finding even under
`## Checks performed`/`## Areas not verified`; if no severity is present the
fallback is `null` and line 86 returns `false`. For example a check bullet
`- T27 tests pass` makes a clean report inconsistent (false block). The gate's
own brief tells reviewers to use headings for findings, but the parser should
only look for ids inside a findings section or after a declared severity.

## Checks performed (observed output)

- `git diff --stat 9726d23 7c7d9b9` -> 3 files, 571 insertions, 8 deletions;
  `git diff --name-only` -> `src/assessment.mjs`, `src/review-gate.mjs`,
  `test/review-gate.test.mjs` (all in the brief's `Files:`).
- `node --check src/review-gate.mjs && node --check src/assessment.mjs` -> OK;
  `node --check test/review-gate.test.mjs` -> OK.
- `node --test test/review-gate.test.mjs` -> 28 tests, 28 pass, 0 fail,
  0 skipped.
- `npm test` -> 1190 tests, 1190 pass, 0 fail, 0 cancelled, 0 skipped
  (18.9 s).
- `consistent` probe over the existing `tasks/reviews/*.md` +
  `*.verdict.json` pairs: 17 pairs, 9 return `true` and 8 return `false`. The 8
  false pairs are manual review formats (notes sections, varied heading styles)
  that the parser does not fully support; they reinforce S1/S2 but were not
  produced by the gate. The known-good gate-shaped pairs (the T13b
  `startup-blocking` muse/agy pairs and `completion-ingest-r2-*`) return the
  expected values, and the `## Notes (non-blocking)` and table/prose false
  results above were reproduced directly.
- Real-fleet simulation: temp assessment store, real
  `docs/agents/fleet.json`, real `data/capabilities.json`, fake dispatch,
  `reviewerPolicy: mandatory`, high-impact task -> `muse` + `agy` selected,
  `agy` held by `routing policy does not allow it for review`, implementation
  `awaiting-orchestrator` after the second tick (B2).
- Stale-verdict probe: `readVerdicts` returned `ok: true` for a review worktree
  `HEAD 9999999` and verdict `head 2222222` (B1).
- Secret/dependency scan of the diff: no secret-like additions; no new
  dependency; `package.json` unchanged.
- `git status` before writing this report: clean; the only files written by this
  review are this report and its verdict JSON.

## Areas not verified

- Live end-to-end review dispatch against real `agent-dispatch` worktrees and a
  real reviewer agent; no servers were started (7317/7417 untouched) and there
  is no external network. The T6/T19/T0 paths were verified through the test
  doubles and the real data simulation above only.
- The concurrent-supervisor race on the `block` path (N1); only the
  verdict-IO cancellation race is tested.
- The current `data/roles.json` has `reviewerPolicy: "disabled"`, so the gate
  is off in the checked-out configuration; the B2 simulation used a temporary
  policy. The real reviewer role model (`kimi-k2.7-code`) also does not match a
  ready fleet lane, so the operator's intended reviewer is not exercised by the
  current data.
- Dashboard/UI `live-sync` `reviewGate` counters (out of scope) and any
  operator-facing status text.
- Capability snapshot freshness: the checked-in `data/capabilities.json` is
  older than the assessment snapshot max age, so a real tick would block before
  reviewer selection unless the snapshot is refreshed.

## Karpathy guidelines (AGENTS.md rule 10)

The change is surgical (3 files, no adjacent refactors, no new dependency) and
goal-driven (the review test file covers the brief's acceptance bullets). The
`consistent` heuristic parser is more complex than the heading-only contract
needs and is where S1/S2 live; the reviewer selection and dispatch changes are
otherwise small and reuse `pickReviewers`/`parseVerdict`/`decide` as the brief
asks. No implementation-file edit was made by this review.
