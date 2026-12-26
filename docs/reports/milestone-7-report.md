# retro32: Milestone 7 report (characters)

- **Date:** 2026-12-26
- **Scope authorised:** milestone 7 of the proposal, on your standing word to go on after each phase.
- **Repository:** local git repository, branch `main`, commits `37e68a6` to the one that holds this report. No remote, nothing pushed.
- **Evidence folder:** [`milestone-7/`](milestone-7/).

## Outcome

**A figure from Blender can be dropped on the editor, looked at, made the hero and played.** Its body bends at the joints, things hang from its hands, and when the file has changed it is brought in again without
losing what you did here. Figures made here can be saved as a file for Blender. Sprite sheets have palettes, tiles can move, and the frames before and after are seen while you place one.

![The window that shows a figure before it comes in](milestone-7/figure-window.png)

*A figure in the window that opens when a file is dropped.*

![The same figure in a game](milestone-7/figure-walks.png)

*The same figure walking in a game. A program did both steps in 9 seconds.*

**What this does not show.** No file that a person exported from Blender was tried: Blender is not on this computer. The files were 16 public test models of the makers of the format, files written by our own code, and
20,000 damaged ones. All of it ran in headless Chrome 158 on Linux, without a graphics card. No real phone, no Firefox and no Safari was involved.

## The acceptance list

| # | What was promised | State | Evidence |
|---|---|---|---|
| 1 | A figure with movements from Blender walks in a game within ten minutes, by a person | **open: this one is yours.** A program does it in seconds with a file of ours | group `models` of [`editor-checks.txt`](milestone-7/editor-checks.txt) |
| 2 | A changed file is brought in again without losing the work done here | **met** | `tools/src/model-commands.test.ts`; group `models` |
| 3 | The public examples of glTF | **met.** 14 of 16 were read, brought in, and brought in again unchanged. Two are refused with a sentence, as intended: one is compressed, and one moves 840 things, where there is room for 256 | run by hand; the models are not in the project |
| 4 | 20,000 damaged files | **met**: each was read or refused in an orderly way | `importers/src/figure.test.ts` |
| 5 | Pictures of a bending arm | **met** on both graphics systems, and no older picture changed | [`golden.txt`](milestone-7/golden.txt) |

## What is there

- **Import**: meshes, up to 128 bones, movements, colours and pictures. What is left out is said, and what cannot be read is refused with a sentence that says what to do.
- **Bring in again**: a list says what is replaced, what is new and what stays, before anything happens. One Undo takes it back.
- **A sword in the hand**: any model hangs from any bone.
- **One arm waves while the legs walk**: a movement can be for one bone, and plays over the others.
- **Save as a file for Blender**, with bones and movements.
- **Palettes**: one sheet in several colours, for sprites and maps, also from a script.
- **Tiles that move**: water, torches, grass, with one switch.
- **Before and after**: the neighbouring frames are seen through the one that you place.

![Before and after](milestone-7/sprites-before-after.png)

The guides are [models.md](../models.md) and [sprites.md](../sprites.md). Decisions [0054](../adr/0054-gltf-is-read-and-kept.md) to [0057](../adr/0057-palettes-and-tiles-that-move.md) say why it is built this way.

## Old faults that the checks found, and that are repaired

- **Typing x and then y quickly could lose the x.** Both numbers are sent together, and the y took the old x with it when the computer was busy. The same was true of angles, frames and pivots.
- **"Forget it and start again" could bring the saved game back**, when the old game stood on a save point and saved once more before it was gone.
- **Files of more than 786 KB were refused**: pictures and sounds since they can be brought in, and figures too. A general limit for the length of a text in a command stood in the way of the larger one that each command names. A public figure of 3 MB, a picture and a piece of music of some megabytes come in now. This was found after the full run below; the unit tests, the adversarial tests and the groups `models`, `pictures` and `sounds` ran again after the repair, the rest did not.

## Limits

- **There is no painter for pixels here.** Pictures are drawn in another program. "Before and after" helps to place frames, not to draw them.
- Left out of a file: shapes that morph (faces that smile by shape keys), metal, bumps, glass. Compressed files are refused.
- Movements over movements have no weights: the later one wins.
- All tiles of a kind move in step. Each palette takes as much graphics memory as its picture.
- How many bones a phone can draw has not been measured.
- The core grew from 679 to 693 KB (205 KB when it is sent).

## Test results

| Check | Result |
|---|---|
| Rust tests, Clippy, format | 276 pass |
| Unit tests | 1,419 of 1,419 |
| Test pictures | all pass on both graphics systems |
| Editor | 35 groups, 680 rows, all pass ([output](milestone-7/editor-checks.txt)) |
| Published page | all pass ([output](milestone-7/player.txt)) |
| Adversarial | 92 of 92 |
| Runner, exit scenario | 62 of 62 each |
| Sound, lost graphics, replays, examples, a large project | pass |
| Sizes | within the budgets ([sizes](milestone-7/size.txt)). Story and Code add 145,088 of 150,000 bytes |

The checks were run one by one and side by side, not as one `pnpm verify`. After the two repairs, the unit tests and the twelve groups of the editor that touch them were run again, not the rest. The group `saves` was
run six times at once on purpose, because it had failed on a busy computer, and passed each time. `pnpm editor:mutants` was not run, as you asked.
