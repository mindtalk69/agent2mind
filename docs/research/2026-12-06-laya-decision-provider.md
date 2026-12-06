# Laya as a decision provider beside JEV (role-profiles R0)

Date: 2026-12-06 (measurements 2026-12-06/07, Asia/Jakarta)
Task: `role-profiles` revision 2, R0.
Scope: research only. This file is the only repository change against `main`.

**Question.** The operator wants Laya as a decision-role provider next to JEV and Microsoft
Decision: Laya local (`laya-serve`, `POST /v1/systemone`) and the hosted Laya service (MCP tools
`decide`, `classify`, `yes_no`, `score`, `guard_check`). This report measures the install,
checks wire compatibility with `src/jev.mjs`, compares the MCP transports, replays 20 recorded
routing decisions through local Laya, estimates hosted cost at our volume, and recommends a
role.

**Method in one line.** The Laya package was installed into a scratch virtualenv (the sandbox
forced it into an untracked directory under the worktree; it was deleted afterwards), `laya-serve`
was run briefly on a loopback port, and 20 past assessments were rebuilt into the
same question text `src/assessment.mjs` sends to JEV and replayed through local Laya. The paid JEV
API was never called; JEV's recorded probability/confidence/verdict were read from
`~/.config/agent2mind/assessments.jsonl`.

**Environment.** 24 visible CPUs, 62 GiB RAM, no GPU (`nvidia-smi` empty). The host was heavily
loaded during the install (load average 75-98, 94% I/O wait), which is recorded where it matters.

**Bottom line.** Laya local is wire-compatible enough that `src/jev.mjs` can call it after a URL
change plus one confidence-field mapping, and it is cheap to run. But on 20 real routing decisions
it escalated all 20 — including all 12 that succeeded — and its JEV-formula confidence did not
separate successes (mean 0.244) from failures (0.265). Recommend **Laya local as a per-project
fallback over HTTP, not the default**, and the hosted service as an explicit trial only. Details in
sections 1-6.

---

## 1. Install and footprint

### What was installed

```bash
python3 -m venv .laya-r0/venv
# CPU first: this host has no GPU, and the default PyPI resolution can pull the CUDA build.
UV_CACHE_DIR=.laya-r0/uv-cache uv pip install --python .laya-r0/venv/bin/python \
  torch --index-url https://download.pytorch.org/whl/cpu
UV_CACHE_DIR=.laya-r0/uv-cache uv pip install --python .laya-r0/venv/bin/python \
  'laya[serve,mcp]'
HF_HOME=.laya-r0/hf HF_HUB_CACHE=.laya-r0/hf/hub \
  LAYA_MODELS=english LAYA_HOST=127.0.0.1 LAYA_PORT=8765 LAYA_PRELOAD=1 \
  OMP_NUM_THREADS=16 .laya-r0/venv/bin/laya-serve
```

| Measurement | Value |
|---|---|
| `laya` | **0.5.12** |
| `torch` | **2.15.0+cpu** |
| `transformers` | **5.26.0** |
| venv after install | **1.1 GB** |
| checkpoint cache, `english` only | **808 MB** (`model.safetensors` 842,609,210 B) |
| total scratch (`venv` + checkpoints + `uv` cache, hardlinked) | **1.9 GB** |
| peak RSS of `laya-serve`, `english` loaded, one request | **2,784 MB (2.78 GB)** |
| process start, cached checkpoint, `LAYA_PRELOAD=1` | **7.57 s** |
| first checkpoint download (842 MB) | about 5 minutes at 3-8 MB/s |

**Install note (the expensive lesson).** The first attempt used `pip install torch
--index-url https://download.pytorch.org/whl/cpu`. The 209.5 MB wheel downloaded in 18 s, but pip
then spent **more than 20 minutes unpacking** it while the host sat at load 75-98 and 94% I/O wait;
it had written only ~60 MB of the venv when it was stopped. `uv` did the same install in about two
minutes (12.98 s to prepare 49 packages, then extraction), and `uv pip install 'laya[serve,mcp]'`
added the rest. This is a host-I/O effect, not a Laya effect, but it is the difference between an
R0 that finishes and one that times out. The sandbox also made `$HOME`, `/tmp` and `/dev/shm`
non-persistent or read-only, so the scratch directory had to live in the worktree as an untracked
directory and was removed before hand-off; `HF_HOME` had to be redirected there as well because the
default `~/.cache/huggingface` was read-only.

### CPU latency on this host

No GPU (`nvidia-smi` empty; `device: cpu` in `/health`). `OMP_NUM_THREADS=16`, `english` resident,
median of 10 after two warm-up calls, measured on the loopback HTTP endpoint:

| Case | Median | Min | Max | `usage.input_tokens` |
|---|---|---|---|---|
| 1 question (`best` score) | **1,697.2 ms** | 1,588.5 ms | 2,728.8 ms | 715 |
| 4 questions (`best` + `safe` + 2 extras) | **6,732.8 ms** | 5,759.6 ms | 19,439.5 ms | 2,820 |
| 20-decision replay, 2 questions each | **2,790.4 ms** median | — | — | 729-1,573 |

The spread is host load, not model variance: the 4-question run had one 19.4 s outlier while the
same call took 5.8 s at its best. The Laya README's reference is 453 ms for 4 questions on an idle
56-core CPU with the 421M encoder; this host is roughly 12-15x slower under the observed contention.

**Default budget truncates our questions.** With the default request budget, 12 of the 20 rebuilt
states were truncated: `state_tokens` 664 with `state_tokens_dropped` 203, and the tail (including
the `Proposed:` line) was cut. Setting `max_len: 4096` in the request body removed all truncation
and roughly doubled input tokens. Any Laya profile must set `max_len` (and probably
`head_max_len`) explicitly; otherwise it answers a different, shorter question.

## 2. Wire compatibility with `src/jev.mjs`

`src/jev.mjs` builds the request at lines 136-155 and parses the reply at lines 192-235.

### Request

| Field | `src/jev.mjs` sends | `laya-serve` accepts | Difference |
|---|---|---|---|
| URL | hard-coded `https://api.typesafe.ai/v1/systemone` (line 192) | `POST /v1/systemone` (default `127.0.0.1:8000`) | endpoint must become configurable |
| auth | `Authorization: Bearer <JEV key>` | optional: required only when `LAYA_API_KEY` is set; otherwise ignored | same header shape, different need |
| `model` | `"jev-latest"` | any unknown, non-path id resolves to `None` = auto-route (`serve.py:511`) | works unchanged; Laya picks the checkpoint. In this run the reply named the engine `laya-rl-agent` while `routing.model` was `english`, so do not read `model` as the checkpoint name. |
| `state` | `{task, decision, candidates, evidence}` (line 137) | opaque object; stored/serialized as the state | none |
| `questions.best.type` | `"score"` | `score` | none |
| `questions.best.instructions` | one sentence | string | none |
| `questions.best.criteria` | ordered `["wrong","risky","plausible","best"]` | ordered list or object | none |
| `questions.safe.type` | `"noul"` | `noul` | none |
| `questions.safe.instructions` | one sentence | string | none |
| body controls | none | optional `max_len`, `head_max_len`, `task`, `lang`, `lang_guess`, `min_confidence` | not needed |

The request body therefore needs **no field changes**. Only the URL (and optionally the bearer
token) differs.

### Response

`src/jev.mjs:213-231` reads:

```js
const a = body?.answers || {};
const best = a.best || {};
const probs = best.probabilities || {};
// malformed unless probs is non-empty and a.safe.noul is finite
const top = Object.entries(probs).sort((x,y) => Number(y[1]) - Number(x[1]))[0];
const level = best.legend?.[top[0]] || top[0] || null;
const confidence = Number(best.confidence);   // must be finite
const inScope = Number(a.safe.noul);          // P(true)
const verdict = confidence >= 0.6 && inScope >= 0.7 &&
                (level === 'best' || level === 'plausible') ? 'accept' : 'escalate';
```

`laya-serve` returns:

```json
{
  "model": "laya-rl-agent",
  "answers": {
    "best": {
      "type": "score",
      "score": 2.31,
      "probabilities": {"0": 0.02, "1": 0.11, "2": 0.41, "3": 0.46},
      "confidence": 0.52,
      "legend": {"0": "wrong", "1": "risky", "2": "plausible", "3": "best"},
      "action": "answer",
      "answer_confidence": 0.46,
      "x_jev_confidence": 0.58
    },
    "safe": {
      "type": "noul",
      "noul": 0.81,
      "confidence": 0.63,
      "action": "answer",
      "answer_confidence": 0.81
    }
  },
  "usage": {"input_tokens": 1234, "output_tokens": 0},
  "routing": {"model": "english", "reason": "..."}
}
```

(shapes from `laya/serve.py:_project_jev_strict` / `_add_jev_confidence` and the live reply; the
numbers here are schematic. The measured replies, including `x_jev_confidence` 0.0-0.407, are in
section 4.)

| Field difference | Effect on `src/jev.mjs` |
|---|---|
| **`confidence` means a different number.** Laya's `confidence` is normalized entropy; JEV uses its own formula (for `choice`, normalized top probability; for `score`, a distance-weighted confidence, quoted in `laya/confidence.py`). Laya adds `x_jev_confidence` with JEV's formula for exactly this port (`serve.py:11-14, 278-292`). | **Breaking for semantics.** The hard-coded `>= 0.6` threshold is not equivalent. `src/jev.mjs` must read `x_jev_confidence` for the JEV threshold, or Laya must run with `LAYA_JEV_STRICT=1` and the caller must accept that `confidence` is Laya's. |
| `legend` is `{index: label}` and `probabilities` is keyed by the index string (`"0"..."3"`), not by the label. | **Works as written**: `best.legend?.[top[0]]` maps `"0"` to `"wrong"`, `"3"` to `"best"`, so `level` is correct. It is a different encoding from a JEV reply, but `src/jev.mjs` handles it because it looks the key up in `legend`. |
| Laya adds `routing`, `action`, `answer_confidence`, `x_jev_confidence`, a `confidence` on `noul`, and truncation fields in `usage`. | Harmless: the parser ignores unknown fields. Strict mode (`LAYA_JEV_STRICT=1`) removes them for validators that reject extras. |
| `usage` is `{input_tokens, output_tokens}` plus extras. | None; passed through as `body.usage`. |
| Error bodies: Laya returns `{detail: "..."}` with 400/401/422/500. | `jev.mjs` already handles any non-2xx JSON as `api_error`; no change. |
| Server timeout: `AbortSignal.timeout(60000)`. | No change; CPU inference is far below this after warm-up. |

### Verdict

**Changing only the URL is enough to make `src/jev.mjs` run against `laya-serve`, and its reply
passes the existing `malformed_reply` guard.** It is **not** semantically equivalent: the
`confidence >= 0.6` gate is reading a different statistic. The minimal correct mapping is:

1. Make the endpoint a setting (`JEV_BASE_URL` / profile `endpoint`), defaulting to
   `https://api.typesafe.ai/v1/systemone`.
2. Read `best.x_jev_confidence ?? best.confidence` (or run `LAYA_JEV_STRICT=1` and document that
   the threshold is Laya's confidence).
3. Keep `level` from `best.legend?.[top] || top`; Laya maps the probability index to the level
   label, so this is correct, but make the dependency explicit rather than incidental.
4. Keep sending the bearer header only when a key exists; `laya-serve` ignores it unless
   `LAYA_API_KEY` is set (an unauthenticated loopback server is the default).

This is a **URL + confidence-field mapping**, not a protocol rewrite.

---

## 3. MCP transport

### Local `laya-mcp-server` (stdio)

`pip install 'laya[mcp]'` installs an MCP stdio server. It exposes ten tools (source:
`laya/mcp/server.py`, README "MCP Server"):

| Tool | Input (tool arguments) | Output |
|---|---|---|
| `laya_status` | none | device per loaded checkpoint, CUDA availability, loaded checkpoints, package versions |
| `laya_route` | `state: object`, `questions: object`, `model?`, `task?`, `lang?`, `lang_guess?`, `explain?` | JSON: `{model, repo, reason}` per request, routing metadata |
| `laya_predict` | `state: object`, `questions: object`, `model?`, `task?`, `lang?`, `lang_guess?`, `max_len?`, `head_max_len?`, `min_confidence?` | JSON string: `answers` with probabilities/confidence, `routing`, `device`, `latency_ms` |
| `laya_predict_batch` | `requests: [{state, questions, model?, task?, lang?, lang_guess?, max_len?, head_max_len?}]`, `batch_size?`, `hooks_timeout?`, `min_confidence?`, `sort_by_length?` | answers in input order, per-request routing/device, `model_counts`, batch latency |
| `laya_route_batch` | `requests: [...]`, `hooks_timeout?`, `explain?` | one `{model, repo, reason}` per request, `model_counts` |
| `laya_shortlist` | `state`, `questions`, `model?`, `k=20`, controls | answers plus shortlist metadata (kept labels, cosine scores, `k`, option count) |
| `laya_tournament` | `state`, `questions`, `model?`, `group_size=16`, controls | answers, `latency_ms`, tournament metadata (`labels`, `n`, `rounds`) |
| `laya_preset` | `preset: string`, `state: object`, controls | preset answers |
| `laya_decide` | `state: object`, `schema: object` (enum/boolean/integer), `model?`, `min_confidence?` | projected `values`, per-field `confidence`, `probabilities` |
| `laya_predict_long` | `state`, `questions`, `model="auto"`, `window?`, `stride?`, `task?`, `lang?` | windowed answers with per-answer window attribution and window count |

All results are returned as an MCP text content block containing pretty-printed JSON
(`mcp-server.py:_dump`); errors raise `isError` with `{error, message}`. A live `tools/list` over
stdio returned exactly these ten names in this order. The server preloads `english,multilingual` by
default (`LAYA_PRELOAD=1`). With `LAYA_BASE_URL` set it becomes an HTTP client to a shared
`laya-serve` and imports no torch; `laya_shortlist`/`laya_tournament` are then unavailable.

### Hosted Laya service (remote MCP)

Endpoint: `https://api.laya.studio/mcp` — Streamable HTTP transport, JSON responses only, protocol
version 2025-06-18, Bearer `lsk_live_…` auth, no SSE/OAuth
(<https://laya.studio/docs/mcp>). Eight tools:

| Tool | Input | Output |
|---|---|---|
| `decide` | `state: string|object|array`, `questions: object` (1-32 typed questions), `model?` (`english|multilingual|typed-decisions`), `lang?` | `{id, model, answers, usage, routing, credits_charged}` |
| `classify` | `text: string`, `labels: object|array` (2-64), `instructions?`, `model?`, `lang?` | one choice answer: label, `probabilities`, `confidence` |
| `yes_no` | `text: string`, `statement: string`, `model?`, `lang?` | `probability_true`, boolean at 0.5, `confidence` |
| `score` | `text: string`, `instruction: string`, `levels: string[]` (2-64), `model?`, `lang?` | expected score index, most likely level, full distribution |
| `ask` | `prompt: string` (max 60k), optional `screen` | planner-generated questions + Laya answers + raw answers; billed planner tokens too |
| `guard_check` | `action: string|{tool,args}`, `intent?`, `user_message?`, `trigger?`, `constraints?`, `context?`, `conversation?` | `{verdict: allow|ask|block, p_unsafe, reasons, scores (9 heads), model}` |
| `guard_batch` | `checks: guard_check[]` (1-64) | one guard result per check |
| `usage` | none | token balance, free runs, 30-day usage |

The tool list and input schemas are in the page's RSC payload; the `decide` structured output is
also shown in the docs. Hosted MCP is billed exactly like REST: per input token, failed calls free.
One limit matters for our states: the hosted `decide`/`classify` docs say only the first ~512
tokens (English) or ~1,024 (multilingual) are read per question, and the tool schema exposes no
`max_len`. Our rebuilt states are 664 tokens, so the hosted service would truncate them the way
local Laya did at its default; local `laya-serve` can raise `max_len` to 4096.

### HTTP vs MCP: latency and auth

| Path | Latency | Auth |
|---|---|---|
| local HTTP `POST /v1/systemone` | measured section 1 (single forward pass; no JSON-RPC framing) | optional `LAYA_API_KEY`; default open on loopback |
| local MCP stdio `laya_predict` | **1,172.1 ms** median for 1 question, **4,230.6 ms** for 4; startup + `initialize` + `tools/list` **1,617.9 ms** in remote mode (`LAYA_BASE_URL` set) | none locally (env `LAYA_API_KEY` forwarded only in remote mode) |
| hosted HTTP `POST /v1/systemone` | not measured here (no key). Laya's page claims ~0.1 s per `classify`; network RTT adds to that | `Authorization: Bearer lsk_live_…` required |
| hosted MCP `decide`/`classify` | not measured (no key); same pipeline as HTTP plus JSON-RPC | same Bearer key in the MCP `Authorization` header |

MCP adds a tool-discovery call (`tools/list`) and JSON-RPC envelope, not a second model pass. The
MCP medians above are *not* a controlled delta: they were collected after the HTTP runs on a host
whose load changed, and MCP came out lower than HTTP (1.17 s vs 1.70 s for 1 question, 4.23 s vs
6.73 s for 4). The model pass dominates; the JSON-RPC layer is small. The real MCP advantage is
that an agent CLI can call it without a bespoke HTTP client. The real HTTP advantage is that
`src/jev.mjs` already is that client.

---

## 4. Quality on our own routing decisions

### Data and selection

Source: `~/.config/agent2mind/assessments.jsonl` (read-only; 4,241 appended records, 846 distinct
assessment ids). A record qualifies when it has `steps.jev` with a probability and a later
`steps.completion`, plus a review verdict. 298 qualify. Twenty were picked to span the outcome
space:

| Stratum | Population | Picked |
|---|---|---|
| worker succeeded, review accepted | 232 | 8 |
| worker failed, review rejected | 39 | 8 |
| worker succeeded, review rejected | 27 | 4 |
| total | 298 | 20 |

All 20 are from 2026-12-06 and cover both `agent2mind` and `open-agent2mind`. The recorded
`steps.jev.outcome` is `accept` for every one of them because an escalation that was not overridden
never reached a worker; the raw model answer is in `steps.jev.jevOutcome` (`escalate` on 15,
absent on 5). Both are shown so the comparison is honest.

### How the question was rebuilt

`src/assessment.mjs:interpretationText()` is reproduced exactly from the stored
`steps.interpretation` and the task fields:

```text
Objective: <task.objective>
Deliverable: <interp.deliverable>
Acceptance: <interp.acceptance joined with " | ">
Required capabilities: <interp.requiredCapabilities>; tools: <interp.tools>
Constraints: <interp.constraints joined with " | ">
Dependencies: <interp.dependencies>
Proposed: <agent>/<model> via <mode>
Evidence: <source=status collection=... answer=... count=... fetchedAt=... matched=... metrics...>
Uncertainties: <interp.uncertainties>
```

The `decision` string is the one `src/assessment.mjs` builds:

```text
Assign <agent>/<model> through agent-dispatch. Only assigned, ready, dispatchable lanes were
considered; external evidence is advisory.
```

The resulting `{model, state:{task,decision,candidates,evidence}, questions:{best,safe}}` is the
same shape `src/jev.mjs` sends. Two deliberate reductions: `candidates` holds the single proposed
agent from `steps.interpretation` (the original shortlist is not stored), and the full
`state.evidence` object is `null` (the evidence summary is already in the `Evidence:` line). This is
a question-only replay; it does not re-fetch capability snapshots. `max_len: 4096` was set so the
whole rebuilt state was read (see section 1).

### Results

`Laya verdict` uses the same rule as `src/jev.mjs`, on Laya's `x_jev_confidence` (the
JEV-equivalent statistic) and `safe.noul`. `laya.conf` is Laya's own normalized-entropy confidence
and is shown to make the difference visible. `JEV` columns are the recorded values.

| # | assessment (short) | JEV outcome | JEV p | JEV conf | JEV raw | Laya level | Laya p | Laya conf | Laya x_jev | Laya noul | Laya verdict | Actual |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `rp-r4-dashboard-design` | accept | 0.88 | 0.83 | escalate | best | 0.558 | 0.235 | 0.3618 | 0.891 | escalate | ok / accepted |
| 2 | `ql-q1-advisory-fix-d` | accept | 0.87 | 0.82 | — | best | 0.510 | 0.151 | 0.2041 | 0.922 | escalate | ok / accepted |
| 3 | `oa2m-t5-fleet-view` | accept | 0.91 | 0.86 | escalate | best | 0.471 | 0.138 | 0.1625 | 0.779 | escalate | ok / accepted |
| 4 | `ql-q2-verdict-fix-c` | accept | 0.78 | 0.72 | — | best | 0.463 | 0.131 | 0.1536 | 0.882 | escalate | ok / accepted |
| 5 | `oa2m-t6b-assessments` | accept | 0.47 | 0.07 | escalate | best | 0.325 | 0.036 | 0.0000 | 0.859 | escalate | ok / accepted |
| 6 | `ql-q7-a2a-dispatch` | accept | 0.76 | 0.57 | escalate | plausible | 0.394 | 0.048 | 0.2388 | 0.759 | escalate | ok / accepted |
| 7 | `oa2m-gpuicn-research` | accept | 0.73 | 0.53 | escalate | plausible | 0.463 | 0.132 | 0.3819 | 0.832 | escalate | ok / accepted |
| 8 | `ppo-fu-f-policy-gemini` | accept | 0.97 | 0.97 | — | plausible | 0.451 | 0.190 | 0.4070 | 0.785 | escalate | ok / accepted |
| 9 | `oa2m-t7b-integration` | accept | 0.42 | 0.06 | escalate | plausible | 0.423 | 0.097 | 0.3430 | 0.788 | escalate | fail / rejected |
| 10 | `rp-r0-laya-research-h` | accept | 0.65 | 0.46 | escalate | plausible | 0.421 | 0.120 | 0.3309 | 0.748 | escalate | fail / rejected |
| 11 | `review-bb438b5f-pi` | accept | 0.57 | 0.26 | escalate | best | 0.444 | 0.155 | 0.1842 | 0.844 | escalate | fail / rejected |
| 12 | `review-bb438b5f-opencode` | accept | 0.67 | 0.55 | escalate | plausible | 0.337 | 0.050 | 0.2285 | 0.736 | escalate | fail / rejected |
| 13 | `ql-q1-advisory-fix-c` | accept | 0.43 | 0.00 | escalate | plausible | 0.426 | 0.140 | 0.3487 | 0.829 | escalate | fail / rejected |
| 14 | `review-960ccd22-pi` | accept | 0.49 | 0.10 | escalate | best | 0.471 | 0.168 | 0.2229 | 0.909 | escalate | fail / rejected |
| 15 | `oa2m-t6c-coordination` | accept | 0.92 | 0.86 | escalate | best | 0.503 | 0.180 | 0.2575 | 0.848 | escalate | fail / rejected |
| 16 | `oa2m-t6a-plans` | accept | 0.92 | 0.86 | escalate | best | 0.491 | 0.152 | 0.2034 | 0.839 | escalate | fail / rejected |
| 17 | `ql-q1-advisory-fix-b` | accept | 0.56 | 0.34 | escalate | plausible | 0.357 | 0.078 | 0.2704 | 0.788 | escalate | ok / rejected |
| 18 | `ql-q2-verdict-only` | accept | 0.86 | 0.75 | — | best | 0.507 | 0.181 | 0.2598 | 0.896 | escalate | ok / rejected |
| 19 | `ql-q1-advisory-routine` | accept | 0.86 | 0.75 | escalate | best | 0.512 | 0.188 | 0.2723 | 0.866 | escalate | ok / rejected |
| 20 | `ppo-t6-contract-block` | accept | 0.95 | 0.94 | — | best | 0.471 | 0.161 | 0.2117 | 0.871 | escalate | ok / rejected |

### Confusion and reading

| Comparison | Result |
|---|---|
| Laya `accept` | **0 / 20** |
| Laya `escalate` | **20 / 20** |
| Laya vs recorded JEV outcome (all `accept`) | 0 / 20 agreement |
| Laya vs raw JEV `jevOutcome` (15 `escalate`) | 15 / 20 agreement |
| Laya vs actual worker+review (12 ok, 8 fail) | if `escalate` means "do not dispatch": 8 true positives, 12 false positives, 0 true negatives (precision 0.40, recall 1.00) |
| mean `x_jev` on the 12 successes | 0.244 |
| mean `x_jev` on the 8 failures | 0.265 |

**Reading.** Laya local does not produce an accept signal on this sample. Its top level is `best`
or `plausible` almost always (12 / 8), and `safe.noul` is 0.74-0.92, but its JEV-formula score
confidence never reaches 0.6 (maximum 0.407), so the same threshold escalates every Laya reply.
JEV's own recorded confidence on these 20 cases spans 0.00-0.97; ten are at or above 0.72, and
all 20 ended as `accept` because policy or an orchestrator override handled the ones JEV itself
escalated. The failure and success groups have essentially the same mean
confidence (0.265 vs 0.244), so this is not a conservative-but-useful filter: a blanket escalation
would have blocked 12 of the 12 successful dispatches as well as the 8 failures. The conclusion is
not "Laya is wrong about every case" — it still ranks most cases as `best` or `plausible` — but
that **its confidence is systematically lower than JEV's on this data**, and the zero-shot local
checkpoint does not separate our outcomes.

The result is consistent with the Laya README's own warning that the base checkpoints are weak
zero-shot on generic typed-decision suites. It does not rule out a fine-tuned `typed-decisions`
checkpoint or a different threshold; it does rule out promoting Laya local as the default on this
evidence.

### Reproduction commands

```bash
# 20 requests: interpretationText(task, steps.interpretation) + the assessor's decision string
node .laya-r0/build_requests.mjs
# loopback HTTP: 10 x 1q, 10 x 4q, then the 20 x 2q replay (max_len 4096)
.laya-r0/venv/bin/python .laya-r0/measure_http.py
# MCP stdio in remote mode against the same server
LAYA_BASE_URL=http://127.0.0.1:8765 .laya-r0/venv/bin/python .laya-r0/measure_mcp.py
# peak RSS (spawns its own server on :8766 and stops it)
.laya-r0/venv/bin/python .laya-r0/measure_rss.py
```

The scripts and the venv were scratch artifacts and are not part of the repository; the numbers
above are the recorded output.

## 5. Hosted cost

Pricing (<https://laya.studio/pricing>, fetched 2026-12-06):

- `$0.0357` per 1M input tokens (1 credit = 1 input token), 15% below JEV's list `$0.042`.
- The state is read once per question, as in JEV; `usage.input_tokens` is what is billed.
- 6,000 free tokens per new workspace; failed requests are free.
- Laya Guard: `$0.20` per 1,000 checks (5,602 credits per check).

Formula:

```text
cost per routing check = usage.input_tokens × $0.0357 / 1,000,000
monthly cost           = checks/month × cost per check
```

Volume from the same file, distinct assessments created on or after 2026-11-22:

| Measure | Count |
|---|---|
| distinct assessments since 2026-11-22 (15 days) | **800** |
| of those, with a `steps.jev` check | **724** |
| projected assessments / 30 days | **~1,600** |
| projected JEV checks / 30 days | **~1,448** |

Token use is the measured local Laya `usage.input_tokens` for the exact two-question rebuilt
payload (section 4): 729-1,573, median **1,298**, mean **1,196**, p95 **1,535**. Hosted
`laya-rl-agent` may tokenize differently; the JEV payload log's byte sizes (about 4 bytes/token)
are the cross-check. Because the hosted tools cap at ~512 tokens per English question, the hosted
count for a 664-token state is likely **~1,024 per two-question check**, so the table below is an
upper bound.

| Per check | Tokens | Cost at $0.0357/1M |
|---|---|---|
| median | 1,298 | **$0.0000463** |
| mean | 1,196 | **$0.0000427** |
| p95 | 1,535 | **$0.0000548** |

| Monthly volume | Checks | Cost at median |
|---|---|---|
| observed rate (724 / 15 days) | 1,448 | **$0.067** |
| all assessments, 1 check each | 1,600 | **$0.074** |

At this volume the hosted bill is cents per month. JEV at `$0.042`/1M would be 17.6% more
(`$0.079` at 1,448 checks); the per-token difference is not the deciding factor. The hidden costs
are the API key, the outbound state (task text and evidence), and the fallback path when the
service is unavailable.

## 6. Recommendation

### Laya local

**Fallback, not primary — and only as a deliberate per-project opt-in.**

- It is a genuine protocol match: `src/jev.mjs` can target `laya-serve` by changing the URL, and
  the reply passes its parser. The one required mapping is the confidence statistic:
  `best.x_jev_confidence ?? best.confidence`.
- Transport: **HTTP** (`POST /v1/systemone`), because that is the client we already have and the one
  the profile model describes. Keep the MCP server for agent-facing use, not for the assessor.
- Why not primary: on 20 real routing decisions it escalated all 20, including all 12 that
  succeeded; it did not separate the failure group (mean `x_jev` 0.265) from the success group
  (0.244). A provider that never accepts is not a decision provider, and a provider whose
  calibrated confidence is this far below the gate needs calibration before its threshold means
  anything.
- Operational cost: 1.1 GB venv, 0.8 GB per checkpoint, 2.78 GB peak RSS, 7.6 s warm start,
  1.7 s for one question and 6.7 s for four on this loaded CPU-only host. The install itself needs
  the CPU torch wheel and, on this host, `uv` rather than pip.
- Risks: the default `max_len` truncated 12/20 of our questions; the confidence scale is not JEV's;
  the checkpoint and routing can change across upgrades; and CPU latency moves with host load.

### Laya service (hosted)

**Not used as a default; trial only if the operator wants a hosted comparison.**

- It is cheaper per token than JEV and speaks the same wire protocol and MCP tool set, but it
  requires a `lsk_live_…` key, sends routing state (task text, evidence) off-host, and bills per
  input token. Its decision tools read only ~512 tokens per English question and expose no
  `max_len`, so our 664-token states would lose their tail there. No key was available in this
  session, so latency and quality were not measured.
- If trialled, use **HTTP** for the assessor (same client, same mapping) and **MCP** only for
  agent CLIs. Keep the key in the 600 vault, never in a profile or log.
- Risks: the hosted docs and the local reply both name the engine `laya-rl-agent`, but the hosted
  service may run a different version or checkpoint than the local 0.5.12 package; local evidence
  should not be assumed to transfer exactly. Per-token spend scales with state size, a hosted
  outage becomes a routing outage unless the fallback order is real, and the data-residency story
  must be accepted explicitly.

### Suggested profile order

If the operator wants Laya in the chain now:

```json
{
  "defaultDecisionProfile": "jev",
  "decisionProfiles": {
    "jev": { "provider": "jev", "fallback": [] },
    "laya-local": { "provider": "laya-local", "transport": "http",
                    "endpoint": "http://127.0.0.1:8000/v1/systemone", "fallback": ["jev"] },
    "laya-service": { "provider": "laya-service", "transport": "http",
                      "endpoint": "https://api.laya.studio/v1/systemone", "fallback": ["jev"] }
  }
}
```

That makes JEV primary, Laya local a per-project opt-in, and the hosted service an explicit trial.
Promote Laya local to primary only after it produces a non-trivial accept rate that separates
successful from failed dispatches, and after a live A/B on new assessments.

### Risks to carry into R1/R2

1. **Confidence mismatch** is the only protocol-level trap; it silently changes the accept rate.
2. **Model identity**: the reply names the engine (`laya-rl-agent`) separately from the checkpoint
   (`routing.model`: `english`/`multilingual`/`typed-decisions`); a profile must record both, and
   the hosted version may differ from the local package.
3. **Cold start and default budget**: `laya-serve` preloads in 7.6 s with a warm cache; a lazy
   server can exceed the 60 s client timeout on first use, and the default `max_len` truncates our
   states. Pin `LAYA_MODELS`, set `max_len`, and add a health check.
4. **CPU contention**: latency is sensitive to host load (one 4-question call took 19.4 s); a
   routing check on a busy box should be measured, not assumed.
5. **Checkpoint/licence provenance**: Apache-2.0 code, but the weights come from Hugging Face and
   are downloaded on first use; pin revisions (`english` revision
   `ed6524f5ce8961e6b8dbd25004fa9b8ac8e80ec5` in this run) for reproducibility.
6. **Hosted key handling**: the bearer key is a secret; it belongs in the vault, and the report /
   profile must carry only a reference.
7. **Bind and auth**: `laya-serve` defaults to `0.0.0.0` and accepts unauthenticated requests when
   `LAYA_API_KEY` is unset (the startup banner says so). Bind it to loopback or set the key; a
   routing profile must not expose it on a shared interface.

## Sources

- Laya repository and README: <https://github.com/NandhaKishorM/laya>
- `laya-serve` protocol: `laya/serve.py` in that repository (request/response, `_resolve_model`,
  `x_jev_confidence`, `LAYA_JEV_STRICT`): <https://github.com/NandhaKishorM/laya/blob/main/laya/serve.py>
- Local MCP server: `laya/mcp/server.py` (ten tools) and README "MCP Server":
  <https://github.com/NandhaKishorM/laya/blob/main/laya/mcp/server.py>
- Hosted MCP docs: <https://laya.studio/docs/mcp>
- Hosted API reference / OpenAPI: <https://laya.studio/docs/api>, <https://laya.studio/api/v1/openapi>
- Hosted pricing: <https://laya.studio/pricing>
- JEV client under test: `src/jev.mjs` (lines 136-155 request, 192-235 parse)
- Assessment data: `~/.config/agent2mind/assessments.jsonl` (read-only, not reproduced)
