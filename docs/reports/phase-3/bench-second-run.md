Measured 2026-12-20T06:08:05.823Z with Chrome/158.0.8127.88, headless, SwiftShader (software). 600 frames per row after a 60-frame warm-up.
Times are CPU milliseconds per frame. "core" = WASM packet build + copy out; "render" = validation + batching + uniform packing + command submission. GPU execution time is not included.
Chrome limits performance.now() to 0.1 ms steps here, so p50/p95/max are quantised; the means over all frames are the more meaningful figures.

| backend | mode | core mean | core p95 | render mean | render p50 | render p95 | render max |
|---|---|---:|---:|---:|---:|---:|---:|
| webgl2 | 2d | 0.028 | 0.100 | 0.081 | 0.100 | 0.200 | 4.700 |
| webgl2 | 3d | 0.008 | 0.100 | 0.033 | 0.000 | 0.100 | 1.600 |
| webgl2 | hybrid | 0.009 | 0.100 | 0.044 | 0.000 | 0.100 | 0.700 |
| webgpu | 2d | 0.057 | 0.200 | 0.342 | 0.300 | 0.700 | 5.300 |
| webgpu | 3d | 0.041 | 0.100 | 0.338 | 0.300 | 1.000 | 2.200 |
| webgpu | hybrid | 0.043 | 0.100 | 0.412 | 0.300 | 1.100 | 4.300 |

Sample games: one row per recorded replay, one fixed step + one packet (alpha 0.5) + one rendered frame per replay step, after a warm-up run. The game runs in its script Worker; step and packet times are measured inside the Worker.
"step" = one simulation step including the game scripts; "packet" = packet build + copy out; "render" as above. Message passing between page and Worker is not included.

| backend | replay | steps | step mean | step p95 | packet mean | packet p95 | render mean | render p95 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| webgl2 | coin-run-clear | 772 | 0.163 | 0.300 | 0.041 | 0.100 | 0.110 | 0.200 |
| webgl2 | gem-garden-clear | 734 | 0.164 | 0.300 | 0.028 | 0.100 | 0.106 | 0.200 |
| webgpu | coin-run-clear | 772 | 0.284 | 0.600 | 0.059 | 0.200 | 0.478 | 1.200 |
| webgpu | gem-garden-clear | 734 | 0.357 | 0.800 | 0.056 | 0.100 | 0.547 | 1.400 |
