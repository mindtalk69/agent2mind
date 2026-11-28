# Independent review of T10d-b operator notices

**Reject.** A delayed poll can restore a dismissed notice, and the Architecture ring is absent in Atomic and Neural.

Reviewed `agent/muse/notices-ui-fix` at `61ab8cd` against the full feature base `ed9cff2` and the dismissal-fix base `1005791`. Reviewed both briefs from `main` at `0c25293` and rule 10 of `AGENTS.md` using the pinned karpathy-guidelines.

## Findings

### B1 · blocking · An older poll can undo the dismissal display

`public/app.js:348`. A scheduled GET starts while an alert is active. The operator dismisses it, the POST succeeds, and the forced GET at line 442 returns the dismissed state. If the initial GET finishes last, it still replaces `NOTICES` and repaints the bell, active row, Fleet pill, and Architecture ring. I reproduced this ordering with the shipped functions in a Node VM. The server keeps the dismissal, but the dashboard can show the alert again until another successful refresh. Guard both publishing and in-flight cleanup so a superseded request cannot change the current state, and cover the two response orders with a regression test.

### B2 · blocking · Architecture rings disappear in Atomic and Neural

`public/app.js:411`. With an active high-severity notice on a visible worker, switching from Cards to Atomic or Neural hides the ring. The initial renderer at line 2774 and the live update both target the Cards/Characters panels. Atomic and Neural hide that grid (`public/style.css:4645`) and render different worker nodes (`public/atomic-view.js:431` and `public/neural-view.js:453`). The brief calls for the ring on the agent's Architecture node. Apply the same notice state to the visible node on view entry and feed updates, including clearing it on dismissal.

### N1 · should-fix · Polling interrupts interaction with the open history

`public/app.js:383`. Open Dismissed or Weekly audits and leave it open across a visible poll. The entire popover is replaced even when the feed is unchanged, so the replacement disclosure starts closed. A focused summary or dismiss button is removed during the same repaint. Preserve disclosure and focus state across refreshes.

### N2 · should-fix · Fleet badge lookup can read an inherited property

`public/notices-view.js:138`. `constructor` passes the roster ID pattern at `src/agents.mjs:58`. With an empty feed, looking up that ID already returns a truthy inherited property. With one actionable notice for that ID, the reducer writes badge fields onto the inherited constructor and returns no own badge entry. I reproduced both cases with the shipped helper. Use an own-entry dictionary or a Map for aggregation and lookup.

## Checks performed

- Ran both brief diffs through `git diff --check`. All seven feature paths fall within the two briefs, and all four dismissal-fix paths fall within the fix brief. The two new files flagged in the lead's scope-gate note are explicitly named in the feature brief. The fix keeps the API change to one boolean per returned notice and preserves the server's unread calculation, with no new dependencies.
- `node --check` passed on the three affected implementation JS files and both test files. The original view suite passed **9/9** and the combined brief suite passed **19/19**. `npm test` passed **1326/1326** with zero failures or skips. The default sandbox denied the HTTP listener. The successful HTTP and full-suite runs used a temporary loopback guard for connections and binds, with ports 7317 and 7417 blocked. The package defines no lint script.
- On an ephemeral loopback server with fixture data and fleet audits disabled, the dashboard, notices script and feed returned HTTP 200. The index exposed both notices IDs and loaded the view before the app. A successful dismissal changed the fixture's flag from `false` to `true` and unread from 1 to 0.
- Exercised the bell count, notice panel, Fleet pill and Cards ring in a Node VM. A normal dismissal moved the item into collapsed history and cleared the count, pill and ring. The timer was 60 seconds and skipped the notices fetch when hidden. Load and explicit Architecture refresh also request the feed.
- Checked title, project, branch, kind and the dynamic dismiss `aria-label` with punctuation and angle brackets. The panel and initial Fleet markup escape interpolated strings. The live Fleet update writes through `textContent` and `title`. The delegated listener closes the panel on outside clicks and leaves event propagation and browser defaults in effect. Reviewed the dark and light surface, text, severity and ring tokens in CSS.
- Confirmed the recovery-line exception for the Cards/Characters map. Its edge renderer routes Hermes to worker and worker to review gate (`public/app.js:8337`), and the existing peer handoff flashes the two workers (`public/app.js:7038`). Atomic uses moving task packets. Neural keeps its peer-capable edge renderer (`public/neural-view.js:686`) private to its graph and task lifecycle. Reusing it for notices would require feeding notice links into that controller.

## Unverified

- Real-browser layout, visual contrast, keyboard focus and screen-reader behavior. The HTTP fixture and VM exercised data and paint logic. The Atomic and Neural coverage gap and the popover state reset were established from the render and CSS paths.
- Operator production feed and real recovery events. The server check used isolated fixture state.
