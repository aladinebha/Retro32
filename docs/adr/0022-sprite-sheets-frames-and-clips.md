# ADR 0022: Frames, pivots, bounds and clips belong to the sprite sheet

- **Status:** accepted (Phase 6, slice C1)
- **Date:** 2026-12-22
- **Deciders:** implementing agent, within the approved plan

## Context

An atlas was a picture and a uniform grid. Clips lived in the `SpriteAnimator` of each entity, so ten coins carried ten copies of the same
clip, and changing a walk meant changing every walker. There was no way to cut frames of different sizes, to say where the feet of a frame
are, or to play a clip there and back. A character maker needs all of that in one place.

## Decision

1. **An atlas asset holds everything about its frames.** It is cut by a `grid` (as before) **or** by `rects`, a rectangle for each frame. It may
   have a `pivot` and `bounds` (the solid part) for every frame, and `frameData` for the frames that differ. It may have `clips`.
2. **An animator plays the clips of its sheet.** `SpriteAnimator.clips` is optional now. Clips an entity has itself come first when a name is in
   both, so every existing project loads and plays exactly as before: the recorded replays keep their hashes.
3. **The pivot of a sprite** is the one in its `SpriteRenderer`, else the frame's, else the sheet's, else the project's default for a frame of that
   size. The frame decides at drawing time, so a walk whose frames lean keeps its feet on the ground. The simulation does not read pivots.
4. **Three ways to repeat**: `loop` is `true`, `false` or `"pingpong"`. There and back is laid out when the project loads (`0 1 2 3` becomes
   `0 1 2 3 2 1`, with the events of the middle frames twice), so the clock, the order of events and the hashes have no new case.
5. **A clip that plays once may name what follows** (`next`). It starts in the step after the first one finished, and `onSpriteFinished` still
   comes. It works for keyframe clips too. A clip that repeats cannot have a `next`: it would never be reached, so the project is refused.
6. **`bounds` are data for tools and tiles.** The engine checks them but no component collides with them yet; tile maps (C4) use them, and the
   sprite editor offers them as a collider.
7. **One set of functions for the tools** (`runtime/src/sheet.ts`): rectangles, pivots, the order a clip shows its frames in, cutting a picture. The
   commands and the editor use them. A test plays six clips for 300 steps in the core and compares every frame with what these functions say.

## Commands

`sprite.get`, `sprite.slice` (by cell size, with a border and gaps, or by rectangles; it works out rows and columns from the size of the
picture), `sprite.setFrameMetadata`, `animation2D.create`, `animation2D.setFrames`, `animation2D.rename`, `animation2D.delete`,
`animation2D.preview`. Each change is one undo step. A cut that would take away a frame that a clip or an entity uses is refused with the place;
the pivots of frames that are gone go with them, and the result says how many. Renaming a clip changes the animators and clips that name it, and
lists the scripts that have the name in quotes, because only their author can tell what they mean.

`sprite.slice` with rectangles takes `was`: for each rectangle, the number the frame had before (null for a new one). Clips, frame data and the
entities that show a frame are then renumbered, so that deleting frame 0 or moving a frame does not change what the clips look like. A frame that is
still shown cannot be left out. Without `was` the frames are taken to have kept their numbers.

`asset.rename` came with this (ADR 0017 had made a rename a batch of an add, the changes and a remove). The batch would have dropped the pivots and
clips a sheet has now; the command keeps the asset, its place in the list and its handle, and changes the id in every component that names it. Which
fields name assets is one list (`ASSET_FIELDS`), and a test compares the list with the project schema.

## In the editor

The sprite editor covers the viewport and is loaded when it is first opened. What a tap or a drag means is worked out in `editor/src/sheet-model.ts`,
which knows nothing of the page and is unit tested; `sheet-canvas.ts` draws and turns fingers, mouse and keys into those calls; `sheet-editor.tsx` has
the fields. The preview uses the arithmetic of `runtime/src/sheet.ts`, which is compared with the core. Hand-cut and equal frames are the same thing
to the person: the first box drawn turns a grid into rectangles, and *Cut into N frames* goes back.

## Limits

4,096 frames for each sheet, a frame side of at most 1,024 pixels inside 4,096 x 4,096, 64 clips for each sheet and for each entity, 256 frames
in a clip. Sheet clips are shared between the entities that use them: 10,000 animators on a sheet with 64 clips hold one copy.

## Alternatives

- *A `Character` asset next to the atlas.* A second place for the same thing; the sheet is the character for now. A character with several
  sheets would need it, and can come later on top of this.
- *A list of clips as an asset of its own.* It would have to name its sheet, and break when the sheet is cut again. In the sheet, one check covers both.
- *Ping-pong as a third state of the clock.* Three more branches in the most-tested code of the core, for the same frames.

## Checks

Both loaders refuse the same 12 broken projects for the same reasons and accept the same good one (`tests/fixtures`). 7 core tests
(`core/crates/engine/tests/sheets.rs`), 11 tests of the commands and the arithmetic (`tools/src/sprites.test.ts`), unit tests of the editor's part
(`sheet-model.test.ts`, `edit-sheets.test.ts`), and a scripted person who makes a character in Chrome with a mouse and with touch events
(`pnpm editor:check --only sprites`).
