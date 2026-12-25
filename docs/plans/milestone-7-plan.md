# Milestone 7: characters (plan)

Asked for in the proposal: figures from Blender and better tools for those made here. Import of glTF with preview and re-import, bodies that bend, attached parts, palettes, animated tiles, onion skin,
layers of movements, export as glTF. Acceptance: a figure with movements from Blender walks in a game within ten minutes, by a person; a changed file is brought in again without losing the work done here.

## Decisions

1. **What the project keeps is glTF too.** The importer reads the large format and writes small, strict `assets/<name>.glb` files: one mesh, one arrangement of the data, no pictures. The game reads only
   that arrangement (`runtime/src/model-file.ts`) and refuses everything else, so its reader is small and Blender still opens the files. Pictures become PNG files as before.
2. **A bone stays an entity** (ADR 0029). An imported figure is a thing with bones and meshes below it, so moving, attaching, cinematics, scripts and the tree work as they do.
3. **A body that bends** is a `MeshRenderer` whose mesh asset names its joints (`joints: [...]`). The core finds them by name below the figure, as clips do, and writes their places into the picture
   data; the renderer has the rest pose of the skin and bends the mesh on the graphics card, in both backends.
4. **Movements become ordinary clips** of the figure's `AnimationPlayer`: turns, moves and sizes away from the rest pose. The importer takes the rest pose from the first moment of the idle movement, takes
   as many keys as are needed to stay within a small error, and says how large it is. So the timeline, events and cinematics work with them, and they can be changed here.
5. **Bringing in again**: the figure remembers what each movement and mesh looked like when it came (`imported` marks). What was not touched here is replaced, what was changed here stays and is named, and
   events, loops, sizes, colours, things attached to bones and own movements always stay. New bones and movements come, and those that are gone are named.
6. **A named part of glTF**: meshes of triangles, skins with up to 4 weights and 128 bones, movements of place, turn and size, colours of corners, base colour with a PNG or JPEG picture, unlit, sparse data, GLB
   and glTF with everything inside. A clear sentence for everything else: compressed meshes and textures, files beside it that are missing. Shapes that morph, metal, bumps and lamps are left out with a note.

## Slices

A reader, figure, writer (`importers/`), fuzzing · B skinning in packet 2.2 and both backends, golden pictures of a bending arm · C commands `model.import`, `model.export`, format, both loaders ·
D editor: drop a file, preview, bring in again · E attached parts and layers of movements · F palettes, moving tiles, onion skin · G docs, ADRs 0054 (glTF) and 0055 (skinning), checks, report, pack.
