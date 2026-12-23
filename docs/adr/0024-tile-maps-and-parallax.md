# ADR 0024: Tile maps in chunks, solid tiles without colliders, and parallax that only moves the picture

- **Status:** accepted (Phase 6, slice C4)
- **Date:** 2026-12-23
- **Deciders:** implementing agent, within the approved plan

## Context

A level of a 2D game is hundreds to thousands of small pictures in a grid. Built from entities (as the example games are) it is slow to make, heavy to
save and slow to simulate: every block is an entity with a transform, a sprite and often a collider. The master prompt (11.3) asks for tile sets, layers,
chunked storage, culling, collision data on tiles, several parallax layers and changes that do not rebuild a whole map. The templates need all of it.

## Decision

1. **A map is a component**, `Tilemap2D`, on an entity: an `atlas` (the tile set is an ordinary sprite sheet, a tile is one of its frames), a size of a
   cell, `layer` and `order`, a `tint`, `visible`, `solid`, and `chunks` of 16 by 16 cells. An empty cell is -1. The entity's position is the
   top-left corner of cell 0, 0; its rotation and scale do not count, so the grid stays a grid. Columns and rows may be negative. At most 1,024
   chunks a map, from -16,384 to 16,383 on both axes. Several maps make the layers of a level.
2. **What is solid belongs to the sheet**, not to the map: the solid part (`bounds`) of a frame that slices C1 and C2 introduced. A half block is a frame
   whose lower half is solid. Whoever paints a tile has then said everything. A map with `solid: false` stops nothing (what is behind and in front).
3. **Tiles are not colliders.** The physics asks a map for the solid rectangles near a mover, a ray or a trigger. They count as collision layer 0 with a
   full mask, and an event names the map's entity. A character moves over tiles to the last bit as over one long collider, so there are no seams to
   get stuck on.
4. **In a frame packet, a tile is a sprite.** Only the tiles in view are written, sorted by layer and order with everything else, so a sprite can stand
   between two layers of tiles. At the same layer and order a map is behind the sprites, so what stands on a
   level needs no number of its own; layers and orders go below 0 (-32,768 to 32,767), so a background needs none of the others to move up. The
   budget of a sprite pass went from 16,384 to 65,536 records; the engine says when it had to leave tiles out.
   `TILEMAP_2D` stays a reserved pass kind: a screen of 16-pixel tiles is about 300 sprites, which the batcher draws as one or two draw calls, and
   a second path through both graphics back ends would have to be sorted against the sprites anyway.
5. **Chunks are shared until a script changes one.** `tilemap2D.get`, `set`, `cellAt` and `centerOf` read and change cells; a change copies one chunk and
   updates the state hash by that chunk alone. At most 4,096 changed chunks a world.
6. **Parallax is a drawing offset.** `Parallax2D` (`factor`, `repeat`, `scroll`) moves the picture of an entity and of everything under it, never the
   entity: the simulation, the colliders and the state hash do not know about it. When the camera shows the top-left corner of the level, a layer
   is where it was put, so what the person sees in the editor is where things are. `repeat` draws copies, at most 64 on an axis.
7. **Commands paint with text.** `tilemap.create`, `tilemap.setCells`, `tilemap.query` and `parallax.set`. A level can be written as lines of characters
   with a legend and is read back in the same form: a program that writes text can see the shape of what it writes. One call is one undo step and changes only
   the chunks it touches. When a program emptied most of a map, saving that asks a person first (what the person erased in the editor does not,
   [ADR 0025](0025-own-deletions-are-saved.md)).

## Consequences

- Old projects and replays are unchanged: a world without maps has the hash it had.
- A tile cannot be turned or mirrored on its own, and there are no animated tiles and no platforms that can be passed from below yet
  (`docs/backlog.md`). A sheet can hold the mirrored frame; an entity with a sprite can stand in for a moving one.
- A sheet's frames are numbers in a map. A cut that removes a frame that a map uses is refused; one that moves frames shows other tiles, which the
  sprite editor says before it cuts.
- The render-only offset means that a parallax layer must not hold things a player can touch. The editor says so.

## Alternatives

- **One entity for each tile**, or colliders made from tiles at load: simple, but heavy for the reasons above, and a floor made of many colliders has
  seams.
- **A tile pass with its own shader** (a grid texture drawn as one quad): fastest for large zoomed-out maps, but it cannot stand between sprites of the same
  layer, needs a second code path in WebGPU and WebGL2, and saves nothing at the sizes this engine draws.
- **Run-length or base64 cells in the file:** smaller, but a person can no longer read or compare a map; the files are written with 16 numbers on
  a line, so a chunk looks like the piece of the level it is.
