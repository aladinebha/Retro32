# 0055: Bodies that bend with bones that are things

- Status: accepted (milestone 7)
- Date: 2026-12-26

## Context

Until now a character was made of stiff parts that hang from bones (ADR 0029). Figures from Blender are mostly one mesh whose corners hang from several bones. The bones of retro32 are
entities: they have names, stand in the tree, are turned by clips and scripts, and things hang from them. A second kind of skeleton inside of a mesh would have needed all of that again.

## Decision

1. **The bones stay entities.** A mesh asset that bends names them (`joints`, in the order of its file), and the engine finds them by name below the figure: the thing that the mesh hangs from. What
   hangs below another figure, such as a rider on a horse, belongs to that one. The project's rules refuse a scene in which a bone is missing; in a running game a mesh whose bone has been removed is
   not drawn.
2. **The engine writes bones into the picture data** (packet 2.2): for each drawn mesh the matrices of its bones, between two steps like everything else. The renderer holds what never changes, the
   rest of each bone and the weights, and multiplies both once for each picture.
3. **The graphics card bends**, with four weights in bytes for each corner. WebGPU reads the bones from a storage buffer. WebGL2 has none and reads them from a picture of numbers, because its uniform
   blocks end at 256 bones for a whole scene. Shaders for bending are made when the first such mesh comes, so games without one load nothing more.
4. **Whoever needs to know where a bent mesh is without drawing it** (a click in the editor, the size of a figure) bends it with `bentCorners` of the runtime, which does the same in TypeScript.

## Consequences

- Clips, blending, cinematics, scripts, attached things and the character editor work with imported figures without a change.
- At most 128 bones for a mesh and 16,384 for a picture. The normals are not exact for a bone that is stretched in one direction only: its light is a little off.
- A figure with many bones costs as much as that many entities. How much that is on a phone has not been measured.
- `tests/games/bending-arm` and its golden pictures hold both graphics systems against each other: at a moment of standing still, a little bent and folded, with a lamp and with shadows.
