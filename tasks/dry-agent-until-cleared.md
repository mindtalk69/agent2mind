# Task: a dry agent stays excluded until the operator clears it; the operator is told once (CR2)

Type: core

## Goal
Operator policy 2026-12-03: "an agent with a billing/token problem: refer to the admin, and escalate the work to other
agents". CR1/CR1b already forward the task automatically. Two gaps remain:
1. **Time-based exclusion.** A `credits` failure marks the agent dry for `creditCooldownHours` (6 h,
   `creditFailureCapacity`, `src/capacity.mjs` ~242). After that Hermes proposes the agent again although nobody
   topped it up (grok on 2026-12-03 was re-proposed and failed again).
2. **Admin not told.** The failure is only a Hermes log line; the operator gets no notice.

Files:
- src/assessment.mjs
- src/capacity.mjs
- src/hermes-cli.mjs
- test/assessment-recovery-budget.test.mjs
- test/capacity.test.mjs

## Spec
1. **Until cleared.** A `credits` mark has no time expiry: the agent stays `tokenHeadroom: 'exhausted'` (source
   `credits failure <at>; cleared by the operator`) until one of:
   - the operator runs `node src/hermes-cli.mjs clear-dry <agent> [--note <text>]`, which appends a clear record
     (`{ agent, at, exhausted: false, clearedBy: 'operator', note }`) through the store, prints one line, exit 0
     (exit 1 with a message if the agent has no dry mark);
   - the provider credit file (`readProviderCredits`, `src/provider-credit.mjs`) reports status `ok` (not `low`,
     `empty` or `unknown`) for the agent's billing provider (`billingProvider`) with a timestamp newer than the mark;
   - a later successful run on that agent (existing rule).
   Remove `creditCooldownHours` from the credits path (keep the key in `ASSESSMENT_DEFAULTS` only if something else
   uses it; otherwise delete it and its tests).
2. **Notify once.** When an agent is first marked dry (no open mark already), emit one Orchestrator report with
   `notifyUser: true`: "Agent <agent> is out of credit (<provider or 'provider unknown'>, signal <signal>). Its work is
   forwarded to other agents. Top up, then run: node src/hermes-cli.mjs clear-dry <agent>". A repeat failure while
   already marked does not notify again.
3. `rate_limit` keeps today's time-based handling (no mark, no notice).
4. `hermes-cli` `list`/`show` (or a new `dry` subcommand) lists the currently dry agents with mark time and signal.
5. No other change.

## Acceptance criteria
- [ ] Test (fails on main): a `credits` failure on A, injected clock +7 h → A still excluded; after `clear-dry A` → eligible.
- [ ] Test (fails on main): a provider credit refresh `ok` newer than the mark clears it; `low`/`empty` does not.
- [ ] Test: exactly one `notifyUser` report for the first mark; none for a second failure while marked.
- [ ] Test: `node src/hermes-cli.mjs clear-dry <agent>` with a temp store clears and exits 0; unknown agent exits 1.
- [ ] Existing tests pass (update only the CR1 cooldown-expiry assertions to the new rule); `node --check` on changed
      files; `npm test` green.

## How to verify
```bash
node --test test/assessment-recovery-budget.test.mjs test/capacity.test.mjs test/assessment-store.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read or edit `~/.config/agent2mind/`. Tests use temp dirs.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
