# 0068: Games that follow each other

- Status: accepted
- Date: 2026-12-28

## Context

A long story is made in parts, and each part is a project with limits of its own: 256 MiB of files, 67.1 million pixels, 192 MiB for a scene. Joined into one project, seven parts would be far beyond them, and the
limits are there for a reason. For the player it should still be one game that goes on by itself.

## Decision

1. A project may say in `publish.next` which published game follows it: a folder beside its own. Only a folder beside it, so a project cannot send a player to another website.
2. A script ends the game with `world.nextGame()`. Every host without a next game begins a new one instead, so the script is the same everywhere and its result is the same in tests.
3. The published page changes the game inside itself and does not open another page. So full screen stays, and the browser lets the sound of the next game begin. It takes the other game's description out of its
   page, reads that game's files, and puts that game's address in the address line.
4. Page and Worker talk in a language that may change from version to version. A page therefore only takes over a game that was published with the very same page program, and else opens the other page.
5. What the browser keeps gets a third entry for each game: that it was finished. A title page then offers to go on, and pressing that passes by everything that is finished too.
6. No variables go from one game to the next.

## Consequences

- Existing projects and published games stay as they are; the fields are optional. A project with `next` does not open in an older version, which says why.
- Games with `next` are published again together when the engine changes, or the player sees one more title page at that place.
- The frame in which the game ends stops at that step, but only on a page where something follows. Everywhere else frames are as they were.
