# 0070: What is near is drawn first, and a picture that fits the computer

- Status: accepted
- Date: 2026-12-28

## Context

The large scenes of a game were measured on a laptop with a small graphics card inside its processor: about 130 ms for a picture of 1280 by 720, nine tenths of it in the light of each pixel. Every
pixel went through sixteen lamps three times, also those that could not reach it, and a pixel that lay behind another one was lit all the same. Such a game also needs things that can be seen through (a
wall of water, a warning on the ground), which the 3D pass did not have.

## Decision

1. **Depth first.** Everything solid is drawn once for its depth alone, then with its light, and only where it is the nearest. Cards that draw in tiles (phones) do both in one pass. Textures with holes
   are looked up in the first pass, and all others skip that.
2. **Own lamps.** The renderer works out which lamps reach a thing, from the ball around it, and gives it a list. The light of the lamps, their shine and their glow in the air are one loop that ends with the
   list. Figures that bend have a ball around their bones, so that they are left out too when nobody sees them.
3. **Fewer looks for soft things.** Soft shadows, wet stones and the shade in corners take fewer samples and hide it with a pattern that is the same in both backends.
4. **Seen through.** A thing is `glass` or `light` (`MeshRenderer.blend`). They are drawn last, from far to near, by the middle of the ball around them. There is no order inside a mesh or between two that
   cut each other: that would take several times the memory, and a game can be built without it.
5. **A light along the edge** (`MeshRenderer.edge`) is worked out from the angle to the camera. It shares its byte in the packet with `sway`, so one thing cannot have both; both loaders say so.
6. **A picture that fits the computer.** The page of a published game watches when pictures come, and climbs down a ladder: fewer lines, without the fine work, fewer lines again; and up again when there
   is room (`runtime/src/ease.ts`). It uses the time between pictures and not the clock of the graphics card, which not every browser gives. When even the last step is slow, the title page says so and
   points to the menu that names the card. What a player chooses in that menu is not touched.

## Consequences

- The picture of soft shadows, wet ground and corners changed a little. Pictures in the style of old consoles, 2D games and the state of every game are the same to the last bit.
- A thing is drawn twice, so corners cost more and pixels less. Scenes with very many small triangles far away gain nothing.
- `edge` and `blend` are new words in the project format. Older projects do not have them and need no change; an older engine rejects a project that uses them.
