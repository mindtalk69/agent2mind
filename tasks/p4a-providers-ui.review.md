# Review: P4a — Providers tab + start overview

Type: review

## Goal
Independently review branch `agent/codex/p4a-providers-ui`. Report blocking findings, nonblocking suggestions, checks performed and unverified areas. Do not modify implementation files.

Base: `main` after P3 merge
Head: `agent/codex/p4a-providers-ui`
Implementer: codex / gpt-6.1-sol
Reviewer: agy / gemini-3.8-flash-high (different model family)

Files:
- src/server.mjs
- public/index.html
- public/app.js
- public/catalog.js
- public/style.css
- public/icons/providers/
- test/architecture-view.test.mjs

## What P4a had to deliver
- `GET /api/setup` — providers, models, per-target credential status, bindings, summary (drift/pending/changes/findings)
- `POST /api/providers/plan|apply|verify` wrapping `provider-apply`, apply gated by `confirm: true`
- Providers tab: card grid with icon/label/kind/endpoint, key status per account, model count, bound agents; detail drawer with test/discover/plan/verify
- Routing sub-view: agent × provider/model matrix including native
- Start overview: agent, model, provider, token headroom without a click
- `public/catalog.js` shared card/grid/detail component with a letter-tile icon fallback
- no dashboard action that exists only in `app.js`; every mutation has a route

## How to verify
```bash
cd /home/mlk/agent2mind
git diff main...agent/codex/p4a-providers-ui
cd /home/mlk/.worktrees/agent2mind/agent-codex-p4a-providers-ui && npm test
```
The orchestrator ran it: 618 tests, 618 pass, 0 fail. Re-run and quote the real counts.

## Specific questions
1. Are `/api/setup` and the plan/apply/verify routes inside the authenticated section of the request handler (token/loopback gate), or added before it?
2. Can `apply` be triggered with client-supplied targets, paths, `force`, or rendered `after` content? Confirm the server ignores all of them and requires `confirm: true`.
3. `/api/setup` calls `PR.resolveBinding()` per agent. What happens for an agent with no binding — 500, or a graceful native entry?
4. Does `/api/providers/plan` leak config text or credentials? It should return file names and agents only.
5. Do the new UI element ids exist in `public/index.html` (`#providers-catalog`, `#providers-routing`, `#provider-detail`, `#providers-result`, `#providers-status`)?
6. Is the start overview resilient when `S.scan.agents` or `S.capabilities` is missing?
7. Does the icon fallback really degrade to a letter tile, and does the error handler remove a broken image?
8. Are the new tests asserting real behaviour (routes, routing matrix, fallback) rather than string snapshots?

## Scope boundary
In scope: only the files listed above. Anything else changed is a scope finding — including package-lock.json (already removed by the orchestrator; confirm the final diff is clean).

## Acceptance criteria for the review
- [ ] Findings labelled blocking/nonblocking with file and line
- [ ] Exact test command and real output included
- [ ] Unverified areas stated (e.g. real browser rendering not exercised)
- [ ] No implementation file modified

## Constraints
- Read-only: do not edit, commit or push anything

## Recorded review outcome (2026-11-21)
- **Reviewer:** `agy` (`gemini-3.8-flash-high`, `agent/agy/p4a-providers-ui-review`)
- **Outcome:** `accept` (0 blocking findings, 2 nonblocking findings `n1`, `n2` resolved in `8f673fc`)
- **Diff verified:** `git diff --stat ad4020e...4690c4d` (`src/server.mjs`, `public/index.html`, `public/app.js`, `public/catalog.js`, `public/style.css`, `public/icons/providers/*.svg`, `test/architecture-view.test.mjs`; generated `package-lock.json` dropped in `4690c4d`)
- **Tests verified:** `npm test` 618/618 pass; post-review fix `8f673fc` verified
