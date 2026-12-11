# Live-feed payload measurement — stall fix 7, fix 2

## Method

On 2026-12-11, ran the authorized scratch measurement from the task verbatim against fresh read-only copies of `~/.config/agent2mind/*.jsonl` plus `~/.config/agent2mind/coordination.jsonl` copied as `shared-coordination.jsonl`. The two archive trees were `bc4d2a8` (`base`) and the final working-tree head (`fix`); the servers listened only on `127.0.0.1:7319` and `127.0.0.1:7320`. No 7317 or 7417 service was contacted.

The capture showed that the final archive still emitted full coordination on every Orca patch. That is expected for the archived final head used here: the source change is uncommitted, and `git archive HEAD` does not include it. The automated clock-injected regression test below is the proof for the uncommitted source change; a post-commit archive capture is required to measure its live reduction accurately.

## Results

| Run | Dispatch patches | Dispatch mean / p95 bytes | Orca patches | Orca mean / p95 bytes | CPU | RSS end |
|---|---:|---:|---:|---:|---:|---:|
| base `bc4d2a8` | 189 | 736,612 / 1,237,910 | 111 | 1,230,067 / 1,230,081 | 20.0% | 395 MB |
| final `HEAD` archive | 195 | 707,389 / 1,230,037 | 112 | 1,229,110 / 1,229,124 | 10.0% | 333 MB |

## Raw output — base `bc4d2a8`

```text
base minute 1 rss=309MB patches_d=13 patches_o=10
base minute 2 rss=345MB patches_d=26 patches_o=21
base minute 3 rss=316MB patches_d=42 patches_o=33
base minute 4 rss=329MB patches_d=56 patches_o=44
base minute 5 rss=332MB patches_d=105 patches_o=55
base minute 6 rss=354MB patches_d=124 patches_o=66
base minute 7 rss=317MB patches_d=140 patches_o=77
base minute 8 rss=360MB patches_d=155 patches_o=88
base minute 9 rss=386MB patches_d=172 patches_o=99
base minute 10 rss=402MB patches_d=189 patches_o=111
base RESULT window=601.483666625s cpu=20.0% rss_end=395MB
base dispatch patches=189 mean_bytes=736612 p95_bytes=1237910 total_MiB=132.8
base orca patches=111 mean_bytes=1230067 p95_bytes=1230081 total_MiB=130.2
```

## Raw output — final `HEAD` archive

```text
fix minute 1 rss=321MB patches_d=14 patches_o=10
fix minute 2 rss=375MB patches_d=27 patches_o=21
fix minute 3 rss=314MB patches_d=44 patches_o=33
fix minute 4 rss=307MB patches_d=59 patches_o=44
fix minute 5 rss=341MB patches_d=110 patches_o=56
fix minute 6 rss=331MB patches_d=129 patches_o=67
fix minute 7 rss=335MB patches_d=146 patches_o=78
fix minute 8 rss=337MB patches_d=160 patches_o=89
fix minute 9 rss=338MB patches_d=177 patches_o=101
fix minute 10 rss=333MB patches_d=195 patches_o=112
fix RESULT window=601.492464602s cpu=10.0% rss_end=333MB
fix dispatch patches=195 mean_bytes=707389 p95_bytes=1230037 total_MiB=131.6
fix orca patches=112 mean_bytes=1229110 p95_bytes=1229124 total_MiB=131.3
```

## Automated regression evidence

`test/live-feed-payload.test.mjs` injects `now: () => new Date(t)`, changes only top-level and nested `generatedAt` plus top-level and nested `evidenceAgeMs`, and advances exactly to the refresh boundary. It asserts no coordination patch before the interval and one at the boundary. A separate test sets `A2M_LIVE_COORDINATION_REFRESH_MS` before feed creation and proves the feed reads that value at construction.
