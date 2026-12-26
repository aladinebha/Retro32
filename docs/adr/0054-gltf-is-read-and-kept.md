# 0054: glTF is read by our own reader, and what is kept is glTF too

- Status: accepted (milestone 7)
- Date: 2026-12-26

## Context

Figures come from Blender as glTF 2.0, which is a large format with many extensions. A complete reader (three.js, Babylon) would be larger than the engine, and it would run on files that strangers have made.
The project must not lock anybody in, and a file that was changed in Blender has to come in again without losing the work done here.

## Decision

1. **Our own reader for a named part of glTF** (`importers/`): meshes of triangles, bones, movements, base colours and pictures. Everything else is either left out with a note or refused with a sentence that says
   what to do. It runs in the editor and in the commands, never in a game.
2. **What the project keeps is glTF as well**: `assets/<name>.glb` with one mesh in one strict arrangement, no pictures. A game reads only that arrangement (`runtime/src/model-file.ts`), so its reader is small, and Blender
   opens the files.
3. **Movements become ordinary clips** (ADR 0029), away from the rest pose, with only as many keys as a small error allows. The timeline, events, cinematics and scripts need not know where a movement came from.
4. **Marks of what came.** A figure remembers a mark for each movement, mesh and picture as it was when it came. Bringing the file in again compares: what still has its mark is replaced, what has not was changed here and stays.
5. **The way out** (`model.export`) writes a figure with bones and movements as one GLB file. Stiff parts are given weights to their bone, because glTF knows bones only through skins.

## Consequences

- No new dependency. 20,000 damaged files were tried on the reader, and every one was read or refused in an orderly way.
- Compressed files are refused. Reading Draco would need its decoder, which is larger than the engine.
- Smooth curves are not kept as curves.
- Movements that are written out are sampled 60 times a second, so a file is larger than the project it came from.
