# Arena and local assessor harness — P10d

## 3-tier assessor roster

| Role | Provider | Model / service | Configuration |
| --- | --- | --- | --- |
| Default decision assessor | `jev` | `jev-latest`, TypeSafe systemone API | `TYPESAFE_API_KEY` |
| Optional cloud challenger / shadow | `mai-decision` | `microsoft-decision-1.1`, Azure Foundry deployment `decision-1.1` | `AZURE_FOUNDRY_KEY` or vault `azure-foundry-1` |
| Optional local / self-hosted challenger | `h2o-lightning` (alias `h2o`) | H2O-Lightning-4B v1.1 | Endpoint and separately operated model server; optional `H2O_API_KEY` |

JEV remains the default when neither `config.provider` nor
`A2M_ASSESSOR_PROVIDER` is set. Explicit `config.provider` wins over the environment.
The optional adapters consume typed systemone responses, not chat completions.
No model is downloaded or server started by the Node app.

```js
import { assess } from './src/assessor.mjs';
await assess(input, { provider: 'jev' });
await assess(input, { provider: 'mai-decision' });
await assess(input, { provider: 'h2o-lightning' });
await assess(input, { provider: 'both' }); // JEV primary; MAI under shadow
await assess(input, { provider: 'jev', shadow: 'h2o' }); // JEV primary; H2O shadow
await assess(input, { provider: 'both', shadow: 'h2o-lightning' }); // named shadow replaces MAI
await assess(input, { provider: 'all' }); // JEV primary; both challengers under shadows
```

`all` returns `shadows['mai-decision']` and `shadows['h2o-lightning']`, plus
`shadow` as the MAI result for compatibility. `shadow: true` selects MAI.
Shadows run in parallel with JEV and never override any primary outcome, including
unavailable. A single explicit challenger provider makes that challenger the
returned assessor; it is an operator choice, not an automatic fallback.
No scheduler, authorization policy or JEV threshold is changed here.

## H2O environment and serving preflight

| Variable | Meaning |
| --- | --- |
| `A2M_ASSESSOR_PROVIDER` | `jev` (default), `mai-decision`, `h2o-lightning` / `h2o`, `both`, `all` |
| `H2O_DECISION_ENDPOINT` | Complete systemone URL; e.g. `http://127.0.0.1:8741/v1/systemone` |
| `H2O_LIGHTNING_ENDPOINT` | Endpoint alias, used only when `H2O_DECISION_ENDPOINT` is unset |
| `H2O_MODEL_PATH` | Download directory, e.g. `/var/lib/agent2mind/models/h2o-lightning-4b` |
| `H2O_API_KEY` | Optional authentication; sent as both Bearer authorization and `api-key` |
| `H2O_DECISION_MODEL` | Request model name and recorded model override; default `h2o-lightning-4b-v1.1` |

Explicit `endpoint`, `modelPath` and `key` config fields override environment values.
`config.model` overrides the recorded model; `config.deployment` overrides the
request model. Match the request name to the server's advertised model.

The pinned artifact is
`h2oai/h2o-lightning-4b@193ad740925b176a3b70a5a13a7cff2f2fadd01e`, Apache-2.0.
The plan budgets about **9.3 GB BF16** for weights. That is not a measured VRAM
footprint: server overhead and context/KV cache require additional capacity.
No host GPU memory, latency, accuracy or successful download was measured for P10d.

Run setup on the GPU host, outside an agent sandbox that cannot see `/dev/nvidia*`.
Check `nvidia-smi`, free disk space, CUDA compatibility and available GPU memory
first. Use a host-writable model directory (provision `/var/lib/agent2mind/models`
separately if needed). These commands are operator instructions, not actions
performed by this task:

```bash
python3 -m venv ~/.venvs/h2o-decision
. ~/.venvs/h2o-decision/bin/activate
python -m pip install huggingface_hub
export H2O_MODEL_PATH=/var/lib/agent2mind/models/h2o-lightning-4b
hf download h2oai/h2o-lightning-4b \
  --revision 193ad740925b176a3b70a5a13a7cff2f2fadd01e \
  --local-dir "$H2O_MODEL_PATH"
test -f "$H2O_MODEL_PATH/config.json"
```

The plan mentions two vLLM 0.30 patches from its repository-head investigation.
The [pinned v1.1 model card](https://huggingface.co/h2oai/h2o-lightning-4b/blob/193ad740925b176a3b70a5a13a7cff2f2fadd01e/README.md)
instead specifies **unmodified vLLM 0.30.0** plus `h2o_lightning_shim.py`.
Follow that revision's files; do not mix patches from a different revision.
Keep its `config.json` unchanged. Install its documented serving wheels:

```bash
python -m pip install 'vllm==0.30.0+cu129' 'torchcodec==0.16.0+cu129' \
  --extra-index-url https://wheels.vllm.ai/0.30.0/cu129 \
  --extra-index-url https://download.pytorch.org/whl/cu129
bash "$H2O_MODEL_PATH/serve.sh"
```

`serve.sh` launches vLLM and the shim together. Alternatively, run these in two
terminals with the same virtual environment:

```bash
vllm serve "$H2O_MODEL_PATH" --served-model-name h2oai/h2o-lightning-4b \
  --host 127.0.0.1 --port 8000 --max-model-len 40960 --gpu-memory-utilization 0.90
```

```bash
python "$H2O_MODEL_PATH/h2o_lightning_shim.py" \
  --config "$H2O_MODEL_PATH/serve_config.json" --vllm http://127.0.0.1:8000 --port 8741
```

The documented context and memory settings need host validation; successful fit
on this host is unmeasured. Point the adapter at the **shim**, not vLLM's chat API.
A proxy exposing systemone at `http://127.0.0.1:8000/v1/systemone` also works,
but port 8000 in the upstream two-process setup belongs to vLLM.
In the shell running agent2mind or replay:

```bash
export H2O_DECISION_ENDPOINT=http://127.0.0.1:8741/v1/systemone
export H2O_DECISION_MODEL=h2oai/h2o-lightning-4b
node --input-type=module <<'JS'
import { checkH2oEnv, assessH2o } from './src/h2o-decision.mjs';
const env = checkH2oEnv();
console.log({ ready: env.ready, modelDownloaded: env.modelDownloaded, reason: env.reason });
console.log(await assessH2o({ task: 'Check serving readiness', decision: 'Run a deployment smoke test' }));
JS
```

Preflight is configuration inspection, not a network/GPU health probe or weight
integrity check. `modelDownloaded` means the configured directory exists; verify
`config.json` and download completeness separately. `ready` means an endpoint is
configured, even if weights live remotely. With no endpoint, H2O returns
`outcome: 'unavailable'`: `error: 'no_endpoint'` when the directory exists, otherwise
`error: 'not_configured'`, with setup guidance. A configured endpoint that is down
returns `api_error`; HTTP failures return `http_error`. Default JEV is unaffected.

H2O mirrors MAI's strict gate: top `best`/`plausible` probability ≥ 0.6 and safe
`noul` ≥ 0.7 accept; other valid answers escalate. Missing safe answers are
unavailable. Missing/invalid probability and confidence remain null; confidence
never substitutes for probability. Requests time out after 60 seconds; there are
no automatic retries. Error details do not echo keys, response bodies or transport
exception messages.

## Jev Arena and replay reference

The checked-in [foundation plan](../tasks/providers-tooling-foundation.plan.json)
records these **reference figures**, not measurements from this task:

| Reference | Recorded result |
| --- | --- |
| Jev Arena Full v2, 4,635 shared references, RTX 5090 / 32 GB | Jev 95.23%; Winnow 12B 94.61%; Decider 4B v2 94.46% |
| JevBench v1.6.1 open board | H2O-Lightning-4B v1.1 open rank 5; composite 72.523; calibration 89.953 |

The plan records JevBench source SHA-256
`5cd8c1332226ea9c179883d2285c0d8b8cc593ae38f2645197364a7ddd9c83c1`.
These are different evaluation surfaces, not comparable percentages. H2O was not
in the recorded Arena roster. Current rankings were not re-fetched, and no local
Arena run or GPU benchmark was performed. Measuring this host requires a working
local service, a pinned evaluation corpus/configuration and GPU access. Record
sample size, revision, accuracy, calibration, option-order sensitivity, p50/p95,
VRAM and failures before making a replacement recommendation.

The existing `replay()` supports the three assessors without another harness.
For a JSON array of rows `{ id?, input, primary?, assessments? }`:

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

Stored results take precedence over cached results and live calls. Missing results
call the service and can incur cloud charges; missing H2O configuration counts as
unavailable. Agreement compares against stored primary outcomes, not ground-truth
accuracy. See [assessor comparison](assessor-comparison.md) for cache semantics
and interpretation. Replay never authorizes a policy switch.
