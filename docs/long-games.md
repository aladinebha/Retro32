# Long games

A game of ten hours has far more pictures and sounds than a phone has memory. You do not have to do anything about it, but it helps to know what the engine does
([why it works this way](adr/0058-a-scene-brings-what-it-needs.md)).

- **A scene brings what it names.** The engine reads which pictures, models and sounds a scene uses, also by way of its prefabs, dialogues, cinematics and scripts. The game begins when the first scene is complete.
- **The next scenes come while you play**, the nearest first, up to 64 MB of unpacked pictures.
- **What is far away is let go** when something nearer needs the room. What was drawn in the last five seconds stays.

If a picture does not arrive, the game stops with a "Try again" button and goes on where it was.

## What you can do

| Do | Because |
|---|---|
| Give every place a scene of its own | a scene is what is loaded and let go |
| Write names whole in scripts: `'tree-1'`, not `'tree-' + n` | a name that is put together while the game runs cannot be read before. It works, but the picture is loaded when it is first drawn |
| Keep one scene below 192 MB of unpacked pictures | what is over that comes later. A picture takes width × height × 4 bytes, whatever its file weighs |
| Put what several scripts need into one | see [code that several scripts share](scripting.md#code-that-several-scripts-share) |

## What was measured

`pnpm long:check` makes a game of 10 chapters, 40 scenes and 60 pictures of 1024 × 1024, 252 MB unpacked, and plays it to its end in headless Chrome. It fails when the last chapter takes more than a tenth more memory
than the second, or when the change to another scene stops the picture for more than 200 ms. The numbers are in the [report](reports/milestone-8-report.md). They come from one computer without a graphics card, not from a phone.
The project file itself, with all scenes and texts, stays in memory: that was small enough in the measurement not to need more.
