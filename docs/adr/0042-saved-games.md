# 0042: A saved game is a place and the variables

- Status: accepted (milestone 3)
- Date: 2026-12-25

## Context

A game that somebody else plays has to be closed and opened again. There are two ways to save. A copy of the whole world saves at any moment and needs nothing from the maker, but it is
large, it holds the fields of every script, and it stops working as soon as the maker moves a thing or changes a script: a published game could never be corrected without taking the
players' saved games away. The other way saves what the maker has declared, and builds the rest again.

## Decision

1. **A saved game holds the scene, a named thing in it at which the player comes in, the variables, and the place in a dialogue.** Never a copy of the world. Going on begins that scene, as
   a door does, puts the player at the thing, and lets the dialogue go on behind the step that saved. So whatever a scene looks like after something was found has to follow from the
   variables, which a game with more than one scene needs anyway.
2. **Each variable says what becomes of it** (`keep`): `saved` is a part of the saved game (nothing said means this), `always` stays also when a new game begins, like a best score, and
   `never` is kept by nothing.
3. **There is one saved game**, and one text for all that is kept, the *record*. The core writes and reads it; the page stores the text and never looks into it, except to say what is in
   it. Three slots of a menu would be three records.
4. **A record is read like a stranger's file**: at most 256 KiB, with a version and a checksum, every member checked against the project. There are four problems, each with a sentence:
   it is damaged, a newer version made it, it belongs to another game, or its scene is not there any more. In the last case the variables that are always kept still count. What the game
   no longer declares is left out and named. A record without a checksum is accepted, for tests and people who write one by hand: the checksum finds damage, not cheating.
5. **Saving is a request of the game** (`saves.save()` in a script, `[save]` in a dialogue), and takes effect when the step ends. Nothing saves by itself, because only the maker knows
   when a scene can be entered again. A new game leaves the older saved game alone until it saves for the first time.
6. **What was saved counts in the state hash**, because scripts can ask for it (`saves.exists`) and go back to it (`saves.load()`). Games that never save and never enter a scene at a
   named thing have the hash that they had, so recorded games stay valid ([0037](0037-recorded-games-and-versions.md)).
7. **How a game begins is said from outside**: new, where it was saved, or not before it is told to. With the last, a page can show what was saved and ask before the first step.
8. **A recorded game can begin from a record.** The recording has it in `save`, and so has a test, so a mistake far into a game is played again without everything before it. A player whose
   saved game cannot be used gets a new game and a sentence. A recording, a test or a command that asks for one gets an error, because it would play another game than it was made for.

## Consequences

- Correcting a published game does not cost the players their saved games. Renaming a scene does, with a sentence that says so.
- Whatever is only in the field of a script, or only in the position of a thing, is not saved. The guide says how to write a script that can be entered again.
- A script's `saves.save()` does not keep a talk that is running; `[save]` in the dialogue does.
- Cheating is possible for everybody who can open the tools of a browser. For a game without other players that is their own affair.
- A record cannot be read by an older version of the engine that does not know its format; it says "newer".
