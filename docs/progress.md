# Chapters, quests and endings

A game can say what its chapters, quests and endings are. The engine then knows which of them are locked, open, done or failed, the editor draws them on one map, and you can try the game from
any of them ([why it works this way](adr/0047-chapters-quests-and-endings.md)).

## The idea in one example

| What | In words | In the project |
|---|---|---|
| A chapter | The gate. It begins in the garden | `{ "id": "gate", "kind": "chapter", "start": { "scene": "garden" } }` |
| A quest in it | Find the key. Done when `has_key` is true | `{ "id": "find-key", "in": "gate", "kind": "quest", "done": { "var": "has_key", "equals": true } }` |
| One that can be left out | Three flowers, for ten coins | `{ "id": "flowers", "in": "gate", "kind": "quest", "optional": true, "done": { "var": "flowers", "gte": 3 }, "gives": [{ "type": "add", "var": "coins", "value": 10 }] }` |
| The next chapter | The bridge, after the gate | `{ "id": "bridge", "kind": "chapter", "needs": { "node": "gate", "is": "done" } }` |
| An ending | The good one, if Juna trusts you | `{ "id": "good", "kind": "ending", "needs": { "node": "bridge", "is": "done" }, "done": { "var": "trust", "gte": 3 } }` |

**You never switch one of them yourself.** A dialogue says `[set has_key true]`, and the quest is done. When every quest of a chapter is done that is not optional, the chapter is done, and what
waited for it opens.

## The four states

| State | When |
|---|---|
| locked | what it is a part of is locked, or its `needs` do not hold yet |
| open | the player can work on it |
| done | its `done` holds; without `done`, when its parts are done that are not optional |
| failed | its `failed` holds before it is done; without `done`, when one of those parts has failed |

They only go forward. A quest that is done stays done when the coins are spent, and gives its reward once. Something optional can still be done after its chapter is over.

What follows from a change is there one step later; a chapter whose last quest is done follows one step after that.

## Asking for them

- **In a dialogue:** `[if gate is done]`, `[if flowers is not open]`, together with everything else: `[if gate is done and coins >= 5]`. Also in front of a choice.
- **In a script:** `progress.state('gate')` gives the state, and `progress.isDone('gate')` is true or false.
- **To begin anew:** nothing that is done is taken back within a game. When a game is over and the player wants another one, the script calls `world.newGame()`.
- **In a test:** `{ "node": "gate", "is": "done" }`.

## What the checks find

`progress.list` and the map say what is missing:

- an ending, a chapter or a quest that nobody can come to, and why: "nothing sets has_key", or two chapters that wait for each other
- a chapter that does not say where it begins
- a dialogue that nothing plays, a passage that is still empty, a scene that nothing leads to

A thing whose script is told in its settings which variable to set, such as a chest with `gives: "has_key"`, counts as one that sets it. When nothing else is known, a script that has the name
in quotes counts as one that may set it.

## The map

**Map** in Story (Alt+M) shows all of them on one page. Acts are bands, and a quest is a line of the card that it is a part of. An arrow goes to what comes after; on a phone, words say it.
Select one to see what it waits for and which dialogue, script or quest sees to that: press the name to go there. With nothing selected, the panel lists what is missing.

A condition can be typed in the words of the story, or picked from a list. A name that the game does not know yet is not taken silently: a button declares it, so that a typing mistake is seen.
While the game runs, the map shows how it stands.

## Trying the game from a chapter

`runtime.run` with `from`, or **Test from here** in the map, starts the game where a chapter begins, as if everything before it were done. The engine works out the variables that this needs and
says what it assumed. There can be many ways to a chapter; it takes the plainest one. `progress.beginning` gives the same as a saved game, which can be changed and put into a test.

## Notes

What the makers know about the world and have not told the player goes into **Notes**, below the characters. They are files in the folder `plan` of the project, and no published game has them
([why](adr/0048-notes-stay-with-the-project.md)). The commands are `note.list`, `note.read`, `note.write`, `note.rename` and `note.delete`.

## For agents

`progress.list`, `progress.set`, `progress.rename`, `progress.delete` and `progress.beginning` are described in [commands.md](commands.md). Conditions are written in the words of the story.
