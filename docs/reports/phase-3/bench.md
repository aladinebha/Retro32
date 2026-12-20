Measured 2026-12-20T03:17:22.296Z with Chrome/158.0.8127.88, headless, SwiftShader (software). 600 frames per row after a 60-frame warm-up.
Times are CPU milliseconds per frame. "core" = WASM packet build + copy out; "render" = validation + batching + uniform packing + command submission. GPU execution time is not included.
Chrome limits performance.now() to 0.1 ms steps here, so p50/p95/max are quantised; the means over all frames are the more meaningful figures.

| backend | mode | core mean | core p95 | render mean | render p50 | render p95 | render max |
|---|---|---:|---:|---:|---:|---:|---:|
| webgl2 | 2d | 0.031 | 0.100 | 0.057 | 0.000 | 0.200 | 1.000 |
| webgl2 | 3d | 0.008 | 0.100 | 0.026 | 0.000 | 0.100 | 0.400 |
| webgl2 | hybrid | 0.005 | 0.000 | 0.023 | 0.000 | 0.100 | 0.300 |
| webgpu | 2d | 0.032 | 0.100 | 0.189 | 0.200 | 0.400 | 1.500 |
| webgpu | 3d | 0.023 | 0.100 | 0.195 | 0.200 | 0.500 | 1.500 |
| webgpu | hybrid | 0.023 | 0.100 | 0.254 | 0.200 | 0.700 | 3.000 |

Sample games: one row per recorded replay, one fixed step + one packet (alpha 0.5) + one rendered frame per replay step, after a warm-up run. The game runs in its script Worker; step and packet times are measured inside the Worker.
"step" = one simulation step including the game scripts; "packet" = packet build + copy out; "render" as above. Message passing between page and Worker is not included.

| backend | replay | steps | step mean | step p95 | packet mean | packet p95 | render mean | render p95 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| webgl2 | coin-run-clear | 772 | 0.085 | 0.200 | 0.023 | 0.100 | 0.057 | 0.100 |
| webgl2 | gem-garden-clear | 734 | 0.126 | 0.300 | 0.020 | 0.100 | 0.840 | 0.200 |
| webgpu | coin-run-clear | 772 | 0.186 | 0.400 | 0.045 | 0.100 | 0.348 | 1.000 |
| webgpu | gem-garden-clear | 734 | 0.212 | 0.400 | 0.031 | 0.100 | 0.383 | 0.900 |
