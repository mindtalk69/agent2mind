# Task: reviewer pool selection (PRD T26)

Type: core

## Goal
Today one lane (codebuddy) did every review: one set of blind spots, one point of failure. Add a pure function that
picks reviewers from the project's lanes, so high-impact and security tasks get two independent reviewers.

Files:
- src/review-policy.mjs
- test/review-policy.test.mjs

## Classification and review
- Capabilities: core. Impact: moderate. Reviewer: codebuddy, separate task. Base: a47bc56

## Scope
- In scope: `pickReviewers({ task, lanes, implementer, reviewerRole = null, minReviewers = 1, highImpactReviewers = 2 })`
  where `lanes` are `docs/agents/fleet.json` lane objects (`agent, model, capabilities[], enabled, ready, provider?`) and
  `task` has `impact` and `capabilities`. Rules:
  1. eligible = enabled and ready lanes declaring `review`, never the implementer's agent;
  2. the `reviewerRole` agent (from roles.json) is first when eligible;
  3. count = `highImpactReviewers` when `task.impact === 'high'` or `task.capabilities` includes `security`, else `minReviewers`;
  4. the second reviewer prefers a different provider (or, if unknown, a different agent family) than the first;
  5. returns `{ reviewers: [{agent, model, why}], shortfall: n, reasons: [] }`; never throws; a shortfall is reported, not hidden.
- Out of scope - do NOT touch: assessment.mjs, plan.mjs, server.mjs, roles.json, fleet.json.

## Acceptance criteria
- [ ] Tests: implementer excluded; role reviewer first; high-impact gets 2 with different providers; security task gets 2;
      not-ready/disabled skipped; shortfall when too few lanes. [ ] `npm test` green; `node --check`.

## How to verify
```bash
node --check src/review-policy.mjs
node --test test/review-policy.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.

<!-- agent2mind: agent=dsh branch=agent/dsh/review-policy base=a47bc56 -->
