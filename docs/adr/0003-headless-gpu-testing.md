# ADR 0003: Headless GPU testing with SwiftShader

- **Status:** accepted (pending human review with the Phase 1 report)
- **Date:** 2026-12-19

## Context

Golden-image tests must run on CI machines without a GPU, for both WebGPU and WebGL2.

## Decision

Run Chrome headless with SwiftShader for both APIs and ANGLE on Vulkan:

```
--enable-unsafe-webgpu --enable-features=Vulkan --use-vulkan=swiftshader
--use-angle=vulkan --use-webgpu-adapter=swiftshader --enable-unsafe-swiftshader
--disable-vulkan-fallback-to-gl-for-testing --ignore-gpu-blocklist
```

Finding (Chrome 158, Linux): with `--use-angle=swiftshader` the WebGPU device
is destroyed ("A valid external Instance reference no longer exists") the
first time a WebGPU canvas texture is used. Offscreen WebGPU work succeeds.
With ANGLE on Vulkan the canvas works. The flags live in
`tools/src/golden.ts` (`CHROME_ARGS`).

Images are compared per pixel: a pixel differs when any channel differs by
more than 2; a case fails when more than 0.005% of pixels (15 at 640×480)
differ. WebGL2 and WebGPU output for the same case must agree within 0.05%.
Console errors, page errors and any `retro32:` warning also fail the run.

The thresholds were tightened after review: with the earlier 0.5% allowance,
removing `FLIP_X`, moving the hero by one pixel or switching the sparkles
from additive to alpha blending all still passed. With the current values
each of those mutations fails (2, 8 and 8 failing checks respectively).

Each 3D style control is also checked on its own: starting from the
`3d-authentic-f240` case, vertex snapping, affine mapping, colour
quantisation, dithering and fog are switched off one at a time. Each change
must alter at least 0.1% of pixels on both backends, and the two backends
must still agree within the cross-backend allowance. Measured on Chrome 158:
snap 3.1%, affine 10.1%, quantisation 59.3%, dither 38.8%, fog 41.7% of
pixels change, with 0.0000% difference between backends.

A test-only build of the demo with an invalid `scene3d.wgsl`
(`dist/test-pages/fault-webgpu`) checks that a WebGPU pipeline failure falls
back to WebGL2 with a warning, and that `backend=webgpu` fails loudly.

## Consequences

- Golden images describe SwiftShader output. Real GPUs can differ slightly
  (rasterisation rules, precision), so goldens are not used to judge
  real-device output; the device test plan covers that.
- A Chrome upgrade can change SwiftShader output and require deliberate re-blessing.

## Verification

`pnpm golden` (see `docs/STATUS.md`).
