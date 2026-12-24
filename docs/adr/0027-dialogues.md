# ADR 0027: Dialogues are data that the core plays, and plain text that people write

- **Status:** accepted (Phase 6, slice G2)
- **Date:** 2026-12-23
- **Deciders:** implementing agent, within the approved plan

## Context

Stories were asked for from the start: characters who talk, faces, choices, more than one ending, "similar to Ren'Py". A story has two readers with
different needs. The engine wants something that it can check and play the same way every time, in a replay as well. Whoever writes it wants a page that
reads like a script for a play. And a story is seldom the whole game: somebody talks to the player in the middle of a platformer, too.

## Decision

1. **The story is data in the project** (`story`): characters, and dialogues made of passages made of steps (`say`, `choose`, `set`, `add`, `if`, `go`,
   `event`, `wait`, `show`, `hide`, `background`, `scene`, `note`, `end`). There is no code in it and no expression language: conditions compare a variable
   with a value. The schema, the validator and the core refuse a story that leads nowhere, so nothing in a story that loads points at something that is not there.
   They cannot say whether a story comes to an end: reading a text warns of a circle of passages in which nothing is said, chosen or waited for. The core spreads
   such a circle over many steps, so the page goes on answering, and the game stands still in it.
2. **The core plays it.** `DialoguePlayer` is a component; where it is, how much of a line has appeared and what is selected are state of the game, in the
   state hash and in replays. Scripts can start, read, answer and stop it (`entity.dialogue`) and hear its events, but no story needs a script.
3. **What it looks like belongs to the game.** The player writes into the children of its entity, which are ordinary sprites and texts: their names say what
   they are for (`Line`, `Name`, `Box`, `Face`, `Next`, `Choice 1` to `Choice 6`, `Left`, `Middle`, `Right`, `Background`). A part that is not there is not
   shown. `dialogue.createPlayer` makes them all, placed for the size of the picture; after that they are moved and painted like anything else.
4. **People and agents write plain text.** `Mia (happy): Hello!` is a line, `- Yes, please! -> tea` a choice, `[if tea > 2]` a condition, `== garden` a
   passage. The text is not stored: it is read into the data and printed from it, and printing then reading gives the same story back, which is tested with
   random stories. So there is one truth, and moving a sheet or renaming a character changes every line that uses it.
5. **A mistake is told by line, with what to write instead**, for all lines at once, and nothing is changed. What can be played but is hardly meant (a
   passage that nothing leads to, a variable that nothing sets) is a warning.
6. **A face that a sheet lacks is allowed, a background that is missing is not.** Words come before pictures: a story with characters who have no picture
   yet is played with their names, and the check says which faces are still to be drawn. A background is named on purpose, so a wrong name is a mistake.
7. **A story can be played before it has any art.** On request, `dialogue.write` draws what the text names and the project lacks: people with every face that the
   story gives them, and places by day, at night or in the rain, painted by code from their names, so the same name always looks the same. They are ordinary
   pictures of the project, there to be painted over or replaced. One that nobody has touched is drawn again when the story needs another face; the check is whether it is
   still what the code draws, to the last pixel.
8. **Every game with a player can be tapped.** Its lines go on and its choices are picked with the mouse or a finger, without the setting that makes the
   whole game a pointer game ([ADR 0026](0026-text-and-pointer.md)). The stick and the buttons of a phone stay; a short touch on the half with the stick is a tap on
   what lies under it.
9. **A dialogue takes the presses that it uses**, and by default the rest of the game stands still while it plays (`freeze`). The tap that ends a talk is not also
   a jump, and choices cannot be picked in the first moments, so a press that was meant for the line before does not answer. A press on something with the tag `button` belongs to the game
   for as long as it lasts, also while everything else stands still: so a story can have a menu, or a button that hurries through lines.

## Consequences

- A story can be tested: a replay with taps plays it to each ending, and the test asks which passage, which line and which variables there were.
- Undo, versions, search for uses and the checks for agents work for stories as for everything else, because a dialogue is a part of the project.
- The core grew by about 55 KB before compression, for games without a story too.
- Limits are written in the schema: 256 dialogues of 1,000 passages, 64 characters, six choices at a time, 2,000 letters in a line.
- Not there: sound and voices, saving in the middle of a story, text effects inside a line, a map of the passages drawn as boxes and arrows, and translation.
  They are in `docs/backlog.md`.

## Alternatives

- **Ink, Yarn Spinner or Ren'Py scripts:** good languages with their own run-times and state. The state of the game would be in two places, a replay would
  have to include both, and a third of the core's size budget would go to one kind of game.
- **The text as the stored form:** shorter files, but the engine and every tool would need the parser, and a renamed character would be a search in text.
- **A dialogue library in scripts:** no change to the core, but every game would copy it, and the editor could not show what a story does without running it.
