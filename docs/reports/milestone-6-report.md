# retro32: Milestone 6 report (cinematics)

- **Date:** 2026-12-25
- **Scope authorised:** milestone 6 of the proposal, on your standing word to go on after each phase.
- **Repository:** local git repository, branch `main`, commits `8abe4de` to the one that holds this report. No remote, nothing pushed.
- **Evidence folder:** [`milestone-6/`](milestone-6/).

## Outcome

**A game can have scenes that play by themselves, in 2D and in 3D, and they are made on a timeline in the editor.** You press a time, drag the camera or somebody in the picture, and write what is said.
Whoever skips such a scene goes on in the same world as whoever has watched it. All lines of the acceptance list are met.

![The Cinematic Studio with Moon Under the Hill](milestone-6/studio-2d.png)

*"The moon falls", in Moon Under the Hill. The toad tells it now, and the scene shows it.*

![The Cinematic Studio with Where the Wind Sleeps](milestone-6/studio-3d.png)

*"Where she sleeps", in Where the Wind Sleeps. Ama shows where the wind has gone.*

**What this does not show.** Programs in headless Chrome 158 on Linux tested all of it, on a computer without a graphics card. No real phone, no Firefox and no Safari was involved. No person has made a
cinematic with it, so nobody knows yet whether it is pleasant to use.

## The acceptance list

| # | What was promised | State | Evidence |
|---|---|---|---|
| 1 | One cinematic in a 2D and one in a 3D template, made with the editor alone | **met, by a program.** Both were written as a list first. Then a program emptied them in the studio and made them again with mouse and keyboard; every number and word came out the same | group `directed` of [`editor-checks.txt`](milestone-6/editor-checks.txt) |
| 2 | Showing any moment takes at most 16 ms on this computer | **met**: 0.32 ms in the engine for two minutes with every kind of track. In the editor the picture follows the hand in 3 ms, and in 5 ms for 95 of 100 | `tools/src/cinematics.test.ts`; group `films` |
| 3 | Watching and skipping end in the same state | **met**, for skipping at 12 different moments | Rust tests |
| 4 | Every kind of item in a recorded game | **met**, also as pictures on both graphics systems | `tests/games/the-crossing`; [`golden.txt`](milestone-6/golden.txt) |
| 5 | Two minutes with eight tracks are scrubbed without delay | **met**, with nine tracks and 631 marks | group `films` |
| 6 | One timeline for everything | **met**: characters, clips of sprite sheets and cinematics | groups `characters`, `sprites`, `films` |

## What is there

- **Eight kinds of tracks:** cameras (cut, path, going over, roll, shake, following somebody), movements, clips, words, sounds and music, what is seen, light and look, and events for scripts and variables.
- **Three ways to begin:** when the scene begins, from a dialogue (`[cinematic the-moon-falls]`), or from a script.
- **It works on a phone-sized screen**, with one and two fingers.
- Agents have seven commands, `cinematic.*`.

The guide is [cinematics.md](../cinematics.md). Decisions [0052](../adr/0052-cinematics-and-skipping.md) and [0053](../adr/0053-one-timeline.md) say why it is built this way.

## Found by the last checks, and repaired

- **A game with a cinematic in one scene could not show its other scenes in the editor**, and the preview of a movement had the same fault. The test with 60 scenes found it, once cinematics were added to it.
- "Play from here" in a story began with the cinematic of the scene and not with the chosen passage, if the scene opened with one.
- One test of Where the Wind Sleeps and the checks of the studio expected games without a cinematic. They were changed to what the games do now.

## Limits

- **What a cinematic changes stays.** Whoever makes it night has to make it day again with a last key. Only the camera goes back by itself.
- **A script that does something of its own when it hears an event** can do something else after skipping, for example when it draws a random number.
- Not built, though your brief asks for it: a cinematic inside another one, playing slower or faster, settings for subtitles, and several languages. They are in the [backlog](../backlog.md).
- Several marks cannot be moved together yet, and the path of the camera is not drawn.
- Ten minutes with 32 full tracks are allowed, but only two minutes with nine were measured.
- The core grew from 621 to 679 KB (198 KB when it is sent).

## Test results

| Check | Result |
|---|---|
| Rust tests, Clippy, format | 268 pass |
| Unit tests | 1,361 of 1,361 |
| Test pictures | all pass on both graphics systems |
| Editor | 34 groups, 660 rows, all pass ([output](milestone-6/editor-checks.txt)) |
| Published page | all pass ([output](milestone-6/player.txt)) |
| Adversarial | 92 of 92 |
| Runner, exit scenario | 62 of 62 each |
| Sound, lost graphics, replays, examples, a large project | pass |
| Sizes | within the budgets ([sizes](milestone-6/size.txt)). Story and Code add 145,101 of 150,000 bytes |

The checks were run one by one and side by side, not as one `pnpm verify`. The group `films` and the tests of one example game failed at first, for the reasons above, and only those were run again after
the change. `pnpm editor:mutants` was not run, as you asked.
