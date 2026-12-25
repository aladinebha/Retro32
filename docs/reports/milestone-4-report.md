# retro32: Milestone 4 report (the whole story of a game on one page)

- **Date:** 2026-12-25
- **Scope authorised:** milestone 4 of the proposal, on your standing word to go on after each phase and "it's better to continue with the milestones".
- **Repository:** local git repository, branch `main`, commits `6b3efa4` to the one that holds this report. No remote, nothing pushed.
- **Evidence folder:** [`milestone-4/`](milestone-4/).

## Outcome

**Story has a map.** It shows the acts, chapters, quests and endings of a game, what each waits for, who sees to that, and what is missing. Any chapter can be tried at once. Of the
acceptance list all lines are met but one, which is yours: whether a person finds what unlocks an ending in under a minute.

![The map of Moon Under the Hill](milestone-4/map.png)

**What this does not show.** Programs in headless Chrome 158 on Linux tested all of it. No person has used the map. No real phone, no Firefox and no Safari was involved. Nobody has listened to
the song of the toad.

## The acceptance list

| # | What was promised | State | Evidence |
|---|---|---|---|
| 1 | The map of acts, chapters, quests and endings | **met** | group `map`, 18 rows; [`map.png`](milestone-4/map.png) |
| 2 | "Who sets this" | **met**: a dialogue, a quest, a script, or the thing whose settings name the variable; one press goes there | group `map`; `progress-commands.test.ts` |
| 3 | "Test from here" | **met**: the engine works out what has to be true before, and says what it assumed | group `map`; a test with 60 invented stories of 12 parts, in which the engine agreed each time |
| 4 | A list of gaps | **met** | `progress-commands.test.ts`; group `map` |
| 5 | Conditions on them in dialogues | **met**: `[if the-gate is done]` | Rust tests of `story.rs`; group `story` |
| 6 | Plan files that never reach a player | **met** for notes. Boards with pictures are **not made** | group `publish` writes a note and looks for it in every published file; [ADR 0048](../adr/0048-notes-stay-with-the-project.md) |
| 7 | Rust and TypeScript accept and refuse the same | **met** | `parity.rs` and the invalid projects in `tests/fixtures` |
| 8 | 300 parts in the editor, and only what is visible is drawn | **met**: open after 0.29 s, a step with the arrow keys takes 41 ms, 99 ms at most, on this machine | group `map` |
| 9 | *Moon Under the Hill* has two chapters, one optional quest and two endings, each with a recorded game | **met** | [`examples.txt`](milestone-4/examples.txt); [`endings.png`](milestone-4/endings.png) |
| 10 | A person finds what unlocks an ending in under a minute | **waits for you** | |

## How it works

Nobody switches a chapter on or off. A dialogue or a script changes a variable, as before, and the engine follows: a part opens when what it needs has happened, and is done when its condition
holds. What is done stays done until a new game. Saves, tests and scripts see the same. [progress.md](../progress.md) explains it, [ADR 0047](../adr/0047-chapters-quests-and-endings.md) says why.

## What the example taught

Giving chapters to a finished game found four things that no test had shown:

- **The scene view stayed empty** in a game whose chapter begins in another scene. Repaired, and every scene of all ten games is now loaded alone in a test.
- **The list of gaps was wrong**: it said that nothing opens the hill, because the door is told in its settings which variable to set. The map now names the door, and no longer a script that only has
  the same word in it.
- **"Play again" would have kept every chapter done.** Scripts can now call `world.newGame()`.
- The map was cut off at 1280 pixels. A map that is only a little too wide is now shown whole.

## Limits

- What a script does is not worked out. A script that names a variable counts as one that may set it, so an ending can be out of reach without the map knowing. What it does report is right as long as
  scripts write the names in quotes.
- An editor from before today does not open a ZIP file with notes, and says why.
- Whoever changes an id by hand in the files makes that chapter begin anew in old saves. In the editor and with the commands the same is true, and they say so.

## A decision you may want to change

**The engine keeps the state of chapters, and not only the map** (decision 7 of the proposal, taken as recommended). So stories, scripts, saves and tests all ask the same place. Once people have
games with chapters, this is hard to undo. A game without chapters loses nothing.

## Test results

| Check | Result |
|---|---|
| Rust tests, Clippy, format | 241 pass |
| Unit tests | 1,297 of 1,297 |
| Editor | 31 groups, 620 rows, all pass ([output](milestone-4/editor-checks.txt)) |
| Published page | 63 of 63 |
| Adversarial | 92 of 92 |
| Runner, exit scenario | 62 of 62 each |
| Pictures, sound, graphics, replays, examples | pass |
| Speed, sizes | within the budgets ([speed](milestone-4/scale.txt), [sizes](milestone-4/size.txt)). Story and Code add 144,989 of 150,000 bytes, so there is little room left |

The checks were run one by one and side by side, not as one `pnpm verify`. Three groups of the editor failed first, because they expected the example as it was before (one recorded game, and
Story opening on a text); they passed after that was changed in the checks. `pnpm editor:mutants`, which breaks copies on purpose, was not run, as you asked.
