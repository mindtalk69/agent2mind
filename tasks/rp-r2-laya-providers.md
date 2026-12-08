# Task: R2 Laya decision providers over HTTP (role-profiles R2)

Type: core

## Goal
Add two decision providers that reuse the JEV client. Base them on the R0 findings in
`docs/research/2026-12-06-laya-decision-provider.md` §2 "Verdict" and §4:

- `laya-local` is a self-hosted `laya-serve`, by default `http://127.0.0.1:8765/v1/systemone`. It needs
  no key and sends no bearer header unless a key is configured.
- `laya-service` is hosted Laya, which needs a bearer key. It is opt-in only.

**Scope decision (orchestrator, 2026-12-08):**
- HTTP only. The MCP transport in plan line R2 is deferred: R0 §3 found that it adds nothing for
  `src/jev.mjs`, which is already the HTTP client.
- No profile switches to Laya by default. R0 §4: the zero-shot checkpoint escalated 20 of 20 cases.

Change:
1. **`src/jev.mjs`**
   - `sendDecision(payload, key, { endpoint, confidenceField } = {})` uses `endpoint`, defaulting to
     today's hosted URL. It sends `authorization` only when `key` is truthy.
   - Confidence is read as `best[confidenceField] ?? best.confidence`.
   - `checkDecision(input, options = {})` accepts `{ endpoint, key, keyRequired, confidenceField,
     provider }` and passes them through.
   - The `no_api_key` short-circuit applies only when `keyRequired !== false`.
   - With no options, behaviour and the request are exactly as today: the existing `test/jev.test.mjs`
     assertions stay unchanged.
2. **`src/decision-profile.mjs`**
   - Add `'laya-local'` and `'laya-service'` to `DECISION_PROVIDERS`.
   - `profile.options` may carry `endpoint` (an http(s) URL string) and `keyFile` (a path string).
     Validate both as strings when present.
3. **`src/assessor.mjs`**
   - In `assessProfile`'s `run(route)`, the two new routes run the same JEV branch, with the same
     evidence-gap check and the same result shaping, calling
     `(config.checkDecision || checkDecision)(input, options)`.
   - `laya-local`: `{ endpoint: options.endpoint || process.env.LAYA_ENDPOINT || 'http://127.0.0.1:8765/v1/systemone', keyRequired: false, confidenceField: 'x_jev_confidence', key from options.keyFile if readable }`.
   - `laya-service`: `{ endpoint: options.endpoint || 'https://api.typesafe.ai/v1/systemone', keyRequired: true, key from options.keyFile || process.env.LAYA_KEY_FILE }`.
   - Use `provider` and `via` set to the route name, and `model: 'laya'`.
   - Never put a key in a result, detail, record or log; reuse `redactKey`.
4. **Docs.** Add one paragraph to the README section on decision profiles (or next to the JEV
   section if that section is not merged yet):
   - the two providers;
   - their options;
   - that `laya-local` is a per-project fallback, not a default;
   - an example `decisionProfiles` entry `{ "provider": "jev", "fallback": ["laya-local"] }`.

Tests: add a new file, `test/laya-decision.test.mjs`. Use a temp key file, never `/etc/jev`.
Stub `globalThis.fetch` the way `test/jev.test.mjs` does:
- `laya-local` posts to the configured endpoint with no `authorization` header, and maps
  `x_jev_confidence` to the confidence;
- `laya-service` with no key returns unavailable without calling fetch;
- `laya-service` with a key file sends the bearer header, and the key appears in no returned field;
- a profile `{provider:'jev', fallback:['laya-local']}` falls back to Laya when JEV is unavailable;
- profile validation accepts the new providers and rejects a non-string `endpoint`.

Files:
- src/jev.mjs
- src/decision-profile.mjs
- src/assessor.mjs
- README.md
- test/laya-decision.test.mjs

## Context
- Skills to load: none.
- Never use the real `~/.config` or `/etc/jev` in tests.
- Run `npm test` before reporting. Commit after each numbered change.

## Classification and review
- Required capabilities: core; Node ≥20. Complexity: moderate.
- Impact: high. `src/jev.mjs` is on every routing assessment, so the no-option path must stay
  byte-identical.
- Review: an independent reviewer through Hermes, plus an orchestrator line review.
- Base: main.

## Acceptance criteria
- [ ] `git diff main -- test/` has no removed lines.
- [ ] `node --test test/jev.test.mjs test/laya-decision.test.mjs test/decision-profile.test.mjs test/assessor-fallback.test.mjs` passes.
- [ ] `npm test` gives 0 fail. Report the counts.
- [ ] `grep -rn "lsk_" src/ test/` prints nothing; no key literal appears.

## How to verify
```bash
for f in src/jev.mjs src/decision-profile.mjs src/assessor.mjs; do node --check $f || exit 1; done
node --test test/jev.test.mjs test/laya-decision.test.mjs test/decision-profile.test.mjs test/assessor-fallback.test.mjs
test -z "$(git diff main -- test/ | grep -E '^-[^-]')"
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No default profile changes. No MCP transport.
