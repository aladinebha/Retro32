# 0063: Surfaces with depth, and three qualities of picture

- Status: accepted
- Date: 2026-12-27

## Context

The person asked for stone, metal and wet asphalt that look real. Every surface was a flat picture that scattered light like chalk. The usual answer is three or four more pictures for each surface. The
street that this was made for already uses most of the pixels that a project may have, and a page has to load them all.

## Decision

1. **Relief comes from the picture that is there.** Its dark parts lie lower. In photographs of stone, joints, cracks and bark that is nearly always so. It costs two more looks at the texture for a pixel.
2. **Gloss and metal are one number for a surface**, changed a little by how bright the picture is there. The lights are those of the sun and the lamps (GGX).
3. **Haze is worked out and not sampled**: for each lamp there is a formula for the light along a line, so it needs no steps and no picture.
4. **Wind moves the corners in the shader**, by their height above the foot of the mesh, for the picture and for its shadow. Colliders stay.
5. **Format 5.0 of the frame packet**: four bytes more for a draw.
6. **Rays** are sixteen looks at the picture of the sun along the line to the eye. **Contact shadows** are twelve looks at a picture of how far away everything is, which is taken beforehand with the pass
   that the sun has already. They are only drawn when something in the picture has relief.
7. **Three qualities**, `light`, `full` and `top`, chosen by the player in the menu; a phone begins with `light`. What a game does is the same in all of them. Up to sixteen lamps shine, on `light` eight.

## Consequences

- Everything can be left out, and all pictures from before keep every pixel.
- A picture with painted shadows, or a dark stone in a light wall, gets hollows that are not there. Such surfaces take less relief.
- The cost was not timed on a real device.
