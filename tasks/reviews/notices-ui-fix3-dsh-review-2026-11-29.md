# Independent review of notices-ui-fix3 (muse `a733679` vs base `a066499`, T10d part b round 3)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `notices-ui-fix3`
- **Base:** `a066499` (`agent(muse): agent/muse/notices-ui-fix2`)
- **Head:** `a733679` (`agent(muse): agent/muse/notices-ui-fix3`)
- **Brief:** `tasks/agent-muse-notices-ui-fix3.md`, committed on `main` (`549d419`, "tasks: T10d-b round-3 review briefs").
- **Verdict:** **REJECT** — one blocking finding (B2b). The floor, inflight, neural-cache, summary-focus and dead-helper fixes are implemented and their tests fail when the marking is removed, but the Atomic `__idle` overflow button receives `has-notice-alert` with **no CSS rule that renders a ring**, so the round-2 B2b defect (an alerted idle agent concealed behind `+N idle` in a narrow pane) is not visibly fixed. Two non-blocking should-fix findings remain: the overflow title/aria-label is not refreshed on the live poll path, and the dismiss floor is raised after `await r.json()` rather than at POST success.
- Read-only review. Only the two report files were written; no implementation file was touched, no server was started on 7317/7417, and no external network was used. The mutation checks were run on throwaway copies outside the repository.

## Context

Round 2 (`a066499`) left the codex B1/B3 blocking findings and the dsh B2/B2b/N1/N3/N4 findings. The round-3 brief asks for exactly six fixes: the dismiss floor (B1), registering `NOTICES_INFLIGHT` before request code (B3/N4), syncing Neural's cached `def.alert` (B2), marking the Atomic `__idle` overflow (B2b/codex B2), restoring `<summary>` focus (N1), and removing the unused `hasNoticeAlert` helpers while testing the real marking (N3/S1). This review covers only `git diff a066499 a733679` and its surrounding code.

## Diff and scope

- `git diff --stat a066499 a733679` = **7 files, +611/−69**. `git log --oneline a066499..a733679` contains only `a733679`. `git diff --check a066499 a733679` is clean.
- Per file (`--numstat`): `public/app.js` +42/−11, `public/atomic-view.js` +18/−17, `public/neural-view.js` +21/−15, `public/notices-view.js` +7/−4, `test/atomic-view.test.mjs` +140/−11, `test/neural-view.test.mjs` +133/−11, `test/notices-view.test.mjs` +250/−0.
- All seven touched files are in the brief's `Files:` allowlist. No `src/`, no `package.json`/lockfile, no new dependency or CDN script, no secret in the diff. `public/style.css` was **not** touched; that omission is directly relevant to finding B2b below.

## Brief item verification

| Item | Result | Evidence |
|---|---|---|
| **codex B1 / dsh N4 floor** — no pre-dismiss response applies after POST success, even if the forced GET fails | **pass for the stated race; one narrow window remains (B1-window)** | `NOTICES_FLOOR` is declared at `public/app.js:340`, raised on POST success at `:519`, and passed to `shouldApply` at `:369-371`; `shouldApply(seq, lastApplied, floor)` rejects `s <= floor` at `public/notices-view.js:137-144`. The unit test is `test/notices-view.test.mjs:130-138`; the wiring test (forced GET returns `{ok:false}` and the gated pre-dismiss poll resolves afterwards) is `:256-294` and asserts the feed is not overwritten and only the seed paints. Removing the floor check makes both fail (`not ok 10`, `not ok 12`; 15/17). The remaining window is that the floor is raised after `await r.json()` — see **B1-window**. |
| **codex B3 / dsh N4 inflight registration** — synchronous setup throw cannot cache a settled promise | **pass** | `public/app.js:361-363` creates `mine` with `new Promise`, registers `NOTICES_INFLIGHT = mine`, and only then starts the async IIFE at `:364`; `.then(settle, settle)` resolves it. The fetch-stub test is `test/notices-view.test.mjs:296-311`; it makes the first `fetch` throw synchronously, asserts `NOTICES_INFLIGHT === null`, then asserts the next non-forced poll issues a second request. Moving `NOTICES_INFLIGHT = mine` back after the request start makes the test fail (`not ok 13`; 16/17). |
| **dsh B2 Neural cached def** — a later `paintNode` must not clear a live ring | **pass** | `public/neural-view.js:1112-1126` adds `syncAlerts(alerts)`, updates `n.def.alert` and calls `paintNode` when the cached flag or class disagrees; `public/app.js:481-485` calls it from `paintNoticeRings`. The test is `test/neural-view.test.mjs:176-201` (ring through `paintNode`, cached def agrees, clear removes both). Removing the `paintNode` class toggle fails `not ok 6` and `not ok 7` (6/8); removing `n.def.alert = on` fails `not ok 7` (7/8). |
| **dsh B2b / codex B2 Atomic overflow** — mark the `__idle` overflow with the alert ring and include alerted ids in its title | **fail (user-visible ring); title only correct at sync** | `public/atomic-view.js:541-551` computes `alertIds`, writes `data-overflow-ids`, toggles `has-notice-alert`, and sets `title`/`aria-label`; `public/app.js:471-474` re-derives the class from the stored ids on live updates. The tests are `test/atomic-view.test.mjs:224-266` and `test/notices-view.test.mjs:313-343`; removing the class toggle or the dataset fails `not ok 13` (14/15). However, no loaded stylesheet has an `.atomic-overflow.has-notice-alert` rule (see **B2b**) and the live path does not refresh the title (see **B2b-live**). |
| **dsh N1 / codex N1 summary focus** — poll keeps focus on Weekly audits / Dismissed summaries | **pass** | `public/notices-view.js:112,119` add `data-focus-key="audits"` / `"dismissed"`; `public/app.js:421-434` tracks the active summary and re-focuses the rebuilt `[data-focus-key]` target. The test is `test/notices-view.test.mjs:345-380`; removing the focus-key attributes fails `not ok 15` (16/17). |
| **dsh N3 / codex S1 dead helpers** — remove `hasNoticeAlert`; tests assert real marking and fail if it is removed | **pass** | The helpers and their exports are gone from `public/atomic-view.js` and `public/neural-view.js`; `grep -rn hasNoticeAlert` finds no code reference (the only hit is the agent session log, not a source file). The replacement tests drive `mount`/`sync` and assert the node's `classList` (`test/atomic-view.test.mjs:208`, `test/neural-view.test.mjs:155,176`). Removing the actual `classList.toggle('has-notice-alert', ...)` lines makes the tests fail (atomic 14/15, neural 6/8), so the tests now cover the real marking, not a helper. |
| Brief **"How to verify"** | **pass** | `node --check` on the four changed public files passes. `node --test test/notices-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs` = **40 tests, 40 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (145.9 ms). `npm test` = **1339 tests, 1339 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, exit 0, 19.9 s (Node v22.23.3). |
| Brief **regression tests** | **items 1 and 6 pass; item 4 checks the class but not the visual ring** | The mutation checks above show the floor, inflight, neural-cache, focus, and class-marking tests fail when their implementation lines are removed. The item-4 test asserts `classList.contains('has-notice-alert')` and the title text, which cannot catch a missing CSS rule. |

## Findings

### B2b (blocking) — the overflow button gets `has-notice-alert`, but no CSS rule renders the alert ring

**File:** `public/style.css:4901` (the ring-rule block; the overflow base is `public/style.css:4687`, and the class is added at `public/atomic-view.js:543`)

`renderOverflow` and `paintNoticeRings` now put `has-notice-alert` on the `atomic-overflow` button (`public/atomic-view.js:543`, `public/app.js:471-474`), and `renderOverflow` writes the alerted ids into `title` / `aria-label` (`public/atomic-view.js:546-551`). But the class has no visual effect: `public/style.css:4687` styles `.atomic-overflow` as a `1px dashed var(--faint)` pill, and the only ring rules are `.atomic-node.has-notice-alert .atomic-emblem` (`:4901`) and `.neural-node.has-notice-alert .neural-core` (`:4902`). There is no `.atomic-overflow.has-notice-alert` rule in `style.css` or in the other loaded stylesheet, `compact-panel.css`; `grep -rn "has-notice-alert" public/` confirms the only rule selectors are `.agent-panel`, `.atomic-node`, and `.neural-node`.

**Concrete scenario:** open the Architecture panel in a narrow (<640 px) Atomic view with six idle agents. `maxVisibleFor`/`groupNodes` fold the sixth into the `+N idle` button. Codex, the sixth and idle, gets a high failure notice. `paintNoticeRings` adds the class to the overflow button, but the button's border stays the faint dashed pill and there is no red ring or glow. The operator cannot see that a hidden agent is alerted without hovering for the title (not available on touch) or opening the group. This is the exact round-2 codex B2 situation, so the user-visible part of the item-4 fix is not delivered. The tests pass because `test/atomic-view.test.mjs:245` and `test/notices-view.test.mjs:335` assert only the class, not a rendered style.

**Why blocking:** the brief asks to "mark that overflow node with the alert ring"; a class consumed by no stylesheet is not a ring. The operator-facing defect remains. **Suggested fix:** add a small `.atomic-overflow.has-notice-alert` rule (border/box-shadow, including the light theme) next to `style.css:4901` — this requires the lead to widen the brief's `Files:` allowlist to include `public/style.css` — or set an in-scope inline style/hook on the button in `atomic-view.js` that the existing CSS can style. Do not leave a marker class with no consumer.

### B2b-live (should-fix) — the live ring update does not refresh the overflow title / aria-label

**File:** `public/app.js:471` (also `public/atomic-view.js:546-551`)

The overflow branch of `paintNoticeRings` re-derives the ring class from `data-overflow-ids` but never updates the button's `title` or `aria-label`. Those are written only by `renderOverflow` during an Atomic sync (`public/atomic-view.js:546-551`). The live notices poll calls `paintNotices()` → `paintNoticeRings()` but does not sync the Atomic controller, so a notice that arrives between syncs changes the ring class while the title still says there is no alert.

**Concrete scenario:** narrow pane, folded codex quiet; the overflow title is "1 idle agents grouped — activate to inspect". A 60 s poll brings a high notice for codex; `paintNoticeRings` adds `has-notice-alert`, but the title/aria-label still omit codex until the next architecture sync. Conversely, after the notice is dismissed, the stale title can still name codex. The item-4 requirement "include the alerted agent ids in its title" is met only at sync time, not on the live path. The item-4 tests also cover only the render-time title (`test/atomic-view.test.mjs:246`), not this live update.

**Suggested fix:** in the `__idle` branch, compute the alerted hidden ids from `hidden` and `NOTICE_ALERTS` and update `title` and `aria-label` on every pass, the same way `renderOverflow` does.

### B1-window (should-fix) — the dismiss floor is raised after `await r.json()`, not at POST success

**File:** `public/app.js:519` (the POST success check is `public/app.js:510-512`)

`dismissNoticesRequest` does `const r = await fetch(...)`, checks `if (!r.ok) throw`, then `await r.json()` (`:512`), and only afterwards raises `NOTICES_FLOOR = ++NOTICES_SEQ` (`:519`). The brief says to raise the floor "on POST success"; the code's success boundary is therefore after an additional await that is not needed for the state change (the parsed body is not used). A pre-dismiss poll that resolves while the 200 response body is being parsed can still apply because the floor is still 0. If `r.json()` rejects (empty/truncated body, parse error), the `catch` returns at `:513-515` without setting the floor at all, so a later stale poll can apply; the user also sees "dismiss failed" even though the server already dismissed.

**Concrete scenario:** start a notices poll, dismiss a notice; the POST returns 200, but the body is slow to arrive (or its JSON parse rejects). The pre-dismiss poll resolves in that window and applies its stale payload (floor still 0). The forced refresh then corrects it; if the forced refresh also fails, the stale feed persists until the next 60 s poll. The round-3 wiring test uses a dismiss stub whose `json` resolves immediately and gates the poll until after the dismiss, so it does not cover this window.

**Suggested fix:** set `NOTICES_FLOOR = ++NOTICES_SEQ` immediately after `if (!r.ok) throw`, before any further await; then either ignore the unused body or treat a body-parse failure as non-fatal (the server already dismissed) and proceed to the forced fetch.

## Checks performed

- Read `git diff a066499 a733679` in full, plus `--stat`, `--numstat`, `--name-status`, and `--check`; confirmed the one-commit range and the base/head relationship. All seven touched files are in the brief's allowlist; no `src/`, package/lockfile, dependency, or secret.
- `node --check public/app.js && node --check public/notices-view.js && node --check public/atomic-view.js && node --check public/neural-view.js` → pass.
- `node --test test/notices-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs` → **40 tests, 40 pass, 0 fail**.
- `npm test` → **1339 tests, 1339 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, exit 0, 19.9 s (Node v22.23.3).
- Mutation checks in throwaway copies outside the repo (the repository working tree stayed clean):
  - removed `node.btn.classList.toggle('has-notice-alert', !!a.alert)` in `public/atomic-view.js` → `not ok 12 - sync paints the alert ring on the rendered node markup` (14/15);
  - removed `state.overflowBtn.classList.toggle('has-notice-alert', alertIds.length > 0)` → `not ok 13 - a folded alerted agent rings the overflow button and names its ids` (14/15);
  - removed `state.overflowBtn.dataset.overflowIds = ...` → `not ok 13` (14/15);
  - removed `n.btn.classList.toggle('has-notice-alert', !!n.def.alert)` in `public/neural-view.js` → `not ok 6` and `not ok 7` (6/8);
  - removed `n.def.alert = on` in `syncAlerts` → `not ok 7 - syncAlerts keeps the cached def in agreement...` (7/8);
  - removed the `shouldApply` floor check in `public/notices-view.js` → `not ok 10` and `not ok 12` (15/17);
  - moved `NOTICES_INFLIGHT = mine` back after the request start → `not ok 13 - a synchronous setup throw cannot stick the shared poll promise` (16/17);
  - removed the `data-focus-key` summary attributes → `not ok 15 - a poll keeps focus on the Weekly audits and Dismissed summaries` (16/17).
- CSS inspection for item 4: `public/style.css` and `public/compact-panel.css` were checked for `.atomic-overflow`, `has-notice-alert`, and the ring rules. The `.atomic-overflow` border/background rule is `style.css:4687` (the grouped layout/focus rules at `:4660` and `:4782` do not ring it); `style.css:4901-4902` ring only `.atomic-node .atomic-emblem` and `.neural-node .neural-core`. No `.atomic-overflow.has-notice-alert` rule exists, and no JavaScript outside the class toggle adds a border/shadow.
- Static event-loop trace for B1-window: the floor is raised after `await r.json()`, not at `r.ok`; the test's dismiss stub resolves `json` synchronously and gates the poll, so the window is not exercised.
- Static trace for B2b-live: `paintNoticeRings` updates only the overflow class; `title`/`aria-label` are only written by `renderOverflow` on sync.
- Read-only / environment: no server on 7317/7417, no external network, no implementation file edited; only the two report files written.

## Unverified

- **Live browser rendering / computed style.** The B2b finding is a stylesheet-selector analysis of the two CSS files the dashboard loads, not a rendered probe; the repository has no browser/DOM test environment for computed styles. I did not boot the dashboard or open a browser.
- **Live dismiss/forced-GET HTTP race.** The B1-window finding is event-loop reasoning plus the test stub's behavior; I did not run a server with a slow/failing dismiss body. The main forced-GET-failure race is covered by the in-memory test.
- **Light-theme appearance** of a future overflow ring, and of the existing card/Atomic/Neural rings, was not rendered.
- **Touch / screen-reader behavior** of the overflow title and aria-label was not exercised.
- **Full-suite flakiness:** `npm test` was run once (1339/1339); I did not repeat it to check for timing flakes.
- **The implementer's own report/transcript** is not in the branch (the commit body is the brief heading), so the fixes are checked from the diff and code, not from a muse write-up.

## Karpathy guidelines / AGENTS.md "Current direction" rule 10

1. **Think before coding:** the floor, inflight ordering, and neural cache are reasoned and each has a direct test; the implementation correctly follows the three requested mechanisms. The B2b CSS gap and the B1-window ordering are places where the interaction model was not followed all the way to the user-visible result / the exact success boundary.
2. **Simplicity first:** the production changes are small and local. The new wiring harness in `test/notices-view.test.mjs` is large (it extracts functions from the classic `app.js` source with a hand-rolled brace/quote scanner), but it is a justified response to `app.js` not being importable and it is mutation-verified; I do not count it as a production-simplicity finding.
3. **Surgical changes:** every production edit is in the brief's seven files; no unrelated formatting or refactor; `git diff --check` clean. The one missing piece is outside the allowlist (`public/style.css`), which is why B2b is a scope/allowlist issue for the lead as well as a code finding.
4. **Goal-driven execution:** the item-1, item-2, item-5, and item-6 tests fail when their implementation is removed, and the full suite is green. Item 4's test stops at the class boundary and therefore does not prove the ring is visible; item 1's test does not pin the floor to the POST-success boundary. Those verification gaps are reflected in the findings.

## Read-only statement

No implementation file was modified. No server was started on 7317/7417 and no external network was used. The only files written are this report and `tasks/reviews/notices-ui-fix3-dsh-review-2026-11-29.verdict.json`.
