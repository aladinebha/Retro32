# 0062: Skies behind the fog, light from below, and streets that stay sharp

- Status: accepted
- Date: 2026-12-27

## Context

The avenue of the first large game was built again on the real map: a kilometre of houses under a storm sky. Three things made its first pictures poor, and none of them could be mended in the game.
The sky is a ball around the scene, and the fog, which has to take the far houses, took the clouds as well. In the shade every side of a house had the same light, so carved windows and balconies went
flat as soon as the sun did not reach them. And the street turned to one grey a few steps in front of the camera, because a texture that is seen aslant was read from the small copy that is right for
its short side.

## Decision

1. **`fog: false` of a `MeshRenderer`.** One flag for one thing, and not a kind of its own for skies: the glow of a sign that must be seen through the fog needs the same. A sky stays an ordinary mesh with
   an ordinary picture, and can turn, be torn open or change like everything else.
2. **`ground` of the sun**: the light in the shade that comes from below. `ambient` is then what comes from above, and a side takes from both by how far it looks up. This is one line in the shader, needs no
   picture of the surroundings, and is what games of that time did for the same reason. Left out it is the same as `ambient`, and every scene from before keeps its look to the pixel.
3. **Four looks for one pixel** at textures that are filtered and seen aslant, on both graphics systems, always. It is not a setting: on a street it is the difference between stones and mud. Old looks with sharp
   textures do not have it, since they have no smaller copies either.
4. **Format 4.0 of the frame packet.** The header of the 3D pass is eight bytes longer. Packets live for one frame between two parts of the same build, so nothing has to be converted. Project files
   stay in version 2: everything here can be left out.

## Consequences

- Looks with smooth textures differ a little from before where a texture is seen aslant: they are clearer.
- Reading a texture up to four times costs time on weak graphics chips. It was not timed on a real device.
- Films can change the light from below like that from above, and scripts can with `light.ground`.
