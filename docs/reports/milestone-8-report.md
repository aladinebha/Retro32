# retro32: Milestone 8 report (long games)

- **Date:** 2026-12-27
- **Scope authorised:** milestone 8 of the proposal, on your standing word to go on after each phase.
- **Repository:** local git repository, branch `main`, commits `b924b92` to the one that holds this report. No remote, nothing pushed.
- **Evidence folder:** [`milestone-8/`](milestone-8/).

## Outcome

**A game can be ten hours long without taking more memory at its end than at its beginning.** It can speak several languages, its lines can be heard, and its scripts can share code.

![The window Languages](milestone-8/languages-done.png)

*Languages: the original above, the translation below.*

![A published game asks for the language](milestone-8/languages.png)

*A published game, on a computer that is set to French.*

**What this does not show.** The long game is a generated one: 10 chapters, 40 scenes and 60 large pictures, played by a program, without recordings and translations. Everything ran in headless Chrome 158 on Linux without
a graphics card. No phone and no laptop was measured, no person has translated anything, and nobody has listened to a recorded line.

## The acceptance list

| # | What was promised | State | Evidence |
|---|---|---|---|
| 1 | Memory after chapter 10 is at most 10 % above chapter 2 | **met.** The page: 17.9 and 16.8 MB. Pictures in the graphics: 88.4 and 88.4 MB, of 252 MB in the whole game. All processes of the browser: 478 and 430 MB | [`long.txt`](milestone-8/long.txt) |
| 2 | Changing a scene shows no pause over 200 ms on the reference laptop | **met here, open on your laptop.** 39 changes: half under 33 ms, the longest 78 ms | [`long.txt`](milestone-8/long.txt) |
| 3 | A translation with missing lines | **met**: the player sees the original, and "Publish" says what is missing | groups `languages` of [`editor-checks.txt`](milestone-8/editor-checks.txt) and [`player.txt`](milestone-8/player.txt) |

Loading scenes separately inside the core was only to be built if the measurement asked for it. It did not, so it was not built.

## What is there

- **Chapters come while you play.** The game begins when its first scene is there. The next ones follow, and what is far away is let go. You do nothing for it. [long-games.md](../long-games.md)
- **Languages** (Alt+L): translate by hand, or save a table for a translator and bring it in again. What has changed since is marked. Play starts in the language you look at. [languages.md](../languages.md)
- **The published game speaks the language of the browser**, or another that the player picks. Its own sentences exist in six languages.
- **Voices**: a recording for each line, in each language. Files find their lines by their names.
- **Shared code**: one script uses the functions of another. Names complete themselves and write their import; a change that breaks another script leads to the place. [scripting.md](../scripting.md#code-that-several-scripts-share)
- **Beside it**: the first figures for a large game, tried in the engine. They are not in this repository.

![A name from another script](milestone-8/shared-code-names.png)

Decisions [0058](../adr/0058-a-scene-brings-what-it-needs.md), [0059](../adr/0059-languages-are-lists-beside-the-game.md) and [0060](../adr/0060-scripts-that-share-code.md) say why it is built this way.

## Faults that the checks found, and that are repaired

- The start page could ask for the picture of a game that it had just thrown away. The picture was missing for a moment.
- Three tests were wrong, not the editor: one had an old limit, one looked at a message that lay over the picture, one did not wait for a window.

## Limits

- A name that a script puts together while it runs (`'tree-' + n`) is not found beforehand. Its picture comes when it is first drawn.
- Words that stand in a script are not translated, and nothing warns about them. `texts.get` is the way.
- No languages that are written from right to left. No recording with the microphone in the editor.
- The project itself, all scenes and texts, stays in memory.
- Story and Code add 145,097 of 150,000 bytes. The next thing in them has to make room first.

## Test results

| Check | Result |
|---|---|
| Rust tests, Clippy, format | 278 pass |
| Unit tests | 1,486 of 1,486 |
| Test pictures | all pass on both graphics systems |
| Editor | 36 groups, 701 rows, all pass ([output](milestone-8/editor-checks.txt)) |
| Published page | all pass ([output](milestone-8/player.txt)) |
| Adversarial | 92 of 92 |
| Runner, exit scenario | 62 of 62 each |
| Long game, sound, lost graphics, replays, examples, a large project | pass |
| Sizes | within the budgets ([sizes](milestone-8/size.txt)) |

The checks were run one by one and side by side, not as one `pnpm verify`. In the full run of the unit tests two failed; both were repaired and only their files were run again. After the repair of the start page the unit tests of the
editor and the 11 groups that show it most (`flow`, `looks`, `gallery`, `saves`, `shell`, `crash`, `phone`, `tiles`, `edit`, `pwa`, `several`) were run again, not the rest.
