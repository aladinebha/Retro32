# Backlog

Ideas and deferred work that are outside the approved scope of the current
phase. Nothing here is implemented unless `docs/STATUS.md` says so.
Additions the person has approved for the roadmap (such as the story
authoring tools) are tracked in `docs/roadmap.md` instead.

## Renderer

- `PASS_2D_TILEMAP`: a reserved pass kind. Tile maps exist (Phase 6, [ADR 0024](adr/0024-tile-maps-and-parallax.md)) and are drawn as sprites; a pass of
  their own would only pay for very large maps seen from far away.
- Tile maps: platforms that can be passed from below, turned and mirrored tiles, tiles that choose themselves by their neighbours.
- `PASS_UI_OVERLAY`, `PASS_DEBUG` payloads.
- Transparent palette entries in a look; palettes of a sheet that are looked up in the shader instead of being copies of the picture ([ADR 0057](adr/0057-palettes-and-tiles-that-move.md)).
- Opt-in scanline/CRT post-processing.
- Lower the quality by itself on a slow device (`Renderer.quality` can; nobody knows yet what is slow on a real phone, [ADR 0050](adr/0050-how-fine-a-picture-is-drawn.md)).
- Semi-transparent meshes in 3D (only particles can be; meshes have cut-outs).
- Optional retro depth-sorting strategy for 3D.
- Lights for each mesh (today the 8 nearest lamps are for the whole picture); shadows of lamps.
- Persistent render targets and non-zero `target`/`viewport` fields (split screen, render-to-texture).
- Hybrid passes with different resolutions sharing one presentation rectangle without stretching.
- Separate `UNIFORM` ring buffers per frame instead of one submit per pass on WebGPU.
- WebGL2 error checks outside capture frames (`getError` forces a GPU sync, so it only runs when capturing).
- Safe-area guides and subpixel camera mode for 2D.

## Figures and sprites

- glTF: shapes that morph, compressed meshes and textures, half-transparent materials, smooth curves kept as curves.
- Weights for movements that play over others, and movements that are added to others.
- Inverse kinematics, a handle for the end of a bone, curves in the timeline, the poses before and after in 3D.
- A painter for pixels: pictures are drawn in another program and brought in.
- Tiles that move with a delay from cell to cell.

## Cinematics

- A cinematic inside another one; playing slower or faster.
- Subtitles: a size that the player chooses, a dark field behind them, several languages.
- Moving several marks of the timeline together, copying them, and copying a track into another cinematic.
- The path of the camera and of whoever moves, drawn in the picture.
- Lines for the thirds and the safe area over the picture; a depth of field.

## Protocol and runtime

- Serialised resource-update channel for the isolated runtime (create/destroy messages, upload completion, failure reporting).
- Input: a rebinding UI; several gamepads and local multiplayer; showing key labels for the user's keyboard layout
  (`navigator.keyboard.getLayoutMap`) instead of `KeyboardEvent.code` names; gamepad vibration.
- A replay recorder on the games page, so replays can be captured from real play instead of written as input segments.
- `pnpm validate:projects` does not know the built-in asset source names; an unknown `builtin:*` source is only reported when
  the runtime binds assets.
- Names and durations for single frames of a sheet (pivots and solid parts are built, ADR 0022).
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
- Animation: keyframe tracks drive position, rotation about each axis and scale on each axis, and one clip can flow into the
  next. No skinning or vertex animation, no colour or visibility tracks, no layers (one clip per player at a time).
- Third-person camera collision and smoothing: the Gem Garden camera can pass into crates and pillars (visible in the golden frame
  `game-gem-garden-s450`).
- Sound (ADR 0038): recorded speech for the lines of a dialogue (by the line's
  id); sound at a place in a cutscene; a mixer with effects for each group; a view of the notes of a tune in the editor (its recipe is changed as text or by commands).
  Not tried: Firefox, Safari, phones. Known from their documentation: Safari before 18.4 cannot play OGG, and the switch on the side of an iPhone silences Web Audio.
- Done in Phase 3: the core caps live entities at 20,000 and spawns at 1,000 per step; `world.spawn` returns `undefined` beyond that.
- Entity storage beyond a few thousand entities (ADR 0005): sparse sets with dense arrays or archetypes behind the same API.
- Generate the TypeScript validator's semantic checks and the Rust loader's rules from one description, instead of keeping two
  implementations in parity by tests (ADR 0007).
- Replays name their project file and simulation settings but not the project's contents; recording a hash of the
  project would turn "the project changed" into a clear refusal instead of a state-hash mismatch.

- Text (`Text2D`, ADR 0026) is letters from a picture, left to right, without kerning. A game in Arabic, Hebrew, Chinese, Japanese or
  Hindi needs a sheet drawn for what it says, and right-to-left lines are not laid out. One pointer: no pinch, no two thumbs.
- Dialogues (ADR 0027): recorded speech for lines (sounds, music and a babbling voice are built), saving and loading in the middle of a story, holding a button to
  skip lines that were read before, a log of what was said, words in another colour inside a line, translations of a story, and a map of
  the passages drawn as boxes and arrows.
- An agent taps at a place (`press: [x, y]`). It has to work out where an entity is on the screen; `press: { entity: ... }` and the place on the screen in
  `runtime.inspect` would save it that.

## Project format

- Canonical serialiser with predictable key ordering (editor phase).
- A project near the limits (100 MB of pictures) has not been tried; playing it from the editor sends all pictures each time.
- A warning above 16.8 million pixels, which may be much for phones.
- The clip in the state hash by its id and not by its place, with a version of the hash in recorded games ([ADR 0037](adr/0037-recorded-games-and-versions.md)).
- Deleting the copy from before a conversion in the editor (today: with the project).
- A save that replaces most of a dialogue or a script asks nobody when its length stays the same.

## Tooling

- Hosted CI. The engine is on GitHub since 2026-12-27 (ADR 0064), but the checks still run only on a computer
  (ADR 0004); the GitHub Actions workflow from Phase 0 can be restored from commit `0eeb2e2`.
- Golden-image runs on real GPUs and on Firefox/Safari.
- Size budgets for the core and the runtime that fail `pnpm verify` when exceeded (the editor's first JavaScript has one).

## Scripting and isolation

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
- Done in Phase 4: games run for the command API in headless Chrome with the network cut off (ADR 0010). The scripts of `pnpm replay:wasm`,
  the unit tests and the compiler still run in the Node process with no lockdown, for projects the person trusts (security model, item 14).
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

## Command API, headless mode and agents (Phase 4)

Commands that the plan or the master prompt mention and that were not built:

- A command that moves an entity to another scene (`entity.duplicate` was added in Phase 5, for the editor), and a report of what uses an asset (`asset.usage`) before it is removed (the editor works the users out itself, from the project it holds; another client would need the command).
- `scene.snapshot` and `scene.diff` for authored scenes (today `runtime.snapshot` and `runtime.diff` compare the state of a running game; an authored scene is compared with `scene.get`).
- Importing 3D models (glTF). Pictures (`sprite.import`, ADR 0023) and sounds (`sound.import`, ADR 0038) are built.
- `project.export` (Phase 7) and the `export` scope has no commands yet.
- `render.*` commands (render settings preview, picture comparison against a stored image). `runtime.screenshot` returns a picture, but no command compares pictures; it also takes no size parameter and does not say the tick and the state hash the picture belongs to.
- Assertions on frame time and memory (a test cannot say "the step takes under 2 ms" or "the game holds under 64 MB"; `runtime.status` reports both for a person or an agent to read), and hot reload of a changed script into a running game (a script change today means `runtime.run` again).
- A denser replay check: replays hold a state hash every 60 steps and after the last step, so a deviation that is gone before the next hash is not seen (a mode that hashes every step, or every N, would show it).
- Remember the next entity id in `project.json`, so that an id is never given out again also after the project was saved and opened (today ids above the highest one that is left can be used again).
- `runtime.reset` (today: `runtime.run` again), a separate `input.inject` (inputs are parameters of `runtime.step`), `runtime.errors` and `runtime.metrics`
  (a failure is in `runtime.status`, memory and step time are in `runtime.status` and `runtime.step`).
- Real-time play for an agent (a game that keeps running while the agent thinks, with pause); today a game moves only when `runtime.step` says so.
- A batch cannot hold commands that act outside the project (`project.open`, `project.save`, `runtime.*`, `test.run`) or another batch.
- Running tests in parallel (they run one after the other; the exit scenario's five 3D tests take about two seconds).
- `replay.save` refuses when the project changed since the game started; a command that records again from a stored input list would remove the manual restart.
- A sandboxed runner on Node's `worker_threads` (rejected for now, ADR 0010).
- Several projects or several running games per host (one of each today).

The relay, the host and the MCP server:

- End-to-end encrypted sessions between host and agent, so that the relay need not be trusted, and resume tokens so that a restarted agent need not pair again (ADR 0011).
- A TLS setup guide and a test with the relay on another machine (all runs were on `127.0.0.1`).
- An approval prompt that shows a difference for overwrites (the prompt now names what would be lost, not a diff), and a way for the host to answer by request id from another place than the keyboard (the editor).
- Authentication of the `/host` side of the relay (anyone who can reach the relay can register as a host and fill its slots; a stranger gets no access to a project).
- A CPU or wall-clock budget per session (the memory watchdog and the per-call time budget exist), and tamper-evident audit logs.
- A cap on pairing attempts that does not let a client with many addresses stop all pairing (the global allowance of 30 wrong codes a minute does).
- Approvals in the editor (Phase 5) in place of the terminal; the terminal approval on Windows was written, not run.
- A real language-model agent run of the exit scenario, and runs with MCP clients of different makers. The scenario uses a scripted client and the official TypeScript SDK client was checked once outside the repository.
- The exit scenario takes about 80 seconds. The relay's rate limit turned the agent away on about four in ten of its attempts (108 of 277 in the 2D game, 146 of 360 in the 3D game; it waits as told and asks again), which is part of that time (how much was not measured). A client that paces itself would shorten it.
- Tests for the browser clients of the relay (the clients use the platform `WebSocket`, so they should run in a page, but only Node was used).

## Visual editor (Phase 5)

Planned for Phase 5 and not built (the Phase 5 report, section 8, and STATUS, "Not implemented", say the same):

- The storyboard and cutscene views of the roadmap (dialogues came in Phase 6, chapters in milestone 4).
- Boards with pictures among the notes of a project.
- The map of a story: an arrow from a quest begins at its card, and may pass behind another card.
- Importing the person's own models (pictures and sounds are built), and dragging an asset from the
  asset list into the viewport (an opened asset is put in the scene with **Add to scene** today).
- A history-list panel (undo and redo work, the list of steps is not shown), hot reload of a changed script into a running game,
  and an AI connection panel (the editor has no relay connection).
- A lock between tabs (Web Locks) so that two tabs cannot work on one project at the same time; today the editor notices a change made in
  another tab and asks, and "Save anyway" can overwrite the other tab's work.

Found by the review and the checks, and left open:

- Check a script beside `script.write` instead of holding the command queue for the length of the TypeScript check (review M5: 12 s for a
  183 KiB script on the author's machine, and every command waits).
- A retry timer for a save that failed (review L5 was half fixed: the bar says *Not saved* and the next change or Ctrl+S tries again, nothing
  tries again on its own, and the one-line fix to the message has no test of its own).
- A virtualised scene tree and asset list; a scene holds at most 10,000 entities, and the editor was timed to 83 entities by the
  author and 20,000 flat entities by the reviewer before that limit existed.
- Pick a 2D sprite by its pixels, not its rectangle; draw animations and HUD in the 2D view (the view copy leaves them out); let the 3D
  viewport use WebGPU where there is one (it forces WebGL2 today).
- Take the inspector's hints for unset values from the engine (they are a copy of the engine's defaults and are not generated from them).
- Make one 2D plus 3D game end to end in the editor and play it (the checks cover a 2D game, a 3D game and a phone-sized 2D game).
- Compare the runtime and editor origins by registrable domain (`runtimeOriginFrom` compares host names only) and run Play on a deployed
  origin over HTTPS; only `localhost` and `127.0.0.1` were run.
- Look through the editor check for other rows that read the page right after an action: two rows raced in the final runs (the gutter marker
  that CodeMirror draws one measure after the status line; a Delete button that is disabled while the library saves) and were fixed.
- A smaller compile worker (4,063,260 bytes, loaded only when a script is first edited or played).

## From milestone 8

- The sentences of a published game's page (Start, Sound, Try again) in words of the maker's own, and in more than six languages.
- Letters that are written from right to left.
- Recording a line with the microphone, in the editor.
- A warning for words that stand in a script and are shown to the player, because they cannot be translated.
- Movements of one figure from several files in `model.import`; `rotation` in `skeleton.attach`; a picture that says what glows on a model.
