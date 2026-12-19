Measured 2026-12-19T21:13:23.735Z with Chrome/158.0.8127.88, headless, SwiftShader (software). 600 frames per row after a 60-frame warm-up.
Times are CPU milliseconds per frame. "core" = WASM packet build + copy out; "render" = validation + batching + uniform packing + command submission. GPU execution time is not included.
Chrome limits performance.now() to 0.1 ms steps here, so p50/p95/max are quantised; the means over all frames are the more meaningful figures.

| backend | mode | core mean | core p95 | render mean | render p50 | render p95 | render max |
|---|---|---:|---:|---:|---:|---:|---:|
| webgl2 | 2d | 0.014 | 0.100 | 0.073 | 0.000 | 0.200 | 3.200 |
| webgl2 | 3d | 0.017 | 0.100 | 0.027 | 0.000 | 0.100 | 2.500 |
| webgl2 | hybrid | 0.005 | 0.000 | 0.024 | 0.000 | 0.100 | 0.300 |
| webgpu | 2d | 0.026 | 0.100 | 0.230 | 0.200 | 0.500 | 2.300 |
| webgpu | 3d | 0.024 | 0.100 | 0.174 | 0.100 | 0.400 | 1.100 |
| webgpu | hybrid | 0.018 | 0.100 | 0.189 | 0.100 | 0.500 | 1.200 |
