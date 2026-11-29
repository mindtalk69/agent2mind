# Independent review — roles-provider-selection R1 + R2

Reviewer: agy (independent; implementers were muse/R1 and qwen/R2 — no implementation files touched).
Plan: roles-provider-selection, revision 3, task R3. Base: b1a1b26.
Branches reviewed (commits): `agent/muse/roles-provider-selection-r1` (fc46de6),
`agent/qwen/roles-provider-selection-r2` (86cc021).
Worktrees: /home/orca/projects/.worktrees/agent2mind/agent-muse-roles-provider-selection-r{1,2}.

## Scope check — files changed vs base (b1a1b26)

R1: `public/roles.js`, `test/roles-ui.test.mjs` only. In scope, no unrelated edits.
R2: `src/server.mjs`, `src/role-validate.mjs`, `test/roles-routes.test.mjs`,
`GUIDE.md`, `README.md`, `docs/HANDOFF.md`. In scope, no unrelated edits.

## R1 — public/roles.js + test/roles-ui.test.mjs

- Dead Save/Restore buttons (variable shadowing): fixed at `public/roles.js:245-251`
  (`saveBtn`/`restoreBtn` no longer shadow the `save()`/`restore()` functions at :182/:206).
  Covered by `test/roles-ui.test.mjs` "save and restore buttons bind the module functions".
- Model field scoping: `modelsFor()` (:159-163) + `modelFieldHTML()` (:168-180) render a
  `<select>` scoped to the provider's registry models when the provider lists any, else the
  original free-text `<input>`; unknown current values are preserved via the `extra` option
  (:174-175). Re-scoping on provider change at :232-243 preserves the current value
  (`'value' in cur ? cur.value : ''`). Covered by the "renders a select" and "re-renders" tests.
- UI contract: `cfg()` (:94-107) is byte-identical to base (0 diff lines), still returns strings
  for provider/model; `data-f="provider"` / `data-f="model"` attributes preserved in both
  branches of `modelFieldHTML`. `renderPanels` model container at :121-122.
- Canonical registry rows always carry `id` (`src/provider-registry.mjs:187-204` `modelRows`),
  so `modelsFor` reading strings / `.id` covers the canonical shape; the `extra` option covers
  deployment-style values the server accepts (see nonblocking note N2).

## R2 — src/server.mjs + src/role-validate.mjs + test/roles-routes.test.mjs + docs

- Validation matrix (`src/role-validate.mjs:33-53` `validateRoleAssignment`): unknown role
  checked against `ROLES` (`src/role-config.mjs:17`, the five roles) → `unknown role` error;
  provider required + must be registered; model required + no whitespace (`/\s/`); membership
  enforced only when the provider lists refs. Each condition yields a distinct error; fail-closed
  (any error → `{ok:false}`). Non-string provider/model coerce to "required" errors. The
  whitespace case skips the membership check (:44), so no double-report. Nothing is invented:
  `providerModelRefs` (:15-27) only returns values present in the registry row (trimmed, deduped).
- Secrets: GET `/api/roles` (`src/server.mjs:594-600`) projects only
  id/kind/label/endpoint/models (missing models → `[]`); no key/auth material. Apply readback
  (:634) returns only `{ok, roleId, provider, model, before}` — model names are not secrets.
  Error strings echo provider/model names only. No logging added anywhere on the path.
- Server contract: 401 gate untouched (`:348`; test asserts 401 for GET/apply/save).
  Save/restore/backups/usage routes (:602-644) unchanged except apply. Runtime-role apply
  (`jev-decision`/`ms-decision`/`reviewer`, which have no file target per
  `src/role-apply.mjs:78-88`) persists `{provider, model}` via `RC.saveRoles`, which normalizes
  the full five-role set and writes atomically with `backupFile` (600 per `src/backup.mjs:14`;
  roles.json itself stays 644 — pre-existing, unchanged). File-backed roles still write through
  `RA.applyRole(..., {home: HOME})` with `HOME` from `src/paths.mjs:7`
  (`AGENT2MIND_AGENT_HOME`/HOME), and `before` prefers `writeClaudeModel`'s own value, else the
  previously applied/recorded model (:624-634). Rejected applies write nothing (test asserts
  settings.json unchanged and no roles.json created).
- Docs honest: `GUIDE.md`/`README.md` readback shape `{ok, roleId, provider, model, before}`,
  runtime-record path, and GET passthrough all match the code. `docs/HANDOFF.md` claims 8 new
  tests — confirmed: 8 `^test(` in `test/roles-routes.test.mjs` (401s, GET passthrough, six 400
  cases, listed accept, deployment accept, runtime record, runtime fail-closed, save+backups).

## Verification runs (reviewer-executed, not trusted from the reports)

- R1 worktree: `node --test test/roles-ui.test.mjs test/role-validate.test.mjs
  test/role-config.test.mjs test/role-apply.test.mjs test/role-runtime.test.mjs`
  → **18/18 pass** (matches the recorded 18/18).
- R2 worktree: `node --test test/roles-routes.test.mjs test/role-validate.test.mjs
  test/role-config.test.mjs test/role-apply.test.mjs test/role-runtime.test.mjs`
  → **22/22 pass** (matches the recorded 22/22; delta is the 8 new route tests).
  (Heads-up: the R2 test file's auth header is intact in the file — the `[REDACTED]` seen in
  tool output is display redaction, and the passing 401/200 assertions prove the wiring.)
- Full suite not re-run: out of scope for this review; both branches' recorded full-suite result
  (single known `architecture-view` timeout, reproduced at base) is consistent with the scoped
  greens above.

## Nonblocking findings (no change required before merge)

- N1 — `esc()` in `public/roles.js:153-155` escapes only `&` and `"`, not `<`/`>`. Attribute
  breakout is blocked, but a registry/store id containing markup would inject HTML into
  `<option>` text content — and `MODEL_RE` (`src/provider-registry.mjs:13`, `/^[^\s]+$/`)
  permits `<`/`>`. All data sources here are operator-controlled (providers.json/roles.json),
  so this is self-XSS at worst, and the pre-existing `providerOptions` (:148-151) and
  fallback/reasoning inputs (:125-135) were already unescaped — R1 strictly improves on base.
  Suggested follow-up: extend `esc` to `<`/`>` and route `providerOptions` through it.
- N2 — UI/server model-ref asymmetry (observation, handled): `modelsFor` lists only string
  rows / `.id`, while the server also accepts `deployment`/`slug`/`name`/`model` refs. A
  deployment-only reference valid server-side is not offered in the select, but
  `modelFieldHTML`'s `extra` option (:174-175) preserves it when already stored, and canonical
  registry rows always carry `id`. No user-visible break; consider aligning only if
  deployment-only rows become common.

## Verdict

**ACCEPT WITH NONBLOCKING** (N1 hardening suggestion, N2 observation above; 0 blocking findings).
