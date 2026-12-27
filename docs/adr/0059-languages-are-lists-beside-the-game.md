# 0059: Languages are lists beside the game, and lines have recordings

- Status: accepted (milestone 8)
- Date: 2026-12-27

## Context

A story is written, changed and translated at the same time, mostly by people who do not use the editor.

## Decision

1. **A translation is found by a key that does not depend on the words**: a line and a choice by their id, everything else by the place where it stands.
2. **Each translation keeps the words it was made from.** When the game has others now, the text is marked, and nobody has to remember what was changed.
3. **The engine knows no languages.** Whoever starts a game puts the texts of one language in their places first. So all of the engine stays as it is.
4. **The language is no part of the game's state.** Replays, hashes and saved games are the same in every language. A script gets a text to show and must not decide by it.
5. **A recording is an ordinary sound** in the group `voice`, named by a line or by its translation. Files find their lines by their names. A page loads only those of the language that is played.
6. **A table is guarded**: a cell that a spreadsheet would take for a formula gets a mark in front.

## Consequences

- A text that is deleted leaves its translation behind until somebody tidies up, so it is there again when the text comes back.
- Words written into a script are not translated. `texts.get` is the way, and nothing warns about the others.
- The sentences of the page itself exist in six languages. Whoever makes a game cannot change them yet.
- Letters that run from right to left need another layout of text.
