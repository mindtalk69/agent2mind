# Independent review: notices-ui-fix (muse `61ab8cd` vs base `ed9cff2`, T10d part b)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `notices-ui-fix`
- **Base:** `ed9cff2` (`tasks: T10d-b notices UI (muse)` — the tree before the feature). The brief's classification line also names `1005791` (the original feature commit); that is the base for the fix-only diff `git diff 1005791 61ab8cd`, which I reviewed separately below.
- **Head:** `61ab8cd` (`agent(muse): agent/muse/notices-ui-fix`)
- **Briefs:** `tasks/agent-muse-notices-ui.md` (original feature, T10d part b) and `tasks/agent-muse-notices-ui-fix.md` (dismissed-flag fix), both committed on `main` (`180eb5c`, `0c25293`).
- **Verdict:** **ACCEPT** — no blocking finding. The dismissed-notice bug the lead found is fixed on both sides (the API now stamps every notice with `dismissed`, and the panel/badges/rings filter it), the original feature behavior is present, escaping is complete, and `npm test` is 1326/1326. One should-fix (S1: the Architecture alert ring is absent in the Atomic and Neural fleet views) and one note (N1: forced notice refresh can race an in-flight poll) remain; neither breaks the default Cards path or the acceptance tests.
- Read-only review. Only the two report files were written. No implementation file was touched, no server was started on 7317/7417, and no external network was used.

## Context

T10d part a added `GET /api/notices` and `POST /api/notices/dismiss` (`src/notices.mjs`).
Part b adds the operator UI: a top-bar bell with the server's unread count, a popover fed by
`A2M_NOTICES.panelHtml`, a Fleet pill per affected agent, and an alert ring on the Architecture
agent node. The lead found before review that dismissed notices stayed visible because
`collectNotices` only used the dismiss store for `unread`; `61ab8cd` adds `dismissed` to every
returned notice and makes the view filter it.

`public/app.js` is the integration point: `fetchNotices()` (line 346 onward) loads
`/api/notices`, `paintNotices()` (line 373) paints the bell, the open popover, the Fleet pills
and the Architecture rings, and a single delegated document click handler (line 446) toggles the
popover and POSTs dismissals. `public/notices-view.js` is a pure IIFE (no DOM, no fetch) that
publishes `A2M_NOTICES = { bellLabel, panelHtml, agentBadges, archAlerts, kindLabel }`.

## Scope and diff

- `git diff --stat ed9cff2 61ab8cd` = **7 files, +526/−6**: `public/app.js` (+140/−2),
  `public/index.html` (+8), `public/notices-view.js` (+182, new), `public/style.css` (+33),
  `src/notices.mjs` (+1), `test/notices-view.test.mjs` (+139, new), `test/notices.test.mjs`
  (+23/−4).
- Every path is in the union of the two briefs' `Files:` allowlists: the original brief lists
  `public/notices-view.js`, `public/index.html`, `public/app.js`, `public/style.css`,
  `test/notices-view.test.mjs`; the fix brief lists `src/notices.mjs`, `test/notices.test.mjs`,
  `public/notices-view.js`, `public/app.js`, `test/notices-view.test.mjs`. The two new-file
  "scope escalation" entries are the known new-file false positive the lead names; no
  implementation file outside the allowlists changed.
- Fix-only diff `git diff 1005791 61ab8cd` = **4 files, +79/−11**: `public/notices-view.js`
  (+14/−7), `src/notices.mjs` (+1), `test/notices-view.test.mjs` (+41),
  `test/notices.test.mjs` (+23/−4). Exactly the fix brief's five listed paths minus
  `public/app.js` (which the fix brief says should change only if the view functions require it;
  it did not need to). `git diff --check ed9cff2 61ab8cd` is clean.
- `package.json` and lockfiles are unchanged; no new dependency, no new CDN script (the new JS is
  the local `/notices-view.js`), no secret or key in the diff.
- `node --check public/notices-view.js`, `node --check public/app.js`,
  `node --check src/notices.mjs` → all pass.

## Lead-note verification

| Lead note | Result | Evidence |
|---|---|---|
| Base `ed9cff2` is before the feature; both briefs apply | confirmed | `git merge-base main 61ab8cd` = `ed9cff2`; `git show --stat ed9cff2` has no T10d-b files; briefs are `180eb5c`/`0c25293` on main. |
| Dismissed notices stayed visible; API had no `dismissed`; fixed in `collectNotices` and the view | confirmed | `src/notices.mjs:151` stamps `notice.dismissed = Object.hasOwn(dismissed, notice.id)`; `public/notices-view.js:104-105,118-121` splits active/dismissed and `:137,158` filter dismissed in `agentBadges`/`archAlerts`. The regression tests are `test/notices.test.mjs:175-187` and `test/notices-view.test.mjs:80-119`. |
| `npm test` 1326/1326 | reproduced | `1..1326`, `# tests 1326`, `# pass 1326`, `# fail 0`, `# cancelled 0`, `# skipped 0`, `# todo 0`, 18.8 s. |
| On a spare port, index serves `#notices-btn`/`#notices-pop` and `notices-view.js` (200); `/api/notices` notices carry `dismissed` booleans | confirmed statically + by the route test; live server not re-started here | `public/index.html:106-112,638`; `public/notices-view.js` is loaded before `/app.js`; `test/notices.test.mjs:259-264` boots the real `src/server.mjs` on an ephemeral loopback port and asserts `[true,false]` then all `true`. I did not independently boot a dashboard (see Unverified). |
| Muse did not draw the from→to move line; no reusable agent-to-agent edge helper; brief allowed skipping | confirmed | `drawArchEdges()` (`public/app.js:8337-8401`) only builds the hard-coded orchestrator→card dispatch route and the card→gate result route. `archEdgeGroup()` (`:8330`) takes a precomputed path string and `AM.routePath()` (`public/arch-model.js:868`) is a generic polyline router, but there is no agent-to-agent edge builder or layer. The code comment at `public/app.js:2772-2773` is accurate; the brief's "add only the ring and say so" fallback applies. `archAlerts().moves` is computed and discarded. |

## Brief verification

| Brief item | Result | Evidence |
|---|---|---|
| **Original 1:** `notices-view.js` classic IIFE, no DOM/fetch, publishes the four functions (plus `kindLabel`) and routes every string through `esc` | pass | Lines 1-182; UMD export at 180-181. `panelHtml` uses the passed `esc` for title, project, branch, kind, label, agent, severity, icon, id and aria-label (`:74-98,100-123`); `defaultEsc` exists for direct use. |
| `bellLabel` 0 / 5 / 99 / 120 | pass | `public/notices-view.js:41-47` (`''`, `'5'`, `'99'`, `'99+'`); covered by `test/notices-view.test.mjs:26-32`. |
| `panelHtml` newest first, kind icon/label, title, `project · branch`, relative time, per-item `data-dismiss`, `data-dismiss-all`, audits in collapsed `<details>`, empty text | pass | `:74-123`; tests `:34-56`; a hostile-field probe (below) showed escaping. |
| `agentBadges` ignores info/agent-less, newest title, count | pass | `:132-149` (sorts newest first, walks oldest→newest so the last write is the newest); test `:58-67`. |
| `archAlerts` alerts set + deduped moves | pass | `:151-170`; test `:69-78`. |
| `index.html` loads `notices-view.js` before `/app.js`, has `#notices-btn` | pass | `public/index.html:638` and `:106-112`; test `:122-126`. |
| **Original 2:** top-bar bell, popover toggled by click, panel rendered with `panelHtml`, dismiss buttons POST + refresh, fetch on load / 60 s visible / `archRefreshState` | pass | Bell/popover markup `index.html:106-112`; `fetchNotices` at `app.js:346-371`; `paintNotices` `:373-386`; `setNoticesOpen` `:423-431`; dismiss POST `:433-444`; `load()` calls `fetchNotices()` `:459`; poll guard `:323-326`; `archRefreshState` `:9428`; tests `:121-138`. |
| **Original 3:** Fleet pill `notice-badge high|medium`, short label, title, none when no notice | pass | `noticeBadgeHtml` `app.js:339-344`; baked-in render `:600-629`; live patch `paintFleetNoticeBadges` `:390-408` (textContent/title property, removes a stale pill). |
| **Original 4:** Architecture ring; moves line only if a reusable helper exists | partial — see S1 | Ring on `.agent-panel` via `archAgentCard` `app.js:2775` and `paintNoticeRings` `:410-414`; CSS `:4899-4900`. Cards/Characters view works; Atomic/Neural nodes are not wired (S1). Moves skipped correctly. |
| **Original 5:** bell/badge/popover/notice-badge/ring use existing color tokens in light and dark | pass | New CSS `style.css:4869-4900` uses `--error`, `--status-failed-*`, `--status-waiting-*`, `--surface-raised`, `--line`, `--line-soft`, `--line-strong`, `--surface`, `--ink`, `--dim`, `--faint`; all are defined in the default dark block (`:4-20`) and light block (`:63-77`, plus preset blocks at `:127-284`); `:4900` is the explicit light ring override. |
| **Fix 1:** `collectNotices` stamps every returned notice `dismissed: true|false`; `unread` unchanged | pass | `src/notices.mjs:151`; `test/notices.test.mjs:175-187` (both flags, one dismissed, unread 1) and `:259-264` (route returns `[true,false]`). |
| **Fix 2:** `panelHtml` puts dismissed notices in a collapsed "Dismissed" group at the end with no dismiss buttons; `agentBadges`/`archAlerts` skip dismissed; "Dismiss all" only with an undismissed non-audit | pass | `public/notices-view.js:104-122,137,158`; tests `:80-119`. The dismissed block has no CSS of its own because `public/style.css` is outside the fix brief's `Files:` (see residual observation). |
| **Fix 3:** bell uses server `unread`, not a client count | pass | `paintNotices` `app.js:378-380`; `NOTICES.unread` is `Number(data.unread)` at `:356`. |
| Fix brief "How to verify" (`node --check` ×3, `node --test test/notices.test.mjs test/notices-view.test.mjs`, `npm test`) | pass | See counts below. |
| Bug fix ships the regression test that would have caught it | pass | `test/notices.test.mjs:175-187` and `test/notices-view.test.mjs:80-119` fail on the old code (no `dismissed` in the API / no Dismissed group) and pass on head. |

## Findings

### S1 (should-fix) — the Architecture alert ring is missing in the Atomic and Neural fleet views

**File:** `public/app.js:411` (also `public/style.css:4899`)

`paintNoticeRings()` only toggles `has-notice-alert` on `#arch-world [data-arch-agent]`, i.e. the
`.agent-panel` cards. The ring CSS is scoped to `.agent-panel.has-notice-alert`, and
`archAgentCard()` (`public/app.js:2775`) only adds the class to that card. The Architecture tab
also has first-class Atomic and Neural views (`public/index.html:485-488`,
`public/app.js:8948-8950`). In those views the card grid is hidden by
`#arch-world[data-fleet-view="atomic"] .agent-grid{display:none}` (and the neural equivalent,
`public/style.css:4645-4650`), and the visible agent nodes are
`button.atomic-node[data-atomic-select]` (`public/atomic-view.js:429-431`) and
`button.neural-node[data-neural-select]` (`public/neural-view.js:452-453`). Those nodes never get
`has-notice-alert` and have no ring rule.

**Concrete scenario:** codex has a high `needs top-up` notice. In Cards (the default) its panel
gets the red ring. Switch Architecture to **Atomic** (or **Neural**): the codex card disappears
with the grid and the visible codex orbit/network node has no red ring, so the operator loses the
alert exactly in the view they chose. The brief's item 4 says agents in `archAlerts().alerts`
get a red alert ring on their node and explicitly points at "app.js / arch-*.js".

**Why this is not blocking:** the brief's acceptance test only asserts the `has-notice-alert`
string, the default Cards view (the one exercised by the lead's live check) rings correctly, and
the underlying `archAlerts().alerts` set is correct. The gap is in alternate presentation.

**Suggested fix:** in `paintNoticeRings`, also toggle the class on
`#arch-world [data-atomic-select]` and `#arch-world [data-neural-select]` when the dataset value
is an agent id in `NOTICE_ALERTS` (the orchestrator/role/nucleus ids are not in the set), and add
`box-shadow` ring rules for `.atomic-node.has-notice-alert` / `.neural-node.has-notice-alert`
(reuse the `.agent-panel.has-notice-alert` values and the light override). Both `public/app.js`
and `public/style.css` are in the original brief's `Files:`, so no `atomic-view.js` /
`neural-view.js` change is needed. If the intended scope is Cards only, record that decision.

### N1 (note) — a forced notice refresh can land out of order with an in-flight poll

**File:** `public/app.js:348` (stale write at `:354`, cleanup at `:365`)

`fetchNotices(force)` bypasses the in-flight promise when `force` is true
(`if (NOTICES_INFLIGHT && !force) return NOTICES_INFLIGHT`) but does not wait for or cancel the
older request. On a dismissal the click handler POSTs and then calls `fetchNotices(true)`
(`public/app.js:442`). If a 60 s poll request A is already in flight, A's response reflects the
pre-dismissal feed; if A happens to resolve after the forced request B, `:354` overwrites
`NOTICES` with A's stale copy and `paintNotices()` re-renders the dismissed notice in the panel,
the Fleet pill and the Architecture ring until the next fetch. A's `finally` (`:365`) also sets
`NOTICES_INFLIGHT = null` even when B is the current promise, allowing a third request to start.

**Concrete scenario:** leave the dashboard open; within the request window of the 60 s poll,
click Dismiss on the newest failure. The POST succeeds and the forced refresh paints the notice
as dismissed, then the older poll response lands and the notice reappears for up to a minute (or
until the next `load()`/Refresh state). The data is not corrupted and the next fresh response
self-heals it, so this is a note, not blocking.

**Suggested fix:** before starting a forced request, `await` the current `NOTICES_INFLIGHT` (or
keep a request generation counter and apply only the newest response), and clear
`NOTICES_INFLIGHT` only when it still refers to this request's promise.

## Escaping check

I inspected every notice-rendering path and probed `panelHtml` with a hostile notice
(`title: '<script>alert(1)</script>'`, `project: '<i>p</i>'`, `branch: '&"<x>'`,
`kind: '<img src=x onerror=alert(1)>'`, `agent: '<b>a</b>'`, `id: 'x" onmouseover="alert(1)'`):

- `panelHtml` emitted `&lt;script&gt;…`, `&lt;img …&gt;`, `&lt;i&gt;…`, `&amp;&quot;&lt;x&gt;`,
  `data-dismiss="x&quot; onmouseover=&quot;alert(1)"` and
  `aria-label="Dismiss: &lt;script&gt;…"`; no raw `<script>`/`<img>` appeared. Title, project,
  branch, kind, agent, severity, icon and id all go through the passed `esc`.
- `noticeBadgeHtml` (`public/app.js:339-344`) escapes both the title attribute and the
  `kindLabel` text; the live Fleet patch (`:404-406`) uses `textContent` and the `.title`
  property, so neither path interpolates raw HTML.
- `aria-labels`: the bell is the static `"Notices"` (`index.html:107`), the popover has
  `aria-label="Notices"` (`:111`), and the only notice-derived aria-label is the dismiss button,
  which is escaped (`notices-view.js:96`).
- No `moved.from`/`moved.to` text is rendered in the UI, so there is no unescaped move string.

## Poll, click handler and tokens

- **60 s poll only while visible:** `public/app.js:323-326` calls `fetchCapabilities()` every
  60 s, and calls `fetchNotices()` only when `typeof document === 'undefined' || !document.hidden`.
  The notices fetch is therefore not issued from the timer while the page is hidden. (There is no
  `visibilitychange` immediate refresh; the brief did not ask for one.)
- **Click handler does not swallow other clicks:** the delegated handler at
  `public/app.js:446-452` never calls `stopPropagation`, `stopImmediatePropagation` or
  `preventDefault`; it returns from its own listener after handling the bell, a dismiss button or
  the outside-click close. Other document/app listeners still run. The outside-click branch only
  fires when the popover is open and the click target is outside `.notices-wrap`, and the bell
  branch returns before it, so the toggle cannot immediately re-close itself.
- **Dark/light tokens:** the new block is `public/style.css:4869-4900`; every token it uses is
  defined for dark and light (and the presets), and the alert ring has a light-theme override at
  `:4900`. The `.notices-count` uses the existing `--error` + white pattern also used by
  `html[data-theme="light"] .card.error .name:after` (`:1806`).

## Karpathy guidelines / AGENTS.md "Current direction" rule 10

1. **Think before coding:** the fix follows the lead's explicit contract change (`dismissed` on
   every notice) and the view filters it; the move-line comment states the verified constraint
   instead of inventing a drawing layer.
2. **Simplicity first:** one line in `collectNotices` and a small active/dismissed split in the
   view; no new abstraction, option, dependency or config.
3. **Surgical changes:** the fix commit touches only the fix brief's files; the full feature
   change stays inside the original brief's five paths. No unrelated formatting or assertion
   churn (the `test/notices.test.mjs` deepEqual update is the minimum needed for the new field).
4. **Goal-driven execution:** the fix has regression tests for the dismissed flag, the Dismissed
   group, the badge/alert filtering and the bell-vs-unread rule; the full suite passes.

## Checks performed

- Read `git diff ed9cff2 61ab8cd` in full and the fix-only `git diff 1005791 61ab8cd`;
  `--stat`/`--name-status`/`--numstat`; `git diff --check` clean.
- Read the surrounding code: `src/notices.mjs` (`collectNotices`, `readDismissed`,
  `dismissNotices`, `unreadCount`), the `src/server.mjs` notices routes (`:475-490`), the
  `public/app.js` notices block (`:323-452`), Fleet render (`:596-629`), `archAgentCard`
  (`:2729-2797`), `archRefreshState` (`:9416-9437`), `drawArchEdges`/`archEdgeGroup`
  (`:8330-8401`), `public/notices-view.js` in full, `public/index.html` header/scripts,
  `public/style.css` new block and token blocks, `public/atomic-view.js`/`neural-view.js` node
  creation.
- `node --check public/notices-view.js && node --check public/app.js &&
  node --check src/notices.mjs` → OK.
- `node --test test/notices-view.test.mjs` → **9 tests, 9 pass, 0 fail**.
- `node --test test/notices.test.mjs` → **10 tests, 10 pass, 0 fail**.
- `node --test test/notices.test.mjs test/notices-view.test.mjs` → **19 tests, 19 pass, 0 fail**.
- `npm test` → **1326 tests, 1326 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, exit 0, 18.8 s
  (Node v22.23.3).
- Hostile-field `panelHtml` probe (above) for title/project/branch/kind/agent/id and the dismiss
  aria-label; no raw markup. The Fleet pill template path uses `esc`; the live patch uses `textContent` and the `.title` property.
- Verified the 60 s guard (`document.hidden`), the delegated click handler's absence of
  `stopPropagation`/`preventDefault`, and the presence of every new CSS token in the dark, light
  and preset blocks.
- Verified the no-helpers claim for the from→to move line and that `moves` is not rendered.
- Scope: every changed path is in the two briefs' allowlists; `package.json`/lockfiles unchanged;
  no new dependency, CDN script or secret.

## Unverified

- **Live browser rendering.** I did not independently boot a dashboard or open a browser; the
  lead's spare-port check (index serves `#notices-btn`/`#notices-pop` and `notices-view.js` 200,
  `/api/notices` notices carry `dismissed`) is accepted as the live evidence, and I confirmed the
  same properties statically and through the repository's real-server route test. No visual
  check of the popover position, the Fleet pill layout at narrow widths, or the Atomic/Neural
  views was made.
- **Live dismiss round trip through the browser.** The route test exercises the real server and
  dismissal store on an ephemeral loopback port, but no browser click was driven end to end.
- **Alternate fleet views:** S1 is based on code inspection (CSS hides the card grid; atomic and
  neural nodes are different elements), not on a rendering probe.
- **The implementer's own live-feed report** is not in the branch (the commit body is only the
  brief heading); the lead's notes and this review supply the live/route evidence. The original
  brief's "report what you saw" item was therefore not independently reproduced from the
  implementer's transcript.
- **Residual observation (not a finding):** the fix adds a `details.notices-dismissed` block but
  `public/style.css` is outside the fix brief's `Files:`, so it has no `.notices-dismissed`
  border/padding styling of its own (the audits block at `style.css:4891-4893` does). It is
  functional and collapsed by default; a one-line style can follow when `style.css` is next in
  scope.
