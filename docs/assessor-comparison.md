# Assessor comparison — three-tier roster

JEV remains the primary. `assess(input, { provider: 'both' })` returns JEV's entire
assessment with the MAI assessment under `shadow`; neither an accepting shadow nor a
failed shadow changes the primary outcome. This returned object records both results
for the caller to persist; the adapter does not create a separate log or change policy.
The default provider remains `jev` (unless explicitly selected through
`A2M_ASSESSOR_PROVIDER`). H2O-Lightning-4B v1.1 is the third, optional local/self-hosted
assessor (`h2o-lightning`, alias `h2o`); it requires a configured systemone endpoint.
See [Arena and local setup](arena-harness.md) for pinned download/serving commands,
environment variables and reference benchmarks. Missing local setup returns
unavailable, never an invented score or an automatic change to the primary.

`assess(input, { provider: 'jev', shadow: 'h2o-lightning' })` attaches the local
result as `shadow`. A string `shadow` also replaces MAI in `both` mode.
`provider: 'all'` retains JEV as primary, attaches both challengers under
`shadows['mai-decision']` and `shadows['h2o-lightning']`, and retains MAI under
`shadow` for compatibility. Shadow results never replace a primary outcome.

MAI uses the existing Azure Foundry vault entry `azure-foundry-1` (or
`AZURE_FOUNDRY_KEY`) and the decision endpoint, never chat completions. Its deployment
name is `decision-1.1`; the underlying model is `microsoft-decision-1.1`.
It accepts a top score level of `best` or `plausible` with reported probability
at least 0.6 and safe `noul` at least 0.7. Confidence is retained only when explicitly
reported, never substituted for probability. JEV's existing confidence-based gate
is unchanged. Missing/invalid probabilities stay null; missing safe evidence fails
as unavailable. Missing best probabilities require escalation. HTTP failures return
unavailable; 429 includes Retry-After when supplied and backoff guidance, without an
automatic retry.

## Manual live smoke

Run once on 2026-11-21 in the task worktree:

```bash
AZURE_FOUNDRY_KEY=$(cat ~/.config/agent2mind/providers/azure-foundry-1.key) \
  node -e "import('./src/mai-decision.mjs').then(m => m.smoke())"
```

Result: `ok: true`, model `microsoft-decision-1.1`, `noul: 0.9966752840520945`,
usage: 27 input tokens / 1 output token. Sample size: **one smoke question**.
This proves endpoint availability, not routing accuracy. No key was printed.

## Replay command and data contract

`replay(decisions, assessors, { cache, now })` is exported by `src/assessor.mjs`.
Each row is `{ id?, input, primary?, assessments? }`. `primary` is the stored
primary assessment; `assessments` maps assessor names to stored results. Assessors
are a name-to-async-function object. Stored assessments take precedence over cache
and calls; missing results invoke the matching function with `input`. Exceptions
count as unavailable. `cache` is a caller-owned Map keyed by name plus serialized
input; reuse only with the same model/configuration (or use a new assessor name).
`now` is a clock function for timestamps on newly computed results. Nothing writes
the cache to disk. Rows without a valid stored primary are excluded from agreement;
an empty comparison has agreement null. Unavailable is an explicit outcome and can
agree with another unavailable outcome; inspect its count alongside agreement.

For a JSON array of stored rows at `/path/to/decisions.json`:

```bash
node --input-type=module - /path/to/decisions.json <<'JS'
import fs from 'node:fs';
import { assess, replay } from './src/assessor.mjs';
const rows = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
console.log(JSON.stringify(await replay(rows, {
  jev: input => assess(input, { provider: 'jev' }),
  'mai-decision': input => assess(input, { provider: 'mai-decision' }),
  'h2o-lightning': input => assess(input, { provider: 'h2o-lightning' })
}), null, 2));
JS
```

Missing stored results in that command make billable network calls. To compare
only stored assessments, provide functions that throw on missing evidence instead.
The report includes n, accept/escalate/unavailable counts, compared count, agreement
fraction, disagreements (`id`, primary outcome, assessor outcome) and assessments.

## Recorded comparison

No real stored routing-decision corpus was supplied: **live comparative sample n=0**.
There is no evidence here to recommend replacing the primary.
The network-free replay fixture in `test/mai-decision.test.mjs` has **n=3 stored
synthetic assessments**: primary outcomes accept, escalate, unavailable; shadow
outcomes accept, accept, accept. It verifies report arithmetic, not model quality.
Reproduce with `node --test test/mai-decision.test.mjs`.

| Assessor / source | n | accept | escalate | unavailable | compared | agreement |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| shadow / stored test fixture | 3 | 3 | 0 | 0 | 3 | 1/3 |
| MAI / live routing comparison | 0 | 0 | 0 | 0 | 0 | unavailable |

Fixture disagreements: id 1, primary escalate → shadow accept; id 2, primary
unavailable → shadow accept.

Decision output has no rationale. Microsoft's documented wording and option-order
sensitivity remains a limitation; this task did not measure either. Default `both` mode
costs one extra MAI call per decision; `all` additionally calls H2O. H2O uses the
same probability/scope thresholds as MAI. Local GPU serving and comparative H2O
quality remain unmeasured in this task. modelgrep/Artificial Analysis (AA) evidence
is advisory. **A policy switch requires a human to read the comparison and decide**;
replay and shadow mode never authorize it.

Historical P10b verification (not P10d evidence): `npm test` passed 656/656; separate `node --check` invocations passed
for both source modules; no lint script is configured. Independent high-impact
review completed by `agy` (`gemini-3.8-flash-high`, `agent/agy/p10b-mai-decision-adapter-review`):
accepted with 0 blocking findings and 1 nonblocking finding (`n1`: allow `config.endpoint`
and `config.providerId` overrides, resolved in `7157fc9`). Implementation base:
`42f35e0e6a7a3012f97a3cf88fff387c1fa6c9aa`.
The supplied P10b brief is the bounded worker assignment; edits are limited to its
four allowed files. JEV routing tool and external capability tools were unavailable
in the worker session.

P10d worker verification (2026-11-21, base `86057f19c121cb6d6330cfb14fdf8df703670bec`):
focused H2O/MAI/assessor suites passed 23/23; full `npm test` passed 817/817 with
`PATH=/usr/bin:/bin` and subprocess/local HTTP permissions (the restricted run
hit existing fixture `EPERM` failures). Separate syntax checks for both changed
source modules and `git diff --check` passed. Changes are confined to the five
P10d files; no live H2O/GPU measurement was performed. These are worker self-checks.
Independent high-impact review remains pending: the brief requests
`agy / gemini-4-argon`, while this checkout's fleet pins agy to
`gemini-3.8-flash-high`. No reviewer configuration was changed or substituted.
JEV/Hermes routing tools and external model capability tools were unavailable in
this worker session; their absence is not recorded as suitability acceptance.
