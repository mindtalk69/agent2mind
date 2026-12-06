# Review: ql-q7-a2a-dispatch-research (independent review)

- Reviewer: opencode/opencode-go/glm-5.3-flash
- Base: `19dd59564808a7a628cccce2e3518ebc02427360`
- Head: `e59c11f13ae464efbe761deb679233aad755f2aa`
- Diff reviewed: `git diff 19dd595..e59c11f` — one new file, `docs/research/2026-12-06-a2a-dispatch.md` (+265). No other file changed, matching the `Files:` allowlist and the "no other file changes" criterion.
- Deliverable: research report answering brief questions 1–3 (`tasks/ql-q7-a2a-dispatch-research.md:13-35`): (1) what exists here, (2) a capability-by-capability mapping of `agent-dispatch` onto A2A, (3) a recommendation with smallest first step, risks and operator decisions.

## Summary

The report is well structured (§1 what exists, §2 mapping table, §3 hybrid recommendation) and answers all three brief questions with the required citation discipline. Substantively I could not falsify a single claim: every protocol claim carries a URL and fetch date, and the report honestly flags the one unverifiable detail (Hermes v0.23.1, §1.3). The recommendation (keep `agent-dispatch` locally, A2A for remote agents only, smallest step = loopback artifact→worktree exercise) follows from the mapping evidence.

The only real defect is citation drift: a handful of `file:line` references point at the wrong lines (including one range outside the file), and one commit shorthand is garbled. All of those claims are substantively correct.

## Checks performed

1. **Scope.** Diff stat shows exactly one file added; the brief's own verify commands pass: `test -s docs/research/2026-12-06-a2a-dispatch.md` (non-empty) and `git diff --stat <base> -- . ':!docs/research/2026-12-06-a2a-dispatch.md'` prints nothing.
2. **Repo citations re-verified line by line (~70 of them).** All of the following match the actual code/docs at head:
   - `src/a2a-gateway.mjs`: `createGateway` :344, card/RPC paths :10-11, `METHODS` :14, `card()` :363, `skillIds` :70-84, `send()` :414 (dedupe on (caller, messageId), always-SUBMITTED, clarification note vs -32004 at :424-430), `statusFor`/`taskView` :232/:278 (no `AUTH_REQUIRED` ever emitted — confirmed by reading `statusFor`; `publicText` redaction :252-257; artifacts only on `COMPLETED` :259-276), `cancel()` :453-470 (-32002 terminal, `objective.cancel.requested`), `withDecisionLock` :109, loopback default :38-42, `handle()` auth/Origin/403/card-public-on-loopback :496-523, card `streaming:false`/`pushNotifications:false` :371, tenant camouflage + scoped reads :472-493, store :170-217.
   - `src/a2a-approval.mjs`: `parseBrief` :17, contract :74-77, `approveProposal` :131/:157-168 (`channel: "a2a"`, `source: { a2a, caller }`, brief-only package), `withPendingProposal` Hermes rejection :104, owner fallback :96-102, `rejectProposal` note-required :174, `setProposalText` 40-hex merge-commit rule :184-202.
   - `src/runtimes/a2a.mjs`: spec pin :1, 256 KiB brief cap :51 + `loadBrief` :201-213, review diff/changed-files contract :215-293, artifact extraction :295-313, adapter :315-578 (`id: 'a2a'` at :578), `worktree: false` :560, status mapping :523-565, `cancel()` :566-577, 30 s timeouts :43/:342, `failure`/error taxonomy :168-170/:336-353/:355-418, `safeUrl`/`endpointFor` allowlist :101-131, card-origin/tenant match :386-405.
   - Dispatch path: `src/runtimes/agent-dispatch.mjs` argv/branch/timeout/cancel behavior confirmed (see S1 for line drift), `src/completion.mjs:10-16,49` state list, `src/runtime-adapter.mjs` a2a registration :30-35.
   - Assessment recovery: `src/assessment.mjs:229-234` (maxAttempts 0–2 clamp), exhaustion :1937, class split :1795-1796, credits/rate_limit :1801/:1865/:1939, `jev-objects` :1574, `dispatch` :1735, dispatch-only-when-authorized :53-56.
   - Wiring: `mcp/capabilities.mjs:239,374-382`, `src/hermes-cli.mjs:6,62,83-85`, `bin/a2a-gateway.mjs:39-40`, `src/install-service.mjs:90` (separate `agent2mind-a2a` unit), `docs/HANDOFF.md:3`, `docs/a2a-gateway.md` at every cited range (11-15, 21-27, 53-61, 64-86, 95-97, 103-105, 154-167, 169-174, 176-184), `docs/prd/2026-11-27-autonomous-loop.md:96` (T-A2A row), `docs/agents/fleet.json:313-336` (retired adk-pilot lane, `runtime: "a2a"`, advisory caveat), `tasks/a2a-gateway-plan.md` invariants :14-27 (invariant 5 exists), :62-68/:88, `tasks/ROUTING-LOG.md:355`, `test/a2a-gateway-e2e.test.mjs` exists, plan Q7 row `tasks/quality-ladder.plan.md:22-23,49`.
   - `docs/research/a2a-2026-12.md` at every cited range (16-24, 71-86, 125-133, 134-145, 201-233, 224-229, 281-284, 295-326, 329-427) — the native/wrapper/no-evidence agent table matches.
3. **Commits.** `3a6b181` (adk-pilot lane added), `14b739f` (retired), `f89cd80` (evaluation decision) all exist via `git log`; `git log -S adk-pilot` corroborates the timeline.
4. **Evaluation record.** `tasks/reviews/adk-pilot-evaluation-2026-12.md` matches the report's §1.4 account: 9 gates, 9/9 answered ~25 s, 0 unique findings, 3 missed (RR2 S1; T21 S1+S2), 1 shared (T9 S1), 10-gate window with the stated keep/retire thresholds, revival recipe, retirement at 9 gates.
5. **§1.3 absence claim.** Grepped the repo for `0.23`/`v0.23`/Hermes A2A plugin references: no repo copy of the version note exists outside the brief and the report itself — the report's honest handling is correct.
6. **External spec claims independently re-checked.** GitHub releases API confirms v1.0.1 is the latest release (published 2026-05-28) and v1.0.0 was published 2026-03-12; `git ls-remote --tags` confirms a `v1.1.0-rc` tag exists with no corresponding release. Matches the report's "tagged but not released" claim.

## Findings

### S1 — Several file:line citations point at the wrong lines (should-fix)

`docs/research/2026-12-06-a2a-dispatch.md:190` (and rows 2/5/6 of the §2 table). The report's stated contract is "every repo claim cites `file:line` or a commit", but a cluster of citations drifts:

- `src/runtime-adapter.mjs:20` — the default (`lane.runtime || 'agent-dispatch'`) is line 19.
- `src/runtimes/agent-dispatch.mjs:25` — the `bin/agent-project` argv is line 28 (25 is the argErrors comment).
- `src/runtimes/agent-dispatch.mjs:12` and `:12-22` — `dispatchBranch` is at line 11; the recovery-suffix/run-suffix logic spans 11-17.
- `src/runtimes/agent-dispatch.mjs:25-35` — the `--branch`/`--base`/`--timeout` argv is 28-30.
- `src/runtimes/agent-dispatch.mjs:33,37` — the 120 s spawn timeout is line 31 and the per-task `--timeout` push is line 30.
- `src/runtimes/agent-dispatch.mjs:60-63` — the cancel `not_supported` reply is line 50; the file has only 53 lines, so 60-63 does not exist.
- `tasks/a2a-gateway-plan.md:71-79` (§1.2, "End to end") — that range is the GW task table; the flow diagram is at 62-68.
- `src/hermes-cli.mjs:83-85` — covers the `approve`/`reject` calls only; the `proposal` subcommand's `setProposalText` call is at line 87.

Every one of these claims is substantively correct in the code — only the line numbers are off — but wrong line anchors in an evidence-first research report are exactly the kind of thing the next reader will chase. Fix the numbers (or drop to function-name citations).

### N1 — Garbled commit shorthand "`f89de...`/`f89cd80`" (note)

`docs/research/2026-12-06-a2a-dispatch.md:174`. The retirement-commit reference is written as "`f89de...`/`f89cd80`"; `f89de` matches no commit in this repo, while `f89cd80` does. Cite the full hash once.

## Unverified areas

- The full `npm test` suite was not run: the diff is a single Markdown research document; there is no code change to test. The brief's own verify commands were run instead.
- Spec section numbers (§3.2.2, §4.1.x, §4.5.1–4.5.3, §5.4, §10.4.5) were accepted via the in-repo evidence file `docs/research/a2a-2026-12.md` (fetched 2026-12-03 per its own records); I did not re-fetch the live spec pages to confirm each section number.
- The v1.1.0-rc tag date (2026-10-29) was not independently confirmed; tag existence and "no release" were confirmed.
- Runtime/service state on the host (e.g., `adk-pilot-reviewer.service` currently stopped) rests on repo records; not probed live.
- The forward-looking §3 proposal (loopback artifact→worktree exercise) is a recommendation; its feasibility claim rests on code reading, not a prototype run.

## Verdict

Accept, with one should-fix (S1) and one note (N1). The report answers questions 1–3 with file:line and URL citations, changes no other file, and its substance survived every spot check I ran; the citation drift should be corrected before the operator relies on the line anchors.
