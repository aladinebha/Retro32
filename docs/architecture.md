# Implemented architecture (Phase 1)

This describes what exists today. The target architecture is in
`docs/MASTER_PROMPT.md`; differences are listed at the end.

## Data flow

```
             Rust / WASM core (core/crates/ffi)
  deterministic demo scenes: f(frame, style) ─┐
                                              │ r32_demo_frame(mode, frame)
                                              ▼
             PacketWriter (core/crates/frame-packet, no_std + alloc)
                                              │ bytes in WASM memory
                                              ▼
  demo/src/core.ts copies the packet out ───► Renderer.render(bytes)
                                              │
                         validatePacket (protocol/src/frame-packet.ts)
                         • header, table, offsets, lengths, alignment
                         • enum values, flags, reserved fields, finite floats
                         • resource IDs exist in the ResourceTable
                                              │ rejected → { ok: false, error }, no GPU work
                                              ▼
                for each pass, in order:
    PASS_2D_SPRITES                         PASS_3D_SCENE
    SpriteBatcher (CPU)                     packFrameUniforms / packDrawUniforms
    sort (layer, order, index)              normal matrices, light, fog, style
    snap, flip, cull, batch                 │
          │                                 │
          ▼                                 ▼
    Backend.spritePass                      Backend.scenePass
          └──────► low-res target ◄─────────┘
                          │ nearest upscale, premultiplied "over"
                          ▼
                    output canvas
```

Resources take a separate path: `Renderer.createAtlas / createTexture /
createMesh` validate the data, register an ID in the `ResourceTable` (IDs are
never reused within a session) and upload through the backend.

## Modules

| Module | Responsibility |
|---|---|
| `core/crates/frame-packet` | Packet constants and writer. No browser or GPU APIs. |
| `core/crates/ffi` | C-ABI exports (`r32_*`), demo scenes, minimal matrix math. Single-threaded state in a `thread_local` `RefCell`; every export returns an error code instead of panicking. |
| `protocol/src/frame-packet.ts` | Validation and allocation-free record accessors. |
| `protocol/src/dump.ts` | Human-readable packet dump. |
| `protocol/src/encode.ts` | Unchecked reference encoder for tests and tools; byte-identical to the Rust writer on the shared vectors. |
| `renderer/src/frame-renderer.ts` | Backend detection/fallback, resource API (IDs registered only after upload), pass dispatch, budgets, diagnostics, frame stats. |
| `renderer/src/renderer-2d/sprite-batch.ts` | Backend-independent sprite sorting, transform, pixel snap, culling and batching into one vertex stream. |
| `renderer/src/renderer-3d/` | Uniform packing shared by both backends, procedural primitives, style presets. |
| `renderer/src/backends/webgpu` | WebGPU pipelines (sprites ×2 blend modes, scene ×2 cull modes, composite). |
| `renderer/src/backends/webgl2` | WebGL2 programs with std140 uniform blocks matching the WGSL structs. |
| `renderer/src/shaders` | WGSL and GLSL ES 3.00 sources, kept feature-equivalent. |
| `renderer/src/shared` | Backend contract, presentation layout, resource table, math. |
| `demo/` | Loads the WASM core, creates procedural resources, drives frames, exposes test hooks. |
| `tools/` | Build, size report, benchmark, golden tests, schema validation, packet dump. |

## Backend detection

`Renderer.create(canvas, { backend })`:

1. `auto` (default) or `webgpu`: request an adapter and device and configure
   the canvas.
2. On failure: `webgpu` throws; `auto` records the reason in
   `diagnostics.fallbackReason`, emits a warning and creates WebGL2.
3. `diagnostics` exposes the active backend, adapter/renderer notes and all
   warnings. Unimplemented pass kinds produce one warning per kind and are skipped.

## Failure handling

- Packets are rejected as a whole, before any GPU work, when they break the
  format or exceed the renderer budgets (`protocol/frame-packet.md`).
- WebGPU: the device and all pipelines are created inside error scopes and
  shader compilation messages are checked before the canvas context is
  taken. Any failure throws, so `auto` falls back to WebGL2 on the same
  canvas. Each frame runs inside a validation error scope; an error makes
  `render()` return `{ ok: false }`. Uncaptured errors and device loss are
  reported as warnings, and a lost device makes later frames fail.
- WebGL2: shader compile/link errors throw at creation; context loss is
  reported and makes later frames fail; `getError()` is checked on capture
  frames only, because it forces a GPU sync.
- Pass targets are cached (at most 4, least recently used evicted).

## Determinism

Demo frames are pure functions of the frame number and style settings. The
Rust tests assert byte-identical packets for repeated builds. Golden tests
compare against committed images with a 0.005% pixel allowance; on the same
Chrome build, repeated runs have been pixel-identical.

## Differences from the target architecture

| Target (master prompt) | Today |
|---|---|
| ECS, scene model, fixed-step simulation, physics, input, audio in Rust | Not started (Phase 2). The core only builds demo packets. |
| Isolated runtime origin, sandboxed iframe, script Workers | Not started (Phase 3). The demo runs the core and renderer on the page's main thread. |
| Resource-update channel/queue | In-process API with stable, non-reused IDs; no serialised message format yet. |
| `renderer/renderer-2d/{passes,sprites,tilemaps,effects}` folders | Flat modules; tilemaps and effects not implemented. |
| `runtime/`, `editor/`, `relay/` | Not created; no placeholders (Phases 3–5). |
| Golden tests on real GPUs | SwiftShader only (ADR 0003). |
