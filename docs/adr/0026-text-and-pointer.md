# ADR 0026: Text from sheets of letters, and one pointer that is part of the inputs

- **Status:** accepted (Phase 6, slice G1)
- **Date:** 2026-12-23
- **Deciders:** implementing agent, within the approved plan

## Context

Until now a game had no words: the engine drew the lines above the picture, and a game could not. A visual novel is words, a board game is played with a
finger, and both have to be tested by a program as well as by a person. Text that a browser draws differs between browsers, and a click that a page handles
by itself is not in a replay.

## Decision

1. **A font is a sprite sheet that says which characters its frames show** (`font.chars`, with optional `widths`, `spacing` and `lineHeight`). There is no
   font file format and no second loader. `builtin:letters` is such a sheet, made by the code: 244 characters in cells of 7 by 12 pixels, with small letters
   and the accents of the languages of western and central Europe; their order is frozen, so a frame number stays the same letter. Whoever draws letters on a
   grid makes them a font with one command, `sprite.setFont`, which measures the widths from the picture. A character that a font lacks is shown without
   its accent, in the other case, or as a question mark: never as nothing.
2. **Text is a component**, `Text2D`: the words, the sheet, `align`, `valign`, `width` (lines wrap at words), `space` (`world` or `screen`), `layer`, `order`, `tint`,
   `shadow` and `speed`, which makes the letters appear one after the other. It is laid out in whole pixels by the core, so it looks the same everywhere, and
   letters are sprites in the frame packet, sorted with the others. The lines are those of the whole text, so no word jumps while it is written.
3. **`{name}` in a text is the game variable `name`** (`{score:5}` with at least five digits). A score needs no script that keeps a text up to date.
4. **How much of a text has appeared is state of the game**: it is counted in fixed steps, is in the state hash, and a script reads it (`done`) or ends it
   (`finish()`).
5. **There is one pointer**: the mouse, or the finger that was put down last. It is a place in the picture (whole pixels) and a state (gone, there,
   pressed), and belongs to the inputs of a step like the buttons: saved replays, test files, the runner and agents give it in the same way
   (`press: [x, y]` or `pointer: [x, y]`). Older replays have none and are unchanged.
6. **The project says that it is played with the pointer** (`settings.input.pointer`, or `"pointer": true` on a button action). Then no stick and buttons
   are drawn over the picture on a phone. With `"pointer": true` on an action, a press anywhere is that button; the core does this, not the page, so
   it is the same in a replay.
7. **What is under the pointer is asked, not sent**: `input.pointer.over(entity)` looks at what the entity shows (its sprite, text or tiles) or its
   collider, with the camera of that step. There are no click events that a script has to subscribe to.
8. **The page never loses a tap.** A press and its release between two steps are given to the game in two steps, in order. A press beside the picture
   counts at its edge; a mouse that only hovers there is gone.

## Consequences

- The step functions of the core take eight numbers instead of five (ABI version 5). A page and a core of different versions refuse each other, as before.
- Games can now show a menu, a score and a story, and a test can play a tapping game with no mouse.
- Letters are limited to pictures: no kerning, no right-to-left or joined scripts, no input method. Chinese or Arabic need a sheet with what the game says and
  a person who lays it out. This is written down in `docs/backlog.md`.
- One pointer means no pinch and no two thumbs. The stick and buttons on the screen stay for games that need them.

## Alternatives

- **Text drawn by the browser on a canvas above the picture:** all the world's scripts for free, but different in every browser, not in the frame packet,
  not in golden pictures and not under the sprites of a higher layer.
- **Click events to scripts** (`onClick`): shorter to write for one button, but the order of events and what lies on top would need rules of their own; a
  behavior that asks `pressed && over(this.entity)` is one line and shows what it does. The dialogue player uses the same question in the core.
- **Several pointers:** no template needs them, and every one would make a replay's step longer.
