# 0066: The player learns which graphics card draws, and chooses where a page can

- Status: accepted
- Date: 2026-12-27

## Context

Many laptops have two graphics cards, and a browser often takes the one that saves the battery. A heavy 3D game is then slow, and nobody knows why. A page can say a wish (`powerPreference`). Chrome and Edge on Windows pass over it for
WebGPU, and write a complaint into the console: there the settings of Windows decide for the whole browser. No browser lets a page list the cards or pick one by name.

## Decision

1. The menu "Picture" of a published 3D game names the card that draws, as WebGL tells it, or says that the browser draws without one.
2. **On Windows** it says where Windows is told to use the strong card. There are no buttons, because they would do nothing, and the browser is not asked.
3. **On other computers** the player chooses between the strong card and the one that saves the battery. It is kept with the other wishes and counts from the next start, because a card cannot be changed under a running game.
4. **On a phone** there is only the name.
5. Without a choice nothing is asked for, as before.

## Consequences

- It stays a wish. A browser may do something else, and the name in the menu is what tells.
- The name comes from a second, small WebGL context that is made when the menu is opened. It could in theory be another card than the one that draws with WebGPU.
- Browsers that hide the name (some do so against tracking) show nothing or something general.
- Tried in Chrome only, on a computer without a graphics card.
