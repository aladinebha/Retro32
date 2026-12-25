# 0050: How fine a picture is drawn

- Status: accepted (milestone 5)
- Date: 2026-12-25

## Context

Everything was drawn in 320 by 224 pixels, or however many a project said, and then made larger. That is right for a game that wants to look old, and wrong for one that does not. Phones make
it harder: a window there can have three times as many pixels as the eye sees, and more than the chip can fill in time.

## Decision

1. **A look says `pixels` or `window`.** With `pixels` the picture has the size that the project says, as before. With `window` it is as fine as the window. What is seen of the scene is the same
   in both, and so is every number in a script: a 2D level is still measured in its own pixels.
2. **With `window` the picture is as large as fits.** With `pixels` it is made larger by whole numbers when there is room, so that all pixels are equally large.
3. **Never more than 1,440 lines.** A larger window gets a picture of 1,440 lines, made larger.
4. **There is one picture in between when it is needed**, and only then: for the changes of the whole picture, and for windows with more than 1,440 lines. Its pixels are as large as those of the
   finest pass, so a palette and grain have the same coarseness as the game.
5. **The page can ask the browser part for less** (`Renderer.quality`): fewer lines, no shadows, no glow, no smoothed edges. It changes no game and no packet.
6. **Nothing asks for less by itself yet.** To lower it well, one has to know what is slow on real phones, and no phone has been measured. The measuring copy of a game times the looks one after
   another, also the modern one without shadows, glow and smoothed edges, so that the first measurements answer that.

## Consequences

- New projects begin with the look *Modern* and are sharp in any window. Projects from before say nothing about looks and stay as they were.
- A game with *Modern* can be too slow on an old phone, and it will not help itself. Whoever makes it can choose another look, or parts of one.
- Pixel art that is moved by less than a pixel moves smoothly with `window`, where it jumped before. For 2D a new project has `window` with sharp textures.
