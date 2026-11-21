# Task: P10d — 3-tier assessor roster (default JEV, optional Microsoft Decision, optional H2O-Lightning-4B) + Arena/local harness docs

Type: core

## Goal
Keep **JEV** (`jev`) as the default decision assessor, preserve **Microsoft Decision 1.1** (`mai-decision`) as an optional cloud challenger/shadow assessor, and add **H2O-Lightning-4B v1.1** (`h2o-lightning`, alias `h2o`) as an optional local/self-hosted assessor that requires either a configured endpoint environment variable (`H2O_DECISION_ENDPOINT` / `H2O_LIGHTNING_ENDPOINT`) or a local downloaded model directory (`H2O_MODEL_PATH`) + local server. Document the 3-tier assessor configuration, model download/serving preflight, and replay harness in `docs/arena-harness.md` and `docs/assessor-comparison.md`.

Files:
- src/h2o-decision.mjs
- src/assessor.mjs
- test/h2o-decision.test.mjs
- docs/arena-harness.md
- docs/assessor-comparison.md

## Classification and review
- Complexity: moderate; one optional local/self-hosted adapter (`src/h2o-decision.mjs`), wiring in `src/assessor.mjs`, unit tests, and operator/Arena documentation.
- Incorrect-result impact: high — `src/assessor.mjs` is the safety gate.
- Review depth: high-impact; independent reviewer from a different model family than `codex` (`agy / gemini-4-argon`).
- Base: `main` (`86057f1`)

## Contract & Architecture

### 1. `src/assessor.mjs` — Default JEV, optional Microsoft Decision, optional H2O
- Provider resolution:
  - `const rawProvider = config.provider ?? process.env.A2M_ASSESSOR_PROVIDER ?? 'jev';`
  - Normalize alias `'h2o'` → `'h2o-lightning'`.
  - **Default (`'jev'`)**: unchanged, calls `checkDecision` and returns `{ ok, outcome, probability, confidence, provider: 'jev', model: 'jev-latest', via: 'jev', detail, fetchedAt, ... }`.
  - **Optional Microsoft Decision (`'mai-decision'`)**: unchanged, calls `assessMai(input, config)`.
  - **Optional H2O-Lightning-4B (`'h2o-lightning'` or `'h2o'`)**: calls `assessH2o(input, config)` from `./h2o-decision.mjs`.
  - **Shadow mode (`'both'` or `config.shadow`)**:
    - When `provider === 'both'`, keep existing behaviour (`primary` = `'jev'`, `shadow` = `'mai-decision'`) so all existing `test/mai-decision.test.mjs` tests pass unchanged.
    - Additionally, if `config.shadow` is a string (e.g. `'mai-decision'` or `'h2o-lightning'` or `'h2o'`) when `provider` is `'jev'` (or `'both'`), run that shadow assessor in parallel with the primary `'jev'` call and attach its result as `shadow` without ever overriding the primary outcome.
    - If `provider === 'all'` (optional convenience mode), run `'jev'` as primary and attach `shadows: { 'mai-decision': ..., 'h2o-lightning': ... }` (and `shadow` = `'mai-decision'`) without overriding primary `'jev'`.
  - Any other `provider` value returns `{ ok: false, error: 'unknown-assessor' }`.

### 2. `src/h2o-decision.mjs` — Optional H2O-Lightning-4B adapter & preflight
- Exports:
  - `H2O_MODEL_ID = 'h2o-lightning-4b-v1.1'`
  - `H2O_HF_REPO = 'h2oai/h2o-lightning-4b'`
  - `H2O_HF_COMMIT = '193ad740925b176a3b70a5a13a7cff2f2fadd01e'`
  - `checkH2oEnv(config = {})`:
    - Inspects:
      - `endpoint`: `config.endpoint ?? process.env.H2O_DECISION_ENDPOINT ?? process.env.H2O_LIGHTNING_ENDPOINT ?? null`
      - `modelPath`: `config.modelPath ?? process.env.H2O_MODEL_PATH ?? null`
      - `modelDownloaded`: boolean — `true` when `modelPath` is set and `fs.existsSync(modelPath)` is true (check for directory or `config.json` inside it)
      - `hasApiKey`: boolean — `Boolean(config.key ?? process.env.H2O_API_KEY)` (optional; local vLLM / shim may not require a key)
    - Returns `{ ready: Boolean(endpoint), endpoint, modelPath, modelDownloaded, hasApiKey, repo: H2O_HF_REPO, commit: H2O_HF_COMMIT, reason }`, where `reason` explains what is missing when `!endpoint`:
      - If `!endpoint && modelDownloaded`: `'H2O model weights found at H2O_MODEL_PATH, but H2O_DECISION_ENDPOINT is not set (start serve.sh / h2o_lightning_shim.py and set H2O_DECISION_ENDPOINT)'`
      - If `!endpoint && !modelDownloaded`: `'H2O optional assessor is not configured: set H2O_DECISION_ENDPOINT (or download h2oai/h2o-lightning-4b to H2O_MODEL_PATH and start the local server)'`
  - `assessH2o({ task, decision, candidates = [], evidence = {} } = {}, config = {})`:
    - Base record:
      ```js
      {
        ok: false,
        outcome: 'unavailable',
        probability: null,
        confidence: null,
        provider: 'h2o-lightning',
        model: config.model ?? process.env.H2O_DECISION_MODEL ?? H2O_MODEL_ID,
        via: 'h2o-lightning',
        fetchedAt: new Date().toISOString(),
        usage: null
      }
      ```
    - If `!task || !decision`, return `{ ...base, detail: 'task and decision are required' }`.
    - Run `const env = checkH2oEnv(config);`. If `!env.ready`, return `{ ...base, error: env.modelDownloaded ? 'no_endpoint' : 'not_configured', modelDownloaded: env.modelDownloaded, detail: env.reason }`.
    - Otherwise POST to `env.endpoint` with `Content-Type: application/json` (and optional `Authorization: Bearer <key>` + `api-key: <key>` if `config.key ?? process.env.H2O_API_KEY` is provided):
      - Body: `{ model: config.deployment ?? process.env.H2O_DECISION_MODEL ?? H2O_MODEL_ID, state: { task: String(task).slice(0, 20000), decision: String(decision).slice(0, 10000), candidates: Array.isArray(candidates) ? candidates.slice(0, 20) : [], evidence: decisionEvidence(evidence) }, questions: { best: { type: 'score', instructions: '...', criteria: ['wrong', 'risky', 'plausible', 'best'] }, safe: { type: 'noul', instructions: '...' } } }`
    - Apply the exact same strict answer parsing and thresholds as `src/mai-decision.mjs`:
      - `top` level from `best.probabilities` (`best.legend?.[top[0]] ?? top[0]`), `probability = score(top?.[1])`, `confidence = score(best?.confidence)`, `inScope = score(body?.answers?.safe?.noul)`.
      - Missing `answers` or `inScope === null` → `outcome: 'unavailable'`.
      - `['best', 'plausible'].includes(level) && probability >= 0.6 && inScope >= 0.7` → `'accept'`, else `'escalate'`.
      - Never invent a probability or confidence (`null` when absent/invalid).
      - HTTP or transport error → `outcome: 'unavailable'`, never leaking any secret key.
  - `smoke(config = {})`: optional smoke helper matching `src/mai-decision.mjs`.

### 3. `docs/arena-harness.md` and `docs/assessor-comparison.md`
- Create `docs/arena-harness.md` documenting:
  1. **3-Tier Assessor Roster**:
     - **Default**: `jev` (`jev-latest` via TypeSafe systemone API, `TYPESAFE_API_KEY`).
     - **Optional Cloud Challenger**: `mai-decision` (`microsoft-decision-1.1` / deployment `decision-1.1` via Azure Foundry, `AZURE_FOUNDRY_KEY` or vault `azure-foundry-1`).
     - **Optional Local / Self-Hosted Challenger**: `h2o-lightning` (`H2O-Lightning-4B v1.1`, `h2oai/h2o-lightning-4b@193ad740925b176a3b70a5a13a7cff2f2fadd01e`, ~9.3 GB BF16, Apache-2.0).
  2. **Environment & Optional Model Download Setup for H2O**:
     - Environment variables:
       - `A2M_ASSESSOR_PROVIDER` (`jev` default | `mai-decision` | `h2o-lightning` | `both` | `all`)
       - `H2O_DECISION_ENDPOINT` (or `H2O_LIGHTNING_ENDPOINT`, e.g. `http://127.0.0.1:8000/v1/systemone`)
       - `H2O_MODEL_PATH` (local directory for downloaded weights, e.g. `/var/lib/agent2mind/models/h2o-lightning-4b`)
       - `H2O_API_KEY` (optional bearer/api-key if local proxy requires auth)
     - Step-by-step commands to download `h2oai/h2o-lightning-4b` pinned at commit `193ad740925b176a3b70a5a13a7cff2f2fadd01e` and launch its `serve.sh` + `h2o_lightning_shim.py` (noting the vLLM 0.30 patches and ~9.3 GB VRAM footprint on the host GPU).
     - Behavior when not downloaded or not running: returns `outcome: 'unavailable'` with `error: 'not_configured'` or `'no_endpoint'`, leaving default `jev` completely unaffected.
  3. **Jev Arena & Replay Reference**:
     - Reference the JevBench v1.6.1 / Jev Arena baseline numbers from the plan (`Jev 95.23%`, `Winnow 12B 94.61%`, `Decider 4B v2 94.46%`, `H2O-Lightning-4B v1.1` JevBench open rank 5, composite `72.523`, calibration `89.953`) and clearly state what is reference data vs what requires a live local GPU server to measure on this host.
     - Show the `replay()` command comparing `jev`, `mai-decision`, and `h2o-lightning` side by side.
- Update `docs/assessor-comparison.md` so the replay snippet and comparison overview mention `h2o-lightning` as the third optional assessor alongside `jev` (default) and `mai-decision` (optional).

## Scope
- In scope: `src/h2o-decision.mjs`, `src/assessor.mjs`, `test/h2o-decision.test.mjs`, `docs/arena-harness.md`, `docs/assessor-comparison.md`.
- Out of scope — do NOT touch: `src/jev.mjs`, `src/mai-decision.mjs`, `src/assessment.mjs`, `src/plan.mjs`, dashboard UI files, or `package-lock.json`.

## Acceptance criteria
- [ ] JEV (`jev`) remains the default assessor when `config.provider` and `A2M_ASSESSOR_PROVIDER` are unset
- [ ] `mai-decision` and `both` continue to work identically to P10b
- [ ] `h2o-lightning` (and alias `h2o`) returns `outcome: 'unavailable'` with `error: 'not_configured'` (or `'no_endpoint'` when `modelPath` exists on disk) and clear setup guidance when no endpoint is configured
- [ ] when `endpoint` / `H2O_DECISION_ENDPOINT` is provided, `h2o-lightning` parses `score` + `noul` responses with the same thresholds (`best`/`plausible`, `probability >= 0.6`, `inScope >= 0.7`), nullable probability/confidence, and key-leak-safe error handling
- [ ] `config.shadow` and `provider: 'all'` allow running `mai-decision` and/or `h2o-lightning` in shadow mode without overriding primary `jev`
- [ ] `replay()` works seamlessly across `{ jev, 'mai-decision', 'h2o-lightning' }`
- [ ] `docs/arena-harness.md` and `docs/assessor-comparison.md` accurately document the 3-tier setup, env vars, optional model download, and replay command
- [ ] All unit tests (`test/h2o-decision.test.mjs`, `test/mai-decision.test.mjs`, `test/assessor.test.mjs`, and full `npm test`) pass

## How to verify
```bash
node --test test/h2o-decision.test.mjs test/mai-decision.test.mjs test/assessor.test.mjs
npm test
node --check src/h2o-decision.mjs src/assessor.mjs
```

## Constraints
- Zero new npm dependencies
- Never invent a probability, benchmark score, or live GPU measurement
- Never log or echo API keys in error details
