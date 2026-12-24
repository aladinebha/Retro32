# retro32: Milestone 2 report (the instrument)

- **Date:** 2026-12-24
- **Scope authorised:** milestone 2 of the proposal, on your "continue with the milestones and not the game for now" of 20:43. At 20:54 you decided that the editor uses the computer's
  own letters.
- **Repository:** local git repository, branch `main`, from commit `b00cec1`. No remote, nothing pushed.
- **Evidence folder:** [`milestone-2/`](milestone-2/).

## Outcome

**The editor has its new form, with every tool of the old one.** Of the eleven lines of the acceptance list, **nine are met, one is met in part** (a budget), **and one is yours**: half an
hour of use, and the list of what annoyed you. The milestone is not finished before that list is answered.

**What this does not show.** Programs in headless Chrome tested all of it. No person has used it, and no phone, Firefox, Safari or real graphics card was involved.

## The acceptance list

| # | What was promised | State | Evidence |
|---|---|---|---|
| 1 | The look of the prototype; every colour, size, space and time from one place, and a test that fails otherwise | **met**, with the computer's own letters in place of Geist | `editor/src/ui/tokens.css`, `tokens.test.ts` |
| 2 | Five places: Story, Scene, Animate, Code, Play; a project remembers place, selection and position | **met** | groups `places`, `edit`; `place-keep.test.ts` |
| 3 | Every action once in a list; Ctrl+K finds actions, scenes, things, assets, dialogues and scripts | **met** (also lines of a dialogue, characters, prefabs) | `actions.test.ts`; group `places` |
| 4 | The start page shows a picture of each project; search, rename, copy, delete | **met** | groups `places`, `flow`, `storage` |
| 5 | Rows of 30 pixels for a mouse, 44 for a finger; 20 rows of the tree at 1280 x 800 | **met** | groups `places`, `sweep` |
| 6 | A tree of 10,000 things draws only the rows in view | **met**, and at most 12 more | group `zip`, which counts them |
| 7 | Several things selected, moved, copied, pasted, turned into a prefab; a prefab opened and edited | **met, with a limit**: a prefab is one thing. Several things become one prefab each, and what is below a thing is not taken along; the editor says so | group `several` |
| 8 | First screen at most 90 KB, open project at most 450 KB; each further place at most 60 KB | **in part** | Start page 34.9 KB, project 334.2 KB (2D) and 340.3 KB (3D), Animate 10.2 KB more. **The text editor that Story and Code share is 145.2 KB**; its budget is now 150 KB. `pnpm size` fails when one is exceeded |
| 9 | Every check of the old editor passes, or its replacement is named | **met** | all groups pass; what changed is listed below |
| 10 | Everything by keyboard; every drag has a way without dragging | **met** for the 1280-pixel screens that were walked | group `keys`: Tab reaches every control that can be used |
| 11 | You use it for half an hour and list what annoyed you | **waits for you** | |

The sizes are JavaScript as the browser loads it, compressed with Brotli. The core of the engine (156.9 KiB) comes on top when a scene is shown, as before.

## What is different for you

- **Four buttons at the top** (at the bottom on a phone) lead to Story, Scene, Animate and Code; Play is the berry button. Alt+1 to Alt+4 do the same.
- **Ctrl+K** finds anything by its name and goes there or does it.
- **Assets and the console** are a drawer at the bottom. Each place remembers its own.
- **Dragging on empty ground draws a frame** and selects what is in it. It moved the view before; for that there are the hand tool, the middle button and Space.
- **Prefabs** are made from what is selected. The things they were made from stay as they are; later changes to the prefab do not reach them.

## Checks that mean something else now

| Before | Now |
|---|---|
| A drag on empty ground moves the view | it draws the selection frame; moving the view is checked with the hand, the middle button and Space |
| The console stays open after Stop | it belongs to Play; one press shows it elsewhere |
| The tree has as many rows as the scene has things | the room of the list is measured, and only the rows in view are drawn |
| Buttons for the ZIP file, delete and kept files on every card | they are in the menu of the card, and the ZIP file also in the menu of the game |
| Every button has an edge of 3:1 | fields have it. A button with words or a sign is known by those, and their contrast is checked |
| A control under an open menu counts as covered | it does not, while the menu or the sheet of a phone is open |
| The drawn hero is watched at the normal speed of the game | it is watched at half speed, because a photograph takes about a quarter of a second here. That the choice of speed reaches the game is checked in the group `play` |

## Faults that the checks found, now repaired

- A new thing stayed invisible when it was made just as the picture for the start page was taken.
- A message in the console did not lead to its line when the script was open already but hidden.
- On a phone, buttons moved away under the finger when a text field lost the keyboard, and menus ran off the screen.
- Ctrl+Enter inside a text started the game.
- In Animate, a joint could be picked only in the picture. There is a list now.
- Text on a chosen row had too little contrast.

**Three were faults of the checks, not of the editor:**

- Now and then a press of Stop did nothing. The check had photographed only a part of the page, and Chrome then kept sending the mouse to the wrong place: 9 of 76 runs before the check was
  changed, none of 76 after.
- A tap on the jump button of a phone was missed when it came while a photograph was being taken.
- Two rows looked at the tree before it had been drawn again. They wait for it now, and the group has passed in all 24 runs since.

*Corrected on 2026-12-24 at 23:35: this report first said that the tree had twice failed to show a thing that was picked in the picture, and asked you to look out for it. That was wrong. It
was one miss of a check that looked too early; for the second I had read the output of an old run. While looking for the fault I changed the tree, so that it draws the rows it goes to at
once. That does no harm, but it repaired nothing that was shown to be broken.*

## Test results

Machine: Linux container, 4 cores, no GPU, Chrome 158 headless with software rendering. The steps were run one by one. The last change of the program (the tree) touches only the editor; after it, all
groups of the editor check were run again, and the other steps were not.

| Step | Result |
|---|---|
| Rust: format, Clippy, tests | pass |
| Lint, type check, build | pass |
| TypeScript unit tests | 1,188 of 1,188; one failed first (two descriptions of commands were out of date) and passed alone after the repair |
| Speed in a large project, recorded games in WebAssembly, project files, sounds in Chrome | pass |
| Golden pictures and browser checks | pass |
| Hostile scripts, pages and files | 92 of 92 |
| Runner in real Chrome | 62 of 62 |
| Tests that ship with the examples | 10 of 10 projects |
| Agent scenario | 62 of 62 |
| Editor check, 28 groups | 584 rows, all pass ([output](milestone-2/editor-checks.txt)). Afterwards only the checks were changed (how they take pictures, and the half speed for the drawn hero), and the eleven groups that take such pictures passed again |
| Copies of the editor broken on purpose | not run, at your request |

## Not in this milestone

- **Changing variables while the game runs.** The prototype hints at it; it belongs to the debugger of a later milestone.
- A light theme, keys of your own choice, and a tree that unfolds by itself when you pick a thing that is folded away.
- Prefabs made of several things, and things in a scene that follow the prefab they came from. Prefabs with children were part of the fight pack, which waits with the game.

## Next

Your half hour. After your list is answered comes milestone 3, *a game for others*: saved games, a game published as a ZIP file for a website, long music, and measurements on a real phone and laptop.

Decision records: [0039](../adr/0039-tokens-and-controls.md), [0040](../adr/0040-places-and-lazy-loading.md), [0041](../adr/0041-one-list-of-actions.md).
