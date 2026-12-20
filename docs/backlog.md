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
- Input: a rebinding UI; several gamepads and local multiplayer; showing key labels for the user's keyboard layout
  (`navigator.keyboard.getLayoutMap`) instead of `KeyboardEvent.code` names; gamepad vibration.
- A replay recorder on the games page, so replays can be captured from real play instead of written as input segments.
- `pnpm validate:projects` does not know the built-in asset source names; an unknown `builtin:*` source is only reported when
  the runtime binds assets.
- Atlas frame metadata (named frames, per-frame pivots and durations) beyond grid slicing.
- Resource reference counting if shared ownership is introduced.

## Core

- WASM size (302,246 B raw, 92.0 KiB Brotli at the end of Phase 3; 266,553 B and 83.4 KiB at the end of Phase 2;
  budget 500 KB Brotli). Where the 35.7 KB added in Phase 3 went (`twiggy diff` of unstripped builds of both phases, in bytes):
  the script request dispatcher `Engine::script_call` +8,785; the split step (`step_begin` +8,258, `step` -8,369); read-only
  data +5,376; the property table (`get_prop` +2,211, `set_prop` +1,987); scene and prefab checks and loading (`check_scene`
  +3,239, `load_components` +2,067, `load_value` +1,472); float formatting for JSON replies +1,913; JSON writing +754;
  request parsing (`Req::vector`) +747; game variables (`Vars::set`) +692; `raycast2d` +864; the Rust sample rules, no longer
  in the shipped build, -3,751. These add up to about 25 KB; the other 10 KB is spread over some 350 smaller functions.
  Ideas from Phase 2: a table-driven project loader
  instead of the two large hand-written functions (`load_components` 29.8 KB, `load_value` 29.4 KB); shorter error messages
  or message codes; integer-only number formatting for messages and status (float formatting is about 18 KB); move the
  Phase 1 demo scenes to the engine's math so `libm` `sinf`/`cosf` (about 7 KB) drop out; a non-generic `Store::retain`
  (one copy per component type costs about 6 KB). Keep standard-library sorts and B-tree collections out of the engine
  (they cost 63 KB before `sort.rs` replaced them).
- The engine's heapsort (`sort.rs`) is smaller but slower than the standard sort: in one native release run, a step with
  10,000 trigger colliders took about 3.0 ms instead of 2.2 ms. If large scenes need it, keep the sweep order between steps
  and re-sort it with an insertion pass, which is fast on nearly sorted data.
- `no_std` WASM build of the FFI crate to remove std formatting code from the binary.
- `wasm-opt` post-processing in the build once a licence-compatible way to fetch Binaryen is chosen.
- Broad phase for character controllers and raycasts: triggers use sweep-and-prune, but each controller and each raycast
  still tests every solid collider (O(controllers × solids) a step), which is fine for hundreds of colliders, not thousands.
- Capsule, polygon and triangle-mesh colliders and queries (master prompt section 15); slopes; one-way platforms; moving platforms
  that carry characters; continuous collision for fast movers (a controller moving more than its own size in one step can tunnel).
- Rigid bodies and joints (only kinematic character controllers exist).
- Animation: keyframe tracks drive position, 2D rotation, 3D yaw and uniform scale only. No skeletal or vertex animation
  for meshes, no per-axis scale, colour or visibility tracks, and no blending between clips.
- Third-person camera collision and smoothing: the Gem Garden camera can pass into crates and pillars (visible in the golden frame
  `game-gem-garden-s450`).
- Audio (master prompt section 16): not started.
- Done in Phase 3: the core caps live entities at 20,000 and spawns at 1,000 per step; `world.spawn` returns `undefined` beyond that.
- Entity storage beyond a few thousand entities (ADR 0005): sparse sets with dense arrays or archetypes behind the same API.
- Generate the TypeScript validator's semantic checks and the Rust loader's rules from one description, instead of keeping two
  implementations in parity by tests (ADR 0007).
- Replays name their project file and simulation settings but not the project's contents; recording a hash of the
  project would turn "the project changed" into a clear refusal instead of a state-hash mismatch.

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

## Scripting and isolation

- Shared script modules: scripts may import only `"retro32"`, so two scripts cannot share helper code. A project-local module
  system needs rules for ordering and for what a shared module may hold (module state would be shared between behaviors).
- A script runtime with an exact heap and instruction budget (for example an interpreter compiled to WebAssembly). The Worker's JavaScript heap
  cannot be capped from the page; an interpreter would bound it and make the 250 ms step budget exact, at roughly 0.3 to 1 MB of
  extra download and slower scripts (ADR 0008). Worth doing if a measured device shows a memory problem.
- Faster Worker termination: Chrome took about two seconds to remove a Worker whose thread was stuck in a loop. A cooperative
  budget check in generated code (the compiler could insert counters in loops) would end most loops sooner than the page's 1.5 s watchdog.
- Hot reload that keeps behavior fields (an optional `serialize` and `restore` pair), and a file watcher that rebuilds scripts and
  reloads the page by itself; today it is `pnpm build:scripts` and the Reload button.
- Hot reload is not recorded: a replay of a hot-reloaded session would need the reload events in the replay file.
- Test the isolation in Firefox and Safari: CSP for Workers, `terminate()` timing and site isolation differ.
- In the test browser only: after a second headless Chrome was started by the same test process, the software WebGPU path failed
  at its first frame (the GPU process could not create the swap-chain image) even for a harmless game. The memory-bomb test
  therefore runs on WebGL2. Not investigated.
- A schema file for the runtime messages (`protocol/runtime-messages.md` documents them and a test keeps it in step with the
  validators; a JSON Schema would let other languages check them).
- Per-game quotas for the runtime server (asset sizes, number of files) once users upload assets.
- A sandboxed headless runner for Phase 4: `pnpm replay:wasm`, the tests and the compiler load a project's compiled scripts into the Node
  process with no lockdown and no policy (security model, "What is not enforced", item 14). Before the command API or the MCP server
  runs projects that the person did not write, scripts must run in a `worker_threads` Worker with the same lockdown, or in a browser.
- One runtime origin per game or per project, so a script cannot import another game's compiled scripts and a no-lockdown Worker cannot
  reach another game's `BroadcastChannel` or caches (item 13). Not needed while the origin holds only public build output.
- Take `?hooks=1` and `?test=1` (the `window.retro32Play` test hooks) out of release builds (item 12), and drop `style-src 'unsafe-inline'`
  from the shell page by moving its inline styles to a file (item 15).
- A Permissions-Policy that denies by default (an allow-list) when browsers support naming "everything else"; today it is a deny-list.
- Measure what the call counter does not: the CPU cost of calls such as `teleport` and `destroy` (they re-sort descendants) so the 20,000-call
  cap can become a cost budget (item 11).
- Reject a file by its `Content-Length` before the runtime page buffers it, and stop reading a source map when it is larger than the
  limit, instead of after (item 16).
- Apply the page's own log limit to the lines that ride on a frame answer, so the limit does not depend on the host in the Worker alone.
