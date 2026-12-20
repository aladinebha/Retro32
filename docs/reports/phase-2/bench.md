Measured 2026-12-19T23:48:45.703Z with Chrome/158.0.8127.88, headless, SwiftShader (software). 600 frames per row after a 60-frame warm-up.
Times are CPU milliseconds per frame. "core" = WASM packet build + copy out; "render" = validation + batching + uniform packing + command submission. GPU execution time is not included.
Chrome limits performance.now() to 0.1 ms steps here, so p50/p95/max are quantised; the means over all frames are the more meaningful figures.

| backend | mode | core mean | core p95 | render mean | render p50 | render p95 | render max |
|---|---|---:|---:|---:|---:|---:|---:|
| webgl2 | 2d | 0.022 | 0.100 | 0.060 | 0.000 | 0.200 | 2.600 |
| webgl2 | 3d | 0.006 | 0.000 | 0.028 | 0.000 | 0.100 | 1.700 |
| webgl2 | hybrid | 0.005 | 0.100 | 0.023 | 0.000 | 0.100 | 0.200 |
| webgpu | 2d | 0.048 | 0.100 | 0.254 | 0.200 | 0.600 | 2.700 |
| webgpu | 3d | 0.022 | 0.100 | 0.240 | 0.200 | 0.600 | 1.300 |
| webgpu | hybrid | 0.029 | 0.100 | 0.369 | 0.300 | 1.000 | 2.600 |

Sample games: one row per recorded replay, one fixed step + one packet (alpha 0.5) + one rendered frame per replay step, after a warm-up run.
"step" = WASM simulation step; "packet" = WASM packet build + copy out; "render" as above.

| backend | replay | steps | step mean | step p95 | packet mean | packet p95 | render mean | render p95 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| webgl2 | coin-run-clear | 772 | 0.020 | 0.100 | 0.016 | 0.100 | 0.037 | 0.100 |
| webgl2 | gem-garden-clear | 734 | 0.014 | 0.100 | 0.007 | 0.100 | 0.027 | 0.100 |
| webgpu | coin-run-clear | 772 | 0.056 | 0.100 | 0.034 | 0.100 | 0.316 | 0.800 |
| webgpu | gem-garden-clear | 734 | 0.055 | 0.100 | 0.022 | 0.100 | 0.378 | 0.900 |
