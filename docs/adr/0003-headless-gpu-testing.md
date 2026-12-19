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
more than 8; a case fails when more than 0.5% of pixels differ.

## Consequences

- Golden images describe SwiftShader output. Real GPUs can differ slightly
  (rasterisation rules, precision), so goldens are not used to judge
  real-device output; the device test plan covers that.
- A Chrome upgrade can change SwiftShader output and require deliberate re-blessing.

## Verification

`pnpm golden` (see `docs/STATUS.md`).
