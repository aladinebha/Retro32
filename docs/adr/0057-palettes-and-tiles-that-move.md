# 0057: Palettes are copies of the picture, and a frame says how its tiles move

- Status: accepted (milestone 7)
- Date: 2026-12-26

## Context

A hero in blue and one in red should not need two pictures, and water on a map should move without a script. Both have to work in the same way on WebGL2 and WebGPU.

## Decision

1. **A palette names colours of the picture and what they are shown as.** The page makes one more picture for each palette when the game is loaded. The core only knows the names: it numbers these pictures behind all assets, in the
   order of the assets and of the names, and a sprite or a map that wears one is drawn from that picture. The renderer and the shaders did not change.
2. **A frame can name a clip of its sheet** (`frameData[].clip`). Wherever it is a tile of a map, the frame is shown that the clip has at the time of the world. The map keeps the number that was painted, and the tile's own
   solid part counts.
3. **Colours are counted, not guessed**: `sprite.colors` lists them, and the editor shows the picture in the open palette with the same function that the game uses.

## Consequences

- A palette costs as much graphics memory as its picture. The limit for the pictures of a project counts them. Colours that are looked up in the shader would cost less, and would need pictures of another kind; that can still be
  done without changing the format.
- All tiles of a kind move in step. A map costs nothing more than before.
- A palette is part of the state only when somebody wears one, so replays from before are still the same.
