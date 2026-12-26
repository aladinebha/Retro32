# Figures and models from Blender

Whatever Blender (or another program) exports as **glTF 2.0** can be brought into a 3D game: a chair, a house, or a person with bones and movements. Afterwards it is an ordinary part of the
project. Things hang from its bones, its movements are changed on the timeline, scripts play them, and it can be saved as a file for Blender again.

## A figure in ten minutes

1. **In Blender**: *File*, *Export*, *glTF 2.0*. Format *glTF Binary (.glb)*. Every movement that should come along has to be an action of the figure (*Animation*, mode *Actions*). Leave
   *Compression* off.
2. **In retro32**, in a 3D game: drop the file on the editor, or *Assets*, *Add asset*. A window shows the figure. Turn it, choose a movement and watch it.
3. Say what it is: **the hero** (the player moves it, and the camera follows), **somebody who stands there**, or something that is only kept in *Assets*. If it walks backwards, press *Turn it round*.
   The height is in metres.
4. **Bring in**, then **Play**. The movements are found by their names: `idle` or `stand`, `walk`, `run`, `jump`, `fall`. A script that comes with the hero chooses between them. It is a file of the
   project and can be changed.

## The file has changed

Bring it in again: *Assets*, the figure, *Bring in again*, or drop the file with the same name. Before anything happens, a list says what will be replaced, what is new, and what stays.

- **The meshes are always those of the new file.**
- **What you changed here stays**: movements you worked on, sizes, turned bones, colours, events, what hangs from the bones, and movements you made here. For each such movement you can take the one of the file instead.
- What the file does not have any more is named, and bones and movements stay.
- One *Undo* takes everything back.

## A hat, a sword, a lantern

Select a bone of the figure in the tree and choose a model under *Hang a model from it …*. The model is a thing below the bone and moves with it.

## One part moves, the rest goes on

In the timeline of a movement, *Which part of the body moves* can name a bone instead of the whole body. Such a movement plays **over** the others, on that bone and everything below it: an arm waves while the
legs walk. A script starts it with `play('wave')` and ends it with `stop('wave')`; one that plays once ends by itself. Four can play over each other.

## Back to Blender

**Save as a file for Blender** writes the selected figure with its bones and all its movements as a GLB file, whether it was made here or came from outside. Nothing in retro32 locks a figure in: the meshes in
`assets/` are GLB files as well.

## What is read, and what is not

| Read | Left out, and said | Refused, with a sentence that says why |
|---|---|---|
| Meshes of triangles, up to 200,000 in a file and 200,000 corners in a mesh | Shapes that morph, metal, roughness, bumps, glow | Compressed meshes (Draco, meshopt) and compressed textures |
| Up to 128 bones for a mesh; the four strongest for each corner | Lamps and cameras of the file | glTF of version 1 |
| Movements of place, turn and size, also with smooth curves | Lines and points; half-transparent things are solid, with holes | Files with a part missing that is beside them |
| Colour of the material, colours of the corners, a PNG or JPEG picture, *unlit*, both sides seen | | Files over 64 MB |

- Smooth curves become keys at the moments where they are needed, so a movement here is very close to the one in Blender and not exactly the same.
- A movement in which the figure walks away walks on the spot here, because the game moves the figure. The window says so.
- JPEG pictures become PNG pictures. The editor does that; an agent has to give a PNG.
- A mesh that bends cannot stand in a scene without the bones it needs.

## For agents

`model.import` (with `replace` to bring a changed file in again, and `dryRun` to hear first what would happen), `model.export`, `skeleton.attach`, `animation3D.create` with `over`. All in
[commands.md](commands.md). Why it is built this way: [ADR 0054](adr/0054-gltf-is-read-and-kept.md), [ADR 0055](adr/0055-bodies-that-bend.md), [ADR 0056](adr/0056-movements-over-movements.md).
