# retro32: Phase 6 report (characters, animation, stories and templates)

- **Date:** 2026-12-24
- **Scope authorised:** Phase 6 of the master prompt (character and animation tools, section 29 with 11, 14, 15, 20 and 24), started on your "continue" of 2026-12-22, plus
  the templates for main genres that you asked for the same day. Plan with every change to it: [`docs/plans/phase-6-plan.md`](../plans/phase-6-plan.md).
- **Repository:** local git repository, branch `main`, commits `aaad59a..b0b9ffa` (62) and the last two, which correct one more check and add this report. No remote, nothing pushed, as you decided.
- **Evidence folder:** [`phase-6/`](phase-6/): log of the full check in a fresh clone, the reports it wrote, the broken copies, pictures, the review and my answers.

## Outcome

**The exit criterion, "create and animate a 2D and a 3D character without editing raw source files", is met for a scripted person, and has not been tried by a human.** A
program that uses only the editor's screens, in headless Chrome 158 at a desktop size and at a phone size, does this:

- **2D:** brings a drawn sheet in, cuts it, makes clips, presses **Use as hero** and plays: the figure stands, walks and turns, with no script written.
- **3D:** adds a ready-made person, turns limbs in the scene, sets keys on a timeline, makes a movement of its own and plays it.

Around that there are now own pictures, painted levels, texts, dialogues written as plain text, and **six small finished games to start from**: an endless runner, a board game, a
visual novel, a platformer, an adventure seen from above and a 3D explorer. Each has at least one saved game that plays it from the beginning to an end.

**What this does not show.** The paths are my idea of what a person does. Nobody has said yet whether the tools are understandable or the games are fun. There is still **no sound**, and a
game cannot save its progress.

**The full check did not pass in one go.** In a fresh clone 1 of 538 rows of the editor check failed. The check itself was at fault (§5); it was corrected and that group passes, and the full
run was not repeated.

## How to try it

```sh
pnpm install
pnpm build
pnpm serve            # then open http://127.0.0.1:8032/editor/ in Chrome
```

1. **New project** shows the six games. Take one, press **Play**, then follow the bar of first steps in the copy.
2. For a character of your own: *Empty 3D game*, **Add**, **Hero**, **Pose and animate**. Pull a hand, move along the timeline, pull again, play.
3. For a drawn one: *Empty 2D game*, drop a picture anywhere, **Edit frames and clips**, then **Use as hero**.
4. For a story: the **Story** tab, or a copy of *Lantern Night*, and **Play from here**.

What was hard to find or felt wrong is the thing I cannot measure, and the most useful thing you could tell me.

---

## 1. Summary of changes

| Slice | What a person gets | Decision |
|---|---|---|
| C1, C2 | Sprite sheets with frames cut by hand, pivots, solid parts and clips; a sprite editor for them | [ADR 0022](../adr/0022-sprite-sheets-frames-and-clips.md) |
| C3 | Pictures of one's own, as PNG files in the project (JPEG, WebP, GIF, BMP are turned into PNG) | [ADR 0023](../adr/0023-own-pictures.md) |
| C4, C5 | Tile maps, parallax layers, painting levels in the scene with mouse or finger | [ADR 0024](../adr/0024-tile-maps-and-parallax.md) |
| C6, C7 | 3D characters of simple shapes and bones, ready-made person, fox and creature; posing in the scene, a timeline | [ADR 0029](../adr/0029-characters-of-shapes-and-bones.md), [0030](../adr/0030-posing-in-the-scene.md) |
| C8 | **Use as hero**: a drawn sheet becomes a character that is played | in ADR 0022 and `characters.md` |
| G1 | Texts in a game, a small font with accents, mouse and finger as input that replays record | [ADR 0026](../adr/0026-text-and-pointer.md) |
| G2 | Dialogues with characters, faces, choices and things remembered, written as text, with a Story tab | [ADR 0027](../adr/0027-dialogues.md) |
| G3, G4 | The six games, the gallery in New project, first steps in a copy | [`templates.md`](../templates.md) |
| on the way | A character seen from above; stairs, textures in true size, fog for each pixel; own deletions are saved without a question | [ADR 0028](../adr/0028-a-character-seen-from-above.md), [0031](../adr/0031-worlds-to-walk-in.md), [0025](../adr/0025-own-deletions-are-saved.md) |

The command layer grew from 62 to **105 commands**, so an agent can do what the editor does.

**Faults found and repaired on the way** (each with a test or a check that notices it):

- Colours that scripts set on sprites had their bytes in the wrong order. The setting "fit" of the picture did nothing. On about 4 % of window shapes the 3D picture was drawn at half its size.
- New 3D games were small and black; characters always began facing away; floors showed through the fog.
- Every game had the same luck (the random numbers began the same way each time); scripts can now stir them, and replays still repeat exactly.
- Quick presses of the arrow keys in the editor were lost. "Next frame" in the preview could get stuck. The 2D button was missing on phones, and five more faults on small phones.
- Some boxes in the Inspector asked for JSON and could not take a thing out again.
- Several of the editor's checks were wrong themselves, among them one that lifted the wrong finger and one that resized the page while it took a picture.

## 2. Why

- **Clips belong to the sheet, bones are ordinary entities, a tile map is a component.** So the tree, Undo, the Inspector, agents and saved files needed no second way to work.
- **Pictures are read by a small reader of our own**, because the same file has to give the same pixels in the page, in the game and in Node, and must not be able to crash any of them.
- **Stories are plain text** that turns into data and back. It is quicker to write than a graph, and a long story stays readable.
- **The games are made with the same commands and tools that the editor offers.** That is how most of the faults above were found.

## 3. Files and modules

| Path | What |
|---|---|
| `core/crates/engine/src/` | `tiles`, `text`, `story`, `pointer`, `anim` (movements for a whole body), `physics` (seen from above, stairs), `packet` (tiles, texts, fog), `project` (sheets and the rest of the format) |
| `commands/src/defs/` | 43 new commands: `sprite.*`, `animation2D.*`, `picture.*`, `tilemap.*`, `parallax.set`, `dialogue.*`, `mesh.*`, `skeleton.*`, `animation3D.*`, `character.create`, `asset.rename` |
| `runtime/src/` | `png.ts`, `png-write.ts`, shapes, the letters |
| `renderer/src/` | texture scale, fog for each pixel, whole-number scaling |
| `editor/src/` | sprite editor, painting, character editor and timeline, story editor, gallery, first steps |
| `examples/`, `tools/src/templates/` | the six games, and the programs that draw their pictures, build them and play them |
| `docs/adr/0022` to `0031`, `characters.md`, `templates.md` | decisions and guides |

The phase changed 753 files; without examples, documents and generated files it is 390 files, about 64,000 lines more and 2,400 fewer.

## 4. Commands executed

In `/root/retro32` for every slice: `pnpm lint`, `pnpm typecheck`, `pnpm rust:check`, the unit tests, `pnpm build` and the editor groups that a change touches. At the end: `git clone` into a new
folder, `pnpm install --frozen-lockfile`, `pnpm verify` (once), the group `templates` again after the check was corrected, and `pnpm editor:mutants` on the final build.

## 5. Build and test results

Machine: Linux container, 4 cores, no GPU, Chrome 158 headless with software rendering. **All of it is automated; none of it is a real device or a person.**

| Step | Result |
|---|---|
| Rust: format, Clippy, tests | pass, 200 tests |
| Lint, type check, build | pass |
| TypeScript unit tests | 1,010 of 1,010 |
| Project files: 26 good, 95 broken on purpose | all judged as expected, the same in Rust and TypeScript |
| Recorded games in WebAssembly | 30 of 30 |
| Golden pictures and browser checks | 86 of 86 (54 pictures) |
| Hostile scripts, pages and files | 92 of 92 |
| Runner in real Chrome | 62 of 62 |
| Tests that ship with the examples | 10 of 10 projects |
| Agent scenario (a scripted agent builds two games) | 62 of 62 |
| Editor check, 24 groups | **537 of 538; 1 failed**, see below |
| The failed group again, with the corrected check | 24 of 24 |
| Copies of the editor broken on purpose | 18 of 18 noticed; the unbroken control passes |

**The row that failed:** *Where the Wind Sleeps* stayed on its title although the start key was held. The game leaves a press out in its first 0.3 seconds on purpose, so that the key that pressed Play does not
start it, and the check pressed after ten steps. Two test files that differ only in the moment of the press show it: at step 12 the title stays, at step 30 the game begins. The check now waits (`fde5141`).

**One more check that could fail by chance** showed itself while the broken copies ran: it counts the points of a walking hero's body, and in one run out of four an arm that swings covered enough of it to fall under the
limit (35 points, limit 40). The hero was where it should be. The limit is lower now, the row says how many points it saw, and the group `characters` passes whole (29 of 29).

**The independent review** found 12 faults (8 medium, 4 low, none high). All are repaired; 15 tests fail on the code from before the repairs. Every answer is in [`phase-6/review.md`](phase-6/review.md).

## 6. Measured sizes and performance

| What | Now | Budget |
|---|---:|---:|
| Core WASM, Brotli | 142.8 KB | 500 KB |
| Runtime and renderer JavaScript, Brotli | 64.5 KB | 180 KB |
| Editor's first JavaScript, Brotli | **243.4 KB** | 250 KB |

The editor's budget is used up: the next feature that loads at the start needs something else to load later. `pnpm size` fails when it is exceeded. No frame rate, start time, memory or battery use was measured on any
device; the last timings of the renderer are from Phase 3 (`docs/STATUS.md`).

## 7. Security implications

- **New untrusted input:** picture files (own reader: sizes checked before memory is taken, checksums, limits for all pictures together), stories (shown as plain text, never as HTML), fonts and tile maps (the engine's own
  limits). Bringing a photo in drops the hidden notes in it, such as place and date.
- **What did not change:** the game still runs on its own origin in a sandboxed frame, scripts in a locked Worker without network. The 92 hostile tests pass.
- **One question fewer:** what a person deletes in the editor is saved without asking again (Undo is there). Agents and other tabs are still asked for.
- **Open:** the text of an approval is cut at 800 characters without a sign, so in a save that deletes many files a later reason can be hidden.

## 8. Known limitations and unverified items

- No sound, no saved progress in games, no storyboard, chapters or cutscenes, no 3D models from other programs, no export of a finished game.
- Bodies are made of stiff parts; skin does not bend. One movement plays at a time.
- **Six defects that the audit of 2026-12-24 found are not repaired** (listed at the end of [`phase-6/review.md`](phase-6/review.md)), because you asked for no code before you approve the new direction. They come first in its plan.
- Not verified: a human, a real phone or touch screen, Firefox, Safari, a real graphics card, an AI model as the agent.

## 9. Risks

- The checks are as good as my idea of what goes wrong. The review found twelve things they had missed.
- The editor's screens grew a lot in this phase, and nobody but programs has used them.
- Every command copies and checks the whole project. With the games here that takes 5 to 6 ms; near the 4 MB limit it takes 125 to 155 ms (measured in the audit). Longer games need this changed first.

## 10. Recommended next step

Try one of the six games and change something in it by hand. The next work is the one you asked for: the audit is done, and the proposal for the new direction follows this report. No code of it is written
before you approve it.

## Exit criteria

| Criterion | State | Evidence |
|---|---|---|
| Create and animate a 2D character without editing source files | **pass, scripted person** | groups `sprites`, `pictures`, `figures` in [`phase-6/editor-report.md`](phase-6/editor-report.md) |
| Create and animate a 3D character without editing source files | **pass, scripted person** | group `characters` in the same file |
| The same by a human | **not verified** | nobody has tried it |
| Templates for main genres, each playable to an end | **pass** | ten example projects under `pnpm examples:test`; group `templates` |
| Whole check in a fresh clone | **1 of 538 editor rows failed**, corrected and run again as a group | [`verify-output-run1.txt`](phase-6/verify-output-run1.txt), [`verify-output-run1-templates.txt`](phase-6/verify-output-run1-templates.txt) |
| Budgets | **pass** | [`phase-6/size-report.md`](phase-6/size-report.md) |
| Real devices, other browsers | **not verified** | none available here |
