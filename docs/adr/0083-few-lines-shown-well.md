# 0083: Few lines, shown well

- Status: accepted
- Date: 2026-12-29

## Context

A game may begin with a light picture ([ADR 0079](0079-the-first-picture.md)): 600 lines at most, which a window of 1,080 lines shows almost twice as large. On a laptop with its built-in graphics that is what 60 pictures
a second cost. But it is also the first thing that a player sees, and it looked worse than it had to: edges were stairs that got larger with the picture, and letters and bars were drawn into the same few lines, so that they
were blurred. Four samples in each pixel would have smoothed the edges, but on such a computer they take almost half as long again.

## Decision

1. **Edges are smoothed after the scene was drawn** in the quality `low` (`Quality.antialias: 'after'`): one look at the picture, where one side of a place is brighter than the other, after an idea of Timothy Lottes (FXAA).
   It happens before anything lies over the scene, so no letter is touched by it. When the quality is taken back by itself (ADR 0070), the steps without the fine work do the same.
2. **A picture that is shown more than 5 percent larger than it was drawn is enlarged along its edges** and not across them, after the way that AMD's FidelityFX Super Resolution 1 does it. Where there is no edge, four places
   are mixed as before. This holds for every quality on a window that is larger than its lines.
3. **What lies over a scene is drawn when that has been enlarged**, as fine as the window is, with its own limit (`Quality.letterLines`). Letters are little work: they cover a small part of the picture. This begins with the
   first layer in 2D after the last scene that is drawn at the size of the window.
4. **It is drawn right on the canvas when nothing changes the whole picture after it.** Grain that lies over everything is done with the finish before it and lies under the letters then. A fade, a palette, or anything else that is
   for the letters too needs one more picture, as fine as the letters, and is done with that.
5. `renderer/src/shared/plan.ts` works all of this out before anything is drawn, from the packet, the canvas and the quality alone, so it can be tested without graphics.

Pictures of hard pixels stay as they are: each of their pixels is a square, and nothing of this touches it. So do games in 2D, and the format of a packet.

## Consequences

- A letter over a 3D scene looks the same in `low` and in `top`.
- An edge that is smoothed afterwards is a little softer than one with four samples, and something thinner than a pixel still comes and goes when the camera moves.
- With a fade, the picture has to be copied once more, at the size of the window. That is only while it fades.
- On a phone four samples cost next to nothing, because its graphics draw a small tile at a time. `light`, which phones begin with, keeps them.
