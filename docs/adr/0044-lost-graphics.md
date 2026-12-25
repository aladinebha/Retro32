# 0044: A game goes on when the browser takes the graphics away

- Status: accepted (milestone 3)
- Date: 2026-12-25

## Context

A browser may take the graphics away from a page at any time: another program needs them, their driver is started again, a phone wants its memory back while the page is in the
background. Whatever was on the graphics card is gone then. Until now the next frame was an error, the loop stopped, and the player had to begin again. Many web games do the same, or
pause and ask for a reload.

WebGL2 and WebGPU each have their own way back: the event `webglcontextrestored`, and a new adapter and device. The first one comes when the browser likes, or never. And a canvas belongs
for good to the kind of graphics that was asked for on it first, so a page whose WebGPU does not come back cannot go on with WebGL2 on the same canvas.

## Decision

1. **A new canvas takes the place of the old one**, with a new renderer that is made exactly as the first one was, also with the fall from WebGPU to WebGL2. So there is one way back for
   both, it is the way that every start of a game goes, and it does not depend on an event that may never come. `GameScreen` (`runtime/src/screen.ts`) does it; the editor's scene view uses
   it too.
2. **The art is put in again from the files**, which the page keeps as they came (PNG files are small). The pixels are not kept: they would take their size twice.
3. **The game waits while there is no picture**, and its sounds with it (`GameHost.hold`). Nothing shall happen to a player who sees nothing. It goes on with the step that comes next; time
   without a picture is not made up for, and what was pressed in it does not count. No step is lost and none is added, so a recorded game ends as it always does.
4. **It tries at once, then after 0.25, 0.5, 1, 2 and 4 seconds, and only while somebody looks at the page.** After 0.4 seconds the page says what is going on. When nothing helps it says
   what one can do, with a button to try again. The game still waits in its step.
5. **WebGPU that is lost twice within a minute makes place for WebGL2.** Graphics that are lost more than five times within a minute are given up, until the person tries again: something
   in the picture may be what brings them down.
6. **A frame that cannot be drawn because of a loss says so** (`lost` in the result of `render`). All other failures of a frame are errors, as before. A call can fail before the browser
   tells of the loss, so after each failure the renderer asks whether that is the reason.

## Consequences

- Tried in Chrome 158 without a graphics card (`pnpm graphics:check`): with both kinds of graphics, a game goes on after the page gave its graphics up and after the graphics process of
  the browser was crashed. After the crash it went on within 0.4 seconds. Two recorded games end with the same state and the same pixels when the graphics are lost on the way.
- Not tried: a real phone that takes the graphics away in the background, Safari, Firefox, and a real driver that is started again.
- The canvas of a page can change. Whoever listens on it listens again (`onCanvas`); what lies over it, such as the stick for the thumb, is not touched.
- The renderer demo (`demo/index.html`) and the measuring of the engine do without this: there a lost device is still an error.
