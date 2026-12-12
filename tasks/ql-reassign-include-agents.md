# Task: reassign can lift an inherited exclusion (`includeAgents`)

Type: core · Impact: moderate · Depends on: ql-worker-isolation-cancel (same file, merged first)

## Problem (2026-12-12)
`decide reassign` merges the job's inherited `task.recovery.excludeAgents` with new exclusions
(`src/assessment.mjs` ~2253: `[...new Set([...(job.task.recovery?.excludeAgents || []), ...newExclusions])]`).
A package built to pin one worker excludes everyone else. When that worker then fails (goose hit
rate_limit), a reassign can never reach the stall-fix fallback (pi): Hermes answered "no assigned
lane is eligible … pi: excluded by the recovery decision", and the orchestrator had to submit a
new package.

**Not in scope:** the OV2 rule that `authorize` must name the currently proposed agent
(`AGENTS.md` rule 14). That is intended; leave it unchanged.

## Change
- `decide({ …, includeAgents = null })`: for `reassign` and `retry` only, remove `includeAgents`
  from the inherited **and** the new exclusion set before building `recovery.excludeAgents`, in the
  same place. Do the same in the gate-review replacement path if it computes exclusions from the
  inherited list (~1468); if you decide it does not apply there, say why in the commit message.
- The failed agent can never be included back by the same reassign. If `includeAgents` names the
  failed agent, drop it from the list. This keeps a reassign from bouncing to the agent that just
  failed.
- Billing and credit exclusions, capacity and readiness are separate eligibility checks. They still
  apply, and `includeAgents` does not bypass them.
- MCP `assessment_decide` (`mcp/capabilities.mjs` ~221/232/371): add
  `includeAgents: { type: 'array', items: { type: 'string' }, description: 'reassign/retry: lift these agents from the inherited exclusions (the failed agent stays excluded)' }`
  and pass it through.
- Record `recovery.includedAgents` on the new attempt when it is non-empty, for the audit trail.

Files: src/assessment.mjs, mcp/capabilities.mjs, test/assessment-decide-guards.test.mjs

## Tests
- A reassign with `includeAgents: ['pi']` on a job whose package excluded pi produces a new attempt
  whose `recovery.excludeAgents` lacks pi and contains the failed agent.
- `includeAgents` naming the failed agent leaves it excluded.
- Without `includeAgents`, behavior is unchanged (existing tests stay green).
- The MCP schema lists `includeAgents`, and the handler forwards it.

## How to verify
```bash
node --check src/assessment.mjs && node --check mcp/capabilities.mjs && node --test test/assessment-decide-guards.test.mjs && npm test
```
