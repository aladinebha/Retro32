# retro32: Milestone 3 report (a game that somebody else can play)

- **Date:** 2026-12-25
- **Scope authorised:** milestone 3 of the proposal, on your "thnks, continue" of 2026-12-24, 23:37. On your word of 00:01 to 00:05 it also took ideas and good practice from the code of
  OpenGame and OpenDesign.
- **Repository:** local git repository, branch `main`, commits `0457f59` to the one that holds this report. No remote, nothing pushed.
- **Evidence folder:** [`milestone-3/`](milestone-3/).

## Outcome

**You can give a game away.** Publish in the editor makes a ZIP for a website, one file for a friend, and a cover. Of the twelve lines of the acceptance list, **ten are met and two are
yours**: a real phone with a real laptop, and somebody else who plays a game to its end.

**What this does not show.** Programs in headless Chrome 158 on Linux tested all of it. No real phone, no Firefox, no Safari and no real website was involved. The limits of itch.io are
checked by counting; no game was put there. Nobody has listened to a sound, and no person has played a published game.

## The acceptance list

| # | What was promised | State | Evidence |
|---|---|---|---|
| 1 | MP3, Ogg and WAV imported, placed, looped, faded, mixed in four groups | **met** | `pnpm sound:check`; group `sounds` |
| 2 | Long music plays while it loads; at most 64 MB for sound in the test game | **met**: heard after 2 s on a slowed line; four songs of three minutes at once take 12 MB, 101 MB before | [ADR 0043](../adr/0043-long-music-in-pieces.md); [`sound.txt`](milestone-3/sound.txt) |
| 3 | Sound off changes no state hash in any recorded game | **met** | `example-sounds.test.ts`: every recorded game, listened to, not listened to, and without its music |
| 4 | Save at named points and load; damaged, foreign and older saves end in a clear sentence | **met** | Rust tests of `save.rs`; group `saves`; `pnpm player:check` |
| 5 | A recorded game can begin from a save | **met** | `tools/src/scripts-saves.test.ts`, `tools/src/runtime-commands.test.ts`, `commands/src/runtime.test.ts`. The recorded games of the examples begin from the start |
| 6 | A ZIP that runs from any folder of a static web host, with title page, loading, sound settings, full screen, readable errors | **met** | [`player.txt`](milestone-3/player.txt), 63 rows |
| 7 | No source maps, test switches, editor code or outside address; opened from a subfolder on another host | **met** | the same, and the engine's own look at the files before each publishing |
| 8 | At most 1,000 files, 500 MB, 200 MB for one | **met**: publishing says so when a game goes beyond | `player/src/check-files.ts` and its tests |
| 9 | A lost graphics device is recovered while the game goes on | **met** in Chrome, for WebGPU and WebGL2; the loss was caused by the test | [`graphics.txt`](milestone-3/graphics.txt), [ADR 0044](../adr/0044-lost-graphics.md) |
| 10 | Two of the six templates have sound and music | **met**: all ten games to start from have them | group `sounds`, `example-sounds.test.ts` |
| 11 | Measured on a real phone and a real laptop | **waits for you** | the measuring copy and the phone server are in the pack |
| 12 | Somebody other than you plays a published game to its end | **waits for you** | |

## What publishing does before it gives you anything

The engine plays the game: once without touching anything, once pressing by chance, and each recorded game. It says when a script fails, when the picture stays one colour, and when nothing
answers to the keys. It looks through the files for what is missing, too large or asked from outside. Something broken stops the publishing, unless you decide otherwise. The cover is one of
the pictures from that play, and you choose which.

Moon Under the Hill was published for this report: 200 seconds played, nothing broke; 56 files, 0.9 MB; the ZIP is 0.35 MB and the single page 1.16 MB.

## What the measuring copy said here

This is the container, with four processors and no graphics card. **It is not a device and says nothing about one.** Ready after 0.39 s, 58.6 pictures a second, 12.4 ms in the middle from a
press to its picture.

## Limits

- **One file for a friend is for a computer.** Phones mostly do not open a page that is a file. For phones the ZIP has to be on a website, or shown by `phone.ts` in your own Wi-Fi.
- The ZIP does not run by a double-click on its `index.html`; browsers forbid that. It needs a website. The single file does run.
- A browser keeps the saves. Who clears the data of the website loses them, and they do not travel between devices.
- The project keeps a key that names its saves. Undoing the first publishing changes the key, and older saves are then not found. A copied project folder shares the key with the original.

## Decisions you may want to change

- **A save holds what you declared, not the whole world** (decision 8 of the proposal). Such a save survives changes of the game, but "save anywhere, exactly as it was" is not possible. This is hard to
  undo once people have saves.
- **Which licence, and in whose name** (decision 9) is still open. A published game names the licences of the engine's parts, and no owner of the engine.

## Test results

| Check | Result |
|---|---|
| Rust tests, Clippy, format | pass |
| Unit tests | 1,273 of 1,273 |
| Editor | 30 groups, all pass ([output](milestone-3/editor-checks.txt)) |
| Published page | 63 of 63 |
| Adversarial | 92 of 92 |
| Runner, exit scenario | 62 of 62 each |
| Pictures, sound, graphics, replays, examples | pass |
| Speed, sizes | within the budgets ([speed](milestone-3/scale.txt), [sizes](milestone-3/size.txt)) |

The checks were run one by one and side by side, not as one `pnpm verify`. Two of them failed first, and in both the check was wrong and not the engine: a list did not know the new save point,
and one row did not wait until the picture rested on a busy machine. `pnpm editor:mutants`, which breaks copies on purpose, was not run, as you asked.
