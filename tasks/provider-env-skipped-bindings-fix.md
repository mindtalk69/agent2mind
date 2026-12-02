# Task: DSH1c fix round: a skipped binding reports a fixed error category, never raw error text (DSH1c-fix)

Type: api

## Goal
Branch `agent/opencode/provider-env-skipped-bindings` (head f8d752b, base 69ed6ac). Reviews (read with `git show`):
kimi **reject** (`agent/kimi/review-provider-env-skipped-bindings-a`), muse accept with notes
(`agent/muse/review-provider-env-skipped-bindings-b`), codebuddy accept with S1 (`agent/codebuddy/review-0412d9025a0d9057-codebuddy`).

- **kimi B1 (blocking):** `skipError` redacts only the key marker and probe URL. Any other text in the error survives:
  a hand-edited provider whose `kind` is a key (`sk-live-...`) makes `kindMeta` throw `unknown provider kind "<kind>"`,
  and the full key appears in `skipped[].error`, `plan.warnings`, and `redactPlan(plan).warnings` (browser APIs).
  Pattern redaction cannot be complete (a key need not look like one), so raw error text must not leave this function.
- **kimi N1 (should-fix):** `{ message: 0 }` becomes `[object Object]`; a thrown `Object.create(null)` makes
  `String(err)` throw inside the catch, escaping the per-binding isolation, so later valid bindings do not render.
- **codebuddy S1 / muse N1:** `redactPlan` passes `warnings` through unredacted.
- **kimi N2 / muse N2 / codebuddy N1:** warnings are JSON-only; the CLI `plan` does not print them.

Files:
- src/provider-registry.mjs
- src/strategy.mjs
- src/cli.mjs
- test/provider-apply.test.mjs

## Spec
1. Replace the error text in `skipped[]` with a fixed category: `error` is one of `'unknown-kind'` (the provider's kind
   is not a known kind: check `PROVIDER_KIND_IDS` / `canonicalKind` before rendering, not by parsing the message),
   `'probe-failed'` (the configured render succeeded, the placeholder probe threw), or `'render-failed'` (anything
   else). No part of the thrown value, the provider's fields or the message is copied into `skipped` or `warnings`.
   Drop `skipError`'s marker/probe-URL redaction (no longer needed) and `PROBE_ENDPOINT` stays only as the probe value.
2. The catch must never throw: computing the category reads no property of the thrown value.
3. `warnings` text: `provider binding <agent> -> <provider> skipped (<category>); its env.sh exports were not written`.
   `<agent>` and `<provider>` are the strategy agent id and provider id (ids, not kinds or endpoints); pass both
   through `redactSecrets` anyway.
4. `redactPlan` maps `warnings` through `redactSecrets` (defense in depth).
5. CLI `plan` (`src/cli.mjs` ~93) prints each warning on its own line after the change list, prefixed `warning: `.
6. No dashboard change (a later UI task). No other change.

## Acceptance criteria
- [ ] Test (fails on f8d752b): a provider whose `kind` is `sk-live-review-sentinel-0123456789abcdef`: `skipped[0].error === 'unknown-kind'`, and neither `JSON.stringify(plan)` nor `JSON.stringify(redactPlan(plan))` contains `sentinel-0123456789`.
- [ ] Test (fails on f8d752b): `probeEnv` throwing `new Error('credential failed: secret-xyz-123')` → `error === 'probe-failed'`, no `secret-xyz` anywhere in the plan.
- [ ] Test (fails on f8d752b): a `probeEnv` that throws `Object.create(null)` for the first binding: the later valid dsh binding still renders and `skipped[0].error === 'probe-failed'`.
- [ ] Test: `redactPlan` redacts an `sk-` token placed in a `warnings` entry.
- [ ] Earlier DSH1b/DSH1c tests still pass (update only the assertions on `skipped[].error` text); `node --check` on changed files; `npm test` green.

## How to verify
```bash
node --test test/provider-apply.test.mjs test/provider-adapters.test.mjs test/provider-registry.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read or edit `~/.config/agent2mind/` or `~/.dsh/`; tests use temp dirs.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
