# Phase 2 plan: shared engine core

Approved by the person on 2026-12-19. Scope and exit criterion come from
`docs/MASTER_PROMPT.md` section 29: deliver an ECS, the scene/entity model,
fixed-step simulation, a deterministic PRNG and state hash, transforms,
basic 2D and 3D collision, input actions, an animation clock, resource
handles and frame packets built from engine state.

**Exit:** one simple 2D game and one simple 3D game run end-to-end through
the core and the renderer.

## Objective

Replace the Phase 1 demo scenes (pure functions of a frame number) with a
real engine core in Rust that loads a project file, simulates it at a fixed
step from input actions, and builds frame packets from its state. Prove it
with two small games:

- **Coin Run (2D):** a side-scrolling platformer. Run, jump, collect coins,
  reach the flag. Camera follows the hero; a HUD shows the coin count.
- **Gem Garden (3D):** a small arena with crates and platforms. Move and
  jump a low-poly character, collect spinning gems, with a third-person
  follow camera and a 2D HUD on top.

Gameplay scripting is Phase 3, so the two games' rules (score, win, respawn)
are small Rust modules outside the engine crate. Phase 3 replaces them with
scripts; the engine itself stays generic.

## Contracts first

1. **Project schema additions** (`protocol/project-schema/project.schema.json`),
   additive so schema version 1 stays valid: an `assets` list (atlas,
   texture, mesh; built-in procedural sources for now), scene `environment`
   (clear colour, fog), and components `SpriteRenderer`, `SpriteAnimator`,
   `Camera2D`, `Collider2D`, `CharacterController2D`, `MeshRenderer`,
   `Camera3D`, `Light`, `Collider3D`, `CharacterController3D`,
   `AnimationPlayer`. Input: `move` and `look` become 2D axis actions with
   explicit per-direction keys; other actions are buttons.
2. **Conventions** (written into the schema and `docs/architecture.md`):
   2D is pixels with y down and clockwise radians; 3D is right-handed, y up,
   metres, quaternion rotations; children inherit their parent's world
   transform; entity IDs are stable and never reused in a session.
3. **Step order** (documented, deterministic): input, controllers and
   collision, animation clock, transforms, triggers, game rules, cameras.
   Events within a step are delivered sorted by entity ID.
4. **FFI** (ABI version 2): load a project from JSON bytes, bind assets to
   renderer resources, step with one input frame, build a packet with an
   interpolation factor, read the state hash and error messages.
5. **Replay file** (`tests/replays/*.json`): seed, per-step inputs and the
   expected state hash, shared by the native Rust tests and the browser tests.

## Implementation order

1. New crate `core/crates/engine` (`no_std` + `alloc`, no dependencies):
   deterministic math (own `sqrt`, `floor`, `sin`, `cos`, `atan2`, so native
   and WASM builds compute bit-identical results), sorted sparse-set
   component stores, entities.
2. Small JSON parser and the project loader with path-precise errors.
3. Transforms and hierarchy; resource handles for assets.
4. Fixed-step world step: input actions (down, pressed, released, axes),
   2D rectangle/circle collision and a platformer controller, 3D box/sphere
   collision, raycasts and a box-based kinematic character controller,
   trigger events.
5. Animation clock: sprite frame animation and keyframe tracks
   (`AnimationPlayer`), with events in a documented order.
6. PCG32 PRNG and a state hash over a canonical encoding of the world.
7. Packet builder: 2D world pass, 3D scene pass, 2D HUD pass, render-only
   interpolation.
8. The two game rule modules and their project files in `examples/`.
9. TypeScript host in a new `runtime/` package: fixed-step clock (pause,
   time scale, overload cap), keyboard, gamepad and touch mapping to
   actions, WASM wrapper. A new page `demo/play.html` runs the games.
10. Tests, measurements, documentation, review and the Phase 2 report.

## Tests to run

- Rust unit tests for every module; scenario tests that replay scripted
  input and assert outcomes (coins collected, goal reached, respawn).
- Determinism: identical replays give identical hashes; a different seed or
  input gives a different hash; the WASM build in Chrome reproduces the hash
  computed by the native Rust test.
- Loader parity: the Rust loader and the JSON Schema accept and reject the
  same example and fixture files.
- TypeScript unit tests for the clock and input mapping.
- Browser tests on WebGPU and WebGL2: golden frames of both games at fixed
  replay steps, console clean, Phase 1 goldens unchanged.
- `pnpm verify` from a fresh clone; sizes and CPU step timings measured.

## Assumptions

- Assets stay procedural (built-in sources). Importing PNG and glTF files
  belongs to the asset pipeline phases.
- One directional light per 3D scene, because packet format 1.0 carries one.
- The 3D character uses a box collider. Capsules, polygons and triangle-mesh
  queries are listed in the master prompt and are deferred; the gap will be
  recorded.
- Story authoring: Phase 2 writes the data model design (chapters, scene
  flow, dialogue format choice, storyboard panels) as a document only.

## Risks and decisions

| Item | Plan |
|---|---|
| Floating-point determinism between native and WASM | Own math functions and no fused multiply-add; tested by the shared replay hash |
| JSON parsing in the core adds code size | Measured; budget is 500 KB Brotli for the core WASM, currently 12.7 KiB |
| ECS choice | In-house sorted sparse sets (no dependency); ADR records alternatives |
| Schema growth | Additive only, so version 1 files stay valid; no migration needed yet |
| Two Rust game modules before scripting exists | Kept out of the engine crate; replaced by scripts in Phase 3 |
