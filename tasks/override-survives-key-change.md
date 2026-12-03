# Task: OV1 — an Orchestrator JEV override survives a policy-key change before the re-run

Type: core

## Goal
`assessment_decide authorize` stores the override in `steps.jev` with the policy key current at decision
time and requeues the job. On the re-run, `verification = job.steps.jev.key === key ? job.steps.jev : null`
(src/assessment.mjs, the JEV step in run). If the key changed meanwhile (it includes evidence such as the
capability snapshot), the override is discarded and JEV is asked again, so the task is held again even
though the proposal is the same agent and model. `carriedVerification` only uses `job.pendingOverride`,
which is set on reassess only. Observed 2026-12-03 on asm-a2a-completion-via-adapter-fix-7300f9b73da37735
(first authorize lost; second worked only because run happened at once).

Files:
- src/assessment.mjs
- test/assessment-override-carry.test.mjs

## Classification and review
- Incorrect-result impact: high (decision authority path: a wrong carry would dispatch without an override).
- Review depth: high-impact; reviewer from a different model family.
- Base: main after R1 fix (a2a-completion-via-adapter-fix) is merged. Depends on: that merge.

## Spec
- In the JEV step, when `job.steps.jev?.via === 'orchestrator-override'` and its key differs from the new
  key, treat it like a pending override: reuse it (re-keyed, `carriedFromKey: <old key>`) **only if**
  `namedAgent === proposed.agent && namedModel === proposed.model`. Otherwise discard it and ask JEV
  (today's behaviour). Reuse the existing `carriedVerification` shape; do not add a second path.
- The override still never becomes a cached policy and never applies to another run (`run` unchanged).

## Acceptance criteria
- [ ] Test: authorize → key changes (inject a different caps/registry version) → same agent/model → dispatched without a JEV call, verification `via: 'orchestrator-override'` with `carriedFromKey`.
- [ ] Test: authorize → key changes → different proposed agent → JEV asked again, job held.
- [ ] Test: override never written as a policy (`store.writePolicy` not called).
- [ ] Existing tests pass; `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-override-carry.test.mjs
npm test
```

## Constraints
- No new dependencies; no other behaviour change.
