# Live-feed payload measurement — stall fix 7, fix 3

## Method

On 2026-12-11, measured the committed fix-3 head `32de446` against base `bc4d2a8` using the task's supplied 10-minute script. Each run used a fresh archive tree (`git archive <ref>`), fresh read-only copies of `~/.config/agent2mind/*.jsonl`, and a copied `shared-coordination.jsonl`. Scratch servers listened only on `127.0.0.1:7319` and `127.0.0.1:7320`; no live 7317 or 7417 service was contacted. Each run had dispatch and Orca SSE subscribers.

The code was committed before archiving and measuring. The archive check ran before the capture:

```text
archive check: AgeMs and COORDINATION_WITH_CLAUDE_CACHE present
```

That output comes from:

```bash
grep -q "AgeMs" "$S/fix/src/live-state.mjs" && \
  grep -q "COORDINATION_WITH_CLAUDE_CACHE" "$S/fix/src/server.mjs" && \
  echo "archive check: AgeMs and COORDINATION_WITH_CLAUDE_CACHE present"
```

## Results

| Run | Dispatch patches | Dispatch mean / p95 bytes | Orca patches | Orca mean / p95 bytes | Total sent | CPU | RSS end |
|---|---:|---:|---:|---:|---:|---:|---:|
| base `bc4d2a8` | 141 | 998,205 / 1,244,101 | 113 | 1,236,137 / 1,236,151 | 267.4 MiB | 10.0% | 408 MB |
| fix3 committed head `32de446` | 59 | 422,088 / 1,235,194 | 19 | 1,235,179 / 1,235,192 | 46.1 MiB | 10.0% | 320 MB |
| fix2 committed head (orchestrator comparison) | 137 | 172,339 / 1,226,633 | 19 | 1,226,616 / n/a | 44.7 MiB | 10.0% | 366 MB |

The combined captured payload fell from 267.4 MiB to 46.1 MiB in this run. The variance from the orchestrator's prior committed-fix2 dispatch mean is workload timing, not a payload-size change: each coordination send is still the full approximately 1.2 MB payload. This fix reduces how often coordination is sent; it does not make each coordination payload smaller.

## Archive check output

```text
archive check: AgeMs and COORDINATION_WITH_CLAUDE_CACHE present
```

## Raw output — base `bc4d2a8` and fix3 committed head `32de446`

```text
fix minute 1 rss=293MB patches_d=4 patches_o=2
base minute 1 rss=308MB patches_d=12 patches_o=10
fix minute 2 rss=357MB patches_d=11 patches_o=4
base minute 2 rss=347MB patches_d=26 patches_o=21
fix minute 3 rss=349MB patches_d=18 patches_o=6
base minute 3 rss=320MB patches_d=40 patches_o=33
fix minute 4 rss=340MB patches_d=24 patches_o=8
base minute 4 rss=337MB patches_d=54 patches_o=44
fix minute 5 rss=328MB patches_d=30 patches_o=9
base minute 5 rss=324MB patches_d=70 patches_o=56
fix minute 6 rss=337MB patches_d=33 patches_o=11
base minute 6 rss=359MB patches_d=82 patches_o=67
fix minute 7 rss=306MB patches_d=43 patches_o=13
base minute 7 rss=362MB patches_d=102 patches_o=79
fix minute 8 rss=329MB patches_d=47 patches_o=15
base minute 8 rss=352MB patches_d=115 patches_o=90
fix minute 9 rss=344MB patches_d=52 patches_o=17
base minute 9 rss=387MB patches_d=128 patches_o=102
fix minute 10 rss=320MB patches_d=59 patches_o=19
fix RESULT window=600.421993689s cpu=10.0% rss_end=320MB
fix dispatch patches=59 mean_bytes=422088 p95_bytes=1235194 total_MiB=23.7
fix orca patches=19 mean_bytes=1235179 p95_bytes=1235192 total_MiB=22.4
base minute 10 rss=408MB patches_d=141 patches_o=113
base RESULT window=601.397872677s cpu=10.0% rss_end=408MB
base dispatch patches=141 mean_bytes=998205 p95_bytes=1244101 total_MiB=134.2
base orca patches=113 mean_bytes=1236137 p95_bytes=1236151 total_MiB=133.2
```

## Automated regression evidence

`test/live-feed-payload.test.mjs` covers the combined coordination/Claude memo identity condition, confirms the signature ignores only `generatedAt`, `ageMs`, and `*AgeMs` keys while preserving `storageMs`, and retains the clock-injected refresh-boundary coverage. The targeted live-feed, live-state, and live-store tests pass.

For fix 4, the unchanged memo moved to `createCoordinationWithClaudeMemo` in `src/live-state.mjs`, so the identity regression test now exercises the production factory. No new measurement was run because behavior is unchanged.

The client-equivalence test passes; connection metadata is client-local.
