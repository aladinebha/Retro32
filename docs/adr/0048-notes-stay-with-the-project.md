# 0048: Notes stay with the project

- Status: accepted (milestone 4)
- Date: 2026-12-25

## Context

Whoever writes a story knows more than the game tells: who somebody really is, what is still to be decided, how a place looks. That was kept in other programs, or in comments of a dialogue,
where it can be read in the published game by anybody who looks. The proposal asked for plan data (lore, notes, boards) that never reaches the engine or a player.

## Decision

1. **A note is a text file in the folder `plan`** (`plan/the-hill.md`), beside `scripts` and `replays`. Everybody can read it without this program, and a comparison of two versions shows
   what changed.
2. **`project.json` does not name the notes.** Everything that is played or published is made from `project.json` and from the files that it names, so a note cannot get into it by a mistake
   in one place. A check in the browser writes a note, publishes the game, and looks through all files for it.
3. **They are text and nothing else.** No links that must be kept right, no fields. Text that belongs to one chapter is its `about`.
4. **They count for the limits of a project** (600 files, 8 MB of text) and have their own: 200 notes, 200,000 characters each.

## Consequences

- Boards with pictures, which the proposal also names, are not made. Nobody has asked for them yet, and a folder of pictures beside the game does the same.
- An editor from before this milestone does not open a ZIP file with notes: it says which files a project cannot hold. Without the folder `plan` it opens it. That is so with every new kind of file.
- An agent with read access can read the notes. That is meant: they say what the game is about.
