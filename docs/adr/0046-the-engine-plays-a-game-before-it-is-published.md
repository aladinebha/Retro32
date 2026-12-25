# 0046: The engine plays a game before it is published

- Status: accepted (milestone 3)
- Date: 2026-12-25

## Context

Whoever publishes a game has played it a hundred times, the right way. Others do not touch anything at first, or press everything. A script that breaks then, a picture that stays black or a
missing file is found by a stranger. The idea to let a program play first, and to look through the finished files, came from reading the code of OpenGame; what is here is written anew.

## Decision

1. **Before publishing, the engine plays**: 20 seconds without touching anything, 60 seconds pressing by chance what the game listens to, and up to three recorded games of the author.
   The numbers by chance are the same every time, so a second look finds the same. It runs as fast as it goes, in the game page that Play uses, with its limits and its walls.
2. **What it can say, and no more**: the game breaks (when, in which script and line); every picture is one colour (more than 99.5 percent of it), so there is nothing to see; the state is the
   same whether somebody presses something or not. The input itself counts in the state's hash, so nothing is held for four steps before two plays are compared.
3. **The plan and the verdict are one piece of code** (`player/src/try-out.ts`). The editor and `retro32 publish` each play in their own way and hand back what they saw.
4. **The picture of the title page is a moment of one of these plays.** The project keeps which moment, not the picture, so a new version of the game shows its new self.
5. **The finished files are looked through** (`check-files.ts`): is everything there that is asked for, is a source map, a door for tests or an address of another website in them, and
   does itch.io take them (1,000 files, 500 MB, 200 MB a file, 240 characters a path).
6. **A broken game can still be taken from the editor**, which says plainly that it is broken; the command line writes nothing without `--anyway`. The person decides.
7. **The project keeps what belongs to publishing** in `publish`: the key, who made it, a sentence or two, the moment. It is optional, so the version of the format stays.
   A published game does not hold it.

## Consequences

- It does not say whether a game is good, or whether it can be won. Pressing by chance rarely gets far; a recorded game does.
- The key is made at the first publishing. Who takes that change back with Undo and publishes again gets another key, and players of the first version do not find their saved games.
- A copy of a project folder has the same key. Published on the same website, both would share their saved games. "Publish" cannot know this.
- Nothing is sent anywhere. Publishing makes files.
