# retro32: Milestone 1 report (solid ground)

- **Date:** 2026-12-24
- **Scope authorised:** milestone 1 of the proposal, on your "Yes, start milestone 1" of 15:02. At 16:54 you took two parts out: the test with 100 MB of pictures together with the
  copies that are broken on purpose, and the test tiers of 5 and 12 minutes. Both are **not done**.
- **Repository:** local git repository, branch `main`, commits `3852bce..91aad4b` (10), and the last one, which adds this report and corrects documents. No remote, nothing pushed.
- **Evidence folder:** [`milestone-1/`](milestone-1/).

## Outcome

**The six defects are repaired, an edit in a large project takes a few thousandths of a second, and the ways to lose work that the audit found are closed.** The editor looks the
same, except for a list of game variables, a button that declares a missing one, a message when an old project was converted, and a link to the licences.

Of the ten lines of the acceptance list **eight are met, one is met in part and one is not done**, the last two because you took the tests out.

**What this does not show.** Everything here was tested by programs, in Node and in headless Chrome. No person, no phone, no Firefox or Safari and no real graphics card was
involved. A project with very many or very large pictures has never been tried.

## The acceptance list

| # | What was promised | State | Evidence |
|---|---|---|---|
| 1 | Each of the six defects has a test that fails on the code from before | **met** | For each repair the new tests were run against the commit before it: they fail there and pass now (table below) |
| 2 | 60 scenes of 200 things and 50 dialogues: an edit in 16 ms, a picture of a drag in 8 ms | **met** | `pnpm scale`: edits 1.0 to 5.2 ms, a picture of a drag 4.9 to 7.1 ms, medians in Node on this machine. It is part of `pnpm verify` and fails when a budget is exceeded. The largest single edit took 24.6 ms |
| 3 | Moving one thing writes only the files that changed | **met** | `tools/src/scale/save.test.ts`: 1 of 111 files is written |
| 4 | All old projects open, are converted and open again; recorded games keep their state hashes | **met** | 24 old states of projects from the history and the 18 of today; 18 recorded games and 38 tests of 12 old projects play in the converted ones; 30 of 30 recordings in WebAssembly |
| 5 | A project of a newer version is refused with a sentence that says so | **met** | tests for a folder and for a ZIP file |
| 6 | Pictures live in a store; 100 MB of files open, save and go through a ZIP file | **in part** | The store is built and tested with small projects, byte for byte. **The 100 MB test was not made, at your request** |
| 7 | At least 1,000 declared variables; an undeclared one is an error that names the place | **met** | a test with 1,200 in one running game; there is room for 4,096 |
| 8 | Every line and choice has an id that survives edits around it | **met** | `project/src/lines.test.ts`, `tools/src/variables.test.ts` |
| 9 | An agent undoes only its own changes; a dry run shows before and after | **met** | the attack of the audit is repeated and finds your work untouched |
| 10 | Quick tests in 5 minutes, all of them in 12 | **not done** | taken out at your request |

| Defect | Test that failed before | Repair |
|---|---|---|
| The text of an approval was cut without a mark | `confirmations.test.ts`, `host.test.ts` | `3852bce` |
| A project could be saved too large to open again | `document.test.ts` 17, `format.test.ts` | `8804a1f` |
| A story lost a variable when 64 were in use | `story.rs`: `a_story_can_set_its_variables_…` | `c122e80` |
| A game with 3D and texts at 1080p stopped | `frame-packet.test.ts` 9, `packet3d`, `picture-sizes` | `ab14a28` |
| An agent's undo could take back your work | `dispatcher.test.ts` 29 to 32, `authors.test.ts` | `108cb71` |
| No licence texts came with the editor | `notices.test.ts` (there was no code to test before) | `56dc0b5` |

## What changed for a project

- A project is now a folder with a file for each scene, dialogue and prefab. Pictures are files too, up to 17 MB each (768 KB before). A project may be four times as large.
- **Your old projects are converted when you open them.** The first save keeps the old files, and the list of projects has a button that downloads them. The version of the editor
  from before cannot open a converted project.
- If the computer goes off in the middle of a save, the next opening finds the old project or the new one, never a mixture.

## Decisions that you may want to change

1. **The examples in the repository stay in one file each,** so that a change in one can be read in one place. They become folders when they are saved.
2. **Recorded games won over clip ids.** The proposal asked for both, and they exclude each other. Putting a new clip before others in a sheet still changes the state hash.
3. **The holder of the licence is "the retro32 authors"** (MIT or Apache-2.0) until you give a name.

The reasons are in the decision records [0032](../adr/0032-a-project-in-many-files.md) to [0037](../adr/0037-recorded-games-and-versions.md).

## Test results

Machine: Linux container, 4 cores, no GPU, Chrome 158 headless with software rendering. The steps of the full check were run one by one on the final code, not as one command. A fresh clone built
the same files byte for byte.

| Step | Result |
|---|---|
| Rust: format, Clippy, tests | pass, 205 tests |
| Lint, type check, build | pass |
| TypeScript unit tests | 1,097 of 1,097 |
| Golden pictures and browser checks | 140 of 140 rows |
| Hostile scripts, pages and files | 92 of 92 |
| Runner in real Chrome | 62 of 62 |
| Tests that ship with the examples | 10 of 10 projects |
| Agent scenario | 62 of 62 |
| Editor check, 24 groups | 545 of 545, see below |
| Copies of the editor broken on purpose | not run, at your request |

**One row failed once:** while three groups ran side by side, a movement in the character editor played at 78 % of the speed of the clock (the limit is 80 %). Alone, the group passes 29 of 29. On a very slow
machine a movement in the editor may therefore look slower than it is in the game.

**The checks in Chrome found one real fault of this milestone:** Play did not refuse a script with an undeclared variable before the start. It is repaired and has a unit test.

| Size with Brotli | Now | Budget |
|---|---:|---:|
| Core WASM | 148.0 KB | 500 KB |
| Runtime and renderer JavaScript | 64.6 KB | 180 KB |
| Editor's first JavaScript | **245.7 KB** | 250 KB |

## Limits and risks

- Playing a project from the editor sends all its pictures to the game each time; with many large pictures the start will be slow. Not measured.
- A save that replaces most of a dialogue or a script with other text of the same length asks nobody; Undo brings it back while the project is open.
- Two tabs on one project: the second one asks before it writes over the first, but there is no lock.
- One message of an agent holds a picture of about 3 MB at most.
- The editor's budget is nearly used up. The next screens have to load when they are needed.

## Next

The first large game: the seven-part plan that section 13 of your brief asks for, made against the engine as it is after this milestone. Nothing is changed for it before you approve the plan.
