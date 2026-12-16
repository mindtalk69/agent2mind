# RT3: Run Tree verification (orchestrator evidence, 2026-12-16)

Real headless Chromium (playwright-core, chromium_headless_shell-1255) against the production
`public/` files, served by `serve.mjs` with a synthetic `/api/state` and the acceptance fixture
applied through the page's own `LIVE.applySnapshot` (`rt3.mjs`). Run:

    PW_NODE_MODULES=<dir containing playwright-core> CHROME=<chrome-headless-shell> node rt3.mjs

Fixture: objective "Fix the pricing page"; two parallel tasks (`task-a` with a failed attempt 1 by codex
then a successful retry by agy; `task-b` with one open operator gate); `task-c` depends on `task-a`;
`task-r` reviews `task-a#2`.

## Result (1200 px and 390 px, 0 console or page errors)
| Acceptance item | Observed |
|---|---|
| Summary strip | 1 Running, 1 Needs you, 1 Failed, "Cost · not recorded (0 of 5 attempts)" |
| Locate the decision | `task-b#1` card marked "NEEDS YOU open operator decision" (text + amber); only that card |
| Failed attempt kept, retry linked | `task-a#1` Failed (dashed, coral) stays; `task-a#2` Accepted reads "retry of attempt 1" with a connector |
| Inspect both attempts | clicking each opens the existing inspector: task, attempt, agent, model, stage, status, started, ended, elapsed, cost "not recorded", attempt history |
| Collapse and reopen | toggle reads "+2" (aria "Expand branch ..., 2 child attempts"); `task-c#1` and `task-r#1` hide, `task-a#1/#2` and `task-b#1` stay; summary text identical before, collapsed and reopened |
| Narrow width | no horizontal overflow (scrollWidth 390 = viewport), stacked flow with a vertical rail |

## Observations (not defects of the view unless stated)
- Running cards show `elapsed 26:0x:xx` because the fixture times are in the past against the real clock; the "STATE STALE" banner likewise.
- The orchestrator reads "not recorded" because the synthetic state carries no role profile.
- Escape after opening the inspector: at 1200 px the selection cleared, at 390 px the sheet stayed open and the selection stayed. This is the dashboard's shared inspector behaviour; not checked against the other four views.
- At 390 px the "not recorded" cost chip wraps to two big lines (cosmetic).
- Not verified: live feed, screen-reader speech, light theme.
