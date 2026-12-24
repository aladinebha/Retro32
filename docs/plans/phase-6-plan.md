# Phase 6 plan: character and animation tools

- **Date:** 2026-12-22
- **Scope:** master prompt section 29, Phase 6, with sections 11.2, 11.3, 14, 15, 16.4, 20 and 24.
- **Go-ahead:** the person asked on 2026-12-20 for each phase to start straight after the one before it, and wrote "continue" on
  2026-12-22. They can say "stop" at any time. Nothing is pushed anywhere.

## Objective

A person makes a basic animated 2D character and assembles and animates a basic low-poly 3D character in the browser, and an agent can
do the same through commands. As in Phase 5, a program can only play the person; a human has to confirm it.

## What the code already gives me (read, not assumed)

- The core plays sprite clips (frames, fps, loop, events) and keyframe clips of **one entity's own** transform (`position.x/y/z`,
  `rotation`, `yaw`, `scale`), in fixed steps, with events in a documented order. There are no bones, no pitch or roll, and no "there
  and back" playback. Clips live inside each entity's component, so ten coins carry ten copies.
- An atlas is a uniform grid. The renderer only needs the picture; the core works out every source rectangle.
- Every picture and mesh is generated in code (`builtin:*`). **A project cannot hold a picture of its own**, so there is nothing real to
  slice. Project files are text, and one function (`fileKind`) says which paths a project may hold.
- `PASS_2D_TILEMAP` is reserved and not drawn. The sprite pass takes 16,384 sprites; a full screen of 16-pixel tiles is about 300.
- The editor's viewport draws a copy of the project made by the engine's own core, with animations left out.
- A prefab is one entity, without children.

## Decisions that shape the plan (an ADR with each slice)

1. **Clips and frame data belong to the sheet** (ADR 0022). An atlas gets `rects` (frames cut by hand) as an alternative to `grid`, a
   `pivot` and `bounds` for the sheet with exceptions per frame, and `clips`. A `SpriteAnimator` uses the clips of its sheet; its own
   clips stay and win when a name is the same, so every existing project loads and plays as before (same state hashes).
2. **"There and back" is worked out when the project loads** (the frames or keys are laid out twice), so the clock, the event order and
   the hashes need no new case. A clip that plays once may name the clip that follows it (`next`).
3. **Pictures are PNG files of the project** (ADR 0023), read by a small decoder of our own that treats every byte as hostile and gives
   the same pixels in Node and in the page. The document holds them as base64 text; disk and ZIP hold the real file.
4. **A tile map is a component** (ADR 0024) with 16 by 16 chunks; the core turns the tiles in view into sprites. A change of one tile
   changes one chunk. Tiles marked solid stop characters and rays. **Parallax** is a drawing offset and never touches the simulation.
5. **Bones are entities** (ADR 0025): the tree, the handles, the inspector and undo work on them as they are. Parts are meshes hung from
   a bone. A keyframe track may name a descendant, so one clip on the character moves all of its bones. No skinning.
6. **Primitive meshes are parameters, not data**: box, sphere, cylinder, capsule, cone, with size, segments, taper and colours.
7. **The editor shows what the core computes.** A pose at the playhead is the core's own pose at that time, not a second animation engine.

## Slices

Each one ends with its checks passing and a commit, so the work can stop after any of them.

| # | Slice | Done when (checked by) |
|---|---|---|
| C1 | Sheets with frames, pivots, bounds and clips: schema, both validators, core, commands `sprite.get`, `sprite.slice`, `sprite.setFrameMetadata`, `animation2D.*` | Rust and TypeScript accept and refuse the same files; old replays keep their hashes; command tests |
| C2 | Sprite editor: cut a sheet, set pivots and bounds, make clips, preview them, put the character in the scene | Chrome: a character made by hand plays in the game and survives a reload |
| C3 | Import a PNG as a sheet or texture, in the editor and as `sprite.import` | hostile PNG files refused; the same pixels in Node and Chrome; the picture survives save, ZIP and play |
| C4 | Tile maps and parallax in the core: drawing, solid tiles, `tilemap.*`, `parallax.set` | golden pictures on both backends; replays on a tile floor; command tests |
| C5 | Tile painting in the viewport: brush, rectangle, fill, eraser, picker, layers, parallax | Chrome, mouse and touch; one undo step for each stroke |
| C6 | 3D: primitives, bones, tracks with targets, pitch and roll, `mesh.*`, `skeleton.*`, `animation3D.*`, `character.create` | golden pictures; poses checked against hand-worked numbers; command tests |
| C7 | Character editor: parts, bones in the viewport, clips and keys on a timeline, preview | Chrome: a character assembled and animated by hand plays in the game |
| C8 | The scripted person makes both characters; broken copies; phone sweep; independent review; report | `pnpm verify` in a fresh clone |

## Added on 2026-12-22: templates for the main genres

The person asked for "good templates for main genres, like infinite runner games, board games, similar to Ren'Py games", and for making
a game to feel smooth. The master prompt has templates in Phase 7; most of what these need is 2D, so they come **right after C5, before the
3D slices C6 and C7**. A template is a small finished game with commented scripts, whose main numbers are fields in the inspector.

**Changed on 2026-12-23:** the sixth template, a 3D explorer, comes after C6 and C7 instead of before them. Its hero is then made with the character
tools, which is a better test of them than a hero of three boxes, and nobody has to rebuild it later.

**Added on the way:** what a 3D world needs and the engine did not have, found while the island was built: stairs without jumping, textures in true size, fog that ends
for each pixel, weather from a script ([ADR 0031](../adr/0031-worlds-to-walk-in.md)), and a character that begins facing the way it was put. The character editor (C7) poses
in the scene view itself instead of in a view of its own ([ADR 0030](../adr/0030-posing-in-the-scene.md)).

| # | Slice | Done when (checked by) |
|---|---|---|
| G1 | Text on screen (a `Text2D` component with a pixel font that has lower case and accents, word wrap, letters appearing one by one) and tap or mouse input (`input.pointer`), both part of the fixed step and of replays | golden pictures; replays with taps; Chrome with mouse and touch |
| G2 | A dialogue player: lines, speakers, portraits, backgrounds, choices, flags and jumps, from the story format designed in Phase 2 ([`story-data-model.md`](../design/story-data-model.md)); commands to read and write it | core tests; a story played through both of its endings by a replay |
| G3 | Endless runner, board game and visual novel; then platformer, top-down adventure and 3D explorer | each one is won by a saved replay, has test files, and plays on a phone-sized screen |
| G4 | A gallery in New project: a picture, what the game is, what to change first | Chrome: pick a template, change one number, play it |

## Verification

The same rules as before: unit tests, the Rust and TypeScript parity test, golden pictures, replays, the editor driven in headless
Chrome, copies of the build broken on purpose. Automated, simulated and real-device results are kept apart, and no real device is
available here. Budgets: initial editor JavaScript at most 250 KB Brotli (111 KB now), core WASM at most 500 KB Brotli (97 KB now).

## Not in Phase 6

Skinning and weights, vertex editing, merging meshes, glTF and OBJ import, onion skin, a pixel painter, palettes, 2D bones, animated
tiles, one-way platforms, retargeting. The cutscene timeline of the story tools (roadmap) is not built either; the clip editor is what
it would stand on.

## Risks

- **Size.** This is as much work as Phase 5. The slices are ordered so that the 2D half (C1 to C3) is useful alone.
- **The project format grows in four places.** Two loaders have to agree; the parity test over fixtures is what keeps them together.
- **A person's PNG is untrusted input** in the page, in the game's frame and in Node.
- **The timeline on a phone** is the hardest screen of the editor so far.
