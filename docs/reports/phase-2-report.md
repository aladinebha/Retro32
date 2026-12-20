# retro32: Phase 2 report (shared engine core)

- **Date:** 2026-12-20 (work and measurements on 2026-12-19)
- **Scope authorised:** Phase 2 (Shared engine core), master prompt section
  29, approved by you on 2026-12-19 together with the plan in
  [`docs/plans/phase-2-plan.md`](../plans/phase-2-plan.md). Phase 3 has not
  been started.
- **Repository:** local git repository `retro32`, branch `main`, 23 Phase 2
  commits on top of the 19 from Phases 0 and 1. As you decided, there is no
  remote and nothing was pushed.
- **Evidence folder:** [`phase-2/`](phase-2/) holds the log of the final
  `pnpm verify` run, the golden-image, size and benchmark reports and a
  picture of the two games. File paths in the text are relative to the
  repository root.

## Outcome

The exit criterion is met. Two small games, **Coin Run** (2D) and **Gem
Garden** (3D with a 2D HUD), run end to end: the project file is loaded and
checked by the Rust core compiled to WebAssembly, the core simulates it at a
fixed step from input actions and builds frame packets from its own state,
and the Phase 1 renderer draws them on WebGPU and on WebGL2.

Every automated check passes: 73 Rust tests, 123 TypeScript unit tests,
33 project-file checks, 4 WebAssembly replays in Node, and 80 golden-image,
replay, interaction, fallback and cross-backend checks in Chrome. Recorded
replays give bit-identical state hashes in the native build, in WebAssembly
in Node and in WebAssembly in Chrome on both backends.

What is **not** verified: nothing has run on a real GPU, another browser, a
phone, a physical gamepad or a touch screen. All browser evidence comes
from headless Chrome 158 with software rendering (SwiftShader), and all
timings are CPU times on a 4-core Linux container.

![Coin Run and Gem Garden golden frames](phase-2/games.png)

The frames above are the WebGPU golden images at three replay steps of each
game; the WebGL2 frames match them (Coin Run identical, Gem Garden at most
0.0182% of pixels different).

## How to try it

With Rust, Node.js 22.18+ and pnpm 10 installed (details in
[`README.md`](../../README.md)):

```sh
pnpm install
pnpm build
pnpm serve      # then open http://127.0.0.1:8032/play.html
pnpm verify     # every check in this report
```

The copy on your PC also contains the built pages in `demo/dist`, so
`node tools/src/serve.ts` serves them with only Node.js installed.

- `play.html?game=coin-run` or `?game=gem-garden`; `&backend=webgpu` or
  `&backend=webgl2` to force a backend; `&touch=1` to show the on-screen
  controls on a desktop.
- Controls: arrow keys or WASD to move, Space or Z to jump, P or Escape to
  pause, Enter to play again after a clear. A standard gamepad works too
  (left stick or d-pad, A to jump, Select to pause, Start to play again).
- The Phase 1 renderer demo is still at `http://127.0.0.1:8032/`.

---

## 1. Summary of changes

**Engine core** (`core/crates/engine`, new; `no_std` + `alloc`, no
dependencies besides the Phase 1 packet writer)

- ECS: entities with stable IDs, spawned IDs never reused within a session,
  one sorted store per component type (ADR 0005).
- Scene and entity model: scenes of entities with components, parent
  hierarchy, tags, names; scene switching and reloading requested by rules.
- Project loading in the core: a strict JSON parser and a loader that
  rejects anything the engine cannot run with a JSON-pointer path and a
  reason, with limits on size and counts (ADR 0007).
- Fixed-step simulation with a documented step order, deterministic math of
  its own (no platform `sin`/`cos`, no fused multiply-add), PCG32 random
  numbers and an FNV-1a state hash over a canonical encoding (ADR 0006).
- Transforms: 2D (pixels, y down) and 3D (metres, y up, quaternions), world
  transforms through parents.
- Collision: 2D rectangles and circles, 3D boxes and spheres, solid and
  trigger colliders, trigger enter/exit events with a sweep-and-prune broad
  phase, raycasts, and kinematic character controllers (2D platformer with
  coyote time; 3D walking, turning, jumping, short hop).
- Input actions: buttons with down/pressed/released and two axes.
- Animation clock: sprite frame clips and keyframe tracks, with authored
  clip events and clip-finished events delivered in a documented order.
- Resource handles for project assets, and frame packets built from engine
  state: a 2D world pass, a 3D scene pass and a 2D HUD pass, with
  interpolation between steps that affects only rendering.

**Games** (`core/crates/samples`, `examples/coin-run`, `examples/gem-garden`)

- Two original games as project data plus small Rust rule modules (score,
  win, respawn). Scripting is Phase 3; the rules are kept outside the
  engine crate so the engine stays generic.
- Four replays (`tests/replays/`): each game cleared, and each game with a
  fall and respawn. They record the simulation settings, per-step input,
  expected status values and the state hash every 60 steps.

**WebAssembly interface** (`core/crates/ffi`, ABI version 2): load a
project from JSON bytes, step with one input frame, build a packet with an
interpolation factor, read the state hash, the status values and error
messages. 21 exports, 0 imports. The Phase 1 demo exports remain.

**Browser runtime** (`runtime/`, new package): fixed-step clock (pause,
single step, time scale, overload cap), keyboard, gamepad and touch mapping
to actions, a WASM wrapper, built-in procedural art and meshes for both
games, `bindAssets`, the game loop (`GameHost`), the touch overlay and a
replay runner.

**Games page** (`demo/play.html`): game and backend selectors, keyboard,
gamepad and touch controls.

**Project format** (`protocol/project-schema/project.schema.json`): an
`assets` list, scene `environment`, eleven new components (`SpriteRenderer`,
`SpriteAnimator`, `Camera2D`, `Collider2D`, `CharacterController2D`,
`MeshRenderer`, `Camera3D`, `Light`, `Collider3D`, `CharacterController3D`,
`AnimationPlayer`), clip events, axis input actions. All additions are
optional, so schema version 1 files stay valid. The TypeScript validator
gained the matching semantic checks and a duplicate-key check; 18 new
invalid fixtures (28 in total).

**Tooling**: `pnpm replay:wasm` (replays in WebAssembly in Node, now part
of `pnpm verify`); `pnpm golden` also plays the replays in Chrome, records
game frames and drives the games page with the keyboard and the touch
stick; `pnpm bench` also times the games.

**Documentation**: `docs/architecture.md` (conventions, step order, events,
determinism, failure handling), ADRs 0005 to 0007, the story data-model
design (`docs/design/story-data-model.md`), this report, `docs/STATUS.md`,
`docs/backlog.md`, `README.md`.

## 2. Why

The master prompt's Phase 2 asks for an ECS, the scene/entity model,
fixed-step simulation, a deterministic PRNG and state hash, transforms,
basic 2D and 3D collision, input actions, an animation clock, resource
handles and frame packets from engine state, and requires one simple 2D
game and one simple 3D game running end to end. Each part of section 1
answers one of those items; the exit-criteria table below maps them.

Some choices go further than the minimum because later phases depend on
them:

- Determinism is tested across builds now (native, Node, Chrome), because
  headless testing and replays (sections 16 and 21) and the command API
  (Phase 4) rely on it, and it is much harder to add later.
- The core validates project files itself, because from Phase 3 the editor
  and external agents can send it any bytes (section 27).
- The games are data plus small rule modules, so Phase 3 can replace the
  rules with scripts without changing the engine.

## 3. Files and modules

| Path | What it is |
|---|---|
| `core/crates/engine/src/` | `ecs.rs` (entities, sorted stores), `components.rs`, `json.rs` (strict parser), `project.rs` (loader and checks), `world.rs` (scenes, hierarchy, tags, spawn/despawn), `engine.rs` (step order), `input.rs`, `physics.rs` (collision, triggers, raycasts, controllers), `anim.rs` (animation clock and events), `camera.rs`, `packet.rs` (frame packets from state), `math.rs`, `rng.rs`, `hash.rs`, `state.rs` (state hash), `sort.rs` (small heapsort) |
| `core/crates/engine/tests/` | `world.rs` (16 behaviour tests), `hostile.rs` (5 hostile-input tests), `parity.rs` (loader against the fixtures and examples) |
| `core/crates/samples/` | `coin_run.rs`, `gem_garden.rs` (game rules); `tests/replays.rs` |
| `core/crates/ffi/src/` | `lib.rs` (ABI 2 game exports), `demo.rs` (Phase 1 demo scenes, moved unchanged) |
| `runtime/src/` | `clock.ts`, `input.ts`, `touch.ts`, `engine.ts` (WASM wrapper), `assets.ts`, `art.ts`, `meshes.ts`, `game-host.ts`, `replay.ts`, `project.ts`, with tests |
| `demo/` | `play.html`, `src/play.ts` (games page); `src/core.ts`, `src/main.ts` (renderer demo, now on ABI 2) |
| `tools/src/` | `replay-wasm.ts` (new); `golden.ts`, `bench.ts`, `build-demo.ts`, `project-validate.ts`, `validate-projects.ts`, `fixtures.ts`, `size-report.ts` (extended) |
| `protocol/project-schema/project.schema.json` | Schema additions |
| `examples/coin-run/`, `examples/gem-garden/` | The two game projects |
| `tests/replays/`, `tests/fixtures/invalid-projects/`, `tests/golden/` | 4 replays, 28 invalid fixtures, 12 new golden images (6 frames × 2 backends) |
| `docs/` | `architecture.md`, `adr/0005-in-house-ecs.md`, `adr/0006-deterministic-simulation.md`, `adr/0007-project-loading-in-the-core.md`, `design/story-data-model.md`, `plans/phase-2-plan.md`, `STATUS.md`, `backlog.md`, `roadmap.md`, `dependencies.md`, `credits.md` |

In total, Phase 2 changed 124 files (about 17,000 lines added) before this
report. The renderer (`renderer/`) is unchanged apart from subpath exports
for its pure modules, and the Phase 1 golden images are unchanged.

## 4. Commands executed

Toolchain: rustc and cargo 1.97.0, Node 22.23.5, pnpm 10.28.0, TypeScript
5.9.3, Biome 2.3.15, esbuild 0.27.7, Chrome for Testing 158.0.8127.88, on
Ubuntu 24.04.5 x64 (4 cores, no GPU).

| Command | Purpose |
|---|---|
| `pnpm verify` | The local CI: `pnpm rust:check` (`cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`), `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm validate:projects`, `pnpm build`, `pnpm replay:wasm`, `pnpm size`, `pnpm golden` |
| `git clone` of the local repository into a new folder, `pnpm install --frozen-lockfile`, `pnpm verify` | Fresh-clone check |
| `R32_BLESS=1 cargo test -p retro32-samples --test replays` | Record replay hashes; re-run twice after deliberate behaviour changes (see the review section) |
| `pnpm golden:update` | Record the 12 new game golden images (once, when the games were added); the Phase 1 goldens were not re-blessed |
| `pnpm bench`, `pnpm size` | Timings and sizes |
| `cargo tree`, `git diff` of `pnpm-lock.yaml` | Dependency check: no new third-party packages or crates |
| Unstripped release builds (`CARGO_PROFILE_RELEASE_STRIP=false`) compared with a per-function size script, and `twiggy` | WebAssembly size analysis |
| The new tests run against the code from before each fix, in a scratch copy | Proof that the regression tests fail on the old code |
| A scratch Rust program outside the repository that loads hostile projects in a native release build | Load and step timings for hostile inputs |

## 5. Build and test results

Final run on commit `d62cc03`, 2026-12-19: `pnpm verify` exit code 0 in
26.8 s ([`phase-2/verify-output.txt`](phase-2/verify-output.txt)). This
report was committed afterwards and changes no code. The same checks also
passed from a fresh clone (commit `57aa2ad`, which has the same code), and
the WebAssembly file built there was byte-identical (SHA-256
`494aa1af…b1e3b8`).

| Check | Result | Evidence |
|---|---|---|
| `cargo fmt --check`, Clippy `-D warnings` | clean | verify-output.txt |
| Rust tests | 73 of 73 pass. Engine: 29 unit (math, JSON, ECS, random numbers, hash, input latch, animation clock, sweep-and-prune against brute force, sort), 16 world (hierarchy, spawn and despawn, triggers, raycasts, 2D and 3D controllers, coyote time, animation timing and event order, cameras, interpolation, half-turn rotations, scene switching and reload, teleports), 5 hostile-input, 3 parity. FFI 12 (game exports match the engine, load errors, Phase 1 demo). Frame packet 4. Samples 4 (outcomes and hashes, determinism and sensitivity, seed changes the hash, replays with other settings are refused) | verify-output.txt |
| Biome lint and format | clean, 99 files | verify-output.txt |
| `tsc` strict | clean | verify-output.txt |
| Unit tests | 123 of 123 pass: protocol 59, renderer 16, runtime 42 (clock, input mapping and dead zones, prototype-named keys, presses around a pause, game loop restart and errors, assets, replays), tools 6 | verify-output.txt |
| Project validation | 5 examples valid; each of 28 invalid fixtures rejected for its expected reason | verify-output.txt |
| Build | WASM 266,553 B with 21 exports and 0 imports; `main.js` 67,733 B; `play.js` 82,192 B | verify-output.txt |
| WASM replays in Node | 4 of 4: 35 hashes and the status checks match the native run | verify-output.txt |
| Golden images and browser checks | 80 of 80 pass | [`phase-2/golden-report.md`](phase-2/golden-report.md) |

The 80 browser checks:

| Group | Checks | Result |
|---|---:|---|
| Console clean on the renderer demo and on the games page | 4 | pass on both backends |
| Phase 1 images (7 cases × 2 backends) | 14 | all 0.0000% of pixels differ |
| Replays in WebAssembly in Chrome (4 × 2 backends) | 8 | every state hash and status value matches the native run |
| Game frames (3 steps of each game × 2 backends) | 12 | all 0.0000% of pixels differ from their goldens |
| 3D style controls switched off one at a time (5 × 2) | 10 | same changes as in Phase 1 (3.13% to 59.30% of pixels) |
| Interactive play on the games page | 7 | the loop runs; holding ArrowRight moves the player (x 48.0 to 108.2); Space jumps; P pauses (tick stays at 153) and resumes; dragging the touch stick moves the player; console clean |
| Fallback | 5 | as in Phase 1 |
| Pass-target cache | 2 | 4 cached targets on each backend |
| WebGL2 against WebGPU (13 cases + 5 style variants) | 18 | 14 identical; `3d-authentic-f0` 0.0117%, Gem Garden frames 0.0026%, 0.0065% and 0.0182% (limit 0.05%) |

## 6. Measured sizes and performance

All measurements are automated, on the machine described in section 4.
There are no real-device measurements.

**Sizes** ([`phase-2/size-report.md`](phase-2/size-report.md))

| Artefact | Raw | gzip -9 | Brotli -11 | Target (section 26) |
|---|---:|---:|---:|---:|
| Core WASM | 266,553 B | 99.0 KiB | 83.4 KiB | ≤ 500 KB Brotli |
| Games bundle `play.js` (renderer + protocol + runtime + page) | 82,192 B | 27.5 KiB | 24.5 KiB | ≤ 180 KB Brotli for runtime + renderer |
| Renderer demo bundle `main.js` | 67,733 B | 22.3 KiB | 19.8 KiB | |
| Coin Run / Gem Garden project files | 43,761 B / 19,161 B | 2.7 / 2.0 KiB | 2.0 / 1.6 KiB | |
| **Games page total** (WASM, `play.js`, `play.html`, Coin Run) | 386.2 KiB | 130.4 KiB | 110.8 KiB | |

The core grew from 34,809 B (12.7 KiB Brotli) in Phase 1. Of its 232,329 B
of code, the project loader is about 76 KB and float formatting for
messages about 18 KB; read-only data, mostly error messages, is 30,539 B.
The review fixes first pushed the core to 325,586 B (94.1 KiB Brotli),
almost all of it standard-library sort code (46 KB) and B-tree code
(17 KB); an in-house heapsort and sorted vectors brought it back to
266,553 B. The shipped files contain no third-party code (`cargo tree`
lists only retro32 crates; the bundles take no input from `node_modules`).

**CPU time** ([`phase-2/bench.md`](phase-2/bench.md)). Headless Chrome 158
with SwiftShader; CPU milliseconds; GPU execution not included, so these
are not frame rates. For the games, each replay step runs one fixed step,
builds one packet and renders one frame.

| Backend | Replay | Steps | Step mean | Packet mean | Render mean | Render p95 |
|---|---|---:|---:|---:|---:|---:|
| WebGL2 | coin-run-clear | 772 | 0.020 ms | 0.016 ms | 0.037 ms | 0.1 ms |
| WebGL2 | gem-garden-clear | 734 | 0.014 ms | 0.007 ms | 0.027 ms | 0.1 ms |
| WebGPU | coin-run-clear | 772 | 0.056 ms | 0.034 ms | 0.316 ms | 0.8 ms |
| WebGPU | gem-garden-clear | 734 | 0.055 ms | 0.022 ms | 0.378 ms | 0.9 ms |

At 60 steps a second, the simulation step costs well under 1% of a frame
on this machine. The renderer demo timings are in `docs/STATUS.md` and are
close to Phase 1. Chrome rounds `performance.now()` to 0.1 ms here, so
percentiles are coarse; this was one run.

**Hostile inputs.** `core/crates/engine/tests/hostile.rs` builds project
files designed to be slow: an object with 60,000 keys, 60,000 tags or input
key names, a 5,000-deep parent chain with and without a cycle, an
8,000-entity hierarchy removed and teleported, and 400 coincident triggers.
All five tests run in 0.42 s in a debug build; before the fixes, three of
them took 13.8 s, 12.4 s and 112 s, and the trigger test failed. In a
scratch native release build (not part of the repository), parsing and
rejecting a 3.9 MB object with 300,000 keys took 102 ms, and a scene with
10,000 trigger colliders took about 3 ms a step, both when they were spread
out and when all of them were stacked in one place (where the pair cap
applies). One run each.

**Not measured:** frame rate, first playable frame, memory and thermal
behaviour on any device; the procedures are in `tests/devices.md`.

## 7. Security implications

Project files are now untrusted input to the core:

- The JSON parser is strict: RFC 8259 syntax, valid UTF-8, finite numbers,
  nesting depth at most 64, duplicate keys rejected. The loader limits a
  project to 4 MiB, 256 scenes, 10,000 entities a scene, 1,024 assets, 32
  button actions and 64 events per clip, and checks every reference
  (parents, cycles, assets, clips, camera targets) before the engine starts.
- Costs are bounded on hostile files: checks sort or binary-search instead
  of comparing every pair, and trigger detection reports at most 16,384
  pairs a step (see section 6).
- `r32_alloc` refuses buffers larger than the 4 MiB limit, and
  `r32_game_load` checks the length against the buffer.
- The engine crates deny `unwrap`, `expect` and `panic!` by lint, and the
  release build aborts on panic, so a bug traps the WebAssembly instance
  instead of continuing in a bad state; the host stops its loop and reports
  the error.
- The WebAssembly module still imports nothing, so it cannot reach the page,
  the network or storage. The games page fetches only its own WASM file and
  the project files next to it.
- Input names from a project file can no longer resolve to JavaScript
  object prototype members (a key named `constructor` used to break input
  mapping).
- Replays are refused when the project's simulation settings differ from
  the ones they were recorded with.

Section 27 checklist, as it applies after Phase 2:

| Item | State |
|---|---|
| Editor and runtime on separate origins; strict runtime CSP; editor never runs project scripts | Not yet: there is no editor and no isolated runtime (Phases 3 and 5). The pages have no Content-Security-Policy. |
| Messages schema-validated, size-limited, rate-limited | Project files and frame packets: validated and size-limited. No message channel exists yet, so no rate limiting. |
| Runtime memory, entity count and message rate bounded | Scenes are limited to 10,000 entities at load, renderer work per packet is bounded, trigger pairs are capped. Entities spawned at run time are not capped yet; only the Rust sample rules spawn, and this must be bounded before scripts can spawn (backlog). |
| Worker watchdog; asset import hardening; ZIP protection | Not applicable yet (no workers, importers or archives). |
| No network access without a capability | The core has no imports; the runtime fetches only same-origin game files. |
| MCP pairing and permissions; audit of destructive operations | Not applicable yet (Phase 4). |
| Dependency versions and licences reviewed | No new dependencies in Phase 2 (`docs/dependencies.md`). |
| Secrets never in exports or project assets | No credentials in the repository; the project schema has no field meant for secrets. |

Other points: the games page exposes a test hook on `window`
(`retro32Play`), like the Phase 1 demo's hooks; harmless in a demo, but it
must not ship in exported games. Golden tests still launch Chrome with
`--no-sandbox` and `--enable-unsafe-webgpu` for headless software
rendering, on local test pages only.

## 8. Known limitations and unverified items

**Not implemented (outside Phase 2 or deferred):**

- Gameplay scripting, the isolated runtime and script Workers (Phase 3);
  the command API, MCP relay, editor, character tools and export (Phases 4
  to 7). The core and renderer run on the page's main thread.
- Audio.
- Capsule, polygon and triangle-mesh colliders, slopes, one-way and moving
  platforms, rigid bodies, continuous collision. Character controllers and
  raycasts test every solid collider, which is fine for hundreds of
  colliders, not thousands.
- Animation tracks cover position, 2D rotation, 3D yaw and uniform scale;
  no skeletal or vertex animation for meshes and no blending between clips.
- The Gem Garden camera has no collision and can pass into crates and
  pillars (visible in the step 450 frame above).
- Only built-in procedural assets; no PNG or glTF import yet.
- Entities spawned at run time are not capped (see section 7).
- Replays name their project file and settings, not a hash of the project's
  contents, so a changed project shows up as a hash mismatch rather than a
  clear refusal.
- When a project file has several errors, the core and the TypeScript
  validator can report different ones first.
- Story authoring: the data model is designed
  ([`docs/design/story-data-model.md`](../design/story-data-model.md));
  nothing is built.

**Not verified:**

- No real GPU, and no browser other than Chrome 158. Replay hashes are
  expected to match in other browsers because WebAssembly specifies `f32`
  arithmetic exactly, but that has not been run.
- No physical gamepad (gamepad mapping is tested with synthetic gamepad
  objects) and no touch screen (the touch stick is tested with pointer
  events in headless Chrome).
- No frame rate, first-frame, memory or thermal measurement on any device.
- The tooling has only run on Linux, not on Windows or macOS.

## 9. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Golden images depend on one Chrome and SwiftShader version | A Chrome update can fail `pnpm verify` without a real regression | Keep Chrome pinned for tests; re-bless deliberately and review the diff images |
| Loader rules exist in Rust and in TypeScript | A rule added to one side only may go unnoticed | Parity test with 28 fixtures; later, generate one from the other (backlog) |
| WebAssembly size grows with features | The budget is 500 KB Brotli; the core is at 83.4 KiB | `pnpm size` in every report; keep library sorts and B-trees out of the engine; size ideas in the backlog; a failing size budget is not set up yet |
| Collision cost grows with solid colliders | Large levels would slow the step | Broad phase for controllers and raycasts (backlog); triggers already have one |
| Trigger pairs above 16,384 a step are dropped | A very crowded scene would miss trigger events | Counted in `World::trigger_overflow_steps`; the limit is far above the sample games |
| Rules are Rust modules until Phase 3 | Game logic cannot be changed without rebuilding the core | Phase 3 scripting replaces them; the engine has no game-specific code |
| No device measurements | Budgets and timings are only known for this container | Device runs per `tests/devices.md` before performance work |

## 10. Recommended next step

1. Try the games on your PC (see "How to try it"), on both backends.
2. Review this report. If you are satisfied, approve Phase 3 (runtime and
   scripting: isolated runtime origin, sandboxed iframe, script Worker and
   `retro32.d.ts`). I would start it with a short plan, as for Phase 2,
   including how the two games' rules move from Rust into scripts.
3. Optional, at any time: running the games page on one of the reference
   devices (R1 to R5 in `tests/devices.md`) would give the first real-device
   data. It needs the pages on an HTTPS host, because WebGPU only runs in
   secure contexts.

---

## Exit criteria

### Phase 2: Shared engine core

| Deliverable or criterion | Result | Evidence |
|---|---|---|
| ECS | pass | `core/crates/engine/src/ecs.rs`, ADR 0005; unit tests `ecs::tests::*`; world test `spawned_ids_are_fresh_and_despawn_takes_children` |
| Scene/entity model | pass | `project.rs` (scene and entity definitions), `world.rs` (`load_scene`); world test `scenes_switch_and_reload_cleanly`; both games |
| Fixed-step simulation | pass | `engine.rs` (documented step order); runtime clock tests (60 Hz and 144 Hz displays, pause, single step, overload cap); interactive check "the fixed-step loop runs" |
| Deterministic PRNG and state hash | pass | `rng.rs` and `hash.rs` match published reference vectors; 4 replays give identical hashes in the native build, Node and Chrome on both backends; a different seed or one changed input changes the hash (`replays.rs`) |
| Transforms | pass | world test `children_follow_parent_rotation_and_scale`; interpolation tests `packets_interpolate_between_steps`, `rotations_interpolate_across_the_half_turn_seam`, `teleports_are_not_interpolated_for_children_or_the_camera` |
| Basic 2D and 3D collision | pass (boxes, rectangles, circles, spheres; see §8 for what is not built) | world tests `platformer_lands_stops_at_walls_and_jumps`, `coyote_time_allows_a_late_jump`, `controller_3d_lands_walks_turns_and_jumps`, `triggers_report_enter_and_exit_in_order`, `raycasts_find_the_nearest_solid`; unit test `sweep_finds_exactly_the_brute_force_pairs` |
| Input actions | pass | `input.rs` unit test; runtime input tests (keyboard, gamepad with dead zone, d-pad, touch); interactive checks for keyboard, pause and touch stick |
| Animation clock | pass | `anim.rs` unit tests; world tests `sprite_clips_and_keyframes_advance_with_the_clock`, `animation_events_arrive_in_the_documented_order` |
| Resource handles | pass | asset handles in `project.rs`; `bindAssets` in `runtime/src/assets.ts` with tests; renderer resources bound for both games in every golden run |
| Frame packet generation from engine state | pass | `packet.rs`; world test `example_packets_build_for_every_kind`; FFI test `game_exports_match_the_engine`; 12 game golden images |
| Plan: loader parity between Rust and the schema validator | pass | `parity.rs`: 5 examples accepted, 28 fixtures rejected by both, each for its own reason |
| Plan: TypeScript tests for the clock and input mapping | pass | `runtime/src/clock.test.ts`, `input.test.ts` (42 runtime tests in total) |
| Plan: Phase 1 goldens unchanged | pass | 14 Phase 1 checks at 0.0000% (golden-report.md) |
| Plan: `pnpm verify` from a fresh clone; sizes and step timings measured | pass | section 5; `phase-2/size-report.md`, `phase-2/bench.md` |
| Plan: story data model designed (document only) | pass | `docs/design/story-data-model.md` |
| **Exit: one simple 2D game runs end to end through the core and renderer** | **pass** | Coin Run: replays clear the level in WebAssembly in Chrome on both backends with hashes identical to the native run; golden frames at steps 0, 150 and 700; keyboard, pause and touch checks on the games page |
| **Exit: one simple 3D game runs end to end through the core and renderer** | **pass** | Gem Garden: replays collect all 6 gems in WebAssembly in Chrome on both backends with identical hashes; golden frames at steps 0, 450 and 690; 3D scene pass plus 2D HUD pass |
| Games played on a real device, GPU or other browser | not verified | Only headless Chrome 158 with SwiftShader (§8) |

---

## Review findings and fixes

A QA and architecture review of the finished Phase 2 build found no
memory-safety or determinism defects and reported 12 findings: 1 high, 4
medium and 7 low. All 12 are resolved. For the bugs, the new tests were run
against the old code where noted.

| # | Finding | Fix | Test or evidence |
|---|---|---|---|
| 1 (high) | Project files near the 4 MiB limit could take seconds to minutes to load or run (many object keys, long tag lists, deep parent chains, crowded triggers); fixing it turned up three more slow paths (long key lists, deep despawn, teleporting large hierarchies) | Sorting, binary search and memoising instead of pairwise checks; sweep-and-prune for triggers with a 16,384-pair cap that is counted | `hostile.rs` (5 tests, 0.42 s); the old code took 13.8 s, 12.4 s and 112 s and failed the trigger test; sweep-and-prune checked against brute force on about 50,000 random pairs |
| 2 | 2D rotations were blended between steps as plain numbers, so an angle wrapping past ±π was drawn half a turn off for a frame | Interpolate along the shorter way round (`math::lerp_angle`) | `rotations_interpolate_across_the_half_turn_seam` (the old code drew −0.04 rad instead of about 3.1) |
| 3 | `look_at` broke down for a camera looking straight down, or with eye and target in the same place | Fall back to a perpendicular up vector | `look_at_survives_looking_along_up` |
| 4 | Entities spawned after a scene reload could reuse IDs of entities spawned before it | The spawn counter only moves up within a session | `spawned_ids_are_fresh_and_despawn_takes_children` (spawning after a reload); only the final Coin Run hash (after its reload) changed and was re-blessed |
| 5 | Animation events promised by the plan and the master prompt (section 16.4) were missing | Authored clip events and clip-finished events, in a documented order; Coin Run now removes its sparkles on the clip-finished event | `animation_events_arrive_in_the_documented_order`, anim unit tests, 2 new fixtures; replay hashes re-blessed only because the new state is hashed (identical when it is left out) |
| 6 | The TypeScript validator accepted duplicate JSON keys, which the core rejects | Scan for duplicate keys before validating | New `duplicate-key.json` fixture in both parity lists |
| 7 | Replay files did not record the simulation settings they were made with (section 16.2) | Replays store `fixedStepHz` and `seed`; both runners refuse a mismatch | `replays_recorded_with_other_settings_are_refused`, replay runner tests |
| 8 | A key or gamepad name such as `constructor` resolved to a JavaScript prototype member and broke input mapping | Name tables read through own properties | Runtime input test |
| 9 | Presses made while paused (including the pause key) reached the game on resume | Pausing and resuming drop undelivered presses | Runtime tests; with test 10 below, the old code failed 5 of the new runtime tests |
| 10 | `stop()` then `start()` during a frame left two loops running | Generation counter; a new loop waits for the old loop's last frame | `game-host.test.ts` |
| 11 | No tests for scene switching and reload, teleports, or the 3D controller (landing, walls, facing, full jump and short hop) | Tests added | `scenes_switch_and_reload_cleanly`, `teleports_are_not_interpolated_for_children_or_the_camera`, `controller_3d_lands_walks_turns_and_jumps` |
| 12 | The state-hash documentation did not say exactly what is and is not hashed | Rewritten in `docs/architecture.md` and `state.rs` | Documentation |

Found while fixing, and fixed:

| Finding | Fix | Evidence |
|---|---|---|
| `GameHost` ran no frames at all when no `onFrame` callback was given: `onFrame?.(await this.frame(now))` skips evaluating its argument when `onFrame` is missing. The games page always passes one, so it never showed | Await the frame first, then call the callback | `game-host.test.ts` |
| The fixes made the core WASM 65 KB bigger, mostly standard-library sort and B-tree code | In-house heapsort (`sort.rs`) and sorted vectors | 266,553 B, 83.4 KiB Brotli; state hashes unchanged |
| An earlier progress note in this thread gave the review counts as "5 high, 9 medium, 6 low". That was my mistake; the review reported 1 high, 4 medium and 7 low | — | This table |

## Story authoring: data model

As agreed, Phase 2 only designs the data model
([`docs/design/story-data-model.md`](../design/story-data-model.md)):
chapters and a flow of scenes, dialogue in a small retro32 JSON format run
by the core (Ink and Yarn were considered and not adopted), cutscenes as
timeline tracks, and storyboards as panels of camera shots that can play as
a slideshow before final art exists. Everything is planned as versioned,
schema-validated project data that plays back deterministically and is
reachable through the command API. Nothing of it is built.

## Specialist review

As you suggested, a QA / Architecture review ran at the end of the phase;
its findings and the fixes are above. The same review is planned at the end
of every phase.

## Decisions needed from you

1. Approve Phase 3 (runtime and scripting), or ask for changes to Phase 2
   first.
