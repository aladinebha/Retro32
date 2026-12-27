# 0065: A published game gets smaller pictures, the project keeps the exact ones

- Status: accepted
- Date: 2026-12-27

## Context

A street with painted surfaces had 45 MB of pictures as PNG, more than half of the game. Whoever plays it waits for them. A project may only hold PNG ([ADR 0033](0033-pictures-are-stored-by-what-they-hold.md)), because the commands, the
editor and the command line read every pixel with the same reader, and Node has none for other kinds.

## Decision

1. **Only what is published changes.** The project keeps its PNG files to the byte, and nothing in its format is new.
2. **WebP with quality 0.9**, for pictures that are only surfaces of models, have 65,536 pixels or more and more than 256 colours, and when it saves 30% or more. Sheets of sprites and pictures with few colours stay
   exact: there every pixel is meant.
3. **A picture that can be seen through is packed as two halves**, its colours above and how solid they are, in grey, below. A canvas forgets the colours of pixels that nobody sees, and the edges of leaves need them.
4. **The browser packs and unpacks.** In the editor it is there; the command line starts Chrome for it. So no new library is needed. Safari cannot write WebP: published from there, the pictures stay as they are.
5. **It is the default.** `--exact-pictures` and a switch in the window "Publish" keep every pixel.
6. The page knows from its list `small` which file belongs to which picture, how large it is, and whether it has two halves. A file that is something else is told as damaged.

## Consequences

- The pictures of that street are 6.8 MB instead of 45.0 MB, and the game is 41.5 MB instead of 77.9 MB. What is left are mostly its models (34.7 MB).
- The memory on the graphics card stays the same: there the pictures are unpacked.
- The pixels come back through a canvas. A browser that is set to disturb what pages read from a canvas (some do so against tracking) would show disturbed surfaces. This was not tried.
- Tried in Chrome only.
