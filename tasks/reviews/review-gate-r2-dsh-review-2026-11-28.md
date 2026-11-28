# Independent review: review-gate-fix (codex 74415b6 vs base 7c7d9b9, T27 round 2)

- Reviewer: `dsh/deepseek-flash`, 2026-11-28
- Branch: `agent/codex/review-gate-fix`, head `74415b6`, base `7c7d9b9`
- Brief: `tasks/agent-codex-review-gate-fix.md` (committed on main), with the
  original T27 brief `tasks/agent-codex-review-gate.md`, the prior dsh REJECT
  `tasks/reviews/review-gate-dsh-review-2026-11-28.md` (branch
  `agent/dsh/review-review-gate` at `2b402c9`), the muse ACCEPT
  (`tasks/reviews/review-gate-muse-review-2026-11-28.md`), and AGENTS.md
  "Current direction" rule 10 (karpathy-guidelines)
- Scope: read-only review; wrote only this report and its verdict JSON
- Verdict: **accept** — the eight lead-note items are implemented (S2 only
  partially; see the should-fix), with 1 should-fix and 2 notes remaining, all
  in the `consistent()` parser / diagnostics

## What was reviewed

`git diff --stat 7c7d9b9 74415b6` is 3 files, +228/−28: `src/review-gate.mjs`,
`src/assessment.mjs`, `test/review-gate.test.mjs`. Every changed file is in the
brief's `Files:` allowlist; `package.json`/lockfiles are unchanged and the diff
adds no dependency and no secret. `git diff --check 7c7d9b9 74415b6` is clean.

The full T27 change was also read: `git diff --stat 9726d23 74415b6` is 3
files, +771/−8, the same three files. The code was read with its surrounding
context: `src/review-gate.mjs` in full, the review-gate block in
`src/assessment.mjs:1103-1192`, `src/review-policy.mjs`,
`src/review-verdict.mjs`, `src/role-config.mjs`, `docs/review-verdict.md`, the
new test file, and the real `docs/agents/fleet.json` /
`data/routing-policy.json` / main `data/roles.json`.

The fix is a real round-2 correction, not a cosmetic one: the review job now
records an immutable implementation base/head, the reviewer pool is built from
the dispatch eligibility function, and the parser has explicit section state.
The gate still reuses `reviewTaskFor`/`pickReviewers`/`parseVerdict`/`decide`
and adds no new abstraction or dependency.

## Lead-note verification

| Item | Result | Evidence |
|---|---|---|
| **B1** — bind the verdict to the reviewed implementation attempt | **pass** | `reviewedRefsFor` (`src/review-gate.mjs:13-25`) resolves the branch head with `git rev-parse --verify refs/heads/<branch>^{commit}` and the base with `git merge-base -- <head> <task.base>`, rejecting a non-SHA. The gate records the refs with the pool (`src/assessment.mjs:1124-1134`) and `reviewTaskFor` copies them into `reviewOf.base/head` and puts a deterministic per-attempt hash in the report path (`src/review-gate.mjs:38-44`). `readVerdicts` now rejects a verdict whose `base`/`head` are absent or unequal to the recorded snapshot (`src/review-gate.mjs:151-153`). Tests: same-day recovery gets a different report path and an old-head verdict is refused (`test/review-gate.test.mjs:342`); each field is checked and a legacy review without a snapshot fails closed (`:365`). Own probe: real `reviewedRefsFor` on this workspace returned `base 9726d23505c9d660bbb37726cb8ad041558a9c60`, `head 74415b6a1df343e72ef71d8fe4fe18febd1aeaf9`; a missing branch throws and therefore fails closed. |
| **B2** — reviewer pool uses the same eligibility as dispatch | **pass** | The gate now calls `localEligibility` with `taskType: 'review'`, `capabilities: ['review']` and the real fleet, then passes only shortlisted agent/model lanes to `reviewersFor` (`src/assessment.mjs:1124-1128`). `localEligibility` is the same function `runJob` uses for dispatch (`:660`), including `caps.policy.rules.review` and readiness/model checks. Test `:382` adds an `agy` lane and a real `rules.review` that omits it and asserts only `dsh`/`muse` dispatch. Own simulation with main's `native/hy3`, `mandatory` roles and the real fleet/routing policy: shortlist `codebuddy,dsh,muse`; `agy` is `routing policy does not allow it for review`; high impact selects `codebuddy+muse`; repeated through the real gate with a temp store it dispatched `codebuddy` and `muse`, recorded the real base/head, and accepted on two clean gate-format verdicts. |
| **S1** — severity from the heading's own label | **pass** | The section regex is anchored to the exact heading label (`src/review-gate.mjs:99`): `Blocking`, `Should-fix`, `Notes`/`Note` and `findings` variants only. `## Notes (non-blocking)` resolves to `note`; a bare `## Notes`/`## Note` also maps to `note`; `## Blocking`/`## Should-fix` map to their own severity. Test `:400` covers `Notes (non-blocking)`, `Notes (nonblocking)`, `Note`, `Notes findings`, and a `Checks for blocking regressions` heading that must not be read as a blocking section. |
| **S2** — unparseable findings content fails closed | **partial** | A table, prose line, bare bullet, or fenced block directly under a recognized `## Findings` section now returns `false` (`src/review-gate.mjs:94-95`); the five-case test is `:413`. The residual is after the first heading finding: `inFinding` is set at `:118`, so a later table/prose line is accepted as a finding's detail and is not failed closed. See **S2** below. |
| **N1** — re-read before blocking | **pass** | The fleet-read path re-reads and checks `verifying` after `readFleet` (`src/assessment.mjs:1114-1115`); the verdict write re-reads (`:1173-1175`); the failure block re-reads again before `block` (`:1182-1183`); the catch re-reads and chooses `block`/`report` by the current state (`:1186-1189`). Test `:461` cancels the implementation from inside `readFleet` and asserts the gate does not overwrite the cancellation. |
| **N2** — id-shaped check bullets are not findings | **pass** | Bullets are read only while a recognized findings/severity section is active (`src/review-gate.mjs:90`); a `- T27 tests pass` bullet under `## Checks performed` is ignored. Test `:422` covers both a check bullet and a findings detail bullet. |
| **muse N1** — advisory with an unreadable fleet reports it | **pass** | The fleet-unreadable branch now `report`s the error when not gated (`src/assessment.mjs:1116-1120`) and the catch does the same (`:1189`). Test `:430` asserts the job stays `verifying`, the summary carries `fleet` and `permission denied`, a `supervision.report` is emitted, and nothing is dispatched. |
| **muse N2** — partial shortfall dispatches then blocks after the report | **pass** | `finished` is computed from the submitted review jobs (`src/assessment.mjs:1159`) and the block is gated on `failed.length || finished` (`:1181`), so a shortfall no longer blocks on the first tick; the verdict read still runs and stores `verdicts` before the block (`:1160-1175`). Test `:442` asserts one dispatch, `shortfall: 1`, the job stays `verifying` for a tick, then after the note verdict it blocks with `/shortfall/` and preserves `verdicts[0].ok`/the finding. |

## Findings

### S2 — findings after the first heading finding are still silently ignored (should-fix)

File: `src/review-gate.mjs:94` (state set at `:118`)

`consistent()` fails closed on unreadable content only while `section &&
!inFinding`. Once a heading finding has been accepted, `inFinding` becomes true
and any later non-heading line is treated as that finding's detail. A table of
additional findings after the first heading is therefore invisible.

Concrete scenario (the report's first finding is a heading, then a table row):

    ## Findings
    ### S1 — First issue (should-fix)
    | B2 | blocking | Second issue |

with a verdict `{"verdict":"accept","findings":[{"id":"S1","severity":"should-fix",...}]}`.
`consistent()` returns `true` (probe run against the head module): `S1` is
recorded, the table line is ignored as detail, the map size equals the JSON
length, and `isCleanAccept` sees no blocking finding. The gate would accept an
implementation whose report declares a `B2` blocking finding. This is the
remaining part of the S2 class the brief asked to close, not a new class.

Suggested fix: reject a table row / id-shaped line / prose block after a
finding too (or parse it), and add a mixed heading+table test. A cheap rule is
to reject any `|`-led line or any line that starts with an id token once a
findings section is active, while still allowing indented prose detail.

### N3 — wrapped finding bullets and `- None.` are false-blocked (note)

File: `src/review-gate.mjs:110` (also `:94`, `:118`)

The parser explicitly supports a bullet finding (`- N1 — ...`), but
`inFinding` is set only for headings (`:118`). A bullet finding whose text wraps
onto an indented continuation line makes `consistent()` return `false`:
`## Notes (non-blocking)\n- N1 — text\n  continuation` with an `N1` note finding
is judged inconsistent, so a clean note-only accept is sent to the orchestrator.
The same happens for a `- None.` bullet under `## Findings`, because the
no-findings regex is checked only when no entry matched.

This is fail-closed (no incorrect accept), so it is a note rather than a
blocking issue. Suggested fix: treat an indented continuation of the current
bullet as detail (mirror `inFinding` for bullets), and accept `- None.` /
`- No findings.` as the explicit no-findings statement.

### N4 — async dispatch failure loses the exit code and worker tail (note)

File: `src/assessment.mjs:519` (handler at `:524`)

This is carried by the T27 async-dispatch change rather than by the fix. When
the injected async `exec` rejects for a non-zero exit, the handler passes
`{ ...error, error, status: error.code }`; `result()` then takes the
`run.error` branch, so a non-zero `agent-project` exit becomes `error: 1`,
`detail: "<error.message>"`. The preserved sync path returned `error: 'exit_1'`
and the last four stdout/stderr lines. A failed review dispatch still blocks the
implementation correctly, but the operator-facing summary loses the worker's
tail and the `exit_<code>` shape. Probe: fake rejecting exec with `code: 1`,
`stdout: "OUT"`, `stderr: "ERR"` returned
`{ok:false, error:1, detail:"Command failed: x", branch:"agent/codex/t1"}`.

Suggested fix: map the rejection like the sync path (`status: error.code`,
then `exit_${status}`, detail from `stdout`/`stderr`) and use a string error
code.

## Checks performed (observed output)

- `git diff --stat 7c7d9b9 74415b6` → 3 files, 228 insertions, 28 deletions;
  `git diff --name-only 7c7d9b9 74415b6` → `src/assessment.mjs`,
  `src/review-gate.mjs`, `test/review-gate.test.mjs` (all in the brief's
  `Files:`). Full T27 `git diff --stat 9726d23 74415b6` → same 3 files,
  771 insertions, 8 deletions.
- `node --check src/review-gate.mjs && node --check src/assessment.mjs &&
  node --check test/review-gate.test.mjs` → OK.
- `node --test test/review-gate.test.mjs` → **42 tests, 42 pass, 0 fail,
  0 cancelled, 0 skipped, 0 todo** (859 ms).
- `npm test` (`node --test`) → **1204 tests, 1204 pass, 0 fail, 0 cancelled,
  0 skipped, 0 todo** (19.9 s).
- `git diff --check 7c7d9b9 74415b6` → clean. No `package.json`/lockfile or
  dependency change; no secret-like addition.
- `consistent()` probes on the head module: `## Findings` + table/prose/bare
  bullet/fence → `false` (as tested); `## Notes (non-blocking)` single-line
  bullet → `true`; wrapped bullet → `false`; `- None.` → `false`; table after a
  heading finding → `true` (S2); an unclosed fence can hide a later finding and
  return `true` (same family as S2).
- Existing `tasks/reviews/*.md` + `.verdict.json` pairs: 16 pairs, 4 `true` /
  12 `false`. The 12 are manual review formats (wrapped bullets,
  `(verified fixed; note)` annotations, prose headings) that the gate's own
  `### <id> — <summary> (<severity>)` brief does not produce; they are
  fail-closed, not gate output. This supports N3 but is not a gate-produced
  regression.
- B1 probe: real `reviewedRefsFor` on this checkout → `{ base:
  '9726d23505c9d660bbb37726cb8ad041558a9c60', head:
  '74415b6a1df343e72ef71d8fe4fe18febd1aeaf9' }`; a missing branch throws and
  the gate catch would hold the job.
- B2 probe: `localEligibility` + `reviewersFor` with main's `native/hy3`
  `mandatory` roles and the real fleet/routing policy → shortlist
  `codebuddy,dsh,muse`; `agy`/`opencode` ineligible by
  `routing policy does not allow it for review`; high-impact selection
  `codebuddy+muse`. Full temp-store gate simulation (real base/head, fake
  dispatch, codex implementer, high impact) dispatched `codebuddy` + `muse`,
  wrote attempt-specific report paths, and accepted on two clean gate-format
  verdicts.
- Scope: no servers on 7317/7417, no external network, no implementation file
  edited; `git status` was clean before this report was written.

## Areas not verified

- Live end-to-end `agent-project`/`agent-dispatch` execution with a real
  reviewer agent and a real worktree. The gate simulation used a fake dispatch
  and a fake `git worktree list`; only `reviewedRefsFor` ran against real git.
- A real capability snapshot. `data/capabilities.json` is runtime-generated and
  absent from this checkout; the B2 simulation built a synthetic snapshot from
  the real fleet and routing policy. A real tick would block on a missing/stale
  snapshot before reviewer selection.
- The checked-out `data/roles.json` is still the pre-T28 `kimi`/`disabled`
  configuration because this branch predates main's T28 commit `9cf0f41`.
  Reviewer selection was simulated with main's current `native/hy3` /
  `mandatory` roles; the branch's own config would disable the gate and was not
  edited (out of scope).
- Multi-process supervisor races beyond the in-process tests; the file-store
  lock is the real cross-process mechanism but two OS processes were not
  exercised.
- The failure-block re-read at `src/assessment.mjs:1182-1183` is present but
  only the fleet-read cancellation race is tested directly.
- Dashboard/UI `reviewGate` counters and operator-facing text (out of scope).

## Karpathy guidelines (AGENTS.md rule 10)

The fix is surgical: 3 files, all in the brief's `Files:`, no new dependency,
no adjacent refactor, and it reuses `localEligibility`, `pickReviewers`,
`parseVerdict`, and `decide` instead of duplicating policy. Each lead-note item
has a targeted test. The added parser state (`sectionLevel`, `inFinding`) is
justified by S1/S2/N2, but S2/N3 show the state machine still has two thin
edges. Those are parser completeness findings, not scope creep, and no
implementation file was edited by this review.
