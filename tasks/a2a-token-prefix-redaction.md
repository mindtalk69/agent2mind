# Task: RD2 — A2A redaction: a token that starts a longer secret leaves no tail

Type: core

## Goal
RD1 gate note R2: `redactToken` (src/runtimes/a2a.mjs ~144) splits on the exact token. When the text holds a
longer secret that **starts with** the token (e.g. token `abcd1234efgh5678` inside `abcd1234efgh5678XYZW9876`), the
output is `…redacted…XYZW9876`: the rest of that secret stays visible and `redactSecrets` may not catch it.

Change `redactToken` so each occurrence of the token **plus any directly following characters from
`[A-Za-z0-9._~+/=-]`** is replaced by `…redacted…`. Build the pattern with the token regex-escaped (no new
dependency; a local escape helper is fine). An empty or missing token returns the text unchanged.
Over-redaction of a following word is acceptable; under-redaction is not.

Files:
- src/runtimes/a2a.mjs
- test/a2a-adapter.test.mjs

## Classification and review
- Incorrect-result impact: high. Secret handling. Two reviewers; the Orchestrator also reviews line by line.
- Base: main.

## Scope
- Only `redactToken` (and a helper next to it). `cleanText` order stays: token first, then `redactSecrets`.
  `redactSecrets` in `src/strategy.mjs` is unchanged.

## Acceptance criteria (each a test in test/a2a-adapter.test.mjs)
- [ ] Token `tok.en+1234/abcd` (regex metacharacters) followed by `XYZW9876` in an error detail → output contains
      neither the token nor `XYZW9876`; contains `…redacted…`.
- [ ] Token followed by a space and a word → the word stays (`…redacted… word`).
- [ ] Token followed by `"` or `,` → that character stays.
- [ ] Token appearing twice → both redacted.
- [ ] Empty token → text unchanged.
- [ ] RD1's tests (token `sk-live…`, `TOKEN=` form, exact artifact names) keep their assertions.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/runtimes/a2a.mjs
node --test test/a2a-adapter.test.mjs
npm test
```

## Out of scope
- `redactSecrets` patterns, artifact name handling, the gateway, auth.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Never print, log or store a real token in tests (use fixed fakes).
