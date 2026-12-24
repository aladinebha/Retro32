# 0031: What a small 3D world needs: steps, pictures in true size, weather

- Status: accepted
- Date: 2026-12-23

## Context

The sixth template is a 3D explorer. Its first draft showed what was missing in the engine for anything larger than one flat floor: every kerb had to be jumped, a
picture on a long block was stretched into a smear, a floor that reached into the fog was not hidden by it, and no script could change the weather.

## Decision

- **`CharacterController3D.stepHeight`**: the highest edge that is walked up and down without a jump. Only who stands on something steps up, and only where there is
  room above. Who walks over an edge is put on the ground below when it is not further down than a step, so stairs are not a row of small falls. The default is 0, as before;
  heroes that `character.create` makes have 0.3 m.
- **`MeshRenderer.textureScale`**: the metres that a picture covers. It is then repeated in its own size on each side, however the thing is stretched. The place on
  the side is worked out in the vertex shader from the position and the scale of the thing; the frame packet carries the size in bits of a draw's flags that were not used.
  A block begins with a whole picture at a corner: with the size of the block itself, the picture covers it once.
  Left out, the mesh says how the picture is laid on, as before. It is meant for flat sides: round, smooth shapes keep their own texture coordinates.
- **The fog is cut off for each pixel**, not for each corner. A corner behind the end of the fog used to count as "just at its end", which made the fog thinner in the middle of
  long floors. Pictures of 3D games changed by at most 9 of 255 in a channel where a surface crosses a border of the fog.
- **Scripts have `world.environment`** (the colour of the sky, and the colour, the beginning and the end of the fog) **and `entity.light`** (colour, shade and direction).
  Like parallax, the sky and the fog only change how things are drawn, so they are not part of the state hash. A scene begins with what the project says.

## Consequences

- Stairs lift a character by a whole step at once, as in old games. There are still no slopes: collision shapes are boxes that do not turn.
- Two blocks beside each other do not share the seams of their pictures, because each measures from its own middle.
- Saved replays and the hashes of games that do not use the new fields are the same as before.
