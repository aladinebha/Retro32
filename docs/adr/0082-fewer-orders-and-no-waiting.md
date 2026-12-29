# 0082: Fewer orders, and no waiting

- Status: accepted
- Date: 2026-12-29

## Context

A street of a large game was looked at with a stop watch. The browser takes four steps for a picture, one after the other: the game runs in its Worker, the page puts the picture together, the process of the browser that
owns the graphics looks at the orders, and the graphics card draws. Two things cost time and gave nothing:

- With WebGPU the page asked after every picture whether something had been wrong with it, and waited for the answer of that other process, about 3 ms, before it asked for the next picture. The next picture was only asked
  for when the one before was done, so one that was a little too slow for a screen of 60 pictures a second was shown 30 times a second.
- Each thing was drawn with an order of its own, and with WebGL 2 each order came with the numbers of the thing and with everything that belongs to it, whether the thing before had needed the same or not. A street is made
  of the same few lamps, trees, windows and stones.

## Decision

1. **Nobody waits for the answer.** What was wrong with a picture is told with the picture after it, and ends the game as before. A picture that is asked for as an image, for a test, still waits.
2. **The next picture is asked for first.** One picture at most waits for the one before it, and it gets all the time that has passed. Pictures are never made at the same time.
3. **Things that are alike are drawn with one order**, 64 at most: the same mesh, textures and kind of surface. What is different about them (where they are, their colour, which lamps reach them, which bones bend them)
   stands in one list that a shader reads by the number of the thing. Nobody has to mark them or to put them together: `renderer/src/renderer-3d/runs.ts` finds them for each picture.
4. **Those that are alike are put in an order by who sees them**: the camera, the sun, the wet ground. What the camera sees of them is in one piece then, and what the wet ground shows too. The sun needs two orders where
   something mirrors.
5. **The mirrored picture is drawn from near to far**, too. It has no pass that finds out before what is nearest.
6. What one order has in common with the one before it is not told again.

## Consequences

- In the street that was looked at (999 things, the quality `low`), a picture takes 2,276 calls of WebGL 2 instead of 15,941, and 3,630 instead of 25,054 in `top`. The page's own part of it takes 3.4 ms at least instead of
  4.5, and 3.9 instead of 5.6 (measured in a container without a graphics card, so only the page's own work says something).
- The pictures are the same: all pictures that are compared with kept ones were, on both graphics systems, without a new one being kept.
- Of two things that lie in exactly the same place, another one may be in front now, because they are not drawn in the order of the scene any more. Which one it was before was chance as well: it depended on rounding.
- 64 things take 16 KB, which is the least that WebGL 2 promises for one block of numbers.
