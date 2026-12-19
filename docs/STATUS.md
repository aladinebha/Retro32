# retro32 status

Last updated 2026-12-19. This file describes what exists today and how it
was verified. Plans are in [`roadmap.md`](roadmap.md) and the product vision
is in [`MASTER_PROMPT.md`](MASTER_PROMPT.md); neither of those is a claim
that something is built.

## Current phase

| Phase | State |
|---|---|
| 0 — Foundations | Done. The CI workflow exists but has never run on GitHub, because there is no remote repository yet. Every step it runs passes locally (`pnpm verify`). |
| 1 — Dual rendering proof | Done. Awaiting human review of [`reports/phase-1-report.md`](reports/phase-1-report.md). |
| 2 — Shared engine core | Not started. Needs explicit approval after the Phase 1 review. |

**Next approved step:** none. The next step is the human review of the
Phase 1 report.

## What works

| Area | What exists | Verified by |
|---|---|---|
| Frame packet 1.0 | Spec (`protocol/frame-packet.md`); Rust writer that refuses out-of-range values (non-finite floats, bad resolutions, unknown flags and modes); TypeScript validator with renderer budgets; record accessors; dumper; reference encoder; 4 shared test vectors | Rust tests; 59 protocol tests including 47 single-defect rejections and 5,000 random corruptions |
| 2D sprites | Atlas grid frames, layers and order, flips about the pivot, rotation, tint, alpha and additive blending, pixel snapping, culling, batching; 320×224 virtual canvas with integer scaling and nearest-neighbour upscale | Golden images `2d-*` on both backends; 16 renderer tests |
| Retro 3D | Mesh draws from packet records, camera and model transforms, low-resolution target (320×240 authentic), vertex snapping, affine texture control, Gouraud vertex lighting, linear fog, colour quantisation with 4×4 Bayer dither, alpha cut-outs; three presets | Golden images `3d-*`; per-control checks (each of snap, affine, quantisation, dither and fog changes the image on both backends, and the backends agree) |
| Hybrid | A 3D pass and a 2D pass composited in packet order | Golden image `hybrid-f120` |
| Backends | WebGPU first, WebGL2 fallback, including fallback when a WebGPU pipeline fails to build; validation error scope per frame; device or context loss reported | 7 fallback and resource checks; 12 cross-backend comparisons |
| Demo | `demo/`: 2D / 3D / hybrid selector, backend selector, 3D preset and style controls, diagnostics | Golden tests drive this page |
| Project files | JSON Schema 2020-12 plus semantic checks; empty 2D, 3D and hybrid examples; 10 invalid fixtures | `pnpm validate:projects` (each fixture must fail for its own reason) |
| Tooling | `verify`, `size`, `bench`, `golden`, `dump`, `serve`; CI workflow | This file and `reports/phase-1/` |

## Latest automated results

Run on 2026-12-19 in a Linux x64 container (Ubuntu 24.04.5, 4 cores, no GPU)
with rustc 1.97.0, Node 22.23.5, pnpm 10.28.0 and Chrome for Testing
158.0.8127.88. Full log: [`reports/phase-1/verify-output.txt`](reports/phase-1/verify-output.txt).

| Check | Command | Result |
|---|---|---|
| Rust format, Clippy (`-D warnings`), tests | `pnpm rust:check` | pass; 14 tests (10 in `retro32-ffi`, 4 in `retro32-frame-packet`) |
| Lint and format | `pnpm lint` | pass (Biome) |
| Type check | `pnpm typecheck` | pass (`tsc`, strict) |
| Unit tests | `pnpm test` | 80 of 80 pass (protocol 59, renderer 16, tools 5) |
| Project validation | `pnpm validate:projects` | 3 examples valid; 10 invalid fixtures rejected, each for its expected reason |
| Build | `pnpm build` | pass |
| Size report | `pnpm size` | see below |
| Golden images | `pnpm golden` | 45 of 45 checks pass ([report](reports/phase-1/golden-report.md)) |
| CI workflow | GitHub Actions | **not run** (no GitHub repository); `actionlint` 1.7.12 reports no problems |

## Measurements

Everything below is automated, on the machine above. There are no
real-device results yet.

### Sizes (`pnpm size`)

| Artefact | Raw | gzip -9 | Brotli -11 |
|---|---:|---:|---:|
| Core WASM (`retro32_ffi.wasm`, 8 exports, 0 imports) | 34,809 B | 14.5 KiB | 12.7 KiB |
| Demo bundle (`main.js`: renderer + protocol + demo) | 62,023 B | 20.1 KiB | 17.9 KiB |
| Demo page (`index.html`) | 2,953 B | 1.1 KiB | 0.9 KiB |
| Total | 97.4 KiB | 35.8 KiB | 31.5 KiB |

Targets from the master prompt: core WASM ≤ 500 KB Brotli, runtime and
renderer JavaScript ≤ 180 KB Brotli.

### CPU time per frame (`pnpm bench`)

Headless Chrome 158 with SwiftShader (software), 600 frames after a 60-frame
warm-up. "Core" is the WASM packet build; "render" is validation, batching,
uniform packing and command submission. GPU execution time is not included,
so these are not frame rates. Report: [`reports/phase-1/bench.md`](reports/phase-1/bench.md).

| Backend | Mode | Core mean (ms) | Render mean (ms) | Render p95 (ms) |
|---|---|---:|---:|---:|
| WebGL2 | 2D | 0.014 | 0.073 | 0.200 |
| WebGL2 | 3D | 0.017 | 0.027 | 0.100 |
| WebGL2 | hybrid | 0.005 | 0.024 | 0.100 |
| WebGPU | 2D | 0.026 | 0.230 | 0.500 |
| WebGPU | 3D | 0.024 | 0.174 | 0.400 |
| WebGPU | hybrid | 0.018 | 0.189 | 0.500 |

Three runs on the same day gave render means within 0.06 ms of each other.
Chrome rounds `performance.now()` to 0.1 ms here, so percentiles are coarse.

### Device results

None yet. The plan, procedures and proposed reference devices are in
[`../tests/devices.md`](../tests/devices.md).

| Date | Tester | Device | OS / browser | Method | Outcome |
|---|---|---|---|---|---|
| — | — | — | — | — | not measured |

## Not implemented

These are outside Phase 1 or deliberately deferred; see
[`backlog.md`](backlog.md) and [`roadmap.md`](roadmap.md).

- Engine core: ECS, scenes from project files, fixed-step simulation, input,
  collision, audio (Phase 2). The WASM core only builds demo packets today.
- Isolated runtime origin, sandboxed iframe and script Workers (Phase 3).
  The demo runs core and renderer on the page's main thread.
- Command API, MCP relay, editor, character tools, export (Phases 4–7).
- Pass kinds `TILEMAP_2D`, `EFFECTS_2D`, `UI_OVERLAY` and `DEBUG`: specified,
  skipped with a warning.
- 2D palette quantisation, CRT effects, 3D semi-transparency, point lights.
- Device-loss recovery: after a lost WebGPU device or WebGL context,
  `render()` returns an error until the page reloads.
- Story authoring tools (approved for the roadmap, not built).

## Not verified

- The GitHub Actions workflow (never run).
- Any real GPU: all rendering tests use SwiftShader.
- Browsers other than Chrome 158 (Firefox, Safari, Edge, mobile browsers).
- Frame rate, first playable frame, memory and thermal behaviour on any device.
- The tooling on Windows or macOS (`tools/src/chrome.ts` looks for Chrome
  there, but it has only run on Linux).

## Risks

- Golden images are SwiftShader output from one Chrome version. A different
  Chrome can change pixels and need a deliberate `pnpm golden:update`.
- WebGPU submits once per pass; fine for the demo, but a cost to remove
  before larger scenes.
- Passes with different resolutions share one presentation rectangle, so a
  hybrid scene whose 3D and 2D resolutions differ in aspect would stretch.
- Budgets (`DEFAULT_LIMITS`) are chosen, not measured on devices.
- `tslib` (0BSD licence, development-only) is outside the approved licence
  list and needs a decision.

## Decisions waiting for the person

1. Review the Phase 1 report and approve (or not) the start of Phase 2.
2. Confirm or replace the proposed reference devices R1–R5 in `tests/devices.md`.
3. Accept `tslib` under 0BSD (development-only), or ask for an alternative to puppeteer-core.
4. Say where CI should run, for example a private GitHub repository.
