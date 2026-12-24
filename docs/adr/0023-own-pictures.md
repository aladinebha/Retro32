# ADR 0023: A project's own pictures are PNG files, read by one reader everywhere

- **Status:** accepted (Phase 6, slice C3)
- **Date:** 2026-12-23
- **Deciders:** implementing agent, within the approved plan
- Points 2 and 5 are replaced by [ADR 0033](0033-pictures-are-stored-by-what-they-hold.md): in the document a picture is bytes, and the limits are higher.

## Context

Up to now every picture came from the engine's thirteen built-in sources. A person needs their own characters, tiles and backgrounds, and a game
template needs art that belongs to the game and not to the engine. The project document, its history, the service worker that serves a game from the
editor, the ZIP file, the project folder and the headless runner all have to carry a picture, and a picture file from outside is hostile input.

## Decision

1. **A picture is a PNG file at `assets/<name>.png`** (folders inside are allowed, lower-case names, at most 128 characters). An atlas or a texture
   names it as its `source`; the built-in sources stay. A mesh cannot name one. No other format is stored: one format means one reader to trust.
2. **In the document a picture is base64 text**, like a script is text, so that undo, transactions, limits and the "what would this save lose" rule work
   with no new case. On a disk and in a ZIP file it is the real PNG file. The browser's own storage keeps the text.
3. **One reader, written here** (`runtime/src/png.ts`, no dependency): the commands, the editor, the game page and Node get the same pixels from it, at
   once and without a promise. It reads every kind of PNG (1 to 16 bits, palette, grey, alpha, interlaced), applies no colour profile, and has its own
   unpacker that may produce exactly the bytes the size of the picture says. A browser's own decoder would be asynchronous, differs in colour handling
   between browsers, and does not exist in the commands' Node process.
4. **One writer** (`runtime/src/png-write.ts`): a palette for up to 256 colours, plain packing, the same bytes on every machine.
5. **Limits:** 2,048 pixels on a side, 786,432 bytes for a file (so that its text fits in one file of the document), and 16.8 million pixels for all
   pictures of a project (64 MiB on the graphics card), counted from the first bytes of each file **before** anything is unpacked: a small file can
   hold a large picture.
6. **Only the picture is kept.** Bringing a file in drops every chunk that is not the picture: names, dates, places, comments, colour profiles. A file
   that is already in a project folder or a ZIP file is left as it is.
7. **A project with a bad picture still opens.** `project.validate` lists what is wrong (missing, damaged, frames outside the picture), the editor draws
   a stand-in and says it, and running the game is refused with the reason. Replacing the picture repairs it.

## Commands

- `sprite.import`: a PNG file as base64 text becomes a file and a sheet (or a texture), cut by `cell`, `rects` or `find`; with `replace` it takes the
  place of the picture an asset has, whose clips and pivots stay.
- `sprite.draw`: pixel art as text, one character for a pixel and a palette. An agent that cannot make a PNG file can still draw, and what it drew can
  be read in a review.
- `sprite.slice` has `find`: whatever has transparent pixels all around it becomes a frame, in reading order.
- `picture.list`, `picture.delete`. Removing the last asset that shows a file removes the file.

## In the editor

**Add asset → Choose a picture**, or a file dropped or pasted anywhere on the editor. Other formats (JPEG, WebP, GIF, BMP) are read by the browser and
become PNG. The window shows the picture as it will be used and offers what helps: the ways it can be cut, taking off a background of one colour, a smaller
size, and fewer colours. Nothing is sent anywhere. A dropped file never replaces the page, which is what a browser would do with it.

## What this does not do

- No animated GIF or APNG (the first picture only), no Aseprite or Photoshop files, no layers.
- The writer packs less well than zlib: a photograph in full colours becomes larger than it was, which is why a smaller size is chosen for it.
- Pictures are not shared between projects.

## Alternatives

- *The browser's decoder in the page and a library in Node.* Two decoders with different ideas of colour and of what is damaged, one of them
  asynchronous, and a dependency that parses hostile files.
- *Bytes in the document.* A second kind of file content through every layer: history, limits, messages, storage. Base64 costs a third more room.
- *Data URLs in the asset's `source`.* The project file would hold the art; every reader of the project would have to skip megabytes.
