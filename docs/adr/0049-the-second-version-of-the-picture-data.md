# 0049: The second version of the picture data

- Status: accepted (milestone 5)
- Date: 2026-12-25

## Context

The core tells the browser part what to draw with a packet of bytes for each picture ([frame-packet.md](../../protocol/frame-packet.md)). Version 1 knew sprites and one 3D scene with a sun.
Lamps, shadows, particles and changes of the whole picture had no place in it: the header of the 3D scene had one field left, and every list in it had a fixed place.

## Decision

1. **The header of the 3D scene is longer and says how many draws, lamps and billboards follow.** The payload must be exactly as long as these three say, so a wrong number is found before
   anything is drawn. That is a new major version: 2.0.
2. **Two new kinds of pass**: the lights of a 2D scene, which are multiplied with what is there, and the finish, which changes the whole picture. Both are ordinary passes in the order in which
   they happen. So glow and dark corners come before what stands on the screen, and texts stay clear, while grain, fades and few colours come after it.
3. **Whether a pass is drawn in its own pixels or in those of the window is a flag of the pass**, not another size. The core does not know the window, and what it writes must be the same on every
   device.
4. **Particles are not in the packet as such.** The core works out where they are and writes sprites in 2D and billboards in 3D. The browser part has nothing to remember from one picture to the
   next, so one packet always gives one picture.
5. **Nothing converts version 1.** A packet lives for one picture. No game, saved game or replay holds one, and a published game brings the core and the browser part that belong together.

## Consequences

- Every old picture of the tests was held against the new code, and none changed.
- The reader knows more rules. 24 packets that are wrong in one place each are refused, besides the 47 of version 1.
- Up to 8 lamps in 3D, 256 in 2D and 16,384 billboards. The nearest 8 lamps are taken; a hall with 20 torches changes them while somebody walks through it.
- `PASS_2D_EFFECTS`, which version 1 had reserved, became the lights.
