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
- Atlas frame metadata (named frames, per-frame pivots and durations) beyond grid slicing.
- Resource reference counting if shared ownership is introduced.

## Core

- `no_std` WASM build of the FFI crate to remove std formatting code from the binary (currently 34 KiB raw).
- `wasm-opt` post-processing in the build once a licence-compatible way to fetch Binaryen is chosen.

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
