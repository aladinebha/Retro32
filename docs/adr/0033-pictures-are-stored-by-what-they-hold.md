# 0033: Pictures are bytes, and are stored by what they hold

- Status: accepted (milestone 1); replaces points 2 and 5 of [ADR 0023](0023-own-pictures.md)
- Date: 2026-12-24

## Context

In the document a picture was base64 text and counted as a text file: 768 KiB at most, a third larger than it is, and compared, copied and searched like text.

## Decision

1. **In the document a picture is its bytes** (`FileContent` is text or a `Uint8Array`). Nobody changes them; another picture is another piece of bytes. Undo keeps the
   piece and not a copy.
2. **In a store its name is made from its content:** `assets/<first 32 hex digits of its SHA-256>.png`, and `files` in `project.json` says which picture of the project it is.
   The same picture under two names is there once, and a save never writes over a picture. In the editor, in commands and in scripts pictures keep their own names.
3. **A picture that somebody puts into the folder under its own name** (`assets/hero.png`) takes the place of the stored one and goes into the store at the next save. So
   another program can still change a picture.
4. **Limits:** 2,048 pixels on a side, 17 MiB a file (a picture of that size with a different colour in every pixel fits), 256 MiB and 33.6 million pixels (67.1 since [ADR 0067](0067-room-for-the-pictures-of-a-long-game.md)) for all pictures of
   a project (128 MiB on the graphics card). A ZIP file may have 320 MiB.

## Consequences

- Whoever looks into the folder sees names that say nothing; `project.json` has the list.
- `sprite.import` still takes base64 text, because JSON has nothing else. One message through the relay or `retro32 serve` has at most 4 million characters, so an agent can
  send pictures of up to about 3 MB; larger ones go into the folder.
- Playing from the editor sends all pictures to the game each time.
- **Not tested:** a project that comes near these limits. The person took the test with 100 MB of pictures out of the milestone on 2026-12-24.
- Sound files (WAV, MP3, OGG) have been stored in the same way since [ADR 0038](0038-the-game-decides-what-is-heard.md).
