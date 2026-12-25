# 0047: Chapters, quests and endings follow from the variables

- Status: accepted (milestone 4)
- Date: 2026-12-25

## Context

A game has a shape: chapters with quests in them, and one or more ends. Until now that shape was only in the head of its maker and in the variables of the scripts. Nobody could see it,
check whether an ending can be reached, or try the third chapter without playing the first two. The proposal asked whether this belongs into the core or into scripts (its decision 7) and
recommended the core.

## Decision

1. **A project lists nodes in `progress`:** acts, chapters, quests and endings. One can be a part of another (`in`), wait for something (`needs`), be done or failed when something holds
   (`done`, `failed`), and change variables once when it is done (`gives`). The `kind` is for people; the engine gives it no meaning. It is one list and one kind of thing, because a chapter
   and a quest differ in nothing that the engine would have to know.
2. **Nobody switches a state.** Locked, open, done and failed follow from the variables and from each other. A dialogue or a script only says what happened, as before, by changing a
   variable. So there is one truth, and the map can say who sets what.
3. **States go forward only**, and are kept: a coin that is spent does not take a finished quest away. They are a part of the saved game and of the state hash. A game without `progress` keeps
   the hash that it had, so recorded games stay valid.
4. **They are worked out at the end of a step in which something changed**, in one pass over the list and before the game is saved. What stands behind follows in the same step, what stands
   before in the next. A part stands behind what it is a part of, so that there are no circles there. A circle in `needs` does no harm to the engine: nothing in it ever opens, and the
   checks say so.
5. **Without `done`, a node is done when its parts are** that are not optional, and has failed when one of those has.
6. **`start` is only a note.** The engine does not jump to a chapter that opens; a door or a dialogue leads there. The map shows it, and "test from here" uses it.
7. **"Test from here" is a saved game that is worked out**, not another way into the engine: everything that the node needs is taken as done, and each comparison is just met. The result says
   what was assumed. A recorded game and a test can hold it like any other ([0042](0042-saved-games.md)).
8. **In a dialogue a condition reads `[if the-gate is done]`.** In JSON it is `{ "node": "the-gate", "is": "done" }`. A variable whose text is "done" is still asked with quotes.
9. **Only a new game takes back what is done.** `world.newGame()` begins one from a script, for the button "Again" on a last page. Setting the variables back by hand would leave every chapter done.

## Consequences

- This is hard to undo once games use it, which is why it was a question of its own. A game that does without it loses nothing.
- The checks take a script that names a variable as one that may set it to anything. So they can miss an ending that nobody can reach, but what they say about one is true as long as scripts
  write names of variables in quotes.
- A quest that is new in a published game begins locked in an old saved game, and catches up in the next steps if the variables say so. It then also gives what it gives.
- Renaming one is told apart from deleting one only in the project: an old saved game does not know the new id, and that node begins anew.
