# 0034: Game variables are declared, and every line has an id that stays

- Status: accepted (milestone 1)
- Date: 2026-12-24

## Context

A story or a script could set any name, 64 of them. A name with a typing mistake was a second variable, and the one too many was lost. Lines of a dialogue had no
names, so a translation or a recorded voice had nothing to hold on to when a line was put in before.

## Decision

1. **`variables` in the project** declares each variable once: name (or `begins` for a family like `door_`), type, start, limits, group. Up to 4,096. A script, a story, a text
   on the screen and a condition may only use declared ones; the message names the file, line and column or the place in the project, and the nearest declared name.
   In the editor a button under the text declares what is missing. What is only known while the game runs stops the game with the same words.
2. **Every line and every choice has an id** (`project/src/lines.ts`). It is made when the line is written and stays when the text around it, or the text itself, changes.
   The text form of a dialogue does not show ids; what was a line before is found by comparing the two texts.
3. **Old projects:** the conversion finds the names in the story, the texts, the scripts and the tests' project and declares them with the type their values have.

## Consequences

- The state of the game holds the same values as before, so every recorded game keeps its state hashes.
- A script that builds names while it runs needs a family.
- A line that is rewritten and moved in the same edit gets a new id.
