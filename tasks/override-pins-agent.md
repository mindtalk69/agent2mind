# Task: OV3 — an authorized agent stays chosen; false "busy" from unrelated process lines

Type: core

## Goal
After an Orchestrator `authorize --agent codex`, the job goes back to `queued`, and the next run re-ranks the shortlist from
scratch. Four times on 2026-12-03/04 (SL1, RG4b, OV2, SL3) the re-run proposed another lane (qwen or omp). The override then
no longer matched (`carriedVerification` requires `namedAgent === proposed.agent`, src/assessment.mjs ~1265), so JEV ran again
for the new lane and the task was held again. Each time the fix was to cancel and resubmit with every other lane excluded.

Evidence from the SL3 flip (`asm-file-lock-post-write-check-9c6e28910e9f1cb8`, authorized 04:31:59Z, re-run 04:32Z): the shortlist
put codex last with `busy: true`. No codex worker was running in any project (all `.agent-status` files say `done`). The
busy-first sort (src/assessment.mjs:896) then put idle qwen first.

Two causes, both fixed here:
1. **Re-ranking ignores the authorization.** An authorized agent should stay the proposal while it is still eligible. If it is
   busy, the job waits for it. If it is no longer eligible, the job is held and says why. It never moves to another lane.
2. **False busy.** `processCounts` (src/capacity.mjs) counts any process whose argument list contains the agent's binary name as
   a word, unless the line contains `agent2mind`, `grep ` or `app-server`. The authorize command itself,
   `node src/cli.mjs hermes decide <id> --decision authorize --agent codex --note "…codex…"`, matches, and so does any shell or
   editor line that mentions "codex". The store watcher re-runs the job 250 ms after the save (src/assessment.mjs ~2302),
   so the decide process may still be alive at that moment. That is the likely trigger; confirm it with a test.

Files:
- src/assessment.mjs
- src/capacity.mjs
- test/assessment-override-agent.test.mjs
- test/capacity.test.mjs

## Scope
1. **Pin the authorized agent.** When a run starts with `job.pendingOverride` or a prior `steps.jev` with
   `via: 'orchestrator-override'` that names agent X (and model M):
   - after `checkLocalEligibility` (~1305) and again after `orderEvidenceShortlist` (~1372), if X/M is in `local.shortlist`, make it
     `local.proposed` and the first shortlist entry;
   - if that lane is `busy`, report `qualified` with `requires: ['capacity']` and a queue reason
     `authorized agent X is busy` (the existing queue path, ~1346); keep the override so it carries when X frees up;
   - if X/M is not in the shortlist (excluded, not ready, model changed, fleet changed), hold `awaiting-orchestrator` with
     `requires: ['orchestrator-decision']` and a summary `authorized agent X is no longer eligible: <reason from local.ineligible/excluded>`.
     Do not propose another lane and do not call JEV.
   - The `fleetHash` and model checks in `carriedVerification` stay as they are.
2. **Count real runs only.** In `processCounts`, count a line for agent A only when the executable is A's binary: the first
   argument's basename equals `a.bin` (e.g. `/…/bin/codex exec …`, `codex exec …`), or the line is the agent-dispatch wrapper for
   A (`run_agent "$@" _ <A> ` or `agent-dispatch run <A> `). Keep the `app-server` exclusion. Lines where the name only appears in
   later arguments (`node src/cli.mjs … --agent codex`, `vim notes-about-codex`, `bash -c '… codex …'`) do not count.
   Keep `worktreeCounts` unchanged.

## Acceptance criteria (each a test)
- [ ] Authorized codex, re-run where an idle qwen ranks first → proposal stays codex; the override carries; no JEV call.
- [ ] Authorized codex that is busy → `qualified` with the "authorized agent codex is busy" reason; when it frees up, it dispatches to
      codex with the override (no second JEV call).
- [ ] Authorized codex now excluded or not ready → `awaiting-orchestrator` with the "no longer eligible" summary; no other lane proposed;
      no JEV call.
- [ ] `processCounts`: `node src/cli.mjs hermes decide x --agent codex --note codex` → 0; `bash -c 'echo codex'` → 0;
      `/home/u/.nvm/…/vendor/x86_64-unknown-linux-musl/bin/codex exec --x` → 1; `codex exec task.md` → 1;
      `bash -c run_agent "$@" _ codex You are…` → 1; `codex app-server proxy` → 0. Existing capacity tests still pass.
- [ ] Existing override tests (`assessment-override-agent`, `assessment-override-carry`) pass; `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/capacity.mjs
node --test test/assessment-override-agent.test.mjs test/assessment-override-carry.test.mjs test/capacity.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- Base: main. No changes outside Files. No new dependencies. Do not change JEV, its thresholds or the unsure policy.
