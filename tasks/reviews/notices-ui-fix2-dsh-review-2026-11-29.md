# Independent review: notices-ui-fix2 (muse `a066499` vs base `61ab8cd`, T10d part b round 2)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `notices-ui-fix2`
- **Base:** `61ab8cd` (`agent(muse): agent/muse/notices-ui-fix`)
- **Head:** `a066499` (`agent(muse): agent/muse/notices-ui-fix2`)
- **Brief:** `tasks/agent-muse-notices-ui-fix2.md`, committed on `main` (`c026978`, in `e23646e` "T10d-b round-2 review briefs").
- **Verdict:** **ACCEPT** — no blocking finding. B1, B2 (initial paint), N1 (open details + dismiss focus) and N2 are implemented and every brief verify command passes. Five non-blocking findings remain: two should-fix (Neural ring can be cleared by a later `paintNode`; the new `hasNoticeAlert` view helpers are dead and their tests do not cover the real ring path) and three notes (narrow Atomic overflow hides alerted idle agents; poll does not restore `<summary>` focus; a pre-existing synchronous-throw edge in `NOTICES_INFLIGHT`).
- Read-only review. Only the two report files were written; no implementation file was touched, no server was started on 7317/7417, and no external network was used.

## Context

Round 1 (`61ab8cd`) left the four items below from the codex/dsh review of `agent/muse/notices-ui-fix`:
B1 a GET that started before a dismiss could overwrite the post-dismiss feed; B2 the alert ring was
missing in the Atomic and Neural Architecture views; N1 a poll rebuilt the open popover (collapsing
`<details>` / dropping focus); N2 `agentBadges` was a plain object that collided with agent ids such
as `constructor` / `__proto__`. The round-2 brief asks for those four fixes plus tests, and this
review covers only `git diff 61ab8cd a066499` and the surrounding code.

## Diff and scope

- `git diff --stat 61ab8cd a066499` = **8 files, +158/−16**, one commit (`git log 61ab8cd..a066499`
  is only `a066499`). `git merge-base main a066499` = `ed9cff2`; the review base `61ab8cd` is the
  direct parent.
- Per file (`git diff --numstat`): `public/app.js` +59/−9, `public/atomic-view.js` +17/−2,
  `public/neural-view.js` +16/−1, `public/notices-view.js` +17/−3, `public/style.css` +2/−0,
  `test/atomic-view.test.mjs` +13/−0, `test/neural-view.test.mjs` +13/−0,
  `test/notices-view.test.mjs` +21/−1.
- The brief's `Files:` lists the five `public/` files and `test/notices-view.test.mjs`. It does **not**
  list `test/atomic-view.test.mjs` / `test/neural-view.test.mjs`. The lead flagged that as the lead's
  own omission and asked reviewers to accept it; I do not count it as a scope finding. All production
  files touched are in the brief's allowlist; no `src/`, no other tab, no `package.json`/lockfile, no
  new dependency or CDN script, no secret in the diff. `git diff --check 61ab8cd a066499` is clean.
- The fix is surgical: the ring reuses the existing agent-data hook (`atomicAgents()` →
  `neuralAgents()`) and the existing `data-atomic-select` / `data-neural-select` datasets rather than
  adding a new global, and the sequence rule is a small pure `shouldApply` helper.

## Brief item verification

| Item | Result | Evidence |
|---|---|---|
| **B1** sequence: an older GET never overwrites a newer apply | **pass** | `fetchNotices()` takes `++NOTICES_SEQ` for each new request (`public/app.js:354`), bypasses the shared promise only on `force`, applies only when `view.shouldApply(seq, NOTICES_APPLIED)` is true (`:360-369`), and advances `NOTICES_APPLIED` only inside the successful apply block (`:369`). `shouldApply` (`public/notices-view.js:135-141`) returns false for `seq <= lastApplied` and for a non-finite `seq`; the exported helper is used by `app.js:361`. Test `test/notices-view.test.mjs:121-128`. |
| **B1** when the forced fetch fails | **pass (with a caveat, not a violation)** | If the forced refresh after dismiss fails, `NOTICES_APPLIED` stays at its previous value (0 before the first successful apply, or the last applied seq), so a pre-dismiss poll can still apply. That response applies only when **no newer state was applied**, so it does not overwrite a newer apply; the stated B1 rule is "never overwrites a newer apply", and there is no newer apply in this path. The visible effect is only that a failed forced refresh leaves the pre-dismiss feed until the next successful poll — failed-refresh behavior, not a stale overwrite. Confirmed by a standalone model of the exact code: forced-failure left `NOTICES_APPLIED` unchanged and the older poll applied; no newer apply was lost. |
| **B1** `NOTICES_INFLIGHT` cannot leave a stuck promise | **normal path pass; one pre-existing sync-throw note (N4)** | A rejected/timed-out/forced-failure request still reaches `finally`, compares `NOTICES_INFLIGHT === mine`, and clears only when it is the current promise (`public/app.js:374-375`). Overlapping forced requests cannot clear a newer promise. The only stuck shape I could construct is a **synchronous** throw before the first `await` (e.g. `AbortSignal.timeout` unavailable), because then `finally` runs before `NOTICES_INFLIGHT = mine` at `:379`; that is N4 and predates this diff. |
| **B2** ring in Atomic + Neural, fed by existing agent data / select datasets | **pass for the initial paint; two residual gaps (B2, B2b)** | `atomicAgents()` carries `alert: NOTICE_ALERTS.has(card.id)` (`public/app.js:4934`); `neuralAgents()` spreads it (`:5142-5148`). Atomic maps `alert` into its node list and toggles `has-notice-alert` on the node (`public/atomic-view.js:421-428,467`); Neural stores `n.def.alert` and toggles the node class (`public/neural-view.js:508,564`). `paintNoticeRings` also toggles the live DOM from `NOTICE_ALERTS` on `#arch-atomic [data-atomic-select]` and `#arch-neural [data-neural-select]` (`public/app.js:454-460`). Ring CSS exists for `.atomic-node.has-notice-alert .atomic-emblem` and `.neural-node.has-notice-alert .neural-core` (`public/style.css:4901-4902`) and is later than the tone rules, so it wins. Cards keep the `.agent-panel.has-notice-alert` path (`app.js:2821`, `style.css:4899-4900`). |
| **N1** polling does not collapse open `<details>` / drop focus | **pass for open groups and dismiss controls; residual N1 note** | `paintNoticesPop` records open `details` by className, re-renders, and re-opens the same groups (`public/app.js:404-416`); it restores focus for `[data-dismiss]` and `[data-dismiss-all]` (`:409-421`). A `<summary>` is also a control but is not mapped (N1 finding). A dismiss may rebuild, as the brief allows. |
| **N2** prototype-safe id-keyed `agentBadges` | **pass** | `agentBadges` now returns `Object.create(null)` and writes `badges[n.agent]` for every actionable notice (`public/notices-view.js:143-162`). The new test covers `constructor` and `__proto__` and asserts a null prototype (`test/notices-view.test.mjs:130-140`). A direct probe confirmed a plain `{}` collides on all three of `__proto__` / `constructor` / `toString`, while the null-prototype map gives each its own key. The downstream readers (`renderFleet` `app.js:647`, `paintFleetNoticeBadges` `:430-443`) index the map and do not call inherited methods, so the null prototype is safe. |
| Brief **"How to verify"** | **pass** | `node --check` on the four public files → OK; `node --test test/notices-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs` → **31 tests, 31 pass, 0 fail**; `npm test` → **1330 tests, 1330 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, exit 0, 18.9 s (Node v22.23.3). |
| Brief **regression tests** | **B1/N2 pass; Atomic/Neural coverage is N3** | `shouldApply(1,2)` false / `(2,1)` true and the prototype-key test are real regression tests. The Atomic/Neural tests call a newly added `hasNoticeAlert` helper that no production code calls (N3), so the actual `alert` boolean → `classList.toggle` path is not covered. |

## Findings

### B2 (should-fix) — Neural ring can be dropped by a later `paintNode` after a notice arrives

**File:** `public/neural-view.js:564` (also `:508`, `public/app.js:458-460`)

`paintNoticeRings()` toggles `.has-notice-alert` directly from `NOTICE_ALERTS` (`public/app.js:458-460`), but Neural's `paintNode()` re-derives the class from the cached `n.def.alert` (`public/neural-view.js:564`), and that field is only refreshed in `syncAgents()` (`:508`). `paintNode()` is also called outside a sync by `togglePin` (`:599`, P/double-click), Reset (`:641`), the labels checkbox (`:647`) and drag-end (`:992`).

**Concrete scenario:** Neural is the active Architecture view and codex has no notice, so `n.def.alert` is `false`. A 60 s poll brings a high failure notice for codex; `paintNoticeRings` rings the node correctly. The operator toggles "labels" (or presses P on codex / drags it); `paintNode` reads the stale `false` and removes the ring. The ring stays off until the next architecture sync or the next 60 s poll.

**Why non-blocking:** the initial paint and the poll repaint are correct; the ring self-heals on sync/poll and no data is lost. **Suggested fix:** stop toggling `has-notice-alert` in `paintNode` (let `paintNoticeRings`/sync own it), or pass/refresh the alert state so `paintNode` cannot clear a live ring.

### B2b (note) — narrow Atomic panels hide alerted idle agents behind "+N idle"

**File:** `public/app.js:456` (also `public/atomic-view.js:222-236,530-549`)

`paintNoticeRings` explicitly skips the `__idle` overflow node (`public/app.js:456`), and `groupNodes` ranks only `active` (`atomic-view.js:226`), so below 640 px (`maxVisibleFor`, `:231-236`) an alerted **idle** agent can be folded into the single `atomic-overflow` button (`:530-549`) instead of getting a per-agent node when the fleet exceeds the visible cap. A failure notice commonly leaves the agent idle.

**Concrete scenario:** narrow Architecture pane (<640 px), codex idle with a high `needs top-up` notice. Codex is in the `+N idle` group, the visible overflow button has no ring rule and `paintNoticeRings` skips it, so the operator cannot see that codex (or any hidden idle agent) is alerted without opening the group. The default wide pane (>=640 px) shows every node, so this is a note. **Suggested fix:** rank alerted agents like active ones in `groupNodes`, or ring the overflow button when any hidden id is in `NOTICE_ALERTS`.

### N1 (note) — poll keeps open `<details>` and dismiss focus, but not `<summary>` focus

**File:** `public/app.js:409` (also `:404-421`)

`paintNoticesPop` records open `details` by className and re-opens them (`:404-416`), which fixes the collapse half of N1, and it restores focus for `[data-dismiss]` and `[data-dismiss-all]` (`:409-421`). A `<summary>` is a focusable control but is not mapped: `focusKey` stays null and the rebuilt DOM leaves focus on `<body>`.

**Concrete scenario:** open the notices popover, click (or tab to and press Enter on) "Weekly audits" so the `<summary>` has focus, then a 60 s poll applies. The group is re-opened correctly, but focus is dropped because the old summary was removed and no equivalent target is focused.

**Why non-blocking:** the brief's main cases (open groups stay open; a dismiss-button focus is kept) work; this is an accessibility edge. **Suggested fix:** give the summaries a stable `data-focus-key` and restore that too, or patch the panel in place.

### N3 (should-fix) — the new `hasNoticeAlert` helpers are dead production code and the view tests do not cover the real ring path

**File:** `public/atomic-view.js:209` (also `public/neural-view.js:257`, tests `test/atomic-view.test.mjs:126`, `test/neural-view.test.mjs:68`)

Both views add and export `hasNoticeAlert(...)`, but no production code calls it; `grep -rn hasNoticeAlert public/ test/` finds only the two definitions, the two exports (`atomic-view.js:250`, `neural-view.js:329`) and the two tests. The real path is the `alert` boolean on the agent object (`public/app.js:4934`) and `classList.toggle('has-notice-alert', !!a.alert / !!n.def.alert)` (`atomic-view.js:467`, `neural-view.js:564`), plus the DOM toggle in `paintNoticeRings`.

**Why should-fix:** the tests assert the wrong object. A regression in the actual `alert` field or class toggle (e.g. dropping `!!a.alert`) would still pass the suite, so the brief's "atomic/neural alert marking covered by a test" is not really met, and the helper is an unused abstraction (Karpathy rules 2 and 4). **Suggested fix:** remove the dead helpers and test the real mapping/class path, or wire the helper into the render path and pass it the alert set. (The two test files themselves are the lead-accepted scope omission; this finding is about their content, not their path.)

### N4 (note) — `NOTICES_INFLIGHT` can cache a settled promise only on a synchronous throw (pre-existing)

**File:** `public/app.js:379` (also `:354-378`)

The request IIFE starts at `:356` and runs synchronously to its first `await`; `NOTICES_INFLIGHT = mine` is assigned only after the IIFE returns, at `:379`. If `fetch(...)` throws synchronously before the first await (e.g. `AbortSignal.timeout` is unavailable, or a sync `fetch` throw in an old runtime), the `catch`/`finally` run while `mine` is still `null`; when no previous request is inflight, `NOTICES_INFLIGHT === mine` (`null === null`) clears it, and `:379` then caches the already-settled promise; when a previous request is inflight, `:379` overwrites it with the settled promise. Either way every later non-forced poll returns that promise and never fetches again; only a forced call starts a new request. I reproduced this with a standalone model of the exact code (the fetch call count stayed at 1 after the first failure).

The normal async rejection/timeout and forced-failure paths clear correctly and cannot stick (verified in the same model). The assignment-after-IIFE shape predates this diff (the old code and `fetchCapabilities` share it), so this is a note, not a regression of the B1 fix. **Fix if desired:** start the operation behind `Promise.resolve().then(...)` so it cannot throw synchronously, or assign `NOTICES_INFLIGHT` before the first await.

## Checks performed

- Read `git diff 61ab8cd a066499` in full, plus `--stat`, `--numstat`, `--name-status`, `--check` and the commit metadata; confirmed the base/head relationship and that the branch contains exactly one commit over `61ab8cd`.
- Read the surrounding code: `fetchNotices`/`paintNotices`/`paintNoticesPop`/`paintNoticeRings`/`renderNoticesPop`/`dismissNoticesRequest` (`public/app.js:323-500`), `notices-view.js` in full, `atomic-view.js` (`groupNodes`, `maxVisibleFor`, `hasNoticeAlert`, node sync, overflow), `neural-view.js` (`syncAgents`, `paintNode`, `togglePin`, toolbar, drag), `atomicAgents`/`neuralAgents` (`app.js:4914-4925,5142-5149`), the CSS ring rules and the token definitions.
- `node --check public/app.js && node --check public/notices-view.js && node --check public/atomic-view.js && node --check public/neural-view.js` → all pass.
- `node --test test/notices-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs` → `1..31`, **31 tests, 31 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**.
- `npm test` → `1..1330`, **1330 tests, 1330 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, exit 0, `duration_ms 18930.5`, Node v22.23.3.
- B1 logic probes (standalone model of the exact code): newer apply wins over a later older response; a failed forced fetch does **not** advance `NOTICES_APPLIED` and therefore does not overwrite a newer apply; overlapping forced requests only clear their own inflight; the normal async failure path does not stick.
- N2 probe: a plain `{}` `agentBadges` loses `__proto__` / `constructor` / `toString` to the prototype (keys `[]`); the `Object.create(null)` map gives all three own keys; the new test passes. Verified the downstream `badges[agent]` readers are index-only.
- N1 static trace: open-details preservation is keyed by stable classNames `notices-audits` / `notices-dismissed`; dismiss and dismiss-all focus targets exist after a poll; summary focus is not handled.
- B2 static trace: `atomicAgents`/`neuralAgents` carry `alert`; both views and `paintNoticeRings` toggle the class; the new CSS is at the end of `style.css` and wins over the tone rules; Cards/Characters still use `.agent-panel.has-notice-alert`.
- Scope/read-only checks: no `src/`, no other tab, no package/lockfile, no new dependency or secret; no server, no network; only the two report files written.

## Unverified

- **Live browser/DOM rendering.** The repository has no DOM test environment and I did not boot a dashboard or open a browser. The B2 neural stale-ring and N1 `<summary>` focus findings are code-inspection findings, not rendered probes; the page wiring is checked statically and through the existing suite (which reads `index.html`), and no live browser evidence is claimed for this round.
- **Live dismiss / forced-failure network round trip.** I modeled the sequence and inflight logic rather than driving a real POST plus failing GET against a server. The route tests pass, but the forced-failure race was not exercised over HTTP.
- **The N4 synchronous-throw edge** is a standalone model, not an app run; I did not test an actual browser without `AbortSignal.timeout`.
- **The implementer's own report/transcript** is not in the branch (the commit body is the brief heading), so the brief's "report which files render the ring" item is checked from the code here, not from a muse write-up.
- **Light-theme appearance** of the new Atomic/Neural glow: the new rules use `var(--error)` (defined in dark and light) but the pink glow is hard-coded; I did not render the light theme or confirm the glow contrast visually.
- **Narrow-width popover/pill layout, screen-reader announcement of the bell count, and non-Chromium support for `CSS.escape`** were not exercised.

## Karpathy guidelines / AGENTS.md "Current direction" rule 10

1. **Think before coding:** the fix reads the existing agent data and select datasets instead of inventing a new global; the sequence rule is stated and unit-tested. The B2 neural stale-field issue and the N1 summary gap show two places where the implementation did not fully follow the interaction model through, but the main paths are reasoned and tested.
2. **Simplicity first:** the changes are small and local; the one simplicity exception is the two unused `hasNoticeAlert` helpers (N3), which add code without a production caller.
3. **Surgical changes:** all production edits are in the brief's files; no unrelated formatting or refactor; the two extra test files are the lead-accepted omission, not unrelated churn. `git diff --check` clean.
4. **Goal-driven execution:** the B1 and N2 goals have direct regression tests and pass; the B2 goal is tested only through the dead helper (N3) and needs a real-path test. The full `npm test` is green.

## Read-only statement

No implementation file was modified. No server was started on 7317/7417 and no external network was
used. The only files written are this report and
`tasks/reviews/notices-ui-fix2-dsh-review-2026-11-29.verdict.json`.
