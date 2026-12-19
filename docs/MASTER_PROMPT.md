# retro32 — Master Architecture & AI Coding Agent Prompt

**Version:** 3.0  
**Date:** December 19, 2026  
**Purpose:** Product vision, target architecture, implementation roadmap, and operating instructions for an AI coding agent.  
**Suggested repository location:** `AGENTS.md` or `docs/MASTER_PROMPT.md`

> Everything in the section titled **Instructions to the coding agent** is addressed directly to the coding agent. This document describes the intended product and architecture; `docs/STATUS.md` records what is actually implemented and verified.

---

# Part I — Product definition

## 1. What retro32 is

You are helping build **retro32**, a lightweight, browser-native 2D and 3D game engine with an integrated visual development environment.

The engine is designed around two complementary retro game-development styles:

1. **Neo Geo-inspired 2D arcade games:** detailed pixel art, large expressive sprites, sprite-sheet animation, layered backgrounds, parallax, bold palettes, arcade effects, responsive controls and HUDs.
2. **PlayStation-era-inspired 3D games:** low-poly models, low-resolution rendering, vertex snapping, affine texture mapping, nearest-neighbour filtering, limited colour depth, dithering, vertex lighting and distance fog.

These are visual and development inspirations, not hardware-emulation targets. retro32 must not emulate either console, execute original game ROMs, reproduce proprietary hardware, or require users to follow historical hardware limitations. The engine should provide modern, efficient browser implementations that can reproduce the intended aesthetics.

The product is **the game engine and development environment**, not an AI game generator. AI is an optional development interface. A person must be able to use retro32 without an AI connection, and an external AI agent must be able to operate the same project and capabilities through a documented API.

The primary outcome is that a user can open a browser, create or import assets, build a 2D or 3D game, implement gameplay, playtest it, debug it and export it without installing a traditional desktop game engine.

## 2. Product principles

These principles are architectural constraints, not marketing statements.

1. **Lightweight first.** Keep the core, runtime and initial editor load small. Avoid heavyweight frameworks and unnecessary dependencies.
2. **2D and 3D are equally supported product paths.** Neither is a demo or an afterthought.
3. **Separate rendering pipelines, shared engine services.** 2D and 3D have different graphics requirements but share project data, simulation, input, audio, assets, scripting, editor infrastructure and AI access.
4. **Browser-native.** Development, runtime execution, testing and exported games run in modern browsers.
5. **Human-first and AI-friendly.** Every useful operation available in the editor should have a corresponding documented command where appropriate.
6. **AI is external.** The engine must not bundle, require or depend on a particular AI model or provider.
7. **Fast inspection over screenshot-heavy workflows.** Agents should inspect structured state, test assertions, logs and metrics first; use screenshots only when visual evidence is required.
8. **Deterministic simulation.** A fixed seed, fixed-step configuration and identical input sequence should produce repeatable simulation state.
9. **Security by separation.** Untrusted game scripts execute in a restricted runtime, not in the editor.
10. **Build complete vertical slices.** A small working feature is better than a large collection of disconnected placeholders.
11. **Measured claims only.** Never claim performance, compatibility, security or completion without evidence.
12. **No scope creep.** Advanced features must not compromise the small, usable engine.

## 3. Target users and workflows

### 3.1 Human developer

A user can:

- Create a 2D, 3D or hybrid project.
- Build scenes with visual tools.
- Create sprites, sprite animations, tilemaps and backgrounds.
- Assemble simple low-poly 3D models and characters.
- Import externally created 2D and 3D assets.
- Create simple animations and configure colliders.
- Write TypeScript gameplay scripts.
- Run and debug the game in the browser.
- Export a playable game.

### 3.2 AI-assisted developer

An external agent can use the same project to:

- Discover available commands and schemas.
- Inspect scenes, entities, assets and scripts.
- Create, modify, duplicate and delete entities, subject to permissions.
- Create and edit sprites, sprite clips, tilemaps, simple meshes, skeletons and animation clips.
- Write and validate scripts.
- Run the runtime headlessly.
- Step simulation by exact frame counts.
- Inject input sequences.
- Inspect state snapshots, scene diffs, events, errors and performance counters.
- Run assertions and tests.
- Capture small screenshots when visual verification is needed.
- Reproduce bugs using deterministic replays.

### 3.3 Exported game player

A player can open an exported game in a browser. The exported runtime must not require the editor, an MCP relay, an AI provider or a development server.

---

# Part II — Product scope

## 4. Supported game types

### 4.1 2D arcade projects

The 2D renderer and editor should support:

- Sprite-based characters and objects.
- Sprite sheets and texture atlases.
- Frame-by-frame animation.
- Animation clips, looping, playback speed and events.
- Sprite pivots and origin points.
- Flip X/Y, rotation, scaling and tinting.
- Sprite sorting by layer and order.
- Tilemaps and tile sets.
- Multiple scrolling background layers and parallax.
- Camera follow, bounds, shake and zoom.
- 2D collision shapes and triggers.
- Pixel-perfect rendering and integer scaling.
- Bitmap fonts and HUD elements.
- Particles and simple 2D effects.
- Gamepad, keyboard and touch controls.
- Audio effects and streamed music.

The visual target is Neo Geo-era arcade presentation: strong silhouettes, detailed sprites, expressive animation, rich colour, energetic effects, layered environments and responsive arcade play. It is not a requirement to reproduce the original hardware's exact sprite limits, colour pipeline or memory layout.

### 4.2 3D retro projects

The 3D renderer and editor should support:

- Low-poly meshes.
- Mesh transforms and hierarchy.
- Cameras and perspective projection.
- Materials and textures.
- Vertex colours.
- Directional and point lighting.
- Gouraud-style vertex lighting.
- Affine texture interpolation as an adjustable effect.
- Vertex snapping and low-resolution rasterization.
- Nearest-neighbour texture filtering.
- Colour quantization and dithering.
- Linear distance fog.
- Basic transparency and semi-transparency modes.
- Static and animated meshes.
- Basic skeletal animation.
- 3D colliders, raycasts and character controllers.
- Keyboard, gamepad and touch input.
- Audio sources and triggers.

The visual target is early polygonal 3D: low-poly forms, textured geometry, visible vertex movement, affine texture warping, limited colour, dithering and atmospheric fog. These effects should be configurable rather than forced on every game.

### 4.3 Hybrid projects

Support a controlled 2.5D/hybrid composition path, such as 2D sprites in a 3D environment, 3D props behind 2D characters, or 2D HUDs over a 3D scene.

Hybrid rendering must use explicit ordered render passes. Do not make arbitrary interleaving of 2D and 3D objects implicit or unpredictable.

## 5. Explicit non-goals for the initial product

Do not implement these unless separately approved:

- Original console or arcade hardware emulation.
- ROM loading or execution.
- PBR or photorealistic rendering.
- A replacement for Blender or professional digital content creation software.
- Full sculpting, advanced retopology or advanced weight-painting tools.
- Multiplayer networking or online services.
- Native app-store builds.
- VR/AR.
- An asset marketplace.
- A plugin marketplace or arbitrary native plugin execution.
- Cloud-hosted AI models.
- AI model inference inside the runtime.
- A full general-purpose 3D modelling suite.

Put future ideas in `docs/backlog.md` rather than implementing them without approval.

---

# Part III — System architecture

## 6. High-level architecture

Use one product with shared core services and separate renderers.

```text
                         HUMAN USER
                             |
                       Browser Editor UI
                             |
                             | same typed command layer
                             |
 EXTERNAL AI AGENT --- MCP RELAY / LOCAL BRIDGE
                             |
                             v
+--------------------------------------------------------------+
| EDITOR APPLICATION — trusted origin                          |
|                                                              |
| Project manager | Scene editor | 2D tools | 3D tools         |
| Sprite editor   | Animation   | Inspector | Script editor    |
| Asset browser   | Console     | Playtest  | Command API      |
| OPFS / IndexedDB | Undo/redo   | Project validation              |
+--------------------------------------------------------------+
                             |
                validated runtime protocol
                             |
                             v
+--------------------------------------------------------------+
| GAME RUNTIME — isolated origin                               |
|                                                              |
| Runtime host / capability boundary                           |
|       |                         |                            |
| Script Worker(s)             Rust/WASM engine core            |
| TypeScript game API          ECS / simulation / physics       |
|       |                      animation / audio commands       |
|       +-----------> deterministic engine state                |
|                                  |                            |
|                           Frame packet builder                |
|                                  |                            |
|                         Ordered render passes                  |
|                         /                 \                    |
|                   2D renderer          3D renderer              |
|                   WebGPU/WebGL2       WebGPU/WebGL2             |
|                         \                 /                    |
|                          Browser GPU                         |
+--------------------------------------------------------------+
                             |
                      Canvas / Audio Output
```

The editor and runtime must be isolated from one another. The external AI agent communicates through the typed command API; the agent does not directly manipulate the editor DOM or runtime internals.

## 6.1 Suggested repository structure

Use this as the target organization. Adapt it to existing repository conventions rather than destructively reshaping a working repository.

```text
retro32/
├── core/                         # Rust/WASM engine core
│   ├── crates/
│   │   ├── math/
│   │   ├── ecs/
│   │   ├── scene/
│   │   ├── sim/
│   │   ├── physics2d/
│   │   ├── physics3d/
│   │   ├── animation/
│   │   ├── input/
│   │   ├── audio/
│   │   ├── assets/
│   │   ├── frame-packet/
│   │   └── ffi/
│   └── Cargo.toml
├── renderer/                     # TypeScript GPU rendering
│   ├── shared/                   # device, resource and backend abstractions
│   ├── renderer-2d/
│   │   ├── passes/
│   │   ├── sprites/
│   │   ├── tilemaps/
│   │   └── effects/
│   ├── renderer-3d/
│   │   ├── passes/
│   │   ├── meshes/
│   │   ├── materials/
│   │   └── effects/
│   ├── backends/
│   │   ├── webgpu/
│   │   └── webgl2/
│   └── shaders/
│       ├── wgsl/
│       └── glsl/
├── runtime/                      # Isolated game host
│   ├── host/
│   ├── iframe/
│   ├── workers/
│   ├── scripting/
│   ├── protocol/
│   └── assets/
├── editor/                       # Browser PWA
│   ├── app/
│   ├── project/
│   ├── scene/
│   ├── viewport/
│   ├── tools-2d/
│   ├── tools-3d/
│   ├── animation/
│   ├── assets/
│   ├── scripts/
│   ├── storage/
│   └── command-api/
├── relay/                        # MCP relay; no project database
├── protocol/                     # Schemas and versioned contracts
│   ├── commands/
│   ├── events/
│   ├── project-schema/
│   ├── frame-packet.md
│   └── test-vectors/
├── tools/                        # Baker, CLI and size/perf reporters
├── examples/                     # Small 2D, 3D and hybrid games
├── tests/                        # Unit, integration, golden, replay, security
└── docs/                         # ADRs, architecture, status, backlog, credits
```

Keep renderer-specific code separated. Do not create two separate engines or duplicate shared simulation, input, audio, project, script or AI systems.

## 7. Major subsystems

### 7.1 Shared engine core

Implement shared game services in Rust and compile them to WebAssembly where practical:

- ECS or entity/component storage.
- Scene and hierarchy data model.
- Transform system.
- Fixed-step simulation scheduler.
- Seeded random number generator.
- Deterministic state serialization and hashing.
- 2D math and 3D math.
- 2D collision primitives and queries.
- 3D collision primitives and queries.
- Character-controller support.
- Animation clock and clip state.
- Input action state.
- Audio command generation and mixer logic where justified.
- Asset/resource handles.
- Frame packet construction.
- Event queues.

Do not put browser rendering APIs, DOM APIs, WebGPU or WebGL calls in the Rust core.

### 7.2 Renderer layer

Create a renderer interface and two implementations:

- `renderer-2d`: sprite, tilemap, pixel, parallax and 2D effects pipeline.
- `renderer-3d`: mesh, material, camera, lighting and retro polygon pipeline.

Each renderer has WebGPU and WebGL2 backends. Shared GPU resource utilities may be reused, but the 2D and 3D render graphs must remain distinct.

### 7.3 Runtime

The runtime hosts the game, loads baked assets, starts the Rust/WASM core, runs script Workers, validates messages, schedules frames and submits frame packets to the renderers.

### 7.4 Editor

The editor is a mobile-first PWA. It edits project data through the same command layer exposed to the AI. UI components must not mutate hidden engine state outside that layer.

### 7.5 AI integration

The AI integration is an external control plane. It discovers and calls editor/runtime commands. It does not own project state, run inside the game runtime or add mandatory dependencies to exported games.

---

# Part IV — Core technical architecture

## 8. Technology decisions

Treat the following as approved initial choices. Do not replace them without an ADR.

| Area | Decision |
|---|---|
| Core | Rust, compiled to `wasm32-unknown-unknown` |
| Core framework | No Bevy and no wgpu in the core |
| 2D/3D renderer | TypeScript |
| GPU API | WebGPU primary; WebGL2 fallback |
| Shader source | WGSL |
| WebGL2 shaders | GLSL ES 3.00 |
| Gameplay | TypeScript |
| Script execution | Dedicated Worker inside sandboxed runtime |
| Project data | Versioned JSON validated by JSON Schema |
| Baked assets | Versioned compact binary formats |
| Editor | Lightweight PWA; framework chosen by ADR |
| Storage | OPFS with IndexedDB fallback |
| Editor/runtime boundary | Separate origins and validated messages |
| AI interface | Typed command API exposed over MCP |
| Export | Static browser package |

Dependencies must use permissive licenses approved by the project: MIT, Apache-2.0, BSD, ISC or Zlib. Audit transitive dependencies as well as direct dependencies.

## 9. Shared scene and entity model

Use one entity model for 2D and 3D. Components determine how an entity participates in a scene.

Core components should include:

- `Transform2D` or a unified transform with explicit 2D mode.
- `Transform3D` or a unified 3D transform.
- `SpriteRenderer`.
- `SpriteAnimator`.
- `TilemapRenderer`.
- `ParallaxLayer`.
- `Camera2D`.
- `MeshRenderer`.
- `Camera3D`.
- `Light`.
- `MaterialReference`.
- `Collider2D`.
- `RigidBody2D` where supported.
- `Collider3D`.
- `CharacterController3D`.
- `ScriptComponent`.
- `AnimationPlayer`.
- `AudioSource`.
- `AudioListener`.
- `ParticleEmitter`.
- `UIElement` or a separate UI scene representation.
- `Tags` and metadata.

Define component schemas before implementation. Define transform conventions, coordinate systems, parent-child behavior, local/world conversions and serialization precisely.

Do not force 2D features to use 3D mesh components or vice versa.

## 10. Frame submission protocol

The renderer must draw only from a validated frame packet and resource handles. It must never query the Rust core directly.

Replace a 3D-only command buffer with a versioned frame packet containing ordered passes. The packet should support both 2D and 3D.

### 10.1 Packet-level fields

Specify:

- Magic and format version.
- Frame number.
- Flags.
- Pass count.
- Resource references or resource table generation.
- Pass descriptors with type, target, viewport, clear behavior, ordering and payload range.
- Explicit alignment, endianness and length validation.

All offsets, lengths, counts and resource IDs must be validated before GPU work begins. Reject invalid packets safely.

### 10.2 Render pass types

At minimum:

- `PASS_2D_SPRITES`
- `PASS_2D_TILEMAP`
- `PASS_2D_EFFECTS`
- `PASS_3D_SCENE`
- `PASS_UI_OVERLAY`
- `PASS_DEBUG`

A frame can contain more than one pass and can composite 2D and 3D in an explicitly specified order.

### 10.3 2D pass payload

Include the data needed for:

- Virtual resolution and display aspect ratio.
- Camera position, zoom and rotation.
- Sprite resource/atlas ID.
- Source rectangle or atlas frame.
- Position, scale, rotation and pivot.
- Tint and opacity.
- Flip flags.
- Layer and order index.
- Blend mode.
- Pixel-snap flags.
- Optional shader/effect ID from a constrained built-in set.
- Tilemap chunk and tile references.
- Parallax layer parameters.
- Debug geometry when requested.

Batch compatible sprites while preserving required draw ordering.

### 10.4 3D pass payload

Include:

- Camera transform and projection.
- Viewport and render target.
- Environment and fog.
- Light data.
- Mesh and material IDs.
- Object transforms.
- Vertex colours and material tint.
- Draw flags.
- Dynamic/posed vertex streams.
- Depth and transparency mode.
- Debug geometry.

### 10.5 Resource protocol

Resource operations travel through a separate resource queue or resource-update channel:

- Create/destroy mesh.
- Create/destroy texture.
- Create/destroy sprite atlas.
- Create/destroy palette.
- Create/destroy material.
- Create/destroy tile set.
- Create/destroy font.
- Create/destroy animation data.

IDs must be stable for the lifetime of a project/runtime session and must not be silently reused. Define ownership, reference counting or explicit lifetime rules, upload completion, failure reporting and recovery.

### 10.6 Required protocol deliverables

- `protocol/frame-packet.md`.
- Versioned section/pass definitions.
- Rust packet writer.
- TypeScript packet readers.
- Shared test vectors.
- Bounds/alignment tests.
- A debug dumper that outputs a human-readable representation.
- Compatibility/versioning rules.

## 11. 2D rendering architecture — Neo Geo-inspired

The 2D renderer is a dedicated pixel-art and sprite renderer, not a 3D renderer with a flat camera.

### 11.1 Virtual canvas

Provide configurable virtual resolutions. Start with a `320x224` arcade-inspired profile, while allowing other project-defined resolutions. Use a configurable display aspect ratio with a 4:3 presentation option by default for this profile, so non-square-pixel presentation can be represented without distorting the internal pixel grid.

Support:

- Integer nearest-neighbour scaling.
- Letterboxing/pillarboxing.
- Optional safe-area guides.
- Explicit pixel-perfect camera movement.
- Optional subpixel movement for projects that prefer smoother scrolling.
- High-DPI browser display without changing virtual resolution.

Do not claim exact hardware emulation or hard-code historical hardware limits.

### 11.2 Sprite pipeline

Support:

- Sprite sheets.
- Automatic grid slicing and manual slicing.
- Texture atlases.
- Frame metadata.
- Pivots/origins.
- Per-frame duration.
- Animation tags and clips.
- Loop, once, ping-pong and transition behavior.
- Horizontal/vertical flipping.
- Tint, opacity and blend mode.
- Sprite sorting by layer and order.
- Batching by texture/material when order allows.

The runtime should avoid per-sprite allocations and minimize state changes.

### 11.3 Tilemaps and backgrounds

Support:

- Tile sets and tilemap layers.
- Chunked tilemap storage for large maps.
- Efficient visible-chunk culling.
- Collision metadata on tiles.
- Multiple parallax background layers.
- Camera bounds and scrolling.
- Animated tiles where useful.

Do not rebuild an entire tilemap when one cell changes. Support incremental chunk updates.

### 11.4 Pixel and palette controls

Support:

- Nearest-neighbour sampling by default.
- Optional palette quantization.
- Optional ordered dithering.
- Transparent palette entries.
- Per-sprite and per-project palettes where useful.
- Optional colour grading and scanline/CRT effects as opt-in post-processing, not default rendering requirements.

Do not impose a strict Neo Geo colour/sprite limit. Use budgets and warnings for asset size and performance instead.

### 11.5 2D camera and compositing

Support orthographic camera, follow targets, dead zones, smoothing, bounds, zoom, rotation where appropriate, and camera shake.

The renderer must preserve explicit layer order and alpha/blend behavior. Define whether the world is rendered to a virtual-resolution target before upscaling and where UI is composited.

### 11.6 2D performance

Prioritize sprite batching, atlas use, tilemap chunking, culling, compact vertex formats and avoiding unnecessary canvas readbacks. Avoid CPU/GPU synchronization in normal frame execution.

## 12. 3D rendering architecture — PS1-inspired

The 3D renderer is a dedicated low-poly polygon pipeline.

### 12.1 Core rendering features

Implement:

- Low-resolution offscreen rendering.
- Integer nearest-neighbour upscaling.
- Vertex snapping or vertex quantization.
- Adjustable affine versus perspective-correct texture interpolation.
- Nearest-neighbour texture filtering.
- Colour-depth quantization.
- Ordered dithering.
- Vertex colours.
- Gouraud-style per-vertex lighting.
- Linear depth fog.
- Optional semi-transparency modes.
- No antialiasing in the authentic preset.

### 12.2 3D rendering parameters

Provide independent controls for:

- Internal resolution.
- Vertex snap precision.
- Affine interpolation blend.
- Colour depth.
- Dither type and strength.
- Texture filtering.
- Lighting mode.
- Fog colour and range.
- Transparency mode.
- Antialiasing.
- Optional depth sorting strategy.

Avoid a single global quality slider that changes unrelated 2D and 3D settings unpredictably. Use renderer-specific profiles and allow a project-level style profile to select sensible defaults.

### 12.3 Depth and sorting

Use a reliable modern depth strategy as the default. Provide optional retro-style sorting/ordering behavior only where it is useful and tested. Do not implement inaccurate sorting merely to claim hardware authenticity.

### 12.4 3D presets

At minimum:

- `authentic-3d-retro`
- `clean-3d-retro`
- `enhanced-3d-retro`

Every preset must resolve to explicit parameters and be serializable in project settings.

## 13. Shared renderer backend strategy

WebGPU is primary and WebGL2 is the fallback.

Both backends must implement the same observable renderer contract for 2D and 3D. It is acceptable for implementation details to differ, but project content and engine commands must not depend on a particular backend.

At runtime:

1. Detect WebGPU support and required features.
2. Attempt WebGPU initialization.
3. Fall back to WebGL2 when unavailable or initialization fails.
4. Expose active backend and supported features through diagnostics.
5. Emit a warning for every capability degradation.
6. Do not silently claim that an unsupported feature is active.

Golden tests must cover both renderers where the environment supports them.

---

# Part V — Characters, animation and content tools

## 14. Lightweight 2D character tools

The editor should provide essential 2D character workflows without becoming a full pixel-art application.

Initial capabilities:

- Import sprite sheets.
- Slice frames using grid or custom rectangles.
- Define pivots and collision bounds.
- Create named animation clips.
- Preview clips at configurable speeds.
- Set loop/once/ping-pong behavior.
- Add animation events/markers.
- Organize clips by character.
- Preview character movement and animation state changes.

Later capabilities may include a simple pixel editor, onion-skin preview, palette editing and basic 2D bone animation. Treat these as staged features; do not block the first usable 2D workflow on them.

All sprite and animation data must be accessible via the command API.

## 15. Lightweight 3D character and model tools

The objective is simple low-poly game asset creation, not replacement of Blender.

### Initial capabilities

- Create primitive meshes: cube, plane, sphere, capsule, cylinder and low-poly variants.
- Transform, duplicate, group and parent objects.
- Assign simple materials and vertex colours.
- Create a character from separate low-poly body-part meshes.
- Define a skeleton/bone hierarchy.
- Attach rigid body parts to bones.
- Import glTF/GLB characters and animations.
- Create animation clips and preview them.

### Staged capabilities

- Basic vertex/face editing.
- Merge primitives into a simple mesh.
- Basic skinning and weight assignment.
- Simple keyframe animation authoring.
- Animation state transitions.
- Retargeting only if a clearly scoped, reliable implementation is justified.

Do not start with advanced sculpting, full mesh topology editing or sophisticated weight-paint brushes. Establish a small useful workflow first.

### Character API requirements

Agents must be able to:

- Create primitive meshes.
- Create and parent character parts.
- Create skeletons and bones.
- Attach meshes to bones.
- Assign or edit basic weights where supported.
- Create animation clips and keyframes.
- Set animation state and preview playback.
- Query bounds, bone hierarchy, clip duration and current pose.

These operations must have schemas and validation; do not expose arbitrary binary memory editing as the normal agent interface.

---

# Part VI — Simulation, scripting and runtime

## 16. Rust core

Use Rust edition 2024 and target `wasm32-unknown-unknown`. Prefer `no_std` with `alloc` where practical. Do not use Bevy or wgpu in the core.

Keep the FFI surface narrow and versioned. No panic may cross the FFI boundary. Use `panic = "abort"` for the release WASM profile. Use explicit C-compatible exports unless an ADR justifies another approach.

### 16.1 ECS and transforms

Choose a small archetype or sparse-set ECS. Evaluate dependencies through an ADR, including licence, bundle impact, maintenance and alternatives. Ensure entity IDs are stable and serialization is deterministic.

### 16.2 Simulation

Use fixed-step simulation. Separate simulation time from render time. Rendering interpolation must not mutate simulation state. Use seeded PRNG and deterministic system/entity iteration. Do not read wall-clock time inside deterministic simulation.

Define explicit behavior for pauses, time scaling, fixed-step accumulation and overload. Define how replay captures simulation configuration.

### 16.3 Collision and physics

For 2D, support rectangle, circle, capsule and polygon collision queries, triggers and practical arcade physics. For 3D, support AABB, sphere, capsule, raycasts, triangle-mesh queries and a kinematic capsule character controller.

Avoid introducing a heavyweight physics engine until measurements show that the in-house implementation is insufficient. Any dependency requires an ADR and WASM size/performance measurements.

### 16.4 Animation runtime

Support sprite-frame animation and 3D skeletal/vertex animation. Animation evaluation must be deterministic and integrated with fixed-step state. Animation events must be delivered in a documented order.

### 16.5 Input

Use an action-based input system. Initial actions may include move, look, interact, jump, attack, confirm, cancel and pause. Map keyboard, gamepad and touch to actions. Allow project-specific mappings and expose current/pressed/released states to scripts.

### 16.6 Audio

Use Web Audio for browser playback. The core may generate compact audio commands and manage deterministic playback state. Support sound effects, music, volume groups, spatial settings for 3D and basic 2D panning. Stream long music where practical.

## 17. Gameplay scripting

Gameplay scripts use TypeScript in a Worker. Publish a stable `retro32.d.ts` as the authoritative contract.

The scripting API should expose typed modules for:

- `world` and entity queries.
- `input`.
- `time` and simulation tick.
- Seeded `rng`.
- `audio`.
- `animation`.
- `assets`.
- `physics2D` and `physics3D` or a well-defined unified query surface.
- `ui`.
- Project save data where enabled.
- Events and logging.

Scripts must not access the DOM, editor internals, parent window, cookies, browser storage, arbitrary network APIs, wall-clock time or unseeded randomness.

Define lifecycle methods, nullability, error behavior, capabilities and execution budgets. Example lifecycle:

```typescript
import { Behavior, world, input, audio, rng, time } from "retro32";

export default class PlayerController extends Behavior {
  onStart() {}

  onUpdate(dt: number) {
    // Use only the documented deterministic game API.
  }

  onTriggerEnter(other) {}
  onTriggerExit(other) {}
  onDestroy() {}
}
```

Type-check and validate scripts before runtime execution. Provide actionable diagnostics with file, line, column and error code.

## 18. Sandbox and runtime isolation

The editor and game runtime must use different origins. The editor must never evaluate project scripts.

Use a sandboxed iframe with the minimum permissions required. Any use of `allow-same-origin` must be justified by the runtime being hosted on a distinct origin from the editor; do not rely on iframe sandboxing alone as the security boundary.

Use strict CSP and restrictive Permissions Policy. Disable camera, microphone and geolocation by default. Restrict network access to none unless a project declares a specific capability and the user approves it. Do not share editor cookies or storage with the runtime origin.

Gameplay Workers must have:

- A per-frame execution budget.
- Watchdog termination.
- Memory limits where enforceable.
- Entity and resource limits.
- Message rate and size limits.
- Schema validation on every boundary message.
- Clear timeout and crash diagnostics.

Avoid SharedArrayBuffer and threaded WASM in the first version unless an ADR demonstrates a clear benefit that justifies cross-origin isolation complexity.

---

# Part VII — AI-friendly development and fast testing

## 19. One command API for everyone

The visual editor, automated tests and external agents must call the same typed command layer.

Use a JSON-RPC-style request/response contract. Every command has a JSON Schema in `protocol/commands/` and is discoverable through `api.describe`.

Every mutation must:

- Validate parameters before changing state.
- Be atomic or explicitly report partial behavior.
- Return the new project revision.
- Support optimistic concurrency through `ifRevision`.
- Be represented in the command log for undo/redo where appropriate.
- Enforce permission checks.

Destructive project operations and overwrites require explicit human confirmation.

## 20. Command groups

### Project

- `project.open`
- `project.save`
- `project.validate`
- `project.export`
- `project.getSettings`
- `project.setSettings`

### Scene and entities

- `scene.list`
- `scene.get`
- `scene.query`
- `scene.snapshot`
- `scene.diff`
- `entity.create`
- `entity.delete`
- `entity.duplicate`
- `entity.reparent`
- `component.get`
- `component.set`
- `component.remove`
- `commands.batch`

### 2D assets and authoring

- `sprite.import`
- `sprite.slice`
- `sprite.get`
- `sprite.setFrameMetadata`
- `animation2D.create`
- `animation2D.setFrames`
- `animation2D.preview`
- `tilemap.create`
- `tilemap.setCells`
- `tilemap.query`
- `parallax.set`

### 3D assets and authoring

- `mesh.createPrimitive`
- `mesh.import`
- `mesh.get`
- `mesh.setGeometry` where supported
- `character.create`
- `skeleton.create`
- `skeleton.addBone`
- `skeleton.query`
- `animation3D.create`
- `animation3D.setKeyframes`
- `animation3D.preview`

### Assets

- `asset.list`
- `asset.import`
- `asset.bake`
- `asset.report`
- `asset.validate`

### Scripts

- `script.list`
- `script.read`
- `script.write`
- `script.validate`

### Runtime and testing

- `runtime.run`
- `runtime.pause`
- `runtime.reset`
- `runtime.step`
- `runtime.input.inject`
- `runtime.state.get`
- `runtime.snapshot`
- `runtime.diff`
- `runtime.logs`
- `runtime.errors`
- `runtime.screenshot`
- `runtime.metrics`
- `runtime.assert`
- `replay.record`
- `replay.play`
- `test.run`

### Rendering

- `render.getInfo`
- `render.getParams`
- `render.setPreset`
- `render.setParam`

Do not implement every listed method in Phase 0 or Phase 1. This is the target API surface. Implement methods in the relevant phases and keep `api.describe` accurate about what is actually available.

## 21. Fast AI testing — a core differentiator

Do not design the agent workflow around screenshots or repeated full application reloads.

### 21.1 Structured state first

Agents should be able to inspect:

- Entity existence and IDs.
- Parent/child relationships.
- Transform values.
- Component values.
- Active scene and camera.
- Animation clip and playback state.
- Physics body state.
- Script validation status.
- Runtime errors and warnings.
- Frame number and simulation tick.
- Deterministic state hash.

Provide filtered queries and compact responses. Avoid returning full project files when a narrow query is enough.

### 21.2 Deterministic stepping and input

Support:

- Reset with a seed.
- Step exactly N simulation frames.
- Inject a timestamp-free action sequence expressed in simulation ticks.
- Query state after a step.
- Record and replay the same input sequence.

Define the input sequence format and behavior precisely. Never use wall-clock timestamps to drive deterministic replays.

### 21.3 Assertions and test harness

Provide a small test interface that can assert conditions such as:

- Entity exists.
- Entity transform is within tolerance.
- Component has expected values.
- Animation reaches a named state.
- Player enters a trigger.
- Runtime has no uncaught errors.
- State hash matches an expected value.
- Frame-time or memory budget is not exceeded, where measurable.

Return concise structured pass/fail results with evidence and failure context.

### 21.4 Batch operations and incremental updates

Support a `commands.batch` operation with validation and clear transaction semantics. It should reduce round trips for routine scene construction while preserving atomicity and useful per-command errors.

Support incremental updates for scripts, tilemap cells, component data and asset metadata. Avoid restarting the whole runtime when a hot-reloadable change can safely be applied.

Do not introduce hot reload where it would invalidate deterministic state or create unclear lifecycle behavior. Document reset requirements per command.

### 21.5 Screenshots on demand

`runtime.screenshot` should support small diagnostic sizes and return metadata including frame number, render backend and state hash. Screenshots are for visual checks, not the default way to query game state.

### 21.6 Performance isolation

Agent commands must not run inside the frame-critical render loop. The runtime should process inspection requests at defined safe points or through immutable snapshots. Instrument command latency and ensure diagnostics do not cause significant frame drops.

## 22. MCP relay

Expose implemented command methods as MCP tools using their schemas.

Requirements:

- Short-lived pairing code.
- Authenticated session.
- Explicit permission scopes: `read`, `edit`, `run`, `export`.
- Human confirmation for destructive actions.
- Rate limits and message-size limits.
- Session expiry and revocation.
- Audit log for mutations.
- No persistent project data stored by the relay.
- No AI-provider-specific dependency in the editor or runtime.

The editor should initiate the connection to the relay. The relay is a bridge, not the project database.

Headless mode must be usable in local CI without the visual editor. The MCP relay is not required for local runtime tests.

---

# Part VIII — Project format, editor and asset pipeline

## 23. Project format

Use versioned, schema-validated JSON for editable project data, with baked binary assets for runtime efficiency.

Suggested structure:

```text
project.json
scenes/
  main.scene.json
  menus.scene.json
prefabs/
  player.prefab.json
assets/
  manifest.json
  sprites/
  atlases/
  tilesets/
  meshes/
  textures/
  animations/
  audio/
scripts/
  player/
  enemies/
  systems/
```

Project settings include:

- Schema version.
- Engine version.
- Project name and identifier.
- Project mode: 2D, 3D or hybrid.
- Entry scene.
- 2D virtual resolution and display aspect ratio.
- 2D rendering profile.
- 3D rendering profile.
- Input mappings.
- Asset import defaults.

Requirements:

- Stable IDs.
- Predictable key ordering.
- Human-readable text where practical.
- Migrations for every schema bump.
- Validation before loading.
- No secrets in project files.
- Clear errors for missing or incompatible assets.

## 24. Editor architecture

Build an installable mobile-first PWA. Choose Preact, Solid or Svelte through an ADR. Avoid a heavy desktop-style UI framework.

### Main editor areas

- Project and scene navigation.
- Hierarchy.
- Viewport with 2D/3D modes.
- Inspector.
- Asset browser.
- Sprite and animation tools.
- Tilemap tools.
- Basic 3D primitive/character tools.
- Script editor.
- Console and diagnostics.
- Play/pause/step controls.
- AI connection/status panel as an optional control surface.

### Mobile layout

- Viewport receives priority.
- Panels use bottom sheets or compact drawers.
- Touch targets at least 44 CSS pixels.
- Essential edit and play workflows usable without a mouse.

### Desktop layout

Use responsive side panels and dockable regions where this does not add excessive complexity.

### Editor data flow

The editor must call the command layer. UI components must not create parallel mutation logic. Undo/redo, AI calls and manual actions should share the same command log and revision model.

### Storage

Use OPFS first and IndexedDB fallback. Autosave safely. Support project import/export as ZIP. Validate paths and archive sizes to prevent traversal and decompression abuse.

### Code editor

Load CodeMirror 6 lazily. Provide TypeScript highlighting, diagnostics, script validation and API types. Keep it out of the initial editor bundle where possible.

## 25. Asset pipeline

### 25.1 2D assets

Import PNG and supported image formats. Provide:

- Sprite sheet slicing.
- Atlas packing.
- Frame metadata and pivots.
- Palette extraction/quantization options.
- Optional dithering.
- Tile-set creation.
- Bitmap font import or authoring path.
- Compressed and runtime-ready texture formats supported by both backends.

### 25.2 3D assets

Import glTF/GLB and OBJ initially. Bake to compact `.r32mesh`, `.r32tex`, `.r32mat` and `.r32anim` formats as needed.

Support:

- Quantized positions where suitable.
- Compact UVs.
- Vertex colours.
- Indices and primitive topology.
- Optional normal data for enhanced lighting.
- Animation and skeleton metadata.
- Material references.

Do not discard information required by an enabled rendering mode. Define import presets for authentic retro and enhanced output.

### 25.3 Audio

Support WAV and OGG import, resampling, simple conversion and streamed music where practical. Define a browser-compatible playback format and document codec trade-offs.

### 25.4 Asset report

`asset.report` should provide:

- Source and baked size.
- Texture memory estimates.
- Sprite count and atlas usage.
- Tilemap size.
- Mesh vertex and triangle counts.
- Animation duration and keyframe counts.
- Approximate draw calls/batches.
- Warnings against project budgets.

Use warnings for optimization guidance; reject only malformed, unsupported or unsafe content.

---

# Part IX — Quality, security and verification

## 26. Performance philosophy and budgets

Performance targets are measured goals, not assumed facts. Establish named reference devices and repeatable methods before claiming success.

Initial targets to validate and refine:

| Metric | Initial target |
|---|---:|
| Core WASM | <= 500 KB Brotli by end of core phase |
| Runtime + renderer JS | <= 180 KB Brotli, excluding editor and optional tools |
| Initial editor JS | <= 250 KB Brotli, excluding lazy code editor |
| First playable frame | <= 3 seconds on defined mid-range reference phone and network profile |
| 2D profile | 60 FPS at agreed virtual resolution on reference phone |
| Authentic 3D profile | 60 FPS at 320x240 internal resolution on reference phone |
| Enhanced 3D profile | >= 30 FPS on reference phone |
| Total game tab memory | Target under 300 MB on reference phone |

If targets are not met, report measured results, identify the bottleneck and recommend a measured trade-off. Do not hide performance regressions by changing the test device or method.

Define device models, OS/browser versions, warm/cold start procedure, network profile, test scenes and measurement tools in `tests/devices.md`.

## 27. Security checklist

Re-check at every phase:

- Editor and runtime are separate origins.
- Editor never evaluates project scripts.
- Runtime has strict CSP and minimal permissions.
- Every message is schema-validated, size-limited and rate-limited.
- Worker loops are terminated by watchdog.
- Runtime memory, entity count and message rate are bounded.
- Asset import is size-limited and hardened.
- ZIP extraction blocks path traversal and archive bombs.
- No arbitrary network access without explicit capability.
- No editor cookies or storage exposed to game scripts.
- MCP pairing is authenticated and short-lived.
- MCP permissions are enforced server-side.
- Destructive operations require confirmation.
- Mutating operations are auditable.
- Dependency versions and licences are reviewed.
- Secrets never enter game exports or project assets.

Security controls must not be removed to make a demo work. Escalate unresolved security boundary questions to the human.

## 28. CI and automated tests

### Core tests

- Rust unit and property tests.
- Deterministic simulation tests.
- Math and collision tests.
- Serialization/migration tests.
- Resource lifetime tests.

### Frame-packet tests

- Rust writer to TypeScript reader conformance.
- Shared test vectors for both 2D and 3D passes.
- Bounds, offset, alignment and invalid-resource tests.

### Renderer tests

- 2D golden images.
- 3D golden images.
- WebGPU and WebGL2 coverage where supported.
- Integer scaling and aspect-ratio tests.
- Sprite sorting and alpha tests.
- Fallback and capability-warning tests.

### Script/runtime tests

- Type checking.
- Worker lifecycle.
- Watchdog/infinite-loop containment.
- Message validation.
- Capability restrictions.

### AI/headless tests

- Agent creates a simple 2D scene.
- Agent creates a simple 3D scene.
- Agent writes and validates a script.
- Agent runs exact frame steps and injects input.
- Agent asserts expected state.
- Agent captures a screenshot only when requested.
- Agent reproduces a recorded bug with replay.

### Import/export tests

- Valid and malformed sprite sheets.
- Valid and malformed glTF/GLB/OBJ files.
- ZIP traversal and oversized archive tests.
- Project schema and migration tests.
- Exported game opens without the editor or AI service.

### Device tests

Maintain manual tests for real iPhone Safari, Android Chrome and desktop browsers. Headless results cannot prove real GPU and touch behavior.

---

# Part X — Development plan

## 29. Phased roadmap

Build in small vertical slices. Each phase has explicit exit criteria and requires review before the next phase, except for the initial Phase 0 plus Phase 1 authorization below.

### Phase 0 — Foundations

Deliver:

- Monorepo/workspaces.
- Rust WASM build.
- TypeScript build and lint/test setup.
- CI pipeline.
- Size reporter.
- ADR template.
- `docs/STATUS.md`.
- `docs/architecture.md`.
- `docs/credits.md`.
- `docs/backlog.md`.
- Initial project schemas and empty valid 2D, 3D and hybrid examples.
- Device test plan.

Exit: clean CI, Rust compiles to WASM, size is reported and example projects validate.

### Phase 1 — Dual rendering proof

Deliver a minimal but genuine vertical slice for **both** 2D and 3D.

2D:
- Versioned 2D frame-pass specification.
- Sprite quad rendering.
- Sprite atlas/frame lookup.
- Pixel-perfect virtual canvas.
- Nearest-neighbour upscale.
- Basic layer ordering.
- One sprite animation demo.
- WebGPU and WebGL2 paths.

3D:
- Versioned 3D frame-pass specification.
- Mesh drawing from packet data.
- Camera and transform.
- Low-resolution offscreen target.
- Nearest-neighbour upscale.
- Vertex snapping.
- Affine interpolation control.
- Basic fog and colour quantization.
- WebGPU and WebGL2 paths.

Shared:
- Rust packet writer and TypeScript reader.
- Shared test vectors.
- Backend detection and fallback.
- Minimal demo page with 2D/3D mode selector.
- Golden-image tests.
- Real measurements and known-gaps report.

Exit: both 2D and 3D vertical slices render from validated frame packets, tests pass within documented tolerance, and fallback is verified where possible.

### Phase 2 — Shared engine core

Deliver:
- ECS.
- Scene/entity model.
- Fixed-step simulation.
- Deterministic PRNG and state hash.
- Transforms.
- Basic 2D and 3D collision.
- Input actions.
- Animation clock.
- Resource handles.
- Frame packet generation from engine state.

Exit: one simple 2D game and one simple 3D game run end-to-end through the core and renderer.

### Phase 3 — Runtime and scripting

Deliver:
- Isolated runtime origin.
- Sandboxed iframe.
- Script Worker.
- TypeScript API and `retro32.d.ts`.
- Execution and memory/message limits.
- Runtime logs/errors.
- Basic hot reload only where safe.

Exit: both sample games can execute gameplay scripts; adversarial tests pass.

### Phase 4 — Command API, headless testing and MCP

Deliver:
- Command schemas and API discovery.
- Project/scene/entity/asset/script/runtime commands.
- Batch commands and revision handling.
- Headless mode.
- State snapshots and diffs.
- Deterministic stepping and input injection.
- Assertions and replay.
- MCP relay and permissions.

Exit: an external agent can build and verify one small 2D game and one small 3D game without using editor UI clicks, except for required destructive confirmations.

### Phase 5 — Visual editor

Deliver:
- Project management.
- Hierarchy and inspector.
- 2D viewport and tools.
- 3D viewport and gizmos.
- Asset browser.
- Script editor.
- Console and play controls.
- OPFS/IndexedDB storage.
- Undo/redo.

Exit: a human can create, edit, play and save a simple 2D and 3D game in the browser.

### Phase 6 — Character and animation tools

Deliver:
- Sprite sheet slicing and animation editor.
- Tilemap and parallax editor.
- Primitive-based low-poly modeling.
- Modular character assembly.
- Basic skeleton/bone hierarchy.
- Basic keyframe and clip editor.
- Character preview.
- Agent commands for all supported operations.

Exit: a user can create a basic animated 2D character and assemble/animate a basic low-poly 3D character without leaving the browser, within the defined feature scope.

### Phase 7 — Export and templates

Deliver:
- Static game export.
- Runtime packaging.
- Asset manifest and hashes.
- 2D arcade template.
- 3D low-poly template.
- Hybrid template if stable.
- Documentation.

Exit: exported games run without editor or AI connection.

### Phase 8 — Beta and optimization

Deliver:
- Mobile usability tests.
- Accessibility review.
- Performance tuning.
- Crash/diagnostic handling.
- Security review.
- Compatibility fixes.

Exit: agreed performance and reliability targets are met or deviations are explicitly accepted.

## 30. Initial authorization

The initial assignment is **Phase 0 followed by Phase 1**, including a minimal vertical slice for both the 2D and 3D renderers.

Do not start Phase 2 until the human has reviewed the Phase 1 report and explicitly approved continuation.

---

# Part XI — Instructions to the coding agent

## 31. First inspect the repository

Before editing:

1. Inspect the repository structure.
2. Read the README and existing architecture notes.
3. Inspect current Git status and uncommitted changes.
4. Identify existing Rust, TypeScript, build, test and CI infrastructure.
5. Check installed toolchain versions.
6. Identify existing implementations that can be reused.
7. Compare the repository with this architecture and report meaningful differences.

Do not assume the repository is empty. Do not overwrite or delete existing user work merely to match the proposed structure.

## 32. Plan before implementation

For each phase, provide a short plan containing:

- Objective.
- Files/modules expected to change.
- Contracts to define first.
- Implementation order.
- Tests to run.
- Assumptions.
- Important risks or decisions.

Do not ask the human routine questions already answered by this document. Ask only when a choice is costly to reverse, changes product scope, or creates material security risk.

## 33. Implement in vertical slices

Prefer one working end-to-end path over broad scaffolding. For example, render one sprite and one low-poly mesh from the same versioned frame-packet protocol before adding advanced features.

Do not mark a feature complete because a file, interface or placeholder exists. A feature is complete only when it is integrated and verified against its acceptance criteria.

## 34. Verification rules

Run actual commands for formatting, lint, type checking, builds, tests, schema validation and relevant security checks.

Never invent or estimate test outcomes, FPS, memory, bundle sizes, WASM sizes, browser support or device validation.

When a test cannot run, report:

- What was attempted.
- Why it could not be run.
- What remains unverified.
- The manual verification required.

Keep automated, simulated and real-device results separate.

## 35. Git rules

Use small reviewable commits and conventional commit messages. Inspect diffs before committing. Do not force-push, rewrite shared history, amend unrelated commits or discard uncommitted user work. Do not commit credentials, secrets or generated files accidentally.

## 36. Dependency rules

Before adding a dependency, document its purpose, licence, transitive footprint, maintenance status, compatibility, security implications and alternatives. Prefer small dependencies and browser-native APIs where practical.

## 37. Documentation rules

Keep these files current:

- `docs/STATUS.md`: current phase, completed work, test results, measurements, risks and next approved step.
- `docs/architecture.md`: implemented architecture and important data flows.
- `docs/adr/`: decisions that change approved architecture.
- `docs/backlog.md`: out-of-scope ideas.
- `docs/credits.md`: references and inspiration.

Do not let the master prompt claim that something exists when it is only planned. The status document must describe reality.

## 38. Required end-of-task report

After each task, report:

1. Summary of changes.
2. Why they were made.
3. Files/modules affected.
4. Commands executed.
5. Build and test results.
6. Measured sizes and performance, when relevant.
7. Security implications.
8. Known limitations and unverified items.
9. Risks.
10. Recommended next step.

At phase completion, include a pass/fail/not-verified table for every exit criterion and link each claim to evidence such as test output, screenshots, measurement reports or documentation.

## 39. Final instruction

Build retro32 as a genuinely useful, lightweight browser game engine, not as a mockup or a collection of unconnected tools.

The same engine must support Neo Geo-inspired 2D arcade games and PS1-era-inspired low-poly 3D games. Both must be usable through a human visual workflow and an external AI workflow.

Keep the 2D and 3D rendering systems specialized, the engine services shared, the runtime isolated, the AI interface external, and testing fast and structured.

When choosing between more features and a smaller verified implementation, choose the smaller verified implementation.

Do not claim completion without evidence. Stop after the authorized phase and wait for human review.

---

# Technical inspiration references

These references are for understanding visual and historical characteristics only. They are not instructions to emulate hardware or copy source code.

- Neo Geo MVS hardware overview and display characteristics: https://www.system16.com/hardware.php?gid=18355&id=869
- Neo Geo MVS service-manual overview of sprites, backgrounds and colour: https://retronik.silicium.org/DOCUMENTS/Arcade/SNK/SNK%20Neo%20Geo%20MVS%20Upright%20Service%20Manual%20%28Electrocoin%29.pdf
- PlayStation graphics architecture, texture mapping, Gouraud shading and dithering: https://www.copetti.org/projects/consoles/playstation/
- Additional PlayStation texture-mapping discussion: https://pikuma.com/blog/how-to-make-ps1-graphics

**Reminder:** Use these only as visual/technical references. retro32 is a modern browser engine with its own architecture, formats and APIs.
