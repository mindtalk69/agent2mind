# Independent review: codex review-gate-fix (round 2)

- Reviewer: `muse`, 2026-11-28. Independent; not the implementer.
- Branch: `agent/codex/review-gate-fix`, head `74415b6`, base `7c7d9b9`.
- Brief: `tasks/agent-codex-review-gate-fix.md` (fix brief: dsh REJECT B1/B2 + S1/S2/N1/N2 + muse N1/N2).
- Also reviewed the full T27 diff `9726d23..74415b6` against `tasks/agent-codex-review-gate.md`.
- Scope: read-only; wrote only this report and its verdict JSON.
- Verdict: **accept**. No blocking, should-fix, or note findings.

## What was reviewed

`git diff 7c7d9b9 74415b6` touches exactly the brief's `Files:` allowlist
(`src/review-gate.mjs`, `src/assessment.mjs`, `test/review-gate.test.mjs`;
+228/−28). The full T27 diff `9726d23..74415b6` is the same 3 files (+771/−8).
`package.json`/lockfiles unchanged, no new dependency, no secret additions.
No implementation file outside the allowlist was touched.

## Fix verification (brief item by item, each with its test)

- B1 (verdict bound to the attempt): `readVerdicts` now rejects a verdict whose
  `base`/`head` differs from the snapshot recorded on the review job
  (`src/review-gate.mjs:151-153`); the snapshot is resolved at dispatch time by
  `reviewedRefsFor` (`src/review-gate.mjs:13-25`, `rev-parse` of the dispatch
  branch plus `merge-base` with the task base) and stored on the gate
  (`src/assessment.mjs`) and the review job (`reviewTaskFor`,
  `src/review-gate.mjs:43-44`). Report paths now include the attempt hash of
  `job.id:run` (`src/review-gate.mjs:39-40`), so a same-day recovery gets a
  different path. Legacy reviews without a snapshot fail closed. Tests: reuse
  scenario (copied clean artifacts onto the new attempt → `awaiting-orchestrator`
  matching `/head/`), per-field mismatch, snapshot-vs-current-head, legacy
  fail-closed.
- B2 (reviewer pool matches dispatch eligibility): the gate now runs the same
  `localEligibility` the dispatcher applies (taskType `review`,
  capabilities `['review']`) and only lanes in its shortlist reach
  `reviewersFor` (`src/assessment.mjs` gate-creation block); busy eligible
  reviewers stay pool-eligible and queue normally. Test: agy declares `review`
  but is absent from `rules.review` → selection is muse+dsh, both clean reviews
  accept the job end-to-end.
- S1 (heading severity exact): severity comes only from a bracketed/paren
  label or an exact section label (`Blocking` / `Should-fix` / `Notes` and
  variants), never a substring (`src/review-gate.mjs:99-107`). `## Notes
  (non-blocking)` maps to `note`. Test covers `Notes (non-blocking)`,
  `Notes (nonblocking)`, `Note`, `Notes findings`, plus a `blocking`-substring
  checks heading that must not create a finding.
- S2 (unparseable content fails closed): bullets count only inside a section;
  any other non-empty content in a Findings section (tables, prose, bare
  severity words, fenced blocks before a finding) returns inconsistent
  (`src/review-gate.mjs:82-96,110-112`). Five unparsed-content variants tested,
  each → `awaiting-orchestrator` matching `/inconsistent/`.
- N1 (re-read before blocking): the failure path re-reads the job and blocks
  only when still `verifying` (`src/assessment.mjs`); the fleet-read and
  gate-stage points re-read the same way. Test: concurrent cancel during
  `readFleet` leaves the job `cancelled` with zero dispatches.
- N2 (id-shaped check bullets): bullets are parsed only under a section, and
  severity falls back to the section (not the id prefix) unless explicit
  (`src/review-gate.mjs:90,115`). `- T27 tests pass` / `- B1 regression
  covered` under Checks are ignored; details under a heading finding are
  allowed. Tested.
- muse N1 (advisory + unreadable fleet): reports the reason via
  `supervision.report` and keeps the job `verifying` instead of silently
  skipping (`src/assessment.mjs`); gated mode still blocks. Tested with
  `permission denied`.
- muse N2 (partial shortfall): available reviews dispatch immediately; the job
  stays `verifying` until they finish, then blocks with the shortfall reason
  while preserving the verdicts (`src/assessment.mjs`,
  `failed.length || finished` guard plus re-read before block). Tested:
  1 dispatch, still `verifying` mid-flight, then `awaiting-orchestrator`
  matching `/shortfall/` with the reviewer's N1 verdict recorded.

Original T27 behavior is intact: policy modes (disabled/advisory/automatic/
mandatory), implementer exclusion, 2 reviewers for high impact/security,
idempotent once-only dispatch, clean-accept via `decide('accept', { by:
'hermes (review gate)', note: 'review:<id> accept' })`, reject/invalid/
inconsistent/missing/failed → `awaiting-orchestrator`, accept never merges or
pushes (no merge/push code in the module; only async `execFile`), no
synchronous child process on the tick path. Operator's current reviewer role
(`native`/`hy3`, mandatory) maps to the codebuddy lane by model, high impact to
codebuddy+muse — verified by direct `reviewersFor` probe against the checked-in
fleet.

## Findings

None. Every brief item is fixed, tested, and re-verified below. No new
blocking, should-fix, or note-level issue was found in the fix diff.

## Checks performed (observed output)

- `git diff 7c7d9b9 74415b6 --name-only` → `src/assessment.mjs`,
  `src/review-gate.mjs`, `test/review-gate.test.mjs` (all in the brief's
  `Files:`; same 3 files for `9726d23..74415b6`).
- `node --check src/review-gate.mjs && node --check src/assessment.mjs` → pass.
- `node --test test/review-gate.test.mjs` → 42 tests, 42 pass, 0 fail.
- `npm test` → 1204 tests, 1204 pass, 0 fail, 0 cancelled, 0 skipped.
- Direct `consistent()` probes (7 cases: S1 non-blocking heading, blocking-
  substring checks heading, S2 table/prose fail-closed, N2 check bullets,
  house-style notes): all 7 return the expected value.
- Direct `reviewersFor` probes against the checked-in fleet: `native`/`hy3` →
  codebuddy; `kimi`/`kimi-k2.7-code` → muse fallback; high impact + hy3 →
  codebuddy+muse.
- Grep of the new module: no `spawnSync`/`execSync`, no merge/push commands
  (only `errors.push` array appends); `package.json` untouched in both diffs.
- `git status` before writing: clean except this report and its verdict JSON;
  no implementation file edited by this review.

## Areas not verified

- Live end-to-end dispatch against real `agent-dispatch` worktrees and a real
  reviewer agent; no servers started (7317/7417 untouched), no external
  network. Multi-tick flows were exercised through the test doubles only.
- Real `git worktree list --porcelain -z` output against the `readVerdicts`
  parser (tests mock `exec`); the checked-in fleet's `codebuddy`/`hy3` mapping
  was probed via `reviewersFor` only, not via a live mandatory-policy tick
  with the operator's current `data/roles.json` (this worktree predates the
  T28 role change; its roles.json still has the old kimi/disabled reviewer).
- Concurrent-supervisor races beyond the tested cancel-during-`readFleet` path.
- Dashboard/UI presentation of `reviewGate` steps (out of scope; UI untouched).

## Karpathy guidelines (AGENTS.md rule 10)

Surgical: the fix stays inside the 3 brief files, one mechanism per finding,
no adjacent refactors, no new dependency. The `consistent()` parser gains
branches but each is pinned by a targeted fail-closed test rather than
speculative generality. Goal-driven: all 8 brief items have a dedicated test
and the full suite is green.
