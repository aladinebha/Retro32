# Implemented architecture (Phase 6)

This describes what exists today. The target architecture is in
`docs/MASTER_PROMPT.md`; differences are listed at the end.

## Where things run

```
shell origin  http://127.0.0.1:8032      play.html: game and backend pickers, Pause/Step/Restart/Reload
  │  validates every message from the frame; shows text only; reports a frame that is silent for 5 s
  └─ iframe  sandbox="allow-scripts allow-same-origin"  allow="gamepad"
runtime origin http://localhost:8033     run.html: renderer, input, game loop, log batching
  │  validates every message from the Worker; watchdog 1.5 s; terminates a misbehaving Worker
  └─ Worker (module, own CSP: no network, no eval, scripts only from /game/)
        WASM core + script host + compiled game scripts, after the global lockdown
```

Both origins are served by `tools/src/site.ts` (`pnpm serve`; the tests use the
same code). Everything that decides what a script can reach is in
[`security-model.md`](security-model.md); the reasons are in
[ADR 0008](adr/0008-scripts-in-a-worker-on-an-isolated-origin.md). The messages
are in [`../protocol/runtime-messages.md`](../protocol/runtime-messages.md). The
renderer demo page (`index.html`) is unchanged and runs on one origin.

## Commands, hosts and agents (Phase 4)

Everything that changes or inspects a project is a command ([`commands.md`](commands.md)).
The same command layer serves the editor, the command line, tests and agents.

```
agent (MCP client)
  │ stdio, JSON-RPC (MCP 2026-07-28 or the initialize eras)
  ▼
retro32 mcp ──── WebSocket, opened by this side with a pairing code ───►  relay  ◄─── WebSocket, opened by the host ───  retro32 host
 tools = commands the session may call              passes messages, checks scopes,        keeps the project folder, shows the code
 (or straight on a folder: retro32 mcp <folder>)    limits, expiry, audit; keeps no data    and the approvals, may hand out ≤ its --scopes
                                                                                                │
                                         commands/ (Dispatcher: scopes, revisions, confirmations, audit, rate limit)
                                                                                                │
                           ┌──────────────────────────────┬─────────────────────────────────────┴───────────────┐
                    Document (revisions,         FolderStore (one folder,       RuntimeController ── runner ── sandbox: headless Chrome → runner page →
                    operations with inverses,    writes what changed,           snapshots, diffs,              Worker (lockdown, CSP) → WASM core + scripts
                    undo by author, history)     finishes a cut-off save)       replays, tests                 trusted: the same code in the Node process (opt-in)
```

| Part | Where | What it is |
|---|---|---|
| Command definitions | `commands/src/defs/`, generated to `protocol/commands/*.json` and `docs/commands.md` | 105 commands, each with scope, schemas, description for an agent and examples; no Node or browser API in the package |
| Document and history | `commands/src/document.ts`, `history.ts`, `transpose.ts` | The project as JSON with a revision; changes are operations that carry their inverse; before a commit what is new is checked, and the whole project when it is opened; everybody undoes their own changes; a log |
| Store | `commands/src/folder-store.ts`, `folder.ts`, `files.ts`; `project/src/layout.ts`, `migrate.ts` | The project in many files, the same for a disk, the browser and a ZIP file: writes what is different, finishes a save that was cut off, converts older projects and keeps their files |
| Dispatcher | `commands/src/dispatcher.ts`, `confirmations.ts` | JSON-RPC 2.0, scopes, `ifRevision`, `dryRun`, batches, approvals, audit, rate limit |
| Runtime layer | `commands/src/runtime.ts`, `runner.ts`, `conditions.ts`, `formats.ts` | One running game per host, stepped by commands; state views, snapshots, diffs, conditions, replay and test files |
| Host | `tools/src/headless/host.ts`, `disk-folder.ts`, `approvals.ts` | Wires the above to a folder, a runner and a person who approves; the CLI (`retro32 describe, call, check, test, serve, host, mcp, relay`) |
| Runners | `tools/src/headless/sandbox-runner.ts`, `runner-server.ts`, `trusted-runner.ts`; `demo/runner.html`, `demo/src/runner.ts` | The sandbox runner serves a runner page to headless Chrome, which starts the same Worker as the play page; the core's `inspect` operation reads state between steps |
| Relay | `relay/src/` | Wire protocol `retro32-relay/1`, pairing, sessions, scope table, limits, audit; clients that run in Node and in browsers |
| MCP server | `relay/src/mcp/` | Tools from the catalog, two protocol eras, a stdio loop; `HostLink` is either the relay or an in-process dispatcher |

Designs: [ADR 0009](adr/0009-one-command-layer-over-a-revisioned-project-document.md),
[ADR 0032](adr/0032-a-project-in-many-files.md),
[ADR 0035](adr/0035-everybody-undoes-their-own-changes.md),
[ADR 0010](adr/0010-sandboxed-headless-runner-in-chrome.md),
[ADR 0011](adr/0011-relay-pairing-and-mcp-server.md). Use: [`headless.md`](headless.md). What each layer enforces and what it does not:
[`security-model.md`](security-model.md).

## Data flow

The diagram shows the core and the renderer as one chain. Since Phase 3 the
core (with the scripts) runs in the Worker and the renderer on the runtime
page; between them `WorkerPort` sends the inputs of each displayed frame to
the Worker and gets back the frame packet (an `ArrayBuffer`, transferred), the
tick, timings and log lines.

```
 project.json ──► GameCore.load (runtime/src/engine.ts) ──► r32_game_load
                                                              │
   Rust / WASM core (core/crates/ffi → engine, samples)       ▼
     project::load: JSON parser + loader with path-precise errors
     World::load_scene: entities and components into sorted stores
                                                              │
 every fixed step (1/fixedStepHz s):                          │
   InputMapper.sample() ─► r32_game_step_begin(buttons, move, look, pointer) ▼
     Engine::step_begin: input → controllers + collision → animation clock →
                   world transforms → triggers
     script host: events, then onUpdate of every behavior (r32_s_* calls)
     r32_game_step_end ─► Engine::step_end: re-sample animation → world
                   transforms → cameras → tick + 1 → scene load if requested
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
          └────────► target ◄───────────────┘     in the pixels of the project, or of the window
                          │ premultiplied "over"
    PASS_2D_LIGHTS        ▼ multiplied
    PASS_FINISH    (one picture in between, when a pass needs it: glow, corners, grain, fade, palette)
                          │ made larger
                          ▼
                    output canvas
```

Resources take a separate path. `bindAssets` (runtime) creates one renderer
resource per entry of the project's `assets` list with resource ID = asset
index + 1, which is the handle the core writes into packets. Sources are
built-in procedural images and meshes (`builtin:*`), the project's own PNG files
(ADR 0023) and meshes made from numbers (ADR 0029); models cannot be
imported yet. Sounds are assets too, but not the renderer's: the page's sound player makes or decodes them ([sound.md](sound.md)). The renderer validates the data, registers the ID
(never reused within a session) and uploads through the backend.

The Phase 1 demo scenes (`r32_demo_frame`) remain in the same WASM module
for the renderer demo page and its golden images.

## Modules

| Module | Responsibility |
|---|---|
| `core/crates/frame-packet` | Packet constants and writer. No browser or GPU APIs. |
| `core/crates/engine` | The engine: JSON parser and project loader, entity/component storage, world and hierarchy, input actions, 2D/3D character controllers, collision, triggers, raycasts, animation clock, cameras, PCG32, state hash, packet builder. `no_std` + `alloc`; depends only on `frame-packet`. |
| `core/crates/engine` (script side) | `script.rs`: the JSON request dispatcher scripts call through (`spawn`, `scene`, queries, raycasts, variables), a property table for component fields and the caps on live entities (20,000) and spawns per step (1,000); `vars.rs`: the game's variables. A project of version 2 declares them with a type, as many as fit (at least 1,000 are tested), and an undeclared name is an error that names the place; a project of version 1 has up to 64 with free names. They are part of the state hash and the status. |
| `core/crates/samples` | The Phase 2 Rust rules of the two sample games. Since Phase 3 they are built only with the `reference-rules` feature (`retro32_ffi_reference.wasm`, tests only) so the scripts can be compared with them step by step; the shipped core has no game-specific code. |
| `core/crates/ffi` | C-ABI exports, ABI version 5: `r32_game_*` (engine, including `step_begin` / `step_end` and the script calls) and `r32_demo_*` (Phase 1 scenes). Single-threaded state in `thread_local` `RefCell`s; every export returns an error code instead of panicking. |
| `protocol/` | Packet validation, accessors, dump and reference encoder; the project JSON Schema; the script API (`scripting/retro32.d.ts`); the runtime messages (`runtime-messages.md`). |
| `renderer/` | Backend detection and fallback, resource API, pass dispatch, budgets, diagnostics. |
| `runtime/` | Browser host: `FixedStepClock`, `InputMapper` (keyboard, gamepad, touch), `GameCore` (WASM wrapper), built-in asset sources and `bindAssets`, `GameHost` (rAF loop over a `SimulationPort`), `GameScreen` (the picture, also after lost graphics), `PageSound`, touch overlay, replay runner. |
| `scripting/` | Everything about scripts at run time: the script host (`host.ts`, the `retro32` module and the behavior lifecycle), `Simulation` (core plus host, shared by the Worker and the Node tests), the global `lockdown`, the message validators and rate limiter (`messages.ts`), `WorkerPort` (the page's side of the Worker, with watchdog and limits), source maps, limits (`limits.ts`), the Worker entry (`worker.ts`). |
| `player/` | The page of a published game, how it is packed, what the engine tries before (`try-out.ts`) and the last look at the files (`check-files.ts`). It holds nothing of the editor. |
| `commands/` | The project as a document with revisions; every change is a command with a schema, a scope and an inverse. No Node or browser API. |
| `editor/` | The visual editor: a page that changes a project only through `commands/`, keeps projects in the browser's private storage and plays them in the runtime frame. |
| `relay/` | Relay server, the clients of the host and the agent, and the MCP server. |
| `demo/` | `index.html`: Phase 1 renderer demo. `play.html` (`src/play.ts`): the shell page. `run.html` (`src/run.ts`): the runtime page inside the frame, with test hooks (`?hooks=1`, `?test=1`). |
| `tools/` | Build (core, shell, runtime, compiled scripts), the script compiler, the two-origin servers (`site.ts`, `static-server.ts`, and `serve.ts`, the command that starts them), size report, benchmark, golden and adversarial browser tests, WASM replay check, schema validation, packet dump. |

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
  action in declaration order, `move` and `look` excluded), two axes in
  [-127, 127] (+x right, +y up) and one pointer, the mouse or a finger
  ([ADR 0026](adr/0026-text-and-pointer.md)). A game gets the pointer when its
  settings ask for it (then a phone shows no stick and buttons) or when it has
  a `DialoguePlayer`, whose lines and choices are tapped while the rest of the
  game is played as before ([ADR 0027](adr/0027-dialogues.md)). The core derives down / pressed / released
  per step. Hosts latch presses so a tap shorter than a step still reaches
  one step. The snapshot also says what the player used last, for the hints of
  a game; the core does not take it ([ADR 0081](adr/0081-what-the-player-uses.md)).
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
2. dialogues ([ADR 0027](adr/0027-dialogues.md)): each `DialoguePlayer` goes
   on with its words, or answers the input; while one of them freezes the
   game, characters stand still;
3. character controllers with collision against solid colliders (2D: x then
   y; 3D: x, z, then y);
4. animation clock: sprite clips and keyframe tracks advance one step and are
   sampled; authored animation events and clip-finished events are emitted;
5. world transforms (parents first);
6. trigger detection: enter/exit events for overlapping pairs, sorted by
   entity IDs (sweep-and-prune broad phase, at most 16,384 pairs a step;
   steps that hit the cap are counted in `World::trigger_overflow_steps`);
7. gameplay code with the step's events (see below): the Rust `Rules::update`
   in the reference build, or the script host in the shipped build (the host
   runs between `step_begin`, which covers steps 1 to 6, and `step_end`,
   which covers steps 8 to 10);
8. animation re-sampled and world transforms recomputed (gameplay code may
   have started clips, spawned or moved entities);
9. cameras, then chapters, quests and endings ([ADR 0047](adr/0047-chapters-quests-and-endings.md)): what the variables say now;
10. tick + 1; the game is saved if somebody asked for it; then a scene load or reload requested by the gameplay code (the
   script host then starts the new scene's scripts).

## Events

Rules (and, in the same order, the script host) receive one list of events per step:

1. dialogue events, in the order the dialogues made them: an `event` step
   with its name, and the end of a dialogue with its id. Every script hears
   them, not only the ones on the player;
2. animation events, sorted by entity ID; for one entity, sprite-clip events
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
3. trigger events, `TriggerEnter(a, b)` and `TriggerExit(a, b)` with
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
- Scripts add their own variables (`vars`) to the state hash (`state_hash`);
  `world_hash` covers entities and components only, so a game run by Rust
  rules and the same game run by scripts have the same world hash at every
  step, which is what the equivalence test compares. `tests/replays/*.json`
  record both hashes (`scripted.hashes` holds the script run's `state_hash`
  every 60 steps; the Rust rules' hashes are the originals).
- Scripts cannot read a clock, `Math.random`, locale data or any `Math`
  function whose result differs between browsers: the compiler refuses them and
  the Worker's lockdown removes them. They get a seeded generator (`rng`) and
  the engine's own `math`.
- Hot reload and a debugger-style pause of the frame break nothing in the core,
  but a game that was hot-reloaded cannot be replayed from its inputs; the page
  marks it as changed (`tainted`).
- Phase 1 demo frames are still pure functions of the frame number.

## Failure handling

- The project loader rejects bad input with a JSON-pointer path and a
  reason; `r32_game_load` returns -1 and the message is read through
  `r32_error_ptr/len`. The TypeScript validator (`pnpm validate:projects`)
  applies the same rules; 95 invalid fixtures must be rejected by both for
  their own reason. A file with several errors reports one of them (the
  two validators may pick different ones).
- The core does not trust its input: a project is limited to 16 MiB (as compact JSON, the form in which it gets it) and 2,100,000 values,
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
- WebGPU pipeline failures fall back to WebGL2 under `auto`; validation errors
  fail the frame after the one they were in, because nobody waits for the answer
  of the browser's graphics process
  ([ADR 0082](adr/0082-fewer-orders-and-no-waiting.md)).
- When the browser takes the graphics away (a lost WebGPU device or WebGL2
  context), `GameScreen` puts a new canvas with a new renderer in the place of
  the old one and fills it again, and `GameHost` holds the game in its step
  meanwhile ([ADR 0044](adr/0044-lost-graphics.md)).
- `GameHost` stops its loop on any other error and reports it (`onError`).
- Scripts: a script that throws, misuses the API or goes over a limit stops its
  game with a diagnostic (kind, message, script, file, line, column, callback,
  entity) mapped through source maps; the Worker stays up, and a reload of the
  scripts can recover the game. A Worker that does not answer within 1.5 s is
  terminated and the game must be restarted. A runtime page that stops
  reporting for 5 s is reported by the shell, and Restart replaces the frame.
  Limits and what each layer enforces: [`security-model.md`](security-model.md).
- Every message between the shell, the runtime page and the Worker is checked
  against a schema by its receiver; invalid ones are dropped, and a sender that
  floods or keeps sending them is cut off (the Worker is terminated, the frame
  is removed).

## Differences from the target architecture

| Target (master prompt) | Today |
|---|---|
| ECS, scene model, fixed-step simulation, physics, input, audio in Rust | ECS, scenes, fixed step, input, kinematic controllers, AABB/circle/sphere collision, triggers (with a sweep-and-prune broad phase) and raycasts exist. Character controllers and raycasts still test every solid collider. Sound is built: the core decides what is heard, the page plays it ([ADR 0038](adr/0038-the-game-decides-what-is-heard.md)). Capsules, polygons, triangle meshes and rigid bodies are not built. |
| Isolated runtime origin, sandboxed iframe, script Workers | Built (Phase 3): two origins, a sandboxed frame, one Worker per loaded game with the core and the scripts. The Worker's JavaScript heap cannot be capped (see `security-model.md`); only Chrome has been tested. |
| Gameplay scripting | Built (Phase 3): TypeScript behaviors against `retro32.d.ts`, compiled ahead of time; both sample games run on scripts. Scripts can import from each other (ADR 0060). |
| Resource-update channel/queue | In-process API with stable, non-reused IDs; no serialised message format yet. |
| Asset pipeline (PNG, glTF import) | The project's own pictures are PNG files (Phase 6, [ADR 0023](adr/0023-own-pictures.md)); meshes are the built-in ones and shapes made from numbers ([ADR 0029](adr/0029-characters-of-shapes-and-bones.md)). No glTF. |
| `renderer/renderer-2d/{passes,sprites,tilemaps,effects}` folders | Flat modules. The core writes the tiles in view as sprites ([ADR 0024](adr/0024-tile-maps-and-parallax.md)), so the renderer has no tile map code. Lights of 2D scenes and effects of the whole picture are passes ([looks.md](looks.md)). |
| `relay/` | Built (Phase 4): relay server, host and agent clients, MCP server. No end-to-end encryption between host and agent (backlog). |
| `editor/` | Built (Phases 5 and 6; new interface in milestone 2: [ADR 0039](adr/0039-tokens-and-controls.md), [0040](adr/0040-places-and-lazy-loading.md), [0041](adr/0041-one-list-of-actions.md)). |
| Command API, headless mode, MCP | Built (Phase 4, and `entity.duplicate` in Phase 5): a headless host with a sandboxed runner, replays and test files, an MCP server through a relay or straight on a folder. Phase 6 adds sprite sheets, clips, pictures of one's own, tile maps, parallax layers and dialogues (stories as plain text), 3D characters and templates, 105 commands in all ([commands.md](commands.md) lists what there is). Not built: import of 3D models, `project.export`, `runtime.reset`, `render.*` commands (see `backlog.md`). |
| Golden tests on real GPUs | SwiftShader only (ADR 0003). |
