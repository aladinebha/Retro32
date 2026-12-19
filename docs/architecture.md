# Implemented architecture (Phase 2)

This describes what exists today. The target architecture is in
`docs/MASTER_PROMPT.md`; differences are listed at the end.

## Data flow

```
 project.json ──► GameCore.load (runtime/src/engine.ts) ──► r32_game_load
                                                              │
   Rust / WASM core (core/crates/ffi → engine, samples)       ▼
     project::load: JSON parser + loader with path-precise errors
     World::load_scene: entities and components into sorted stores
                                                              │
 every fixed step (1/fixedStepHz s):                          │
   InputMapper.sample() ─► r32_game_step(buttons, move, look) ▼
     Engine::step: input → controllers + collision → animation clock →
                   world transforms → triggers → game rules →
                   re-sample animation → world transforms → cameras →
                   tick + 1 → scene load if requested
                                                              │
 every displayed frame:                                       ▼
   r32_game_packet(alpha) ─► PacketBuilder (interpolated transforms/cameras)
                             └► PacketWriter (core/crates/frame-packet)
                                                              │ bytes in WASM memory
                                                              ▼
   GameCore.packet copies the packet out ───► Renderer.render(bytes)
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
          ▼                                 ▼
    Backend.spritePass                      Backend.scenePass
          └──────► low-res target ◄─────────┘
                          │ nearest upscale, premultiplied "over"
                          ▼
                    output canvas
```

Resources take a separate path. `bindAssets` (runtime) creates one renderer
resource per entry of the project's `assets` list with resource ID = asset
index + 1, which is the handle the core writes into packets. Sources are
built-in procedural images and meshes (`builtin:*`); file import belongs to
the asset pipeline phases. The renderer validates the data, registers the ID
(never reused within a session) and uploads through the backend.

The Phase 1 demo scenes (`r32_demo_frame`) remain in the same WASM module
for the renderer demo page and its golden images.

## Modules

| Module | Responsibility |
|---|---|
| `core/crates/frame-packet` | Packet constants and writer. No browser or GPU APIs. |
| `core/crates/engine` | The engine: JSON parser and project loader, entity/component storage, world and hierarchy, input actions, 2D/3D character controllers, collision, triggers, raycasts, animation clock, cameras, PCG32, state hash, packet builder. `no_std` + `alloc`; depends only on `frame-packet`. |
| `core/crates/samples` | Rules of the two sample games (score, win, respawn, HUD digits) behind the engine's `Rules` trait. Gameplay scripting (Phase 3) is planned to replace them; the engine has no game-specific code. |
| `core/crates/ffi` | C-ABI exports, ABI version 2: `r32_game_*` (engine) and `r32_demo_*` (Phase 1 scenes). Single-threaded state in `thread_local` `RefCell`s; every export returns an error code instead of panicking. |
| `protocol/` | Packet validation, accessors, dump and reference encoder; the project JSON Schema. |
| `renderer/` | Backend detection and fallback, resource API, pass dispatch, budgets, diagnostics. Unchanged in Phase 2 apart from subpath exports for its pure modules. |
| `runtime/` | Browser host: `FixedStepClock`, `InputMapper` (keyboard, gamepad, touch), `GameCore` (WASM wrapper), built-in asset sources and `bindAssets`, `GameHost` (rAF loop), touch overlay, replay runner. |
| `demo/` | `index.html`: Phase 1 renderer demo. `play.html`: the sample games, with test hooks. |
| `tools/` | Build, size report, benchmark, golden and interactive browser tests, WASM replay check, schema validation, packet dump. |

## Conventions

- **2D**: virtual pixels, +x right, +y down, rotations in radians clockwise
  on screen. Sprite pivots are in source pixels (project default:
  bottom-centre).
- **3D**: right-handed, +y up, -z forward, metres, rotations as unit
  quaternions `[x, y, z, w]`. WebGPU depth range [0, 1].
- **Hierarchy**: a child's world transform is its parent's world transform
  applied to its local transform (translation, rotation and scale applied
  separately, no shear). Parent and child use the same transform kind.
- **Entity IDs** are stable. Authored entities keep the ID from the project
  file, and get it again whenever their scene is loaded again. Spawned
  entities get IDs above every ID used so far in the session, across scene
  loads too, so a spawned ID never repeats.
- **Numbers** stored by the engine must fit a 32-bit float; the loader and
  the validator reject larger ones.

## Fixed step and input

- `FixedStepClock` runs whole steps of `1 / fixedStepHz` seconds and reports
  an interpolation `alpha` for rendering. At most `maxStepsPerFrame` steps
  run per frame; time beyond that is dropped (counted as `droppedMs`) so a
  slow device slows down instead of spiralling. Pause, single step and time
  scale are clock features; a hidden page forgets the gap.
- One input snapshot per step: a 32-bit button mask (bit *i* = *i*-th button
  action in declaration order, `move` and `look` excluded) and two axes in
  [-127, 127] (+x right, +y up). The core derives down / pressed / released
  per step. Hosts latch presses so a tap shorter than a step still reaches
  one step.
- Keyboard bindings are `KeyboardEvent.code` values (physical keys).
  Gamepads use the W3C standard mapping (names `A B X Y LB RB LT RT Select
  Start LS RS DPadUp DPadDown DPadLeft DPadRight Home`; axes `LeftStick`,
  `RightStick`, `DPad`) with a 0.2 radial dead zone. The touch overlay adds
  a virtual stick and up to three buttons. An action named `pause` toggles
  the host's pause.

## Step order

`Engine::step` (`core/crates/engine/src/engine.rs`) runs, in this order:

1. latch input; copy current transforms and views to "previous" (for
   interpolation);
2. character controllers with collision against solid colliders (2D: x then
   y; 3D: x, z, then y);
3. animation clock: sprite clips and keyframe tracks advance one step and are
   sampled; authored animation events and clip-finished events are emitted;
4. world transforms (parents first);
5. trigger detection: enter/exit events for overlapping pairs, sorted by
   entity IDs (sweep-and-prune broad phase, at most 16,384 pairs a step;
   steps that hit the cap are counted in `World::trigger_overflow_steps`);
6. game rules (`Rules::update`) with the step's events (see below);
7. animation re-sampled and world transforms recomputed (rules may have
   started clips, spawned or moved entities);
8. cameras;
9. tick + 1; then a scene load or reload requested by the rules.

## Events

Rules receive one list of events per step, in this order:

1. animation events, sorted by entity ID; for one entity, sprite-clip events
   come before keyframe-clip events, each in playhead order:
   - `Marker(entity, marker)`: an authored clip event (`events` in a
     `SpriteAnimator` or `AnimationPlayer` clip; `Project::marker_name`
     gives its name). A sprite event fires in the step in which the clip
     enters its frame; a keyframe event in the step in which the playhead
     passes its time (`previous < time <= new`). The first step after a clip
     starts (scene load, `play_sprite_clip`, `play_animation`) also counts
     its starting frame or time. A looping clip goes round at most once per
     step, so an event fires at most once per step;
   - `SpriteFinished(entity)` / `AnimationFinished(entity)`: a non-looping
     clip reached its end and stopped (after that clip's last events);
2. trigger events, `TriggerEnter(a, b)` and `TriggerExit(a, b)` with
   `a < b`, sorted by pair.

## Determinism

- The engine uses its own `sqrt`, `floor`, `sin`, `cos` and `atan2` built
  only from IEEE-754 add, subtract, multiply and divide, without fused
  multiply-add, so the native and WebAssembly builds are bit-identical.
- Randomness comes from PCG32 seeded from `simulation.seed`; scenes draw
  random animation start times in entity ID order.
- `Engine::state_hash` is FNV-1a 64 over a canonical encoding of the state
  that steps change: tick, scene, random generator, input latch, spawn
  counter, entities and their components in ID order (floats by their bits),
  world transforms, camera views, trigger pairs and the rules' state. Left
  out: definitions that steps do not change (animation clip lists, project
  settings, the asset table), values derived every step (animation offsets),
  diagnostics, and render-only data (scene environment, previous transforms,
  the interpolation skip list). A replay names its project file and records
  the simulation settings (`fixedStepHz`, `seed`) it was recorded with; a
  replay whose project no longer matches them is refused rather than
  reported as a hash mismatch.
- Replays (`tests/replays/*.json`) hold the simulation settings, per-step
  input, expected status values and the expected hash every 60 steps. The same files are checked by
  the native Rust test, by `pnpm replay:wasm` (WASM in Node) and by
  `pnpm golden` (WASM in Chrome on both backends).
- Phase 1 demo frames are still pure functions of the frame number.

## Failure handling

- The project loader rejects bad input with a JSON-pointer path and a
  reason; `r32_game_load` returns -1 and the message is read through
  `r32_error_ptr/len`. The TypeScript validator (`pnpm validate:projects`)
  applies the same rules; 28 invalid fixtures must be rejected by both for
  their own reason. A file with several errors reports one of them (the
  two validators may pick different ones).
- The core does not trust its input: project files are limited to 4 MiB,
  256 scenes, 10,000 entities per scene, 1,024 assets, 32 button actions,
  64 events per clip and JSON nesting depth 64. Checks that grow with the
  input sort or binary-search instead of comparing every pair.
  `core/crates/engine/tests/hostile.rs` loads and runs hostile files
  (60,000 object keys, tags or key names; 5,000-deep parent chains;
  removing and teleporting an 8,000-entity hierarchy; 400 coincident
  triggers) under a 10-second bound each; together they take under a
  second. Trigger detection reports at most 16,384 pairs a step and counts
  the steps that hit that cap (`World::trigger_overflow_steps`).
- `bindAssets` names the asset when a source is unknown, of the wrong type,
  or rejected by the renderer.
- Packets are rejected as a whole, before any GPU work, when they break the
  format or exceed the renderer budgets (`protocol/frame-packet.md`).
- WebGPU and WebGL2 failure handling is unchanged from Phase 1: pipeline
  failures fall back to WebGL2 under `auto`, validation errors fail the
  frame, device/context loss is reported and later frames fail.
- `GameHost` stops its loop on an error and reports it (`onError`).

## Differences from the target architecture

| Target (master prompt) | Today |
|---|---|
| ECS, scene model, fixed-step simulation, physics, input, audio in Rust | ECS, scenes, fixed step, input, kinematic controllers, AABB/circle/sphere collision, triggers (with a sweep-and-prune broad phase) and raycasts exist. Character controllers and raycasts still test every solid collider. Audio, capsules, polygons, triangle meshes and rigid bodies are not built. |
| Isolated runtime origin, sandboxed iframe, script Workers | Not started (Phase 3). Core and renderer run on the page's main thread. |
| Gameplay scripting | Not started (Phase 3). The two games' rules are Rust modules in `core/crates/samples`. |
| Resource-update channel/queue | In-process API with stable, non-reused IDs; no serialised message format yet. |
| Asset pipeline (PNG, glTF import) | Built-in procedural sources only. |
| `renderer/renderer-2d/{passes,sprites,tilemaps,effects}` folders | Flat modules; tilemaps and effects not implemented. |
| `editor/`, `relay/` | Not created; no placeholders (Phases 4–5). |
| Golden tests on real GPUs | SwiftShader only (ADR 0003). |
