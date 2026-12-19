# Backlog

Ideas and deferred work that are outside the approved scope of the current
phase. Nothing here is implemented unless `docs/STATUS.md` says so.
Additions the person has approved for the roadmap (such as the story
authoring tools) are tracked in `docs/roadmap.md` instead.

## Renderer

- `PASS_2D_TILEMAP` (chunked tilemaps, incremental chunk updates, tile collision metadata) — specified kind, not implemented.
- `PASS_2D_EFFECTS`, `PASS_UI_OVERLAY`, `PASS_DEBUG` payloads.
- Palette quantisation, ordered dithering and transparent palette entries for 2D.
- Opt-in scanline/CRT post-processing.
- Semi-transparency blend modes for 3D (currently alpha-tested cut-outs only).
- Optional retro depth-sorting strategy for 3D.
- Point lights; per-draw light lists.
- Persistent render targets and non-zero `target`/`viewport` fields (split screen, render-to-texture).
- Hybrid passes with different resolutions sharing one presentation rectangle without stretching.
- Separate `UNIFORM` ring buffers per frame instead of one submit per pass on WebGPU.
- Device-loss recovery (re-create device and re-upload resources). Today a lost device or context makes `render()` return an error.
- WebGL2 error checks outside capture frames (`getError` forces a GPU sync, so it only runs when capturing).
- Safe-area guides and subpixel camera mode for 2D.

## Protocol and runtime

- Serialised resource-update channel for the isolated runtime (create/destroy messages, upload completion, failure reporting).
- Run the core in a Worker inside the isolated runtime (Phase 3); today it runs on the page's main thread.
- Input: a rebinding UI; several gamepads and local multiplayer; showing key labels for the user's keyboard layout
  (`navigator.keyboard.getLayoutMap`) instead of `KeyboardEvent.code` names; gamepad vibration.
- A replay recorder on the games page, so replays can be captured from real play instead of written as input segments.
- `pnpm validate:projects` does not know the built-in asset source names; an unknown `builtin:*` source is only reported when
  the runtime binds assets.
- Atlas frame metadata (named frames, per-frame pivots and durations) beyond grid slicing.
- Resource reference counting if shared ownership is introduced.

## Core

- WASM size (260,384 B raw, 81.9 KiB Brotli in Phase 2; budget 500 KB Brotli): a table-driven project loader instead of the
  two large hand-written functions (`load_value` 27.9 KB, `load_components` 25.7 KB); shorter error messages or message codes;
  integer-only number formatting for messages and status (float formatting is about 13 KB); move the Phase 1 demo scenes to the
  engine's math so `libm` `sinf`/`cosf` (about 7 KB) drop out.
- `no_std` WASM build of the FFI crate to remove std formatting code from the binary.
- `wasm-opt` post-processing in the build once a licence-compatible way to fetch Binaryen is chosen.
- Broad phase for collision and triggers (uniform grid); the O(n²) sweep is fine for hundreds of colliders, not thousands.
- Capsule, polygon and triangle-mesh colliders and queries (master prompt section 15); slopes; one-way platforms; moving platforms
  that carry characters; continuous collision for fast movers (a controller moving more than its own size in one step can tunnel).
- Rigid bodies and joints (only kinematic character controllers exist).
- Third-person camera collision and smoothing: the Gem Garden camera can pass into crates and pillars (visible in the golden frame
  `game-gem-garden-s450`).
- Audio (master prompt section 16): not started.
- Entity storage beyond a few thousand entities (ADR 0005): sparse sets with dense arrays or archetypes behind the same API.
- Generate the TypeScript validator's semantic checks and the Rust loader's rules from one description, instead of keeping two
  implementations in parity by tests (ADR 0007).

## Project format

- Canonical serialiser with predictable key ordering (editor phase).
- Schema migrations: none needed yet (schema version 1); every future bump must ship one.
- Asset manifest, scene and prefab files split out of `project.json` (section 23 layout).

## Tooling

- Hosted CI. By the person's decision the project is local only and nothing is pushed
  (ADR 0004); the GitHub Actions workflow from Phase 0 can be restored from commit `0eeb2e2`
  if that changes.
- Golden-image runs on real GPUs and on Firefox/Safari.
- Bundle-size budgets that fail CI when exceeded.
