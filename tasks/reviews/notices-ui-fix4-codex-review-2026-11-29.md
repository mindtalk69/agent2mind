# Notices UI fix 4 independent review

**Verdict — accept.** The round-four production changes resolve the prior dismiss race, Atomic overflow ring and label defects, and Neural role repaint defect. There are zero blocking findings and one test coverage note.

- Reviewer `codex/gpt-6.2-sol`
- Reviewed `agent/muse/notices-ui-fix4` at `979d1c9` against `a733679`
- Brief `main:tasks/agent-muse-notices-ui-fix4.md` and AGENTS.md Current direction rule 10

## Findings

### N1 (note) — The overflow CSS test can miss a disappearing ring

`test/notices-view.test.mjs:321` searches for a selector substring that also appears in the light-theme selector. I removed only the default rule in memory and all 19 notices tests passed. In that scenario, a dark-theme operator with an alerted agent folded behind `+N idle` would lose the red ring. Separately, replacing both rules' shadows with `none` left all 43 focused cases green. The committed stylesheet defines both shadows at `public/style.css:4902` and `public/style.css:4903`. This is a gap in regression coverage.

## Round-three findings checked against the brief

| Prior finding | Round-four evidence |
| --- | --- |
| Codex B1, dsh B1-window | `public/app.js:518`–`522` raises the sequence floor after the success status and before reading the body. I released an outstanding old GET while the successful POST body was pending, then failed the forced GET. The base incorrectly showed one unread notice and kept it after the failed refresh. The head stayed at zero throughout. |
| Codex B2, dsh B2b | `public/atomic-view.js:535`–`543` marks the actual overflow button. The loaded stylesheet gives that button a red ring in both themes at `public/style.css:4902`–`4903`. The existing focus outline at `public/style.css:4782`–`4784` remains separate from the ring shadow. Removing both overflow alert rules failed the selector test. |
| Codex B4, dsh B2b-live | `public/app.js:471`–`480` derives the marker, title and accessible label from the same folded IDs, matching `public/atomic-view.js:541`–`551`. A poll with two alerted folded agents named both in the title and accessible label. A subsequent empty poll cleared the ring and restored the plain group label. |
| Codex B5 | `public/neural-view.js:1118`–`1125` updates the cached alert flag for Hermes, JEV and Reviewer. `test/neural-view.test.mjs:205`–`225` exercises the Hermes ring through the actual pin-key repaint and through clearing. Restoring the role exclusion failed that test. |
| Codex S1 | `test/atomic-view.test.mjs:246` asserts the complete title for folded agent `f`. Substituting `wrong-agent` failed the assertion even though the word `for` was still present. |
| Codex S2 | `test/notices-view.test.mjs:159`–`206` removes the required source snippets from the existing harness. The replacement assertions at `test/notices-view.test.mjs:433`–`448` exercise the exported sequence rule, alert calculation and summary markup. A whitespace-only change to the floor assignment left all 43 focused cases green. The new CSS check has the limitation in N1. |

## AGENTS.md rule 10

The patch follows the existing GET sequence guard, controller cache and notice class. The production changes address the named status, poll and repaint paths in place. The overflow label matches the controller text and uses the existing hidden-ID data on the button. The six changed files are all within the brief's allowlist, with no dependency changes. The focused tests exercise the named JavaScript regressions and the presence of the CSS rules.

## Checks performed

- Compared the pinned refs using `git diff a733679 979d1c9` and inspected the surrounding code, including the server's persistence before HTTP 200. `git diff --check a733679 979d1c9` passed.
- The brief's three `node --check` commands passed. Its focused `node --test` command passed all three files. A repeat with `--experimental-test-isolation=none` reported 43 passed, 0 failed, 0 skipped. There is no separate lint script in `package.json`.
- Ran `npm test` on the head and on a temporary archive of the base. Both exited 1 with 122 passing files and 27 failing files out of 149. The failing file lists were identical. Direct diagnostics reproduced `spawnSync git EPERM` in the activity test and loopback `listen EPERM` in the notices API test.
- Ran independent in-memory base/head probes for the delayed POST body with a failed forced refresh, and the live Atomic overflow label on alert arrival and clearing.
- Individually restored the old floor timing, removed the overflow label writes, removed both CSS rules, restored the Neural role exclusion, and substituted a wrong folded ID. Each mutation failed its expected assertion with 42 of 43 cases passing. Separately tested the CSS coverage limits in N1.

## Areas not verified

- Live browser rendering and computed styles in both themes, and native assistive-technology announcements. CSS inspection and DOM stubs covered the stylesheet and state changes.
- The timing scenario over real HTTP. The independent probe controlled fetch and response-body completion in memory.
- A green full-suite run and the lead's 1,342-case total. The sandbox run reported file-level results and the same failures at both refs.
