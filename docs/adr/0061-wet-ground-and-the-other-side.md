# 0061: Wet ground, the other side, what shines by itself, and trails

- Status: accepted
- Date: 2026-12-27

## Context

A game that is made with this engine begins on a street at night after rain. Its look needs four things that the engine did not have: a ground that mirrors lamps and windows, a puddle that shows another
street, windows and masks that shine without a lamp, and the trail of a heavy blow. Each is useful to other games too, so they are parts of the engine and not of the game.

## Decision

1. **The scene is drawn once more, upside down, for its wet ground.** The same draws, with the camera mirrored at the height of the ground, in half the size (540 lines at most), before the picture itself.
   The ground reads that picture at its own place on the screen. This is exact for a flat ground, it shows things that the camera itself does not see, and it costs the same however wet the ground is.
   Reading the reflection out of the finished picture would have been cheaper and would have lost whatever is above the edge of the screen, which in a street is most of the lamps.
2. **One height for each scene.** Every other height would cost another picture. Side streets, stairs and tables stay dry.
3. **Puddles are noise in the world, not a texture.** The shaders work out where they are from the place on the ground, with whole numbers, so both graphics systems have them at the same place. Between
   puddles thirteen samples above each other draw the picture out into streaks.
4. **The other side is part of the scene.** An entity says `otherSide: "part"`, and is then drawn only into a second mirrored picture; a mesh with `"window"` shows that picture. It could have been a scene
   of its own, but then two scenes would run at the same time, and what stands where could not be compared in the editor. The shadows of this side do not fall on the other one.
5. **What shines is a second texture** and a strength, added after the light and before the fog. The mirrored pictures have it too, so lit windows are seen in the wet street.
6. **A trail belongs to the core.** It keeps the last places of a line for each step and writes a ribbon with rounded corners, because only the core knows where a bone was between two pictures. It is drawn with the
   particles. It is only to be seen, and does not count for the state of the game, except for whether it grows.
7. **Format 3.0 of the frame packet.** The record of a draw is eight bytes longer, which an older reader cannot skip. Packets live for one frame between two parts of the same build, so nothing has to be
   converted. Project files stay in version 2: everything here is new and can be left out.

## Consequences

- A wet scene needs its geometry twice, and three times with a window. It was not timed on a real device.
- In the mirrored pictures both sides of every surface are drawn. Seen from below, the far side of a thing closes the gap of a pixel where it stands on the ground.
- `Quality.mirrorLines` lets a host make the mirrored picture coarser on a slow device. Nothing uses it yet.
