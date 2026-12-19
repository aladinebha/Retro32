# retro32 status

Last updated 2026-12-19. This file describes what exists today and how it
was verified. Plans are in [`roadmap.md`](roadmap.md) and the product vision
is in [`MASTER_PROMPT.md`](MASTER_PROMPT.md); neither of those is a claim
that something is built.

## Current phase

| Phase | State |
|---|---|
| 0 — Foundations | Done. CI is the local `pnpm verify` run (ADR 0004); nothing is pushed. |
| 1 — Dual rendering proof | Done; the person reviewed [`reports/phase-1-report.md`](reports/phase-1-report.md) and approved continuing on 2026-12-19. |
| 2 — Shared engine core | Implemented 2026-12-19 to the plan in [`plans/phase-2-plan.md`](plans/phase-2-plan.md); awaiting review. Report: [`reports/phase-2-report.md`](reports/phase-2-report.md). |

**Next step:** the person reviews Phase 2. Phase 3 (runtime and scripting)
starts only after explicit approval.

## What works

| Area | What exists | Verified by |
|---|---|---|
| Frame packet 1.0 | Spec (`protocol/frame-packet.md`); Rust writer that refuses out-of-range values; TypeScript validator with renderer budgets; accessors, dumper, reference encoder; 4 shared test vectors | 4 Rust tests; 59 protocol tests including 47 single-defect rejections and 5,000 random corruptions |
| 2D sprites, retro 3D, hybrid, backends | Unchanged from Phase 1: atlas sprites on a 320×224 virtual canvas; low-resolution 3D with vertex snapping, affine textures, Gouraud lighting, fog, quantisation and dither; WebGPU first with WebGL2 fallback | 14 Phase 1 golden images (0.0000% difference), 10 style checks, 5 fallback and 2 resource checks |
| Engine core | `core/crates/engine` (`no_std` + `alloc`, no dependencies besides the packet writer): entities with stable IDs, spawned IDs never reused in a session, sorted component stores, parent hierarchy with 2D and 3D world transforms | 29 unit tests, 16 world tests |
| Project loading | Strict JSON parser and loader in the core, with JSON-pointer paths in errors and limits (4 MiB, 10,000 entities a scene, nesting depth 64); checks that grow with the input sort or binary-search | 5 hostile-input tests (60,000 keys or tags, 5,000-deep parent chains, an 8,000-entity hierarchy, 400 coincident triggers; 0.42 s in total in a debug build); parity test: the Rust loader and the TypeScript validator accept the same 5 examples and reject the same 28 invalid fixtures, each for its own reason |
| Simulation | Fixed step at the project rate, documented step order (`architecture.md`), own deterministic math, PCG32 random numbers, FNV-1a state hash | 4 replays: 35 state hashes and 12 status checks identical in the native build, in WebAssembly in Node and in WebAssembly in Chrome on both backends |
| Input actions | Buttons (down, pressed, released; presses latched until the next step) and two axes (`move`, `look`); keyboard (`KeyboardEvent.code`), standard gamepads and an on-screen touch stick and buttons | Runtime input tests; 7 interactive checks in Chrome (move, jump, pause, resume, touch stick, clean console) |
| Collision | 2D rectangles and circles, 3D boxes and spheres; solid and trigger colliders with enter/exit events; raycasts; kinematic character controllers (2D platformer with coyote time; 3D walk, turn, jump and short hop) | World tests (landing, walls, jumps, triggers, raycasts) |
| Animation clock | Sprite frame clips and keyframe tracks (position, 2D rotation, 3D yaw, uniform scale); authored clip events and clip-finished events in a documented order | World tests on frame timing and event order |
| Resource handles and packets | Project assets become handles (asset index + 1) that `bindAssets` turns into renderer resources; packets built from world state (2D world pass, 3D scene pass, 2D HUD pass) with render-only interpolation; teleports are not interpolated | World tests on interpolation, half-turn rotations and teleports; 12 game golden images |
| Sample games | Coin Run (2D platformer: 8 coins and a flag) and Gem Garden (3D: 6 gems, crates and platforms, 2D HUD); project files in `examples/`, rules in `core/crates/samples` | Replays clear both games and test falling and respawning; golden frames at three steps of each game on both backends |
| Browser runtime | `runtime/`: fixed-step clock (pause, single step, time scale, overload cap), input mapper, WASM wrapper, built-in procedural art and meshes, a game loop whose frames never overlap, a replay runner that refuses replays recorded with other settings | 42 runtime tests |
| Games page | `demo/play.html`: game and backend selectors; keyboard, gamepad and touch controls | Golden and interactive checks drive this page |
| Story authoring | Data model design only ([`design/story-data-model.md`](design/story-data-model.md)); nothing built | — |
| Tooling | `verify` (the local CI), `size`, `bench`, `golden`, `replay:wasm`, `validate:projects`, `dump`, `serve` | This file and `reports/phase-2/` |

## Latest automated results

Run on 2026-12-19 in a Linux x64 container (Ubuntu 24.04.5, 4 cores, no GPU)
with rustc 1.97.0, Node 22.23.5, pnpm 10.28.0 and Chrome for Testing
158.0.8127.88. Full log: [`reports/phase-2/verify-output.txt`](reports/phase-2/verify-output.txt).

| Check | Command | Result |
|---|---|---|
| Rust format, Clippy (`-D warnings`), tests | `pnpm rust:check` | pass; 73 tests (engine: 29 unit, 16 world, 5 hostile, 3 parity; ffi 12; frame-packet 4; samples: 4 replay tests) |
| Lint and format | `pnpm lint` | pass (Biome, 99 files) |
| Type check | `pnpm typecheck` | pass (`tsc`, strict) |
| Unit tests | `pnpm test` | 123 of 123 pass (protocol 59, renderer 16, runtime 42, tools 6) |
| Project validation | `pnpm validate:projects` | 5 examples valid; 28 invalid fixtures rejected, each for its expected reason |
| Build | `pnpm build` | pass; WASM 266,553 B with 21 exports and 0 imports |
| WASM replays in Node | `pnpm replay:wasm` | 4 of 4 replays match the native hashes |
| Size report | `pnpm size` | see below |
| Golden images and browser checks | `pnpm golden` | 80 of 80 pass ([report](reports/phase-2/golden-report.md)) |
| CI | `pnpm verify` | local only by decision (ADR 0004); passes in about 26 s, also from a fresh clone after `pnpm install --frozen-lockfile`, which rebuilt a byte-identical WASM file |

## Measurements

Everything below is automated, on the machine above. There are no
real-device results yet.

### Sizes (`pnpm size`)

| Artefact | Raw | gzip -9 | Brotli -11 |
|---|---:|---:|---:|
| Core WASM (`retro32_ffi.wasm`) | 266,553 B | 99.0 KiB | 83.4 KiB |
| Renderer demo bundle (`main.js`: renderer + protocol + demo) | 67,733 B | 22.3 KiB | 19.8 KiB |
| Games bundle (`play.js`: renderer + protocol + runtime + page) | 82,192 B | 27.5 KiB | 24.5 KiB |
| Coin Run project (`games/coin-run.json`) | 43,761 B | 2.7 KiB | 2.0 KiB |
| Gem Garden project (`games/gem-garden.json`) | 19,161 B | 2.0 KiB | 1.6 KiB |
| **Games page total** (WASM, `play.js`, `play.html`, Coin Run) | 386.2 KiB | 130.4 KiB | 110.8 KiB |
| **Renderer demo page total** (WASM, `main.js`, `index.html`) | 329.4 KiB | 122.5 KiB | 104.2 KiB |

Targets from the master prompt: core WASM ≤ 500 KB Brotli, runtime and
renderer JavaScript ≤ 180 KB Brotli. The core grew from 12.7 KiB in Phase 1
mainly because it now parses and checks project files itself (ADR 0007).

### CPU time per frame (`pnpm bench`)

Headless Chrome 158 with SwiftShader (software). Times are CPU milliseconds;
GPU execution time is not included, so these are not frame rates. Chrome
rounds `performance.now()` to 0.1 ms here, so the means are the meaningful
figures. Report: [`reports/phase-2/bench.md`](reports/phase-2/bench.md).

Sample games: one fixed step, one packet and one rendered frame per replay step.

| Backend | Replay | Steps | Step mean | Packet mean | Render mean | Render p95 |
|---|---|---:|---:|---:|---:|---:|
| WebGL2 | coin-run-clear | 772 | 0.020 | 0.016 | 0.037 | 0.100 |
| WebGL2 | gem-garden-clear | 734 | 0.014 | 0.007 | 0.027 | 0.100 |
| WebGPU | coin-run-clear | 772 | 0.056 | 0.034 | 0.316 | 0.800 |
| WebGPU | gem-garden-clear | 734 | 0.055 | 0.022 | 0.378 | 0.900 |

Renderer demo scenes: 600 frames after a 60-frame warm-up.

| Backend | Mode | Core mean | Render mean | Render p95 |
|---|---|---:|---:|---:|
| WebGL2 | 2D | 0.022 | 0.060 | 0.200 |
| WebGL2 | 3D | 0.006 | 0.028 | 0.100 |
| WebGL2 | hybrid | 0.005 | 0.023 | 0.100 |
| WebGPU | 2D | 0.048 | 0.254 | 0.600 |
| WebGPU | 3D | 0.022 | 0.240 | 0.600 |
| WebGPU | hybrid | 0.029 | 0.369 | 1.000 |

### Device results

None yet. The plan, procedures and confirmed reference devices are in
[`../tests/devices.md`](../tests/devices.md).

| Date | Tester | Device | OS / browser | Method | Outcome |
|---|---|---|---|---|---|
| — | — | — | — | — | not measured |

## Not implemented

These are outside Phase 2 or deliberately deferred; see
[`backlog.md`](backlog.md) and [`roadmap.md`](roadmap.md).

- Gameplay scripting (Phase 3): the two games' rules are Rust modules in
  `core/crates/samples`.
- Isolated runtime origin, sandboxed iframe and script Workers (Phase 3).
  The core and the renderer run on the page's main thread.
- Command API, MCP relay, editor, character tools, export (Phases 4–7).
- Audio.
- Capsule, polygon and triangle-mesh colliders, slopes, one-way and moving
  platforms, rigid bodies and continuous collision. Character controllers
  and raycasts test every solid collider (no broad phase for them).
- Skeletal or vertex animation for meshes, colour and visibility tracks,
  blending between clips.
- Camera collision: the Gem Garden camera can pass into crates and pillars.
- Asset import (PNG, glTF): only built-in procedural sources exist.
- Pass kinds `TILEMAP_2D`, `EFFECTS_2D`, `UI_OVERLAY` and `DEBUG`;
  2D palette quantisation, CRT effects, 3D semi-transparency, point lights.
- Device-loss recovery: after a lost WebGPU device or WebGL context,
  `render()` returns an error until the page reloads.
- Story authoring tools (approved for the roadmap; data model designed only).

## Not verified

- Any real GPU: all rendering tests use SwiftShader.
- Browsers other than Chrome 158 (Firefox, Safari, Edge, mobile browsers).
  Replays are expected to give the same hashes there because WebAssembly
  specifies `f32` arithmetic exactly, but that has not been run.
- A physical gamepad: gamepad mapping is tested with synthetic gamepad
  objects. Touch is tested with pointer events in headless Chrome, not on a
  touch screen.
- Frame rate, first playable frame, memory and thermal behaviour on any device.
- The tooling on Windows or macOS (`tools/src/chrome.ts` looks for Chrome
  there, but it has only run on Linux).

## Risks

- Golden images are SwiftShader output from one Chrome version. A different
  Chrome can change pixels and need a deliberate `pnpm golden:update`.
- The loader rules exist twice (Rust and TypeScript), kept in step by the
  parity test and 28 fixtures; a rule added to one side only is caught only
  if a fixture covers it.
- Code size is driven by the loader (about 76 KB of the 232 KB of code) and
  by library code: the review fixes briefly added 63 KB of library sort and
  B-tree code before it was replaced. `pnpm size` has no failing budget yet.
- Trigger detection stops at 16,384 pairs a step; further pairs are dropped
  for that step and only counted (`World::trigger_overflow_steps`).
- WebGPU submits once per pass; hybrid passes of different aspect ratios
  share one presentation rectangle; budgets (`DEFAULT_LIMITS`) are chosen,
  not measured on devices.

## Decisions

Made by the person on 2026-12-19:

1. Phase 1 accepted; Phase 2 approved.
2. Reference devices R1–R5 in `tests/devices.md` confirmed as listed.
3. `tslib` (0BSD, development-only) accepted.
4. Nothing is pushed and there is no hosted git; git is kept as a local
   history only, and `pnpm verify` is the CI (ADR 0004).
5. Story authoring tools added to the roadmap; Phase 2 designs only their
   data model.

Made within the approved Phase 2 plan, open to revision at review: an
in-house ECS (ADR 0005), deterministic simulation without third-party math
(ADR 0006) and project parsing in the core (ADR 0007).
