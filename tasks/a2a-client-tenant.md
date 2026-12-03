# Task: GW6 — A3 client selects the card interface by tenant

Type: core

## Goal
`src/runtimes/a2a.mjs` `connection(lane)` picks the first supported interface whose origin matches
(see the `interfaces.find(...)` call). Our gateway lists one interface per project with `tenant`
(`docs/a2a-gateway.md` §3, §8), so the client must choose by tenant.

Files:
- src/runtimes/a2a.mjs
- test/a2a-adapter.test.mjs

## Classification and review
- Incorrect-result impact: moderate (wrong tenant = task proposed in the wrong project; gateway still requires approval).
- Review depth: one independent reviewer (agy preferred).
- Base: main.

## Spec
- Read the configured tenant from the lane's endpoint config: `endpointFor(endpoints, lane.a2a)` result's
  `tenant` (string) if the endpoint entry has one, else `lane.a2a.tenant` if a string.
- Configured tenant → choose the supported, origin-matching interface whose `tenant === configured`.
  None → `failure('a2a_endpoint_not_allowed', 'A2A Agent Card does not list the configured tenant', token)`.
- No configured tenant → today's behavior unchanged (first supported, origin-matching interface).
- The chosen tenant is sent exactly as today (JSON-RPC `params.tenant`, HTTP+JSON path prefix).

## Acceptance criteria
- [ ] Test: card with tenants `a` then `b`, configured `b` → requests carry tenant `b`.
- [ ] Test: configured `c` not on the card → `a2a_endpoint_not_allowed`, no SendMessage request made.
- [ ] Test: no configured tenant → first interface (existing behavior).
- [ ] Existing a2a-adapter tests pass unchanged; `npm test` green.

## How to verify
```bash
node --check src/runtimes/a2a.mjs
node --test test/a2a-adapter.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
