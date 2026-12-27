# retro32 status

Last updated 2026-12-27. This file describes what exists today and how it
was verified. Plans are in [`roadmap.md`](roadmap.md) and the product vision
is in [`MASTER_PROMPT.md`](MASTER_PROMPT.md); neither of those is a claim
that something is built.

## Current phase

| Phase | State |
|---|---|
| 0 — Foundations | Done. CI is the local `pnpm verify` run ([ADR 0004](adr/0004-local-only-checks.md)). On GitHub since 2026-12-27 ([ADR 0064](adr/0064-public-engine-private-game.md)). |
| 1 — Dual rendering proof | Done; the person reviewed [`reports/phase-1-report.md`](reports/phase-1-report.md) and approved continuing on 2026-12-19. |
| 2 — Shared engine core | Done; the person reviewed [`reports/phase-2-report.md`](reports/phase-2-report.md) and asked to continue with the next phases on 2026-12-20. |
| 3 — Runtime and scripting | Done; the person asked to continue to Phase 4 on 2026-12-20. Report: [`reports/phase-3-report.md`](reports/phase-3-report.md). |
| 4 — Command API, headless testing and MCP | Implemented 2026-12-20 to the plan in [`plans/phase-4-plan.md`](plans/phase-4-plan.md), with deviations listed in the report; awaiting review. The exit criterion is met for the tool surface with a **scripted** client; no language-model agent has been tried. Report: [`reports/phase-4-report.md`](reports/phase-4-report.md); independent review and its dispositions: [`reports/phase-4/review.md`](reports/phase-4/review.md). |
| 5 — Visual editor | Implemented 2026-12-20 and 2026-12-21 to the plan in [`plans/phase-5-plan.md`](plans/phase-5-plan.md), with deviations listed in the report; awaiting review. The exit criterion ("a human can create, edit, play and save a simple 2D and 3D game in the browser") is met only for a **scripted** person in headless Chrome 158: a program made, played, saved, reopened and exported a 2D game, a 3D game and a 2D game on a phone through the editor's screens. **That is not a human test**; whether a person can do it is not known. Built: the app shell and storage (E1), the scene tree and inspector (E2), the 2D viewport (E3), play with the console (E4), the script editor (E5), the 3D viewport (E6), the asset browser (E7), ZIP export and import, the update bar, install, touch controls and a phone sweep (E8), the scripted-person scenario and copies of the build broken on purpose (E9), and an independent review whose 24 findings are all answered (E10); see the rows marked "Editor" under What works. Report: [`reports/phase-5-report.md`](reports/phase-5-report.md); the review and its dispositions: [`reports/phase-5/review.md`](reports/phase-5/review.md). |
| 6 — Character and animation tools, genre templates | Implemented 2026-12-22 to 2026-12-24 to the plan in [`plans/phase-6-plan.md`](plans/phase-6-plan.md), with deviations listed in the report; awaiting review. The exit criterion ("create and animate a 2D and a 3D character without editing raw source files") is met for a **scripted** person in headless Chrome 158, at a desktop size and at a phone size: a drawn figure and one of bones were brought in or made, given movements, and played. **That is not a human test.** Built: sprite sheets and the sprite editor (C1, C2), own pictures (C3), tile maps, parallax and painting levels (C4, C5), 3D characters (C6), the character editor (C7), texts and one pointer (G1), dialogues (G2), six templates (G3), the gallery (G4), and an independent review whose 12 findings are all repaired (C8). Report: [`reports/phase-6-report.md`](reports/phase-6-report.md); the review and its answers: [`reports/phase-6/review.md`](reports/phase-6/review.md). |
| Milestone 1 of the new direction — Solid ground | Implemented 2026-12-24 after the person chose "Yes, start milestone 1". Report with the evidence for every line of its acceptance list: [`reports/milestone-1-report.md`](reports/milestone-1-report.md). Two parts were taken out by the person on the same day and are **not done**: the test with 100 MB of pictures (with the copies of the editor that are broken on purpose), and test tiers of 5 and 12 minutes. |
| Milestone 2 — The instrument | Built 2026-12-24: the new interface of the editor. Nine of the eleven lines of its acceptance list are met, one in part (the text editor is larger than 60 KB), and the last is the person's: half an hour of use and a list of what annoyed them. **It is not finished before that list is answered.** Report: [`reports/milestone-2-report.md`](reports/milestone-2-report.md). |
| Milestone 3 — A game for others | Built 2026-12-25: saved games, long music, lost graphics, the page of a published game, publishing. Ten of the twelve lines of its acceptance list are met. **The last two are the person's**: a real phone and a real laptop, and somebody else who plays a game to its end. Report: [`reports/milestone-3-report.md`](reports/milestone-3-report.md). |
| Milestone 4 — The story on one page | Built 2026-12-25: chapters, quests and endings in the engine, their map, "Test from here", notes. Nine of the ten lines of its acceptance list are met. **The last is the person's**: finding what unlocks an ending in under a minute. Report: [`reports/milestone-4-report.md`](reports/milestone-4-report.md). |
| Milestone 5 — Atmosphere | Built 2026-12-25: looks for each scene (modern, PS1, Game Boy, and every part alone), lamps, shadows, particles, glow, grain, palettes, fades. Seven of the eight lines of its acceptance list are met. **The last is the person's**: the looks timed on a real phone and laptop. Report: [`reports/milestone-5-report.md`](reports/milestone-5-report.md). |
| Milestone 6 — Cinematics | Built 2026-12-25: scenes that play by themselves in 2D and 3D, the Cinematic Studio, one timeline for characters, sprite clips and cinematics. All lines of its acceptance list are met, by a **scripted** person. Report: [`reports/milestone-6-report.md`](reports/milestone-6-report.md). |
| Milestone 7 — Characters | Built 2026-12-26: figures from Blender (glTF) with preview and bringing in again, bodies that bend on both graphics systems, things in the hand, movements over movements, figures saved as files for Blender, palettes, tiles that move, the frames before and after. **The last line of its acceptance list is the person's**: a figure from Blender that walks in a game within ten minutes. Report: [`reports/milestone-7-report.md`](reports/milestone-7-report.md). |
| Milestone 8 — Long games | Built 2026-12-27: scenes that bring what they need and let go of what is far away, languages, recorded voices, scripts that share code. Both lines of its acceptance list are met on a computer without a graphics card; **the reference laptop is the person's**. Report: [`reports/milestone-8-report.md`](reports/milestone-8-report.md). |

**Next step:** what only the person can do: half an hour with the new editor and a list of what annoyed them (milestone 2), a published game measured on a phone and a laptop, and given to
somebody else (milestone 3), the map of a story (milestone 4), the looks timed on the same devices (milestone 5), and a figure of their own from Blender (milestone 7). The first large game with this engine is made in a repository of its own. Sound
([sound.md](sound.md)) was only measured; nobody has listened to it yet.
What the exit criteria of Phases 4 to 6 still need, and no program can supply: a person who opens the editor (`pnpm serve`, then
`http://127.0.0.1:8032/editor/` in Chrome) and makes a small game by hand, and an AI client tried on `retro32 mcp <folder>`.

## What works

| Area | What exists | Verified by |
|---|---|---|
| Frame packet 4.0 | Spec (`protocol/frame-packet.md`); Rust writer that refuses out-of-range values; TypeScript validator with renderer budgets; accessors, dumper, reference encoder; 5 shared test vectors | Rust tests; 85 protocol tests including 71 single-defect rejections and 5,000 random corruptions |
| 2D sprites, retro 3D, hybrid, backends | Unchanged since Phase 1: atlas sprites on a 320×224 virtual canvas; low-resolution 3D with vertex snapping, affine textures, Gouraud lighting, fog, quantisation and dither; WebGPU first with WebGL2 fallback | 14 Phase 1 golden images (0.0000% difference), 10 style checks, 5 fallback and 2 resource checks |
| Engine core | `core/crates/engine` (`no_std` + `alloc`): entities with stable IDs, never reused within a session; sorted component stores; parent hierarchy; 2D and 3D world transforms. Added in Phase 3: `Script` components, prefabs, game variables, caps (20,000 live entities, 1,000 spawns a step), and the script call interface (`script.rs`, `vars.rs`): a JSON request dispatcher over a property table, run in a two-part step | 64 unit tests, 23 world tests, 5 scripting tests; the parts of Phase 6 have their own files (characters 19, sheets 7, stories 21, texts 10, tiles 16) |
| Project loading | Strict JSON parser and loader in the core, with JSON-pointer paths in errors and limits (16 MiB, 10,000 entities a scene, nesting depth 64). Phase 3 adds the asset kind `script`, the `Script` component with checked `props`, and `prefabs` (all optional, so schema version 1 files stay valid) | 9 hostile-input tests; parity tests: the Rust loader and the TypeScript validator accept the same 13 examples, 5 test games and 8 valid fixtures and reject the same 95 invalid ones, each for its own reason |
| Simulation | Fixed step at the project rate, documented step order (`architecture.md`), own deterministic math, PCG32 random numbers, FNV-1a state hash | 10 recorded games (four of them also with the Phase 2 Rust rules); hashes identical in the native build, in WebAssembly in Node and in WebAssembly in Chrome on both backends. The scripts and the Rust rules also give the same world hash at each of 2,026 steps |
| Input actions | Buttons (down, pressed, released; presses latched until the next step) and two axes (`move`, `look`); keyboard (`KeyboardEvent.code`), standard gamepads and an on-screen touch stick and buttons | Runtime input tests; 7 interactive checks in Chrome (the loop runs, move, jump, pause, resume, touch stick, clean console) |
| Collision | 2D rectangles and circles, 3D boxes and spheres; solid and trigger colliders with enter/exit events; raycasts; kinematic character controllers | World tests |
| Animation clock | Sprite frame clips and keyframe tracks (position, rotation about each axis, scale); tracks may move entities below the player by name, keys are joined straight, in a smooth curve or in steps, and one clip can flow into the next; authored clip events and clip-finished events | World tests; a replay with three characters whose hashes are the same in the native core and in WebAssembly |
| Resource handles and packets | Project assets become handles that `bindAssets` turns into renderer resources; packets built from world state with render-only interpolation | World tests; 12 game golden images |
| **Gameplay scripts** | TypeScript behaviors attached to entities (`onStart`, `onUpdate`, `onTriggerEnter`/`Exit`, animation callbacks, `onDestroy`), written against `protocol/scripting/retro32.d.ts` (contract version 1) with the modules `world`, `input`, `time`, `rng`, `math`, `physics`, `vars`, `log`. Compiled and type-checked by `tools/src/script-compiler.ts` (bans forbidden globals, imports of anything but `"retro32"` and other scripts, `Promise` and async functions; diagnostics with file, line and column; source maps). Guide: [`scripting.md`](scripting.md) | 45 scripting tests and the compiler's tests in `tools/`; both sample games run on scripts; the scripts reproduce the Rust rules at every step of 4 replays |
| **Script Worker and lockdown** | The core and the scripts share one module Worker. Before any script loads, the Worker's global object is reduced to an allow-list and the language, the iterators and the host's classes are frozen; if that fails the Worker refuses to run scripts. Limits: 20,000 engine calls a step, 250 ms of callbacks, 1.5 s watchdog with `terminate()`, the declared game variables, log, message and size limits. Source-mapped errors and logs | Unit tests; the adversarial suite below |
| **Isolated runtime origin** | The shell page (`127.0.0.1:8032`) frames the runtime page (`localhost:8033`) in `sandbox="allow-scripts allow-same-origin"`. Content Security Policies on the runtime page, on the Worker and its game files, and on the shell; Permissions-Policy; `nosniff`, `no-referrer`, `no-store`, CORP and COOP; a heartbeat that reports a silent frame. Four validated message boundaries (page to Worker, Worker to page, shell to runtime page, runtime page to shell; [`protocol/runtime-messages.md`](../protocol/runtime-messages.md)) | Adversarial suite; 12 header checks; the shell refuses a runtime on its own host |
| **Hot reload** | "Reload scripts" swaps compiled scripts at a step boundary in the same Worker, keeps entities and variables, marks the run as changed, and leaves the old scripts running if the new ones fail to load | 9 hot-reload rows in the adversarial suite. Not deterministic by design; replays and tests never use it |
| Games page | `demo/play.html` (the shell) with game, backend and speed selectors, Pause, Step, Restart, Reload scripts, Dump packet, a script log and error panel; keyboard, gamepad and touch controls | 13 interactive checks in Chrome that drive the shell and the framed game; [screenshot](reports/phase-3/games.png) |
| **A character from above** (Phase 6, [ADR 0028](adr/0028-a-character-seen-from-above.md)) | `CharacterController2D.view`: `"side"` (as before) or `"top"`: the stick walks in all directions, two keys at once are not faster, nothing falls or jumps, and a character that only just touches a corner slips around it | Rust: three tests in `world.rs`; a good and a bad example project that the engine and the schema both judge; the 24 recorded games that were there before give the same hashes |
| Sample games | Coin Run (2D platformer: 8 coins and a flag) and Gem Garden (3D: 6 gems, crates and platforms, 2D HUD); project files and TypeScript scripts in `examples/`. The Phase 2 Rust rules stay in `core/crates/samples` behind the `reference-rules` feature, in test builds only | Replays clear both games and test falling and respawning; golden frames at three steps of each game on both backends |
| **Sprite sheets with frames and clips** (Phase 6, C1) | An atlas is cut by a grid or by a rectangle for each frame, and holds the pivot and the solid part of its frames and the animation clips that every entity on it can play. A clip loops, plays once (and may name the clip that follows) or plays there and back. 9 commands: `sprite.get`, `sprite.slice`, `sprite.setFrameMetadata`, `animation2D.create`, `.setFrames`, `.rename`, `.delete`, `.preview`, and `asset.rename`. The solid part is data only: nothing collides with it yet. [ADR 0022](adr/0022-sprite-sheets-frames-and-clips.md) | 7 core tests; 12 broken and 1 good project judged the same by both loaders; 9 tests of the commands, one of which plays 6 clips for 300 steps in the core and compares each frame with the tools' arithmetic; the old replays keep their hashes |
| **State inspection** | `inspect`, a read-only operation of the Rust core (`inspect.rs`), returns entities, components with values, variables, status and events as JSON with filters, paging and a byte budget; the Worker carries it as a validated message. It needs no export of its own | 8 Rust tests; read through the commands in the exit scenario |
| **Sound** ([sound.md](sound.md), [ADR 0038](adr/0038-the-game-decides-what-is-heard.md)) | The core keeps the list of what is heard (32 voices, places in 2D and 3D, music and ambience that go over into the next, five groups with a loudness, the echo of a scene); the page plays it with Web Audio after the first press. Sounds are recipes (waves and notes, 34 to start from) or WAV, MP3 and OGG files. The script module `audio`, the component `SoundSource` (also on events of animations), steps of a story, voices of characters; 7 commands (`sound.*`). In the editor: listen, add, change, drop files in, music of a scene, sounds on events, volume while playing. All ten example games have sound; there is no sound file in any of them | Rust tests; `sound-*.test.ts`, `listener.test.ts`, `example-sounds.test.ts` (listens to every recorded game: which sounds began, never more than 16 at once); `pnpm sound:check` (24 rows measured in Chrome); `pnpm editor:check`, group `sounds` (15). Not listened to by a person; only Chrome |
| **Project format 2** (milestone 1) | A project is a folder: `project.json`, and a file for every scene, dialogue and prefab; pictures are stored by what they hold. A save writes what is different and is finished by whoever opens the project next when it was cut off. Projects of version 1 are converted when they are opened, and the first save keeps their old files; a newer version is refused with a sentence. The same store serves disks, the browser and ZIP files. [ADR 0032](adr/0032-a-project-in-many-files.md), [ADR 0033](adr/0033-pictures-are-stored-by-what-they-hold.md) | `folder-store.test.ts` (saves cut off before every write), `old-projects.test.ts` (24 old states of projects and 18 of today), `old-games.test.ts` (18 recorded games and 38 tests of 12 old projects), `scale/save.test.ts`; `pnpm editor:check`, groups `storage` and `zip` |
| **Declared variables, lasting line ids** (milestone 1) | Up to 4,096 game variables with type, start, limits and group; one that nobody declared is an error that names the place. Every line and choice of a dialogue has an id that survives edits around it. [ADR 0034](adr/0034-declared-variables-and-lasting-line-ids.md) | `variables.test.ts` (1,200 in one game), `lines.test.ts`, `migrate.test.ts`; group `texts` |
| **Authors, undo, dry runs** (milestone 1) | Everybody undoes their own changes; a dry run shows every place with before and after. [ADR 0035](adr/0035-everybody-undoes-their-own-changes.md) | `dispatcher.test.ts` (the attack of the audit), `transpose.test.ts`, `authors.test.ts`, `changes.test.ts` |
| **Command layer** | `commands/`: JSON-RPC 2.0 dispatcher; the project as a **document with revisions** (small operations with inverses: atomic batches of up to 200, dry runs, rollback on an invalid project, undo/redo, `ifRevision`, a command log); scopes `read`, `edit`, `run`, `export`; approvals; an audit record per call; a rate limit; a result cap. **132 commands** defined once and generated into `protocol/commands/*.json` and [`commands.md`](commands.md) | 113 tests in the package; drift tests; every example validates against its own schema |
| **Headless runners** | The **sandboxed runner** (default): headless Chrome, throwaway profile, the Phase 3 Worker, lockdown and policies, a dead proxy that leaves only the runner's own port reachable, a capped heap plus a memory watchdog, closed on Ctrl-C. The **trusted runner**: in the Node process with no lockdown, only with `--allow-trusted` on `serve`, `call`, `check` or `test`; never through a relay or MCP | `pnpm runner:check`: 60 rows against real Chrome; both runners give the same hash at every checkpoint of 4 replays |
| **Command line and host** | `retro32` with the commands `describe`, `call`, `check`, `test`, `serve`, `relay`, `host` and `mcp`; `check` and `test` are local CI (Node and Chrome, no relay). The host's disk store builds paths from checked names, follows no links, checks sizes before reading, accepts UTF-8 only, and writes through temporary files and renames; a save that overwrites what changed, deletes files or loses content asks a person | `tools/src/headless/*.test.ts`; exit scenario |
| **Replays and tests** | Replay files (inputs in ticks, a state hash every 60 steps and after the last) and test files (steps with inputs, `until` and `assert` conditions); `retro32 test` runs both and says which failed and why. Hashes are sampled, so a short deviation between two can pass | 4 example projects pass under the sandboxed runner |
| **Relay and MCP server** | `relay/` (one dependency, `ws`): pairing codes of 40 bits valid 5 minutes, single use; sessions with scopes checked at the MCP server, the relay and the host; rate, size, count and time limits; audit logs with hashes and no content; no project data kept. The MCP server speaks both protocol eras over standard input and output | 53 tests in the package; the exit scenario; one scratch check with the official TypeScript SDK client |
| **Exit scenario** | `pnpm exit-scenario`: a **scripted** agent builds, plays, tests, breaks and heals, and saves a 2D and a 3D game through real relay, host and MCP processes; two games kept in `examples/` | 62 of 62 checks; three runs saved identical bytes; [picture of the two games](reports/phase-4/games.png) |
| **Own pictures** (Phase 6, C3) | A project's pictures are PNG files at `assets/<name>.png`, next to the built-in ones. One reader and one writer, written here (`runtime/src/png.ts`, `png-write.ts`), give the same pixels to the commands, the editor, the game page and Node. Commands: `sprite.import` (also in the place of a picture, clips and pivots stay), `sprite.draw` (pixel art as text), `sprite.slice` with `find`, `picture.list`, `picture.delete`. In the editor: **Choose a picture**, or drop or paste one anywhere; JPEG, WebP, GIF and BMP become PNG; a window offers the cut, a background taken off, a smaller size, fewer colours; **Another picture** for an asset; **Cut around the pictures** in the sprite editor; a stand-in and a sentence where a picture is missing. Pictures go through undo, saving, ZIP files, Play and the headless runner. Limits: 2,048 pixels on a side, 17 MiB a file, 256 MiB and 33.6 million pixels a project, counted before unpacking (a project near these limits has not been tried). [ADR 0023](adr/0023-own-pictures.md), [ADR 0033](adr/0033-pictures-are-stored-by-what-they-hold.md) | 14 fixtures written by another program (Pillow) and 120 kinds and sizes decode to the same pixels, 28 broken files and 6,000 randomly damaged ones end in a sentence; `pictures.test.ts` (commands, folder), `png*.test.ts`, `find-frames`, `picture-tools`, `pictures`; `pnpm editor:check`, group `pictures` (18 rows, mouse and touch, the stored pixels held against Chrome's own decoder) and the window in the phone sweep; `pnpm runner:check` (own art in a screenshot, served with the Worker's policy) |
| **Tile maps and parallax layers** (Phase 6, C4) | `Tilemap2D`: a grid of frames of a sprite sheet in chunks of 16 x 16 cells; tiles are solid where the sheet says so and stop characters, rays and triggers without colliders; only tiles in view are written into a frame, sorted with the sprites. `Parallax2D`: an entity and everything under it follows the camera in part, repeats and moves by itself, in the picture only. Scripts read and change cells and layers. Commands: `tilemap.create`, `tilemap.setCells`, `tilemap.query` (levels as lines of text with a legend), `parallax.set`. Saving over a map that lost most of its tiles asks a person. [ADR 0024](adr/0024-tile-maps-and-parallax.md) | `core/crates/engine/tests/tiles.rs` (a character moves over tiles to the last bit as over one collider), hostile files, `scripts-host.test.ts`, `tiles.test.ts` (commands; a level painted with them is played); replay `tile-walk` gives the same hashes natively, in Node and in Chrome, and three golden pictures of it are the same on both back ends |
| **Editor: sprite editor** (Phase 6, C2) | **Edit frames and clips** (in the asset browser, and on a sprite in the Inspector) opens a sheet over the viewport. Frames: equal frames by size, border and gaps, drawn before anything changes; or a box drawn around each picture, its place and size typed, the order changed, a frame deleted (refused while something shows it). Pivot and solid part: with a tap or a box on the picture, by button (feet, middle, corner, around the picture) or as numbers, for every frame or for the picked ones. Clips: new, renamed, deleted; frames added with a tap on the sheet, moved, repeated and taken out in a strip; speed, loop, there and back, play once and then another, events; a preview that plays with pause, step and speed. **Add to scene**, **use on the selected entity**, **make its collision shape**. Each change is one undo step. The Inspector offers the clips an entity can start with as a list. Wheel, pinch, keyboard and touch work. [ADR 0022](adr/0022-sprite-sheets-frames-and-clips.md) | `pnpm editor:check`, group `sprites` (28 rows: mouse at 1280 x 800, touch events at 390 x 844) and four more screens in the phone sweep; unit tests `sheet-model`, `edit-sheets` |
| **A drawn figure as the hero** (Phase 6, C8) | **Use as hero** on a sprite sheet (in the asset browser and beside a clip), two entries in *Add* (**Hero seen from the side**, **Hero seen from above**) and the command `sprite.createHero` make a character that the player moves out of any sheet, in one change: a box as large as what can be seen of the figure, a controller with speeds for its height, `scripts/walker-2d.ts` that plays the clip that fits (found by its name: idle, walk, jump, fall and usual other words; clips that are missing are made of the frames) and turns the picture round, a floor of tiles if there is nothing to stand on, and the camera of the scene. Before, a drawn figure needed a script written by hand before it walked. Seen from above it uses `walk-up` and `walk-down` if they are there | `pnpm editor:check --only figures` (14 rows, desktop and phone-sized: a drawn sheet on coloured paper is brought in, gets three clips, is used as the hero and played, read from the pixels of the running game: legs, side, arms, and a coin that goes by; also after the page was closed and opened); `tools/src/heroes.test.ts` (7 tests against the real core), a test in `editor/src/edit.test.ts`. Not verified: a person, a real phone |
| **Editor: painting levels** (Phase 6, C5) | **Paint tiles** (T, in the Inspector of a tile map, or when nothing is there yet: it makes a map with the engine's own tiles) puts the tools over the scene and the sheet under it (beside it on a phone that lies on its side). Brush, rectangle, paint bucket, eraser, picker, hand; a piece of several tiles is dragged out of the sheet or picked from the map and goes on in its pattern. Layers: choose, new one on top, behind or in front of the characters, hide, solid or not; a tile is made solid in its sheet with one button. **Background layer** in Add makes a map that follows the camera half as fast; the Inspector says when something solid is on such a layer. A stroke shows at once and is one command and one undo step; the right button and the back of a pen erase, Alt picks, two fingers move and zoom the view and drop the stroke they began with; the arrow keys, Enter and Delete paint without a pointer and each cell is announced. The sprite editor says which maps show a sheet before it is cut in another way. [ADR 0024](adr/0024-tile-maps-and-parallax.md) | `pnpm editor:check`, group `tiles` (31 rows: mouse and keys at 1280 x 800, touch events at 390 x 844, a level painted and then walked on in Play), two more screens in the phone sweep; unit tests `tile-model`, `tile-painter`, `geometry2d` |
| **Texts and one pointer** (Phase 6, G1, ADR 0026) | `Text2D` writes with a sheet that says which characters its frames show: wrapped at words, aligned, in the level or on the screen, with a shadow, letter by letter, with the game's variables put in (`{score:5}`). `builtin:letters` has 244 characters with small letters and accents; `sprite.setFont` makes own drawn letters a font. The mouse or a finger is a place and a state in every step (`input.pointer`, `over(entity)`), so taps are in replays, test files and agent commands (`press`, `pointer`), and an action can be a tap. In the editor: Add, Text; words in a box of several lines; picked and moved in the scene; letters in the sprite editor; the controls as switches. | `core/crates/engine/tests/text.rs` (10), `tools/src/texts.test.ts`, `runtime-commands.test.ts`, replay and two pictures of `tests/games/tap-and-read`, 10 checks in Chrome (`--only texts`, mouse and emulated finger) |
| **Dialogues** (Phase 6, G2, ADR 0027) | A project can hold a story: characters (a name, a colour, a sheet whose clips are the faces) and dialogues made of passages. A step says a line, shows or hides somebody, changes the background, offers up to six choices, remembers and counts, asks whether something is so, waits, tells the scripts, or goes to a passage, another dialogue or a scene. `DialoguePlayer` shows it in ordinary entities below it that are found by their names (`Box`, `Line`, `Choice 1` …), so the whole screen can be restyled; mouths move while words are written, long texts are cut into pages, a tap or a button goes on. Written as text (`Mia (happy): Hello!`, `- Yes, please! -> tea`, `[background garden rain]`); a mistake is named by line with what to write instead. 8 commands (`dialogue.*`); `fillIn: ["pictures"]` draws plain people and places from their names, so a story can be played before it has any art. Scripts start, read and answer a dialogue (`entity.dialogue`) and get its events | `core/crates/engine/tests/story.rs`, `tools/src/story.test.ts` (12), `commands/src/story-text.test.ts`, `tests/games/two-endings` with two replays and five pictures in WebGL2 and WebGPU |
| **Editor: stories** (Phase 6, G2) | The Story tab lists the dialogues (who shows them, which are drafts) and the characters (name, colour, pictures). A dialogue opens as text over the viewport: parts in colours, names in the colour of the character, suggestions for names, faces, passages, pictures and variables, buttons that put whole lines in, a page of how to write, mistakes and hints by line. A text with a mistake is kept as a draft in the browser, also when the page is closed, and goes into the project as soon as it is right. One press makes the dialogue screen (whole screen, or a box over the game), one draws plain pictures, and Play from here begins at the passage with the cursor, with the place and the people that the text above it leaves. The scene view shows a dialogue as it is at its first line | `pnpm editor:check`, group `story` (11 rows, mouse, keyboard and emulated finger); `story-model`, `story-still`, `story-buffer` unit tests |
| **3D characters** (Phase 6, C6, [ADR 0029](adr/0029-characters-of-shapes-and-bones.md)) | Meshes from a few numbers (box, ball, cylinder, cone, capsule: size, corners, taper, smooth, two colours); bones as entities; clips that turn a whole body and find the bones by name. Commands: `mesh.createPrimitive`, `mesh.get`, `mesh.setGeometry`, `skeleton.create`, `skeleton.addBone`, `skeleton.attach`, `skeleton.mirror`, `skeleton.query`, `animation3D.create`, `.setPose` (degrees), `.setKeyframes`, `.copyPose` (also mirrored), `.rename`, `.delete`, `.preview` (poses worked out by the core), and `character.create`: a person (idle, walk, run, jump, fall, wave), a fox (idle, walk, run, jump, sit) or a creature to build on (idle), with `player: true` moved by the keys through a small script of the project, and with `camera: true` followed by the camera. The parts of these figures are stiff; figures that bend come from Blender (milestone 7) | Core tests of poses against numbers worked out by hand; command tests against the real core; measured: standing feet go back within 10% of the walking speed (20% when running), nothing sinks more than 3 cm into the ground; a scripted player walks, runs, jumps and falls with the right movements; golden pictures on both backends |
| **3D worlds** (Phase 6, [ADR 0031](adr/0031-worlds-to-walk-in.md)) | A character walks up and down edges that are not higher than its `stepHeight`; a texture can have a true size in metres (`textureScale`) however a block is stretched; fog ends for each pixel; scripts change the sky, the fog (`world.environment`) and the light (`entity.light`) | Core tests (stairs up and down, low ceilings, jumps), a script test that reads the packet, golden pictures of `tests/games/stairs-in-the-fog` on WebGL2 and WebGPU, a replay in Rust, WebAssembly and Chrome |
| **Editor: characters** (Phase 6, C7, [ADR 0030](adr/0030-posing-in-the-scene.md), [guide](characters.md)) | *Add* has a Hero (with a floor and a camera that follows it, when the scene has none), a Person, an Animal, a Creature to build on and a Block. **Pose and animate** (any character) or **Animate** (any thing without bones) turns the 3D view to it, draws its bones over it and puts a **timeline** under it: a limb is dragged with the mouse or a finger and turns at its joint under the pointer, with rings, arrow keys and numbers for exact turns; a drag is one key and one undo. Keys are dragged along the lane of the whole body or of the selected bone; poses are copied, pasted and pasted mirrored; movements are made, copied, renamed, made longer or shorter, told how to repeat, made the first one, and deleted; playing runs the engine. The Inspector has the movements, one field for each colour, new shapes and bones (which go where bodies have them, by their names; a leg lifts the body onto it), mirroring of a side, and the numbers of a shape, for all that share it or for this one alone. What is scaled takes its collision shape along. Presses of the arrow keys that follow each other quickly are one change (they could get lost before, in 2D too). Not there: curves, the poses before and after in 3D, inverse kinematics, a handle for the end of a bone | `pnpm editor:check`, group `characters` (29 rows): a dragged arm points where the pointer is; a creature is given arms and legs, taught to wave, and waves in the running game, also after the page was closed and opened; a hero in an empty game can be played at once; with a finger on a phone held upright and on its side. Unit tests against the real core |
| **Templates** (Phase 6, G3, [templates.md](templates.md)) | Small finished games to start from, in the New project dialog. Done so far: **Fox Dash**, an endless runner whose forest is built in front of the fox by a script (gaps, rocks, logs, steps, crows, berries; the run has no end, because everything moves back by a lap when nobody sees it), with three hearts, a second jump in the air, day and night, and a title and an end; and **Treasure Trail**, a board game for one to four (the computer plays the others) on an island whose way is painted as a tile map, with squares that do something and cards with choices, which are a dialogue that can be written as text; and **Lantern Night**, a visual novel with a title, a story of 130 lines of plain text, two characters with nine faces and moving mouths, six painted places, answers that are remembered, three endings that the title keeps count of, and a button that hurries through known lines; and **Tin Garden**, a platformer in which a robot that is a watering can opens 23 flowers in two dry gardens and brings their colours back, with jumps that are higher when the button is held, beetles, thorns, mushrooms, fountains to come back to and gates that count, and with levels that are painted, enemies and flowers too; and **Moon Under the Hill**, an adventure seen from above: a mouse that talks, opens and strikes with one button, a toad that says what to do next, a needle, a key and one more heart to find, slimes, a hedge that can be cut, a dark cave whose four fires open the last door, and a king of the slimes at the end. And **Where the Wind Sleeps**, a 3D explorer: an island in the fog with a mill, a pond, a wood and a hill, eight little breezes that hide on it and then fly behind the hero, a fog that draws back and a jump that gets higher with each of them, Ama at the mill who has something to say, and the great wind asleep at the top, who wakes up when five of her little ones are there. Every number that matters is a setting with an explanation in the Inspector. The pictures are drawn by code in this repository and the project is built with commands; a test builds it again and compares the bytes | Unit: `templates.test.ts` (12). A bot ran 25 different forests, 51 km in all, without a stumble (measured once, not part of the checks); 48 games of the board game all ended with a winner, after 138 s on average. Kept, and played in the sandboxed runner: a replay of 520 m, a run without a jump, a board game from the title to the treasure, a turn that waits for its player, the title used with the keyboard, the story to each of its three endings, a reader who hurries through it and finds one lantern lit on the title, both gardens to the end with every flower, and a robot that falls into a gap, thorns and a beetle, the adventure from the toad to the king and the moon in 2:03, and a mouse without a needle that finds the door locked and wakes up where it began. Chrome, group `templates`: each of the six started from the dialog and played with the mouse or keys and with fingers on a phone-sized screen (24). The island is won with five breezes and with all eight, and without any the hill is too high (three recorded games); by hand: a walk into the sea, and a talk with Ama. `rng.stir` (new) lets the moment of the first tap decide about the luck, so a game is another one each time it is played and a replay is still the same one. A press on something with the tag `button` (new) is never for the dialogue, so a story can have a menu. All have music, effects and (where somebody talks) voices since the sound work; the best distance is forgotten when the game is closed; not played by a person |
| **Editor: the gallery and first steps** (Phase 6, G4) | New project shows every game with a picture of it being played (taken by `tools/src/make-gallery.ts` from one of its saved games), what sort of game it is and what to change first; a typed name becomes the name of the copy. A copy opens with a bar of two to four first steps, each with a button that goes there: a field in the Inspector (unfolded, scrolled to, marked, and with the keyboard on a large screen), something in the middle of the scene view, a movement open in the character editor, a sprite sheet, the text of a story, a character, a tile map ready to be painted. A double click on a name in the scene tree goes to it in the scene in the same way. The bar is hidden while a game plays on a phone and stays away once it is closed. The editor now draws the copies of a layer that repeats, so a sky is as wide as in the game. | `pnpm editor:check --only gallery` (10 checks, desktop and phone-sized: every picture, a copy with a name of its own whose first change is played, the bar closed for good, and all the first steps of all games followed one after the other); `tools/src/gallery.test.ts`, `editor/src/first-steps.test.ts`, a test in `editor/src/geometry2d.test.ts`. Not verified: a real phone, a person who sees it for the first time. |
| **Looks, lamps, particles, fades** (milestone 5) | The game and each scene choose a look: `modern`, `ps1` or `game-boy`, and every part alone. Pictures as fine as the window (1,440 lines at most) or in the pixels of the project; smooth textures and edges; light on every pixel; shadows of the sun; 8 lamps in 3D and 256 in 2D; particles (8 kinds to start from); glow, grain, dark corners, palettes of 2 to 32 colours, fades between scenes. None of it is in the state hash. New projects begin with `modern`. Commands `look.list`, `look.set`, `particles.add`; scripts have `world.look`, `entity.particles`, `entity.burst`. [looks.md](looks.md), ADRs [0049](adr/0049-the-second-version-of-the-picture-data.md), [0050](adr/0050-how-fine-a-picture-is-drawn.md), [0051](adr/0051-looks-lamps-and-particles.md) | 28 looks of two scenes on WebGL2 and WebGPU (`pnpm golden`); Rust tests; `look-commands.test.ts`, `look-view.test.ts`, `atmosphere.test.ts`; group `looks`. Not on a real graphics card |
| **Cinematics** (milestone 6) | Up to 64 scenes that play by themselves, each up to ten minutes, with 8 kinds of tracks: cameras (cut, path, going over, roll, shake, following), movements, clips, words, sounds, what is seen, light and look, events. Skipping ends in the same world as watching; any moment can be shown. Started by a scene, a dialogue (`[cinematic id]`) or a script. 7 commands (`cinematic.*`), the script module `cinematics` with `onCinematicEvent` and `onCinematicEnd`. In the editor the **Cinematic Studio** under Animate, and one timeline for characters, sprite clips and cinematics. Two games that are offered have one. [cinematics.md](cinematics.md), ADRs [0052](adr/0052-cinematics-and-skipping.md), [0053](adr/0053-one-timeline.md) | Rust tests (skipping at 12 moments); 20 example files that both loaders judge the same; `cinematics.test.ts`; a recorded game with every kind of item, also as pictures on both backends; `film-model.test.ts`, `lanes-model.test.ts`; `pnpm editor:check`, groups `films`, `directed`, `characters`, `sprites`. Not by a person |
| **Figures and sprites** (milestone 7) | glTF 2.0 is read by our own reader (`importers/`): meshes, up to 128 bones, movements, colours, pictures. `model.import` (also again, keeping what was changed here), `model.export`. Meshes that bend on WebGL2 and WebGPU (picture data 2.2). Movements for one bone over the others (`over`, `animation.stop`). Palettes of a sheet (`sprite.colors`, `sprite.setPalette`, `sprite.renamePalette`), tiles that show a clip, the frames before and after in the clip preview. 144 commands. [models.md](models.md), [sprites.md](sprites.md), ADRs [0054](adr/0054-gltf-is-read-and-kept.md) to [0057](adr/0057-palettes-and-tiles-that-move.md) | 20,000 damaged files; 13 of 15 public models read and brought in twice, two refused as intended; golden pictures of bending arms and of palettes on both backends; `pnpm editor:check`, groups `models`, `characters`, `sprites`. Not with a file that a person exported from Blender, and not by a person |
| **Long games** (milestone 8) | A scene is drawn when what it names is there; the next ones come while the game goes on, and what is far away is let go. A picture that does not arrive stops the game with "Try again". A project may have 4,096 files, an archive 6,000 entries (older rows say 600 and 2,000). [long-games.md](long-games.md), [ADR 0058](adr/0058-a-scene-brings-what-it-needs.md) | `scene-map.test.ts`, `scene-art.test.ts`; `pnpm long:check`; `pnpm player:check`, group `later` |
| **Languages and voices** (milestone 8) | Lists of texts beside the game, by keys, each with the words that it was made from; tables for translators; texts for scripts (`texts.get`); recordings that find their lines by their names. The published page takes the browser's language or the player's choice. [languages.md](languages.md), [ADR 0059](adr/0059-languages-are-lists-beside-the-game.md) | `texts.test.ts`, `language-commands.test.ts`; editor group `languages`; player group `languages` |
| **Scripts that share code** (milestone 8) | `import { stop } from './moves'`; each script holds its own copy; no state and no circles; a change is held against all who use it. [scripting.md](scripting.md#code-that-several-scripts-share), [ADR 0060](adr/0060-scripts-that-share-code.md) | `page-compile.test.ts`, `scripts-host.test.ts`, `commands.test.ts`; editor group `script` |
| **After the rain** | Wet ground that mirrors, puddles that show another place, textures of what shines by itself, trails; packet format 3.0. [looks.md](looks.md#after-the-rain), [ADR 0061](adr/0061-wet-ground-and-the-other-side.md) | `atmosphere.rs`, `atmosphere.test.ts`, `frame-packet.test.ts`, `look-commands.test.ts`; five golden cases `look-rain-*` on both graphics systems |
| **What nobody can see is not drawn** | In 3D, a mesh that is certainly out of the picture of the camera, of the sun or of the wet ground is left out of that picture (`renderer/src/renderer-3d/cull.ts`). A mesh that bends with bones is always drawn. How much faster it makes a game on a real device is not measured | `cull.test.ts` (20,000 random places: nothing with a point in the picture is left out); the golden pictures are unchanged on both back ends |
| **Skies and light from below** | `fog: false` for what the fog must not reach (a sky), `ground` of the sun for the light in the shade that comes from below, also in films and scripts; textures that are seen aslant stay sharp in smooth looks; packet format 4.0. [looks.md](looks.md#the-shade-and-the-sky), [ADR 0062](adr/0062-skies-and-light-from-below.md) | Rust and TypeScript tests for the format, the loader, scripts and the uniforms; one new golden scene on both graphics systems. All golden pictures without smooth textures stayed the same to the pixel; the five with them were taken again, because their textures are now clearer aslant. Not timed on a real device |
| **Surfaces with depth, wind, and light in the air** | `relief`, `gloss`, `metal` and `sway` of a `MeshRenderer`, `haze` of a 3D scene; worked out from the texture that is there, with light for each pixel; packet format 5.0. Rays of the sun, and shade where things touch. Up to sixteen lamps shine. A player of a published 3D game chooses under **Picture** between *Light*, *Normal* and *Top*; a phone begins with *Light* and its eight lamps. [looks.md](looks.md#surfaces-wind-and-light-in-the-air), [ADR 0063](adr/0063-surfaces-with-depth.md) | Rust and TypeScript tests for the format and the loader; one golden scene on both graphics systems, which agree about it; every golden picture from before stayed the same to the pixel. The menu **Picture** and the three qualities have no test of their own yet. Not timed on a real device |
| **Smaller pictures in a published game** | Large surfaces of models are packed as WebP when a game is published; the project keeps its PNG files. `--exact-pictures`, or a switch in the window, keeps every pixel. [publishing.md](publishing.md), [ADR 0065](adr/0065-smaller-pictures-in-a-published-game.md) | Unit tests, and a group `small` of `pnpm player:check` in headless Chrome. One large street: 45.0 MB of pictures became 6.8 MB. Safari and Firefox not tried. Not timed on a real device |
| **Chapters, quests, endings** (milestone 4) | They follow from the variables, only go forward, and are in the state hash and in saves. Dialogues ask with `[if the-gate is done]`, scripts with `progress`; `world.newGame()` begins again. The map in Story shows them with who sets what, a list of gaps and "Test from here". [progress.md](progress.md), [ADR 0047](adr/0047-chapters-quests-and-endings.md) | Rust `tests/progress.rs`; `progress-commands.test.ts`, `scripts-progress.test.ts`, `map-model.test.ts`; group `map`. No person has used the map |
| **Notes** (milestone 4) | Text files in `plan/` of a project, with a list and an editor in Story. No published game has them. [ADR 0048](adr/0048-notes-stay-with-the-project.md) | `note-commands.test.ts`; groups `map`, `publish` |
| **Saved games** (milestone 3) | A save is the scene, a named point in it, the variables and the place in a dialogue, and never a copy of the world. From scripts (`saves`), from stories (`[save]`), and with a save point from the list of things. Damaged, foreign, newer and older saves end in a sentence. [saving.md](saving.md), ADRs [0042](adr/0042-saved-games.md) | Rust tests of `save.rs`; `scripts-saves.test.ts`; group `saves`; `runtime-commands.test.ts` for recorded games that begin from a save |
| **Long music, lost graphics** (milestone 3) | Files of 20 seconds or more play while they load ([ADR 0043](adr/0043-long-music-in-pieces.md)). When the browser takes the graphics away, the game waits in its step and goes on ([ADR 0044](adr/0044-lost-graphics.md)) | `pnpm sound:check`, `pnpm graphics:check` |
| **Publishing** (milestone 3) | The engine plays the game by itself, looks through the files, and makes a ZIP for a website, one page for a friend, a cover, and a copy that measures itself. In the editor and with `retro32 publish`. The project keeps `publish` (key, maker, text, the moment of the cover). [publishing.md](publishing.md), [ADR 0045](adr/0045-the-page-of-a-published-game.md), [ADR 0046](adr/0046-the-engine-plays-a-game-before-it-is-published.md) | `player/src/*.test.ts`; `pnpm player:check`; group `publish`; the test `publish` of the command line |
| **Editor: the instrument** (milestone 2) | **Where a row below names an older layout (tabs in the left panel, sheets over the scene), this row holds.** A start page with a picture of each game, search, rename, copy and delete. Five places, Story, Scene, Animate, Code and Play, which share one drawer for assets and the console; a project opens where it was left. One list of actions behind the menus, the keys and *Find or do* (Ctrl+K). Several things selected, moved, copied, pasted, grouped, made into prefabs (one thing each); prefabs opened and changed. A tree that draws only the rows in view. All colours, sizes and times in one file. [ADR 0039](adr/0039-tokens-and-controls.md), [ADR 0040](adr/0040-places-and-lazy-loading.md), [ADR 0041](adr/0041-one-list-of-actions.md) | `tokens.test.ts`, `virtual.test.ts`, `actions.test.ts`, `place-keep.test.ts`; `pnpm editor:check`, groups `places`, `several`, `keys`, `sweep`, and `zip` for the tree of 10,000 |
| **Editor: shell and storage** (E1) | `editor/`, built into `demo/dist/editor/` and served at `/editor/` by the same two-origin site: an installable app (manifest, icons, a service worker that keeps the files for offline use), Preact, the command layer running in the page as one session (`editor`), projects in the browser's private file system (OPFS) with IndexedDB and then memory as fallbacks, a library (new from a template or a sample, open, delete), autosave, and approval cards for what the command layer asks a person to approve | `pnpm editor:check`, groups `shell`, `storage`, `flow`; unit tests of the stores |
| **Editor: tree and inspector** (E2) | A scene list and an entity tree (add from presets, duplicate, delete, reparent, rename, keyboard), and an inspector built from the project's own JSON Schema (`project.schema`): numbers, angles in degrees, switches, colours, lists, choices, "reset to default", add and remove components; every edit is one command, undo and redo by button and keyboard | `pnpm editor:check`, group `edit` (26 rows); unit tests |
| **Editor: 2D viewport** (E3) | The picture is the engine's own frame for the scene (the core loads a copy of the project with animations left out) drawn by the engine's own renderer, with the camera of the frame replaced by the editor's. Over it, on a second canvas: a grid, the edge of the game's picture, collision shapes, outlines, and the handles of the active tool. Tools: Move (with axis arrows), Rotate, Scale, Hand; Snap (grid, 15 degrees, 0.25); pan, zoom (wheel, keys, menu), pinch and two-finger pan; select and pass on to what is below; arrow keys; a view for each scene. A drag shows a preview on the copy and sends **one** `component.set` when the pointer is lifted. HUD entities are edited in the game's picture pixels | `pnpm editor:check`, group `viewport` (32 rows, mouse, keyboard and touch events in headless Chrome); 24 unit tests of the geometry, checked against the engine's own numbers |
| **Editor: play and console** (E4) | **Play** in the top bar (in the bottom bar on a phone) compiles the project's scripts in the page (a Worker of its own, `compile-worker.js`, 4.06 MB, loaded on first use, the same checks as the command line), puts the game page in a sandboxed frame on the runtime origin, hands it the project and the compiled scripts with a new checked message `putGame`, and loads it. The page stores the files in a cache of its own origin and a small service worker (`/sw.js`) serves `/game/edit-<name>/...` from it, so the page and the script Worker load the game like any other, with the Worker's policy unchanged. Controls: Pause and Resume, Step (exactly one step), Restart (plays the project as it is now; the bar says when it has changed since Play), speed 0.25 to 4, Stop. The console shows what scripts write with `log` (with the step), problems in scripts with file, line and column (`scripts/player.ts:112:7 TS2322: ...`), and a script that throws with the place mapped back to the TypeScript source, the callback and the entity; counts of errors and warnings, repeats collapsed, 300 lines kept. The frame is the least trusted part of the page: messages count only from its own window and origin, each is checked against the protocol, more than 600 a second or more than 20 refused ones remove the frame. A phone gets the console as a sheet that opens by itself when a game does not start | `pnpm editor:check`, group `play` (28 rows, desktop and phone size, headless Chrome: a game edited in the editor and won with the keyboard, a type error and a throw with their positions, a hostile game page removed, and hand-made messages with the frame's window or its origin wrong that leave no trace while one with both right gets through); 29 unit tests of the session, the console and the message gate (`editor/src/play-session.test.ts`); 11 `edit game` rows in `pnpm adversarial` (one confirmed to fail with its guard removed); `demo/src/edit-game.test.ts`, `scripting/src/messages.test.ts`, `tools/src/page-compile.test.ts` (8 tests) |
| **Editor: script editor** (E5) | The left panel has a **Scripts** tab beside the scene tree: the project's scripts with what each is used by, **New script** (a name becomes `scripts/<name>.ts`, the asset `<name>-script` that a `Script` component refers to, and a starting class, all one change), and delete (refused with the entities' names while any uses it; otherwise one change with an Undo message). Opening a script puts the **code editor** over the viewport: CodeMirror 6 with TypeScript colouring, line numbers, brackets, indenting, search and suggestions from the script API (`world.` offers `find`, `spawn`, ...), loaded the first time a script is opened (a chunk of its own, 508,360 bytes minified, 170,415 gzipped; the main file does not contain it). What is typed is sent to the command layer as one `script.write` a moment after the person pauses (and before Play, Undo, Redo, Save, leaving), so a burst of typing is one undo step; the compiler's problems come back with each write and are drawn as gutter marks, underlines and a list of rows (`13:7 Type 'string' is not assignable to type 'number'. TS2322`) that move the cursor when pressed. Console lines with a place (a compile error, a script that threw) open the script with the cursor on the word. Tab indents and Escape then Tab leaves the text (the keyboard is not trapped); a phone gets a row of keys (Tab, brackets, quotes, `;`, `.`, `=`, `=>`, undo, redo) that keep the focus in the text, and 16 px text. A checker that fails is a diagnostic (`RETRO32-1040`), not a lost script | `pnpm editor:check --only script` (20 rows: 15 desktop, 5 phone size, headless Chrome: lazy loading, typing a mistake and seeing it in the text, the project's own Undo and Redo, suggestions, Escape then Tab, attach and play, a compile error and a throw each opened from the console at line and column, deleting, clean console and policy); unit tests (`script-model`, `script-buffer` 9, `script-api` 4, `compile-client` 3, `edit-scripts` 5, `play-session` +1) and `tools/src/editor-scripts.test.ts` (3, with the real compiler: new scripts compile clean for odd names, real diagnostics lead to the word they mean) |
| **Editor: 3D viewport** (E6) | The picture is the engine's own 3D pass for the scene at its first step, drawn by the engine's own renderer from the editor's **orbit camera** (fog off, the game's light, clear colour and meshes). Over it, on a second canvas with no depth test: a ground grid and axes, outlines, camera frusta, light arrows, hidden meshes and collision shapes, and the handles of the active tool. Tools: Move (three arrows and a slide on the ground), Rotate (three rings), Scale (three boxes and one for all), Hand; Snap (grid, 15 degrees, 0.25). View: orbit, pan, wheel and pinch zoom, Top, Front, Side, Reset, Frame selection, Fit everything, **Game camera** (the view of the game's own camera), Collision shapes, **Game look** (the game's low resolution, dither and vertex snap at a whole-number scale, on or off). Picking tests the real mesh triangles; a second tap passes on to what is behind. A drag shows a preview and sends **one** `component.set` when the pointer is lifted. A camera that follows an entity edits `Camera3D.offset`; a light's Rotate handle edits `Light.direction`. A drag that starts on an entity that is not selected turns the view. Arrow keys, Page Up and Down, `V R S H F`, Home, End, 0. A hybrid project has a 2D | 3D switch. The controller is a chunk of its own (42,629 bytes minified). Not shown in the 3D view: HUD sprites, fog, animations. [ADR 0016](adr/0016-editor-3d-viewport.md) | `pnpm editor:check --only viewport3d` (34 rows, headless Chrome 158 with software rendering: desktop 24, hybrid and no-WebGL 2 runs, phone size with emulated touch events: the picture is the engine's pass, the overlay lands on the pillar it outlines within 2.5 px, exact numbers for drags, one Undo each, orbit/zoom/pan/dolly, the game camera equals the engine's camera, the following camera's eye and a light's aim, 44 px targets, no sideways scroll, clean console); 44 new unit tests (`view3d` 15, `geometry3d` 16, `gizmo3d` 8, `packet3d` 5); 594 tests in all |
| **Editor: asset browser** (E7) | A third tab in the left panel (Scene \| Assets \| Scripts; on a phone the same bottom sheet) lists the project's assets in groups, each with a drawn picture, what it is made of and who uses it. **Add asset** lists the engine's **18 built-in sources** (ten pictures, eight meshes) with a drawn preview, size and description, and buttons that say what the press makes (sprite sheet, texture, mesh); the sheet stays open for several in turn; ids never collide. An opened asset shows its large picture (a sprite sheet with every frame outlined and numbered, a mesh as shaded triangles), the frame fields (width, height, per row, count, start), **Made from**, a texture's Repeat switch, who uses it, and the actions **Add to scene** (a sprite at the middle of the screen, a mesh at the origin, a texture on a cube, a script on an entity), **Use on <selected entity>**, **Open** (a script), **Rename** and **Remove**. Every change is a command and one undo step; Rename is one batch (new asset, every use, old asset removed) and asks nothing at save; Remove is refused while something uses the asset (naming who), a removal asks at save, a script asset's file stays and the Scripts tab offers **Make asset**. The command layer now refuses a frame grid that does not fit its picture and a source of the wrong type (found while testing; before, such a project was valid and failed to load in the game). Previews are drawn in the page (Canvas 2D), not by the renderer. **Not built**: importing the person's own files, drag and drop from the list. [ADR 0017](adr/0017-editor-asset-browser.md) | `pnpm editor:check --only assets` (44 rows, headless Chrome 158 with software rendering: a 2D game, a 3D game and phone size with emulated touch events; every preview really drawn, grids stored and refused, Add to scene and Use on in 2D and 3D, rename updates every use and asks nothing at save, removal refused while used, script assets, 44 px targets, clean console); 22 new unit tests (`asset-model` 8, `asset-preview` 4, `edit-assets` 7, `commands` 1, `losses` 1, `app-state` 1: leaving a project shows the library in one step); 616 tests in all |
| **Editor: ZIP export and import** (E8) | **Download ZIP** on every project card and in the Inspector's Project block saves the project's files (`project.json`, the scenes, dialogues, prefabs, scripts, recorded games, tests and pictures) as one ZIP file through the browser's own download; nothing is sent anywhere. **Import ZIP** in the library (an icon on a phone) reads a ZIP file the person chooses, opens it as a new project and says what it ignored (`__MACOSX/`, `.DS_Store`, a wrapper folder). The ZIP code is the editor's own (`zip.ts` about 500 lines, no new dependency) and treats an archive as hostile: limits on archive size (320 MiB), entry count (2,000), one file (18 MiB), all files (320 MiB), name length and depth, a compression ratio of at most 500 above 1 MiB, only stored and deflate, no encryption, ZIP64 or multi-disk, no links, a path that leaves the project, a backslash, a control or direction character, a case or Unicode duplicate, entries that share bytes, sizes and CRC-32 that disagree with the data. Only `project.json`, `scenes/`, `dialogues/`, `prefabs/`, `scripts/`, `assets/`, `replays/` and `tests/` files are accepted and the project must pass the command layer's checks (a project that would open with problems is refused, nothing is left in storage). A ZIP written by the editor is deterministic and re-imports byte for byte. A save is finished only when the library knows the new name, so a download right after a rename has the new name. [ADR 0018](adr/0018-editor-zip-import-export.md) | `pnpm editor:check --only zip` (43 rows plus one not-verified, headless Chrome 158: a real download read by `unzip` and Python, a file-chooser import with all 7 files identical, 20 hostile files each refused with its message and nothing left in storage (the review added a second archive hidden in the comment, a wrong checksum, entries that share bytes, 601 files and a scene of 10,001 entities), a rename then Download from the Inspector, phone size with emulated touch taps, clean console); 39 unit tests when this slice was done (`zip` 23, `project-zip` 10, `app-state` 6), more after the review |
| **Editor: updates, install and phone use** (E8) | A page that stays open looks for a newer editor when it comes back on screen or the network returns (at most every five minutes); when a new build has taken over, a bar over the library and over an open project says **A new version of the editor is ready**, with **Reload** (saves the open project first, and does not reload when the save fails or asks a question) and **Later**. The browser's install offer is kept and shown as **Install app** in the library's top bar (an icon on a phone); nothing is shown where the browser sends no offer (Safari). On a touch screen the editor tells the game's frame (`touch=1`), so the game shows its stick and buttons (a check with emulated touch events drags the stick and presses the jump button; no finger on a real phone has). A message no longer takes taps meant for what is under it, and a message with an Undo button goes when its project is closed. Colour and tag fields have names for screen readers. A copied sample or an imported ZIP file is listed with its size, not "not saved yet". [ADR 0019](adr/0019-editor-updates-install-and-phone-sweep.md) | `pnpm editor:check --only pwa` (16 rows; the second build is a copy of the build with another build id in the worker file, the install offer is an event made by the check), `--only sweep` (21 rows: 39 screens at 390 by 844 and at 360 by 640, among them the character editor and the Story tab, about 1530 controls each, every one at least 44 px, inside the screen, reachable and named, and since the review the text colours reach the contrast WCAG 2.2 asks for and every field and button shows its edge or its fill at 3:1, computed from the page's CSS on those emulated screens; the code editor's own text and the viewport's focus area are not audited, and text over pictures and gradients is not covered; the audit is tested on planted defects), `--only play` (2 new rows: fingers on the stick and the jump button move and lift the player); 10 new unit tests when this slice was done |
| **Editor: the scripted-person scenario** (E9) | A program plays the part of a person in headless Chrome and uses the editor's screens only: it types names into dialogs, clicks, pastes script text into the code editor, holds a key and puts a finger on the game's stick, and reads what happened from the screen, the game's own status and the browser's storage. **2D, desktop:** a project from the empty 2D template named by typing, the hero sprite sheet added and put in the scene, a script made with New script and attached with Add component, Play (the sprite starts at x 160, walks right while the arrow key is held, 160 to 205 in 768 ms in the final run, and stops when it is let go; the leftmost drawn column of the frame moves 323 to 412), the page left and opened again (everything is there; the game walks the same), Download gives a ZIP that `unzip` accepts with the script as written, Import ZIP through the file chooser makes a second project that plays the same. **3D:** the empty 3D template, the gem mesh, a script that turns it (the game's angle 0.52 to 1.67 in about 700 ms in the final run, 6 shades, two moments of the frame differ), reload, plays again. **Phone (390 by 844, touch):** the same by taps in the sheets, a finger dragged on the stick walks the sprite (x 160 to 199), reload, Download ZIP in the Inspector sheet is read by `unzip`. Each path ends with a clean console. A finding fixed on the way: keys typed the moment a dialog opened went to the page behind it, so the dialogs now take the focus before the first paint. `pnpm editor:check` is now part of `pnpm verify`. `pnpm editor:mutants` runs the checks against 19 copies of the build, 18 of them broken on purpose, each against the group meant to notice it: the unchanged copy passes (26 rows); with autosave off 4 rows fail; with a wrong ZIP signature exactly the 2 `unzip` rows fail; with no scripts handed to Play the game does not start and the run stops there; and, added after the review found that no check noticed them, the frame's message gate with the window or the origin left unchecked, the ZIP checksum and the overlap check left out, Play not sending what was just typed, a colour field that takes any text and a bar that never says "Unsaved changes" each fail the row written for them. **A program, not a person**: the paths are the author's idea of what a person does, the script is pasted in one piece, the keys and fingers are sent by the browser's debugging protocol. [ADR 0020](adr/0020-editor-scripted-person-scenario.md) | `pnpm editor:check --only scenario` (26 rows and one not-verified row), `pnpm editor:mutants` (19 copies, each behaves as expected) |
| Tooling | `verify` (the local CI; it builds before it tests), `retro32` (the command line), `gen:commands`, `runner:check`, `examples:test`, `exit-scenario`, `adversarial`, `build:scripts`, `size`, `bench`, `golden`, `replay:wasm`, `validate:projects`, `dump`, `serve` (two origins); `build:wasm` fails unless the core's memory cap is in place | This file and `reports/phase-4/` |


## Latest automated results

Run on 2026-12-25 in a Linux x64 container (Ubuntu 24.04.5, 4 cores, no GPU) with rustc 1.97.0, Node 22.23.5, pnpm 10.28.0 and Chrome for Testing
158.0.8127.88. The steps of `pnpm verify` were run one by one and side by side, not as one command, on the build of commit `48844d9` and the ones just before it.
What failed first, and what was run again after the repairs, is in the [report](reports/milestone-5-report.md). The outputs are in
[`reports/milestone-5/`](reports/milestone-5/).

| Check | Command | Result |
|---|---|---|
| Rust format, Clippy, tests | `pnpm rust:check` | pass |
| Lint, format, type check, build | `pnpm lint`, `pnpm typecheck`, `pnpm build` | pass; core WASM 620,748 B |
| Unit tests | `pnpm test` | 1,338 of 1,338 pass |
| Project validation | `pnpm validate:projects` | pass |
| Speed in a large project | `pnpm scale` | pass ([output](reports/milestone-5/scale.txt)) |
| WASM replays in Node | `pnpm replay:wasm` | pass |
| Size report | `pnpm size` | within every budget of the editor ([output](reports/milestone-5/size.txt)) |
| Golden images and browser checks | `pnpm golden` | pass |
| Lost graphics | `pnpm graphics:check` | pass |
| Sounds played and measured in Chrome | `pnpm sound:check` | pass |
| The page of a published game | `pnpm player:check` | 64 of 64 pass ([output](reports/milestone-5/player.txt)) |
| Adversarial tests | `pnpm adversarial` | 92 of 92 pass |
| Runner checks against real Chrome | `pnpm runner:check` | 62 of 62 pass |
| Example projects under the sandboxed runner | `pnpm examples:test` | 10 projects, all their tests and replays pass |
| Exit scenario | `pnpm exit-scenario` | 62 of 62 |
| The editor, driven by a scripted person in headless Chrome | `pnpm editor:check` | 32 groups, all pass ([output](reports/milestone-5/editor-checks.txt)) |
| Broken copies of the build | `pnpm editor:mutants` | **not run since Phase 6**, at the person's request |

## Measurements

Everything below is automated, on the machine above. There are no
real-device results yet.

### Sizes (`pnpm size`)

Milestone 2, commit `7bc197e` ([`reports/milestone-2/size-report.md`](reports/milestone-2/size-report.md)); the sizes of today are in [`reports/milestone-5/size.txt`](reports/milestone-5/size.txt). A published game adds the page (`player.js` 163,131 B, `worker.js` 53,436 B, styles 5,957 B, before compression) and the core to its own files.

| Artefact | Raw | gzip -9 | Brotli -11 |
|---|---:|---:|---:|
| Core WASM (`retro32_ffi.wasm`) | 517.7 KiB | 189.4 KiB | 156.9 KiB |
| Runtime page bundle (`run.js`: renderer + runtime + Worker port) | 141.7 KiB | 50.0 KiB | 44.3 KiB |
| Script Worker bundle (`worker.js`: core wrapper + script host + lockdown) | 50.9 KiB | 17.2 KiB | 15.4 KiB |
| Shell page bundle (`play.js`: checked messages + page) | 12.3 KiB | 5.1 KiB | 4.5 KiB |
| **Games page total** (shell, runtime page, Worker, core, Coin Run) | 782.4 KiB | 268.3 KiB | 226.4 KiB |
| **Editor, initial JavaScript** (the start page) | 97.4 KiB | 38.2 KiB | 34.1 KiB |
| **Editor, first load** (initial JavaScript, styles and page) | 149.8 KiB | 49.1 KiB | 43.7 KiB |
| Editor with a 2D project open (with the core) | 1,997.4 KiB | 603.8 KiB | 493.0 KiB |
| Editor with a 3D project open (with the core) | 2,015.2 KiB | 610.3 KiB | 498.9 KiB |
| Editor, lazy: Story and Code (the text editor, CodeMirror) | 499.1 KiB | 168.1 KiB | 141.8 KiB |
| Editor, lazy: Animate, for a sheet | 30.5 KiB | 11.1 KiB | 10.0 KiB |
| Editor, lazy: the TypeScript compiler (`compile-worker.js`), loaded at the first Play or script check | 3,982.7 KiB | 1,060.8 KiB | 820.2 KiB |

Targets: core WASM at most 500 KB Brotli, runtime and renderer JavaScript at most 180 KB (the three bundles of the games page add up to 64.2 KiB), and since milestone 2 for the JavaScript
of the editor: start page 35.8 of 90 KB, a 2D project 376.1 and a 3D project 382.2 of 450 KB, Animate 10.3 of 60 KB more, the text editor and the map 145.2 of 150 KB more. All are met; the last budget
is higher than the 60 KB that the proposal named. The compiler is the biggest file the editor can load; it is fetched at the first Play or script check, and on a slow connection that is the
first wait a person will notice (not measured on a phone).

The headless runner's bundle is a developer-tool file; it is not part of a game.

### CPU time per frame (`pnpm bench`)

**Measured in Phase 3 and not run again since**, so these figures describe the
Phase 3 code and not today's (the core is half as large again). Headless Chrome 158 with SwiftShader (software). Times are CPU milliseconds;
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

### Command latency (`pnpm exit-scenario`)

Measured by the scripted agent in the exit scenario, as wall-clock time from the
agent's call to its answer: through the MCP server, the relay and the host, and
for the game commands through the sandboxed runner's headless Chrome. The
relay's rate limit (40 calls at once, 20 a second) turned away 253 more attempts
(about 4 in 10), which the client waited out and repeated; they are not in the
table. Groups of six calls or fewer have no meaningful 95th percentile (it is
their largest value). Machine as above; no network; one run (the same figures
within a few milliseconds are not claimed for another machine).

| Call | Count | Median | 95th percentile | Largest |
|---|---:|---:|---:|---:|
| All tool calls | 389 | 6.5 ms | 42.9 ms | 2,816.3 ms |
| `runtime.step` | 159 | 8.4 ms | 10.7 ms | 17.4 ms |
| `runtime.state` | 170 | 5.8 ms | 6.9 ms | 15.1 ms |
| `project.save` | 8 | 16.3 ms | 42.9 ms | 42.9 ms |
| `commands.batch` (the batches that build a scene) | 6 | 19.1 ms | 421.5 ms | 421.5 ms |
| `runtime.screenshot` | 4 | 304.3 ms | 376.5 ms | 376.5 ms |
| `runtime.run` (starts Chrome) | 2 | 478.0 ms | 478.0 ms | 478.0 ms |
| `test.run` (a game's tests) | 6 | 2,172.9 ms | 2,816.3 ms | 2,816.3 ms |

The memory watchdog was probed by hand (not part of `pnpm verify`): a script
that adds a 64 MB buffer on every step was stopped at 833 MB against a 512 MB
limit after 700 ms, and a probe with a 600 MB limit stopped at 641 MB in 526 ms;
Chrome's resident memory peaked near 1.5 GB in that probe. Ctrl-C took 3.5 s
and left two temporary folders before the fix, and takes 1.1 s and leaves none
after it (`pnpm runner:check`, group "signals").

### Device results

None yet. The plan, procedures and confirmed reference devices are in
[`../tests/devices.md`](../tests/devices.md).

| Date | Tester | Device | OS / browser | Method | Outcome |
|---|---|---|---|---|---|
| — | — | — | — | — | not measured |

## Not implemented

These are outside Phase 4 or deliberately deferred; see
[`backlog.md`](backlog.md) and [`roadmap.md`](roadmap.md).

- What the editor does not have (Phase 5 is implemented; what exists is listed under What
  works): dragging an asset into the viewport; a history-list panel
  (Undo and Redo name the change they would undo or redo); a storyboard and a timeline for cutscenes
  (dialogues are built; the rest of the story tools is on the roadmap); a map of the passages of a dialogue; a panel
  that connects an AI client to the project open in the editor (the relay and MCP work with
  projects on a machine, not with the editor's browser storage); locking a project between two
  tabs; in the script editor: hot reload while the game runs (the runtime
  supports it; the editor's Restart replaces the game), renaming or moving a script,
  go to definition and hover types, formatting; beta hardening (Phase 8). The character
  tools have no vertex editing and no painting of weights: that is done in Blender, see [models.md](models.md).
- Commands that the first command reference deliberately leaves out:
  `asset.import`, `project.export`, `scene.snapshot` and
  `scene.diff`, and the `render.*` commands. Frame-time and memory assertions in
  tests; replay hashes denser than every 60 steps; authentication of a host to
  the relay; a CPU budget per session; a persisted next entity id; a diff in an
  approval prompt ([`backlog.md`](backlog.md)).
- `pnpm replay:wasm` and the trusted runner (`--allow-trusted`) still run scripts
  in the Node process **without** the lockdown. The sandboxed runner is the
  default for everything an agent can reach; the relay, the host and the MCP
  server refuse the trusted flag.
- Scripts importing each other (a script may import only `"retro32"`).
- In sound: recorded speech for the lines of a dialogue, a view of a tune's notes ([sound.md](sound.md)).
- Capsule, polygon and triangle-mesh colliders, slopes, one-way and moving
  platforms, rigid bodies and continuous collision. Character controllers
  and raycasts test every solid collider (no broad phase for them).
- Vertex animation (shapes that morph), and colour and visibility tracks in the clips of a figure.
- Camera collision: the Gem Garden camera can pass into crates and pillars.
- Of glTF: what [models.md](models.md) lists as left out or refused.
- Platforms that can be passed from below, turned tiles.
- Pass kinds `TILEMAP_2D` (tiles are drawn as sprites), `UI_OVERLAY` and `DEBUG`; CRT effects, semi-transparent
  meshes, shadows of lamps; a quality that goes down by itself on a slow device.
- A script runtime with an exact heap and instruction budget, one runtime origin
  per game, a hot reload that keeps behavior fields, a file watcher for scripts.
- A storyboard and a timeline for cutscenes (approved for the roadmap; data model designed only).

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
  not verified. The headless runner adds a watchdog that looks four times a
  second (default limit 512 MB); a buffer bomb went 321 MB over before it was
  stopped, and that is the only run of it.
- **Any language-model agent, and any MCP client product.** The exit criterion
  was exercised by a scripted client. One scratch check connected the official
  TypeScript SDK's MCP client (version 1.32.3) to `retro32 mcp` and listed and
  called tools; no AI product has been tried, so how well the tool descriptions
  and error sentences work for a model is not known.
- Terminal approval on Windows (the code asks `\\.\CONIN$`; it was not run) and
  writing files whose names Windows reserves (the names are refused by a rule
  that is unit tested as text, not on a Windows filesystem).
- The relay over a real network or with TLS (it ran on loopback only); the 660 s
  request timeout and the 30-minute idle and 120-minute session limits (unit
  tests with a fake clock only); 256 simultaneous connections (the per-address
  and 64-host limits were run, not the total).
- Chrome's own sandbox: it is off in the development container (Chrome runs as
  root there), so the headless runner was exercised with `--no-sandbox` only.
- A physical gamepad: gamepad mapping is tested with synthetic gamepad
  objects. Touch is tested with pointer events in headless Chrome, not on a
  touch screen.
- Frame rate, first playable frame, memory and thermal behaviour on any device.
- Camera, microphone and geolocation refusals: the Permissions-Policy values
  are checked header by header, but headless Chrome has no such devices, so a
  refused `getUserMedia` call proves little by itself.
- The tooling on Windows or macOS (`tools/src/chrome.ts` looks for Chrome
  there, but it has only run on Linux).
- A human security audit or a professional penetration test. The reviews of the
  Phase 3 boundary, the Phase 4 command, relay and runner layers and the Phase 5 editor were by
  separate Claude agents ([`reports/phase-3/review.md`](reports/phase-3/review.md),
  [`reports/phase-4/review.md`](reports/phase-4/review.md),
  [`reports/phase-5/review.md`](reports/phase-5/review.md)).
- **Phase 5 (the editor).** Everything the editor was shown to do was shown by programs in
  headless Chrome 158 on Linux, and by unit tests in Node; none of it by a person.
  - **A human making, editing, playing and saving a game, which is the phase's exit criterion.**
    The scripted person's paths are the author's idea of what a person does; the script text is
    pasted in one piece; keys and fingers are sent by the browser's debugging protocol, not by
    hands. Whether a person finds the editor usable is not known.
  - A real touch screen or phone (touch is emulated events), soft keyboards and input methods in the
    code editor, a downloaded ZIP file on a phone (iOS Safari shows a downloaded blob in a viewer or a
    share sheet), and whether a real phone's browser shows the game's frame the same touch screen as the page.
  - Browsers other than Chrome 158, including OPFS and `createWritable`, `CompressionStream('deflate-raw')`,
    and service workers with Cache storage in a frame of another site (what Play needs), Safari's and
    Firefox's handling of storage in frames; installing the editor as an app and its update flow on a real
    device; OPFS and its quota on a real device.
  - Screen readers, and use by keyboard alone beyond what the checks press (a walk of the editor's Tab
    stops, the dialogs holding Tab). Contrast was computed from the page's CSS on emulated phone screens only:
    text over pictures or gradients and the code editor's own text are not covered.
  - Large scenes and slow devices: the editor's drawing was measured to 83 entities by the author (and to
    20,000 flat entities by the reviewer, before the editor refused more than the engine loads); the tree draws only
    the rows in view since milestone 2; a first load of the 4 MB compile worker, the 90 second compile limit and the slow
    TypeScript check (the reviewer's script took 12 s) were not measured on a phone; compile-worker
    timings are one measurement each.
  - What the picture shows: the 2D view is the engine's frame with animations and HUD behaviours
    left out; picking in 2D uses the sprite's rectangle, not its pixels (a transparent corner picks);
    the 3D view forces WebGL2 and uses raised packet limits (`EDITOR_LIMITS`, 4096); no hybrid (2D + 3D)
    game was made and played end to end (the scenario makes a 2D game, a 3D game and a 2D game on a phone);
    the inspector's hints for unset values are a
    copy of the engine's defaults that could drift.
  - Play with a game on a deployed runtime origin (it needs HTTPS and a different registrable domain;
    `runtimeOriginFrom` compares host names only), two tabs on one project in any browser but Chrome, any
    language-model agent against the editor, and the Windows items above.
  - The "Not checked" lists of ADRs 0015 to 0020 and 0021 name more.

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
  parity test and 95 broken fixtures; a rule added to one side only is caught only
  if a fixture covers it.
- The test hooks `?hooks=1` and `?test=1` ship in the runtime page; they come
  out of release builds in Phase 8.
- Hot reload breaks determinism for that run (it is marked as changed).
- `pnpm size` fails when the editor's first JavaScript is over its budget; the budgets of the core and of the runtime are printed, not enforced.
- WebGPU submits once per pass; hybrid passes of different aspect ratios
  share one presentation rectangle; budgets (`DEFAULT_LIMITS`) are chosen,
  not measured on devices.
- The agent surface was shown with a script, which does not misread a tool
  description. A model may fail where the script passed; the first real client
  run is the test of the 105 command descriptions and their error sentences.
- A session with the `read` scope can read the whole project, its scripts and
  its replays, and screenshots and logs; a project must not hold secrets. The
  audit logs hold hashes of parameters, which do not hide a short or guessable
  value ([`security-model.md`](security-model.md), "What is not enforced").
- A person who is asked to approve many times may approve without reading; an
  approval's text is the command's own summary, not a diff; `--yes` takes the
  person out of the loop and is for a person's own CI.
- Anyone who can reach the relay's port can register as a host (there is no
  password on that side) and can fill its 64 host slots; keep the relay on
  loopback or behind something that knows who may connect.
- While a game runs, the host listens on `127.0.0.1` on a random port that any
  program on the same machine can find.
- Replay hashes are sampled (every 60 steps and after the last step), so a short
  deviation between two samples can pass a replay.
- The tests and checks that start real processes and Chrome
  (`runner:check`, `examples:test`, `exit-scenario`, `editor:check`) make up most of the 24 minutes
  of `pnpm verify`; they were not run
  on a slower machine, where their time limits may be tight.
- **The editor has been used only by programs.** Its checks are as good as the author's idea of what a person
  does; the review found six changes to the build that no check noticed, and the checks were extended
  (18 broken copies now), which is a reason to expect that others remain.
- A valid script that is slow for the TypeScript checker (a mapped type of 5,000 keys, 183 KiB) holds up
  every command for the 12 seconds the check takes, and the bar says *Saving…* meanwhile; the 90 s limit ends a
  check that never finishes. On a slow phone this is not measured.
- Two tabs on one project: a "Save anyway" answer overwrites what the other tab stored since the question was
  asked. A lock between tabs has not been built.
- The tree draws every row; a scene near the engine's 10,000 entities will be slow in the editor.
- Playing from the editor needs service workers and Cache storage in a frame of another site; a browser that
  refuses them cannot play (the editor says so). A deployed runtime origin must be HTTPS and on another
  registrable domain.
- Two bundlers compile scripts (esbuild in Node, TypeScript in the page); the hash test covers four games.
- The inspector's hints for unset values are a copy of the engine's defaults and are not generated from them.

## Decisions

Made by the person on 2026-12-19 and 2026-12-20:

1. Phases 1 and 2 accepted; the next phases approved (2026-12-20).
2. Reference devices R1–R5 in `tests/devices.md` confirmed as listed.
3. `tslib` (0BSD, development-only) accepted.
4. Nothing was pushed until 2026-12-27. Since then the engine is public on
   GitHub, by the person's decision (ADR 0064). `pnpm verify` on a computer
   is still the CI (ADR 0004).
5. Story authoring tools added to the roadmap; Phase 2 designed only their
   data model.
6. Continue with Phase 4 after Phase 3 (2026-12-20), and start the next phase
   straight after finishing the one before it, without waiting for approval,
   the person being able to say "stop" at any time (2026-12-20).

Made within the approved Phase 3 plan, open to revision at review: scripts in
a Worker on an isolated origin (ADR 0008), with the core and the scripts
sharing the Worker so script calls are synchronous.

Made within the approved Phase 5 plan, open to revision at review: the editor in Preact, calling only
commands (ADR 0012); Play in the isolated runtime page through a service worker on its origin
(ADR 0013); scripts compiled in a Worker in the page (ADR 0014); CodeMirror loaded with the first script
(ADR 0015); the 3D view drawn from an orbit camera with the engine's own pass (ADR 0016); the engine's 13
built-in assets only (ADR 0017); the editor's own ZIP code that treats an archive as hostile (ADR 0018);
update bar, install offer and the phone sweep (ADR 0019); the scripted-person scenario and the
broken-copy check (ADR 0020); the fixes after the independent review (ADR 0021).

Made within the approved Phase 4 plan, open to revision at review: one command
layer over a project document with revisions, small invertible operations and a
command log, which the editor, the tests and the agents all call (ADR 0009);
games run for the command API in headless Chrome with the network blocked, the
in-process runner only on explicit request (ADR 0010); a relay that passes
messages and keeps no project data, pairing codes, scoped sessions, and an MCP
server on the agent's side (ADR 0011). Deviations from the plan are listed in
[`reports/phase-4-report.md`](reports/phase-4-report.md).
