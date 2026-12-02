# Independent re-review b — DSH1c provider skipped-binding warnings

- **Verdict: ACCEPT** — no blocking findings; one should-fix test-coverage gap.
- **Reviewer:** `kimi/kimi-code/k3.1-pro`
- **Base:** `69ed6ac`
- **Head:** `7ea7bac` (`f8d752b` plus the fix round)
- **Briefs:** `tasks/provider-env-skipped-bindings.md`, `tasks/provider-env-skipped-bindings-fix.md`
- **Scope:** exact `git diff 69ed6ac 7ea7bac`, surrounding provider/env rendering, and all strategy-plan consumers. The diff changes only `src/provider-registry.mjs`, `src/strategy.mjs`, `src/cli.mjs`, and `test/provider-apply.test.mjs` (+262/−14).

I wrote my findings before reading the first-round kimi, muse, or codebuddy reports.

## Standards

No hard repository-standard violation found. The change stays within the fix brief's four files, adds no dependency, preserves Node ESM style, and adds regression coverage for the security and isolation fixes. The implementation is proportionate: a small category state variable and one reused render result address the reported defects without a new abstraction.

One judgment-call maintainability observation: the new tests repeat temporary-registry and strategy setup (`test/provider-apply.test.mjs:413-600`), especially the three Azure probe cases. This is a possible Duplicated Code smell, but not a formal finding here; extracting a fixture would be optional cleanup, not a correctness requirement, and would widen the patch.

## Spec

The runtime behavior satisfies both briefs. The only gap is one explicit test assertion:

### S1 (should-fix) — The probe-secret test never checks the whole plan

**Location:** `test/provider-apply.test.mjs:536` (assertions at 551-559)

The fix brief's second acceptance criterion requires that a `probeEnv` throwing `new Error('credential failed: secret-xyz-123')` produce `probe-failed` and leave `secret-xyz` nowhere in the **plan**. The named test injects that error and correctly checks `info.skipped` and `envFileContent`, but it never calls `buildPlan` or `redactPlan` and never serializes a plan.

Concrete scenario: a future plan-assembly regression specific to `probe-failed` warnings could add diagnostic text to `plan.warnings` while this test continues to pass; the only whole-plan secret assertions currently cover `unknown-kind` (`test/provider-apply.test.mjs:477-531`). Add the required plan-level assertion for the probe case. This is non-blocking because the reviewed implementation has no raw diagnostic to copy: `skipped[].error` is a fixed category, the unknown-kind plan path is tested, and warning redaction is separately tested.

Axis summary: Standards has 0 formal findings (worst: none; one non-finding duplication observation); Spec has 1 finding (worst: S1, should-fix).

## Lead questions

### 1. Secrets and non-string errors

No error-derived secret disclosure found.

- `providerEnvExportInfo` initializes `error = 'render-failed'`, checks unknown kinds structurally with `PROVIDER_KIND_IDS`/`canonicalKind`, and switches to `probe-failed` only after the configured render succeeds (`src/provider-registry.mjs:549-576`). Its catch reads nothing from the thrown value and stores only that category (`src/provider-registry.mjs:589-593`). Thus errors from `providerById`, `keyRef`, `providerEnv`, and `probeEnv` cannot copy their messages into `skipped`.
- `keyRef` constructs a vault reference; it does not read key contents (`src/provider-registry.mjs:465-469`). Adapters receive the random marker rather than the real vault path. The probe URL remains only the probe input (`src/provider-registry.mjs:474-477,574`). No key, key marker, key-file contents, new vault-path disclosure, or probe URL was reproduced in `skipped` or warnings.
- A thrown `Object.create(null)` needs no coercion now, so it cannot escape through stringification. The later valid dsh binding still renders in the regression test (`test/provider-apply.test.mjs:566-590`). `{ message: 0 }` and other non-string values are likewise irrelevant because no thrown property is read.
- Warnings contain only the required strategy agent id, provider id, and fixed category; both ids pass through `redactSecrets` (`src/strategy.mjs:660-661`). `redactPlan` maps every warning through `redactSecrets` again before browser APIs return it (`src/strategy.mjs:610-622`).
- The synthetic CLI probe used an invalid kind containing `sk-live-review-sentinel-0123456789abcdef`. The emitted warning was exactly `warning: provider binding goose -> key-kind skipped (unknown-kind); its env.sh exports were not written`; the sentinel, `a2m-key-`, and `a2m-owned-names-probe` were all absent.

The only variable warning text is therefore the pair of ids required by the brief, not provider error text.

### 2. One render and fallback safety

`buildPlan` computes `providerInfo` once and passes that same object to `envFileContent`; warnings are mapped from that object's `skipped` array (`src/strategy.mjs:642-661`). `envFileContent` retains the old one-argument behavior through `providerInfo || providerEnvExportInfo(s)` (`src/strategy.mjs:300,334`), so every pre-existing caller follows the original render path.

A runtime probe confirmed timestamp-normalized env.sh is byte-identical between a fresh `envFileContent(strategy)` call and `envFileContent(strategy, { providerInfo: info })`. The existing provider/env tests also all pass. A separate synthetic `keyRef` failure produced `render-failed`, omitted its raw error message, and still rendered the later dsh binding.

If the outer render fails totally, `buildPlan` passes no info and `envFileContent` uses its pre-existing internal try/catch fallback (`src/strategy.mjs:648-650`). That preserves the old no-provider-export behavior rather than trusting partial data. Normal provider errors remain isolated per binding, so this outer path is for malformed whole-strategy/render failures, not an alternative source of warnings.

### 3. Plan consumers and visibility

No consumer breaks or mis-renders on the optional key.

- CLI `plan` prints each warning after the change list with `warning: ` (`src/cli.mjs:93-102`). CLI `apply` continues to print only the apply result.
- `applyPlan` reads only `changes` and `pending` (`src/strategy.mjs:851-861` at head); the extra key is ignored safely.
- `/api/state`, `/api/plan`, and `/api/apply` pass the plan through `redactPlan` (`src/server.mjs:247-250,737,754-760`). The other `buildPlan` callers use its changes for targeted or full Apply and do not iterate plan keys.
- Dashboard `renderPlan` reads only `changes`, `syncs`, and `privileged` (`public/app.js:9905-9926`). It does not render warnings. They are visible in CLI `plan` and in API/state JSON, but remain JSON-only in the dashboard. That is intentional under fix-brief spec 6: “No dashboard change (a later UI task).”
- Searches found no whole-plan key iterator or whole-plan equality comparison involving this strategy plan. The similarly named workplan and provider-migration plans are different objects.

### 4. Base regression

Yes. I overlaid only the head `test/provider-apply.test.mjs` onto an exact archive of `69ed6ac`:

- **17 passed, 7 failed** (24 total); all 17 pre-existing tests passed.
- Six new tests failed because `info.skipped` was undefined on base.
- `redactPlan maps warnings through redactSecrets` failed because the `sk-` token remained unmasked.

These are the intended missing-feature failures, not fixture or harness skew.

## First-round findings checked after independent review

- **kimi B1 — raw key/error text leaked:** resolved by structural unknown-kind detection and fixed categories (`src/provider-registry.mjs:549-593`), with key-kind and probe-secret regressions at `test/provider-apply.test.mjs:442-470,507-559`.
- **kimi N1 — non-string throws escaped/lost meaning:** resolved for the required behavior; no thrown value is coerced, and the null-prototype regression proves later bindings render (`test/provider-apply.test.mjs:566-590`).
- **muse N1 / codebuddy S1 — `redactPlan` ignored warnings:** resolved at `src/strategy.mjs:621` and tested at `test/provider-apply.test.mjs:594-600`.
- **kimi N2 / muse N2 / codebuddy N1 — warnings had no normal renderer:** resolved as scoped for CLI at `src/cli.mjs:101`. The dashboard portion remains JSON-only by explicit fix-brief direction, with UI work deferred.

No first-round blocking or should-fix implementation finding remains open. S1 above is a newly identified missing assertion, not a recurrence of those runtime defects.

## Checks performed

- Read both briefs, the full exact diff, and surrounding provider registry/adapters/vault, strategy, CLI, server, and dashboard code.
- `node --check` on all four changed files at exact head: **passed**.
- Brief command on an exact temporary archive of `7ea7bac`: **66/66 focused tests passed, 0 failed**.
- `npm test` on that same head archive: **1630/1630 passed, 0 failed**.
- Base overlay regression: **17 passed, 7 expected failures**, as detailed above.
- Synthetic CLI `plan`: exit 0; exact warning printed once; sentinel key, marker, and probe URL absent.
- Runtime probes: reused-info env.sh matched fresh output after timestamp normalization; `keyRef` failure categorized as `render-failed`; raw error text absent; later dsh export rendered.
- Traced CLI plan/apply, `applyPlan`, every server `buildPlan` call, API redaction, and dashboard preview/apply handlers.
- `package.json` defines no lint script, so no separate linter was available.

## Not verified

- The lead reports gate-push accept; I did not rerun gate-push, so that result is not independently confirmed.
- No live server round-trip, manual browser session, or real Apply write was performed. Server/dashboard conclusions come from direct code tracing and the full suite.
- No real provider registry, env.sh, vault/key contents, `~/.dsh/`, or real credentials were inspected or used; all probes used temporary synthetic data.
- The pre-existing separate dotfile `providerEnvExports` loop was traced but not instrumented independently; the full suite passed and this diff does not change that loop.
- No external network access was used.
