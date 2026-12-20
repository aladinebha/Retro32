# retro32 status

Last updated 2026-12-20. This file describes what exists today and how it
was verified. Plans are in [`roadmap.md`](roadmap.md) and the product vision
is in [`MASTER_PROMPT.md`](MASTER_PROMPT.md); neither of those is a claim
that something is built.

## Current phase

| Phase | State |
|---|---|
| 0 — Foundations | Done. CI is the local `pnpm verify` run (ADR 0004); nothing is pushed. |
| 1 — Dual rendering proof | Done; the person reviewed [`reports/phase-1-report.md`](reports/phase-1-report.md) and approved continuing on 2026-12-19. |
| 2 — Shared engine core | Done; the person reviewed [`reports/phase-2-report.md`](reports/phase-2-report.md) and asked to continue with the next phases on 2026-12-20. |
| 3 — Runtime and scripting | Implemented 2026-12-20 to the plan in [`plans/phase-3-plan.md`](plans/phase-3-plan.md); awaiting review. Report: [`reports/phase-3-report.md`](reports/phase-3-report.md). |

**Next step:** the person reviews Phase 3. Phase 4 (command API, headless
testing and MCP) follows, as the person asked on 2026-12-20; nothing of it
exists yet, and the person can stop it at any time.

## What works

| Area | What exists | Verified by |
|---|---|---|
| Frame packet 1.0 | Spec (`protocol/frame-packet.md`); Rust writer that refuses out-of-range values; TypeScript validator with renderer budgets; accessors, dumper, reference encoder; 4 shared test vectors | 4 Rust tests; 59 protocol tests including 47 single-defect rejections and 5,000 random corruptions |
| 2D sprites, retro 3D, hybrid, backends | Unchanged since Phase 1: atlas sprites on a 320×224 virtual canvas; low-resolution 3D with vertex snapping, affine textures, Gouraud lighting, fog, quantisation and dither; WebGPU first with WebGL2 fallback | 14 Phase 1 golden images (0.0000% difference), 10 style checks, 5 fallback and 2 resource checks |
| Engine core | `core/crates/engine` (`no_std` + `alloc`): entities with stable IDs, never reused within a session; sorted component stores; parent hierarchy; 2D and 3D world transforms. Added in Phase 3: `Script` components, prefabs, game variables, caps (20,000 live entities, 1,000 spawns a step), and the script call interface (`script.rs`, `vars.rs`): a JSON request dispatcher over a property table, run in a two-part step | 37 unit tests, 16 world tests, 5 scripting tests |
| Project loading | Strict JSON parser and loader in the core, with JSON-pointer paths in errors and limits (4 MiB, 10,000 entities a scene, nesting depth 64). Phase 3 adds the asset kind `script`, the `Script` component with checked `props`, and `prefabs` (all optional, so schema version 1 files stay valid) | 5 hostile-input tests; parity test: the Rust loader and the TypeScript validator accept the same 5 examples and reject the same 36 invalid fixtures, each for its own reason |
| Simulation | Fixed step at the project rate, documented step order (`architecture.md`), own deterministic math, PCG32 random numbers, FNV-1a state hash | 8 replays: 4 with the Phase 2 Rust rules and 4 with the scripts; hashes identical in the native build, in WebAssembly in Node and in WebAssembly in Chrome on both backends. The scripts and the Rust rules also give the same world hash at each of 2,026 steps |
| Input actions | Buttons (down, pressed, released; presses latched until the next step) and two axes (`move`, `look`); keyboard (`KeyboardEvent.code`), standard gamepads and an on-screen touch stick and buttons | Runtime input tests; 7 interactive checks in Chrome (the loop runs, move, jump, pause, resume, touch stick, clean console) |
| Collision | 2D rectangles and circles, 3D boxes and spheres; solid and trigger colliders with enter/exit events; raycasts; kinematic character controllers | World tests |
| Animation clock | Sprite frame clips and keyframe tracks (position, 2D rotation, 3D yaw, uniform scale); authored clip events and clip-finished events | World tests |
| Resource handles and packets | Project assets become handles that `bindAssets` turns into renderer resources; packets built from world state with render-only interpolation | World tests; 12 game golden images |
| **Gameplay scripts** | TypeScript behaviors attached to entities (`onStart`, `onUpdate`, `onTriggerEnter`/`Exit`, animation callbacks, `onDestroy`), written against `protocol/scripting/retro32.d.ts` (contract version 1) with the modules `world`, `input`, `time`, `rng`, `math`, `physics`, `vars`, `log`. Compiled and type-checked by `tools/src/script-compiler.ts` (bans forbidden globals, imports other than `"retro32"`, `Promise` and async functions; diagnostics with file, line and column; source maps). Guide: [`scripting.md`](scripting.md) | 40 scripting tests, 47 tools tests; both sample games run on scripts; the scripts reproduce the Rust rules at every step of 4 replays |
| **Script Worker and lockdown** | The core and the scripts share one module Worker. Before any script loads, the Worker's global object is reduced to an allow-list and the language, the iterators and the host's classes are frozen; if that fails the Worker refuses to run scripts. Limits: 20,000 engine calls a step, 250 ms of callbacks, 1.5 s watchdog with `terminate()`, 64 game variables, log, message and size limits. Source-mapped errors and logs | Unit tests; the adversarial suite below |
| **Isolated runtime origin** | The shell page (`127.0.0.1:8032`) frames the runtime page (`localhost:8033`) in `sandbox="allow-scripts allow-same-origin"`. Content Security Policies on the runtime page, on the Worker and its game files, and on the shell; Permissions-Policy; `nosniff`, `no-referrer`, `no-store`, CORP and COOP; a heartbeat that reports a silent frame. Four validated message boundaries (page to Worker, Worker to page, shell to runtime page, runtime page to shell; [`protocol/runtime-messages.md`](../protocol/runtime-messages.md)) | Adversarial suite; 12 header checks; the shell refuses a runtime on its own host |
| **Hot reload** | "Reload scripts" swaps compiled scripts at a step boundary in the same Worker, keeps entities and variables, marks the run as changed, and leaves the old scripts running if the new ones fail to load | 9 hot-reload rows in the adversarial suite. Not deterministic by design; replays and tests never use it |
| Games page | `demo/play.html` (the shell) with game, backend and speed selectors, Pause, Step, Restart, Reload scripts, Dump packet, a script log and error panel; keyboard, gamepad and touch controls | 13 interactive checks in Chrome that drive the shell and the framed game; [screenshot](reports/phase-3/games.png) |
| Sample games | Coin Run (2D platformer: 8 coins and a flag) and Gem Garden (3D: 6 gems, crates and platforms, 2D HUD); project files and TypeScript scripts in `examples/`. The Phase 2 Rust rules stay in `core/crates/samples` behind the `reference-rules` feature, in test builds only | Replays clear both games and test falling and respawning; golden frames at three steps of each game on both backends |
| Story authoring | Data model design only ([`design/story-data-model.md`](design/story-data-model.md)); nothing built | — |
| Tooling | `verify` (the local CI), `adversarial`, `build:scripts`, `size`, `bench`, `golden`, `replay:wasm`, `validate:projects`, `dump`, `serve` (two origins); `build:wasm` fails unless the core's memory cap is in place | This file and `reports/phase-3/` |

## Latest automated results

Run on 2026-12-20 in a Linux x64 container (Ubuntu 24.04.5, 4 cores, no GPU)
with rustc 1.97.0, Node 22.23.5, pnpm 10.28.0 and Chrome for Testing
158.0.8127.88. Full log: [`reports/phase-3/verify-output.txt`](reports/phase-3/verify-output.txt).

| Check | Command | Result |
|---|---|---|
| Rust format, Clippy (`-D warnings`), tests | `pnpm rust:check` | pass; 88 tests (engine: 37 unit, 16 world, 5 hostile, 5 scripting, 3 parity; ffi 14; frame-packet 4; samples: 4 replay tests) |
| Lint and format | `pnpm lint` | pass (Biome, 143 files) |
| Type check | `pnpm typecheck` | pass (`tsc`, strict) |
| Unit tests | `pnpm test` | 204 of 204 pass (protocol 59, renderer 16, runtime 42, scripting 40, tools 47) |
| Project validation | `pnpm validate:projects` | 5 examples valid; 36 invalid fixtures rejected, each for its expected reason |
| Build | `pnpm build` | pass; core WASM 302,246 B with 32 exports, 0 imports and a 2,048-page memory maximum |
| WASM replays in Node | `pnpm replay:wasm` | 12 of 12 pass (4 Rust-rule replays, 4 script replays, 4 script-against-Rust world-hash comparisons over 2,026 steps) |
| Size report | `pnpm size` | see below |
| Golden images and browser checks | `pnpm golden` | 86 of 86 pass ([report](reports/phase-3/golden-report.md)) |
| Adversarial tests | `pnpm adversarial` | 81 of 81 pass ([report](reports/phase-3/adversarial-report.md)) |
| CI | `pnpm verify` | local only by decision (ADR 0004); passes in about 2.5 minutes (2 min 30 s in the working tree, 2 min 40 s in a fresh clone after `pnpm install --frozen-lockfile`, which rebuilt a byte-identical core WASM file) |

## Measurements

Everything below is automated, on the machine above. There are no
real-device results yet.

### Sizes (`pnpm size`)

| Artefact | Raw | gzip -9 | Brotli -11 |
|---|---:|---:|---:|
| Core WASM (`retro32_ffi.wasm`) | 302,246 B | 109.4 KiB | 92.0 KiB |
| Runtime page bundle (`run.js`: renderer + runtime + Worker port) | 93,564 B | 31.0 KiB | 27.7 KiB |
| Script Worker bundle (`worker.js`: core wrapper + script host + lockdown) | 47,901 B | 16.4 KiB | 14.6 KiB |
| Shell page bundle (`play.js`: checked messages + page) | 10,723 B | 4.4 KiB | 3.9 KiB |
| Renderer demo bundle (`main.js`) | 67,733 B | 22.3 KiB | 19.8 KiB |
| Coin Run project and its two scripts | 44,817 B + 2,042 B | 2.9 + 1.0 KiB | 2.2 + 0.8 KiB |
| Gem Garden project and its script | 19,419 B + 2,196 B | 2.0 + 1.0 KiB | 1.7 + 0.9 KiB |
| **Games page total** (shell, runtime page, Worker, core, Coin Run) | 493.2 KiB | 166.6 KiB | 142.4 KiB |
| **Renderer demo page total** | 364.3 KiB | 132.8 KiB | 112.8 KiB |

Targets from the master prompt: core WASM ≤ 500 KB Brotli, runtime and
renderer JavaScript ≤ 180 KB Brotli. Both are met (the three games-page
bundles add up to 46.2 KiB Brotli). The core grew by 35,693 B in Phase 3
(266,553 B at the end of Phase 2); [`backlog.md`](backlog.md) lists where the
bytes went. The games page grew from 110.8 to 142.4 KiB Brotli because the
script host, the lockdown, the message validators and the second page were
added. Phase 3 added no third-party dependency.

### CPU time per frame (`pnpm bench`)

Headless Chrome 158 with SwiftShader (software). Times are CPU milliseconds;
GPU execution time is not included, so these are not frame rates. Chrome
rounds `performance.now()` to 0.1 ms here, so the means are the meaningful
figures. Report: [`reports/phase-3/bench.md`](reports/phase-3/bench.md).

Sample games, scripts running in the Worker: one fixed step, one packet and one
rendered frame per replay step. Message passing between page and Worker is not
included.

| Backend | Replay | Steps | Step mean | Packet mean | Render mean | Render p95 |
|---|---|---:|---:|---:|---:|---:|
| WebGL2 | coin-run-clear | 772 | 0.085 | 0.023 | 0.057 | 0.100 |
| WebGL2 | gem-garden-clear | 734 | 0.126 | 0.020 | 0.840 | 0.200 |
| WebGPU | coin-run-clear | 772 | 0.186 | 0.045 | 0.348 | 1.000 |
| WebGPU | gem-garden-clear | 734 | 0.212 | 0.031 | 0.383 | 0.900 |

The step now includes the scripts and the calls between them and the core, and
is not directly comparable with Phase 2 (Rust rules on the main thread: 0.020,
0.014, 0.056 and 0.055 ms); at 60 steps a second it is still about 1% of a
frame or less on this machine. A second run
([`bench-second-run.md`](reports/phase-3/bench-second-run.md)) gave means up to
about twice as high (step means 0.163, 0.164, 0.284 and 0.357 ms), so on this
shared container read these as orders of magnitude, not as exact figures. The
WebGL2 Gem Garden render mean in the table (0.840 ms) is far above its p95
(0.2 ms), so a few frames were very slow in that run; the same row was 0.106 ms
in the second run, and the cause was not investigated.

Renderer demo scenes: 600 frames after a 60-frame warm-up.

| Backend | Mode | Core mean | Render mean | Render p95 |
|---|---|---:|---:|---:|
| WebGL2 | 2D | 0.031 | 0.057 | 0.200 |
| WebGL2 | 3D | 0.008 | 0.026 | 0.100 |
| WebGL2 | hybrid | 0.005 | 0.023 | 0.100 |
| WebGPU | 2D | 0.032 | 0.189 | 0.400 |
| WebGPU | 3D | 0.023 | 0.195 | 0.500 |
| WebGPU | hybrid | 0.023 | 0.254 | 0.700 |

### Device results

None yet. The plan, procedures and confirmed reference devices are in
[`../tests/devices.md`](../tests/devices.md).

| Date | Tester | Device | OS / browser | Method | Outcome |
|---|---|---|---|---|---|
| — | — | — | — | — | not measured |

## Not implemented

These are outside Phase 3 or deliberately deferred; see
[`backlog.md`](backlog.md) and [`roadmap.md`](roadmap.md).

- Command API, headless testing, MCP relay (Phase 4); editor (Phase 5);
  character and animation tools (Phase 6); export and templates (Phase 7);
  beta hardening (Phase 8). The script runner used by `pnpm replay:wasm` and the
  tests runs scripts in the Node process **without** the lockdown; a sandboxed
  headless runner is a Phase 4 requirement.
- Scripts importing each other (a script may import only `"retro32"`).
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
- A script runtime with an exact heap and instruction budget, one runtime origin
  per game, a hot reload that keeps behavior fields, a file watcher for scripts.
- Story authoring tools (approved for the roadmap; data model designed only).

## Not verified

- Any real GPU: all rendering tests use SwiftShader.
- Browsers other than Chrome 158 (Firefox, Safari, Edge, mobile browsers).
  This includes the isolation itself: how other engines apply a Worker's
  Content Security Policy, how quickly `terminate()` works and how they
  isolate sites. Replays are expected to give the same hashes there because
  WebAssembly specifies `f32` arithmetic exactly, but that has not been run.
- A hard memory limit for a script. A Worker's JavaScript heap cannot be capped
  from the page. The memory-bomb test runs only in a Chrome whose JavaScript heap
  is capped at 48 MB (WebGL2); what an uncapped bomb does on a small device is
  not verified.
- A physical gamepad: gamepad mapping is tested with synthetic gamepad
  objects. Touch is tested with pointer events in headless Chrome, not on a
  touch screen.
- Frame rate, first playable frame, memory and thermal behaviour on any device.
- Camera, microphone and geolocation refusals: the Permissions-Policy values
  are checked header by header, but headless Chrome has no such devices, so a
  refused `getUserMedia` call proves little by itself.
- The tooling on Windows or macOS (`tools/src/chrome.ts` looks for Chrome
  there, but it has only run on Linux).
- A human security audit or a professional penetration test. The one review
  of the boundary was by a separate Claude agent ([`reports/phase-3/review.md`](reports/phase-3/review.md)).

## Risks

- The isolation depends on the runtime origin being a different site from the
  shell. The development origins differ by host (`127.0.0.1` and `localhost`);
  a deployment must use a different registrable domain and a server that
  refuses encoded slashes below `/game/` ([`security-model.md`](security-model.md)).
- A script cannot be interrupted inside one callback. A 1.5 s watchdog
  ends the whole Worker, and Chrome took about 2 s to remove a stuck one.
- The adversarial suite is evidence about one browser and one run of each
  attack; it does not show that no bypass exists.
- Golden images are SwiftShader output from one Chrome version. A different
  Chrome can change pixels and need a deliberate `pnpm golden:update`.
- The loader rules exist twice (Rust and TypeScript), kept in step by the
  parity test and 36 fixtures; a rule added to one side only is caught only
  if a fixture covers it.
- The test hooks `?hooks=1` and `?test=1` ship in the runtime page; they come
  out of release builds in Phase 8.
- Hot reload breaks determinism for that run (it is marked as changed).
- `pnpm size` has no failing budget yet.
- WebGPU submits once per pass; hybrid passes of different aspect ratios
  share one presentation rectangle; budgets (`DEFAULT_LIMITS`) are chosen,
  not measured on devices.

## Decisions

Made by the person on 2026-12-19 and 2026-12-20:

1. Phases 1 and 2 accepted; the next phases approved (2026-12-20).
2. Reference devices R1–R5 in `tests/devices.md` confirmed as listed.
3. `tslib` (0BSD, development-only) accepted.
4. Nothing is pushed and there is no hosted git; git is kept as a local
   history only, and `pnpm verify` is the CI (ADR 0004).
5. Story authoring tools added to the roadmap; Phase 2 designed only their
   data model.

Made within the approved Phase 3 plan, open to revision at review: scripts in
a Worker on an isolated origin (ADR 0008), with the core and the scripts
sharing the Worker so script calls are synchronous.
