# Task: PH2 — pilot harness sends a bearer token from the vault

Type: core

## Goal
The A2A pilot reviewer now requires `Authorization: Bearer <token>`. The client already supports this:
`createA2AAdapter({ endpoints: { name: { url, tokenRef } }, resolveToken })` sends the bearer on every call, and
`src/runtime-adapter.mjs:34` wires `resolveToken: readProviderKey` from `src/provider-vault.mjs`.
`scripts/a2a-pilot-compare.mjs` `main()` builds the adapter with `{ url }` only.

Add `--token-ref <vault id>` to the CLI. When it is given, build the endpoint as `{ url, tokenRef }` and pass
`resolveToken: (ref) => readProviderKey(ref)`. Without it, behaviour is unchanged. Validate the value with the
vault's id rule: call `providerKeyFile(ref)` inside try/catch, and on an error print a usage error and exit 1.
Never print the token.

Files:
- scripts/a2a-pilot-compare.mjs
- test/a2a-pilot-compare.test.mjs

## Classification and review
- Incorrect-result impact: moderate. Pilot tooling. The token value never leaves the adapter.
- Base: main.

## Acceptance criteria (tests; no network, no real vault)
- [ ] `main`, or an exported helper that builds the adapter options, given `--token-ref adk-pilot` produces an
      endpoint with `tokenRef: 'adk-pilot'` and a `resolveToken` function. Test it by injecting a fake
      `readProviderKey`, or by testing the helper.
- [ ] Without `--token-ref`, the endpoint has no `tokenRef` (regression).
- [ ] `--token-ref 'BAD ID!'` → exit 1 with a usage message.
- [ ] Usage text lists `[--token-ref <vault id>]`.
- [ ] `npm test` green.

## How to verify
```bash
node --check scripts/a2a-pilot-compare.mjs
node --test test/a2a-pilot-compare.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Tests never read the real vault or print a key.
