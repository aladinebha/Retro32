# 0075: Rays to the lamps

- Status: accepted
- Date: 2026-12-29

## Context

Lamps lit whatever was near them, also through a wall or a person. A street at night with sixteen lamps looked as if nothing stood on its ground. A shadow picture for each lamp, as for the sun, would mean
drawing the scene up to sixteen times (six times that for a lamp that shines all around). Graphics cards have hardware that traces rays, but no browser offers it: WebGPU has a proposal for it and no standard.

## Decision

1. The engine traces the rays itself. For each point of the picture and each lamp that reaches it, a ray goes towards the lamp, step by step, through the picture of how far away everything is, which is there already.
2. A ray is at most nine metres long and has 10 steps, 18 in the highest quality. Its beginning differs from point to point, so that the steps are not seen. A ray that is only stopped near its end stops only a part of the light.
3. A lamp that would hardly be seen at a point gets no ray, and neither does what is seen in the wet ground.
4. What a ray meets counts as about seventy centimetres thick. Along a surface that is seen from the side it has to be farther behind, or the surface would throw a shadow on itself.
5. The quality `light` and the rungs of the self-adjustment that turn off the other rays turn these off as well.
6. It is the same in WebGPU and in WebGL2.

## Consequences

- What is not in the picture throws no shadow: somebody behind the camera, or the far side of a thing.
- The two reference pictures with a lamp and a block changed on purpose. At the edge of such a shadow a single point may fall on the other side in the other graphics system; that picture has its own limit.
- The colours of light that comes from surfaces are not traced. The ground mirrors, and corners get darker, as before.

A game's compiled scripts may now be 2 MiB together, not 1: every scene has a script of its own that brings its shared parts with it. One script stays at 256 KiB.
