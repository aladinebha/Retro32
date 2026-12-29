# 0074: Things for near and things for far away, and a long street of lamps

- Status: accepted
- Date: 2026-12-29

## Context

A street of half a kilometre has trees, chairs, people and houses that are a few points high at its far end and are drawn with all of their triangles. And of its lamps the sixteen nearest shone: when the camera
went on, one went out and another came on, which could be seen as a jump.

## Decision

1. `MeshRenderer.range` is `[from, to]` in metres from the camera. The thing is drawn when its middle is in between. Two entities in the same place, one with `[0, 40]` and one with `[40, 300]`, are a thing with a
   near and a far form; one alone with `[0, 25]` is a detail that is left out where nobody could see it.
2. The core leaves them out when it writes the picture, so nothing about it reaches the renderer and the packet stays as it is. Who is shown stays shown for 3 % longer, so that nothing flickers when
   somebody stands at the border.
3. There is no fading between the two forms. It would need both of them drawn for a while, with an order. The border is chosen where the difference is small.
4. A lamp that shines only behind the camera takes no place among the sixteen. When more than sixteen are near, those that are nearly as far away as the first one that is left out shine less,
   down to nothing. A street of lamps goes on into the distance without one that jumps.
5. The editor draws the near form and leaves out what is only for far away, unless it is selected.

## Consequences

- Distances are measured for each camera of the game and not for the mirror of a wet ground: what is left out is left out there too.
- Physics and scripts do not know about it. A thing that is not drawn is still there.
