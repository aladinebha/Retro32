# retro32: Milestone 5 report (atmosphere)

- **Date:** 2026-12-25
- **Scope authorised:** milestone 5 of the proposal, on your standing word to go on after each phase and "it's better to continue with the milestones".
- **Repository:** local git repository, branch `main`, commits `b752c78` to the one that holds this report. No remote, nothing pushed.
- **Evidence folder:** [`milestone-5/`](milestone-5/).

## Outcome

**A picture can look like a Game Boy, like a PS1 or modern, by choice for each scene.** It is one choice in the Inspector, and nothing in the scene has to be changed for it. There are lamps,
shadows, eight kinds of particles, glow, grain, dark corners, palettes, and fades between scenes. Of the acceptance list all lines are met but one, which needs your phone and laptop.

![Where the Wind Sleeps: as it was made, modern, PS1, Game Boy](milestone-5/one-game.png)

*One finished game, "Where the Wind Sleeps": as it was made, then modern, PS1 and Game Boy. Only the look is different.*

![Two test scenes](milestone-5/three-looks.png)

*Two scenes of the tests. Above: Game Boy, PS1, modern. Below: Game Boy, with no look, and modern at night with two lamps (there the light of the scene is different too).*

**What this does not show.** Programs in headless Chrome 158 on Linux tested all of it, on a computer without a graphics card. No real phone, no real graphics card, no Firefox and no Safari was
involved, and no person has used it.

## The acceptance list

| # | What was promised | State | Evidence |
|---|---|---|---|
| 1 | One scene in three looks without a change of its content | **met**, in 2D and in 3D: the rest of the project is the same | group `looks` of [`editor-checks.txt`](milestone-5/editor-checks.txt) |
| 2 | Each PS1 effect can be switched alone, and for each scene | **met** | 28 looks in [`golden.txt`](milestone-5/golden.txt), one for each effect; group `looks` |
| 3 | Sharp output at the size of the window, filtered textures | **met**, up to 1,440 lines | [ADR 0050](../adr/0050-how-fine-a-picture-is-drawn.md) |
| 4 | Several lights, shadows, particles, palettes, glow, grain, fades | **met**. Only the sun throws shadows | [looks.md](../looks.md) |
| 5 | Neutral settings for new projects; the PS1 look becomes a preset | **met**. Projects from before stay as they were | `tools/src/look-commands.test.ts`; no old test picture changed |
| 6 | Both graphics systems | **met**: at most 0.51% of the pixels differ, along smoothed edges; without smoothing at most 0.06% | [`golden.txt`](milestone-5/golden.txt) |
| 7 | Every effect has a level "off" | **met**, and the page can leave out shadows, glow and smooth edges for a slow device. Nothing does that by itself yet | [ADR 0050](../adr/0050-how-fine-a-picture-is-drawn.md) |
| 8 | The three looks are measured on the reference devices | **waits for you**. The measuring copy times one look after another | `PHONE (Windows).cmd` in the pack |

## How it works

A look is a list of parts, and a preset is a name for a set of them. The game says how it looks, a scene says what is different there, and every part can be changed alone. None of it changes how the
game plays: recorded games go on in the same way with any look. The guide is [looks.md](../looks.md); decisions [0049](../adr/0049-the-second-version-of-the-picture-data.md),
[0050](../adr/0050-how-fine-a-picture-is-drawn.md) and [0051](../adr/0051-looks-lamps-and-particles.md) say why.

## Found by the last checks, and repaired

- The fade of the game and the fade of a scene stand in the Inspector together, and only one of the two fields had a name for a screen reader. A press on the name of the second would have gone to the first.
- The two games that the scripted agent builds begin with the neutral look now, as every new project does, so the kept copies were made again.
- Two checks of the editor and one of the published page looked before the page was ready, on a busy computer. They wait for it now.

## Limits

- **Modern costs much more.** On this computer, which has no graphics card and draws with its processor, "Where the Wind Sleeps" in a window of 900 by 560 made 5 pictures a second with *Modern*, 13
  without shadows, glow and smooth edges, 31 with *PS1* and 29 with *Game Boy* (one run each, 20 seconds). A real phone will be faster, but how much is not known. If *Modern* is too slow there, the
  game does not help itself yet.
- With *PS1* and *Game Boy* light is worked out at the corners of a thing, so a lamp over one large floor is hardly seen. A floor of many pieces shows it.
- The Game Boy look goes by brightness: things of different colours and the same brightness become one.
- A game that painted a shadow under its hero, like the one above, has two shadows in *Modern*.
- In 3D the eight nearest lamps shine, and lamps throw no shadows.
- The core grew from 583 to 621 KB (187 KB when it is sent).

## A decision you may want to change

**New projects begin modern and not as on a PS1.** The proposal asked for neutral settings, so that is what an empty project has. If your phone turns out to be too slow for it, a lighter look should take its place. The six templates keep the look that they were made with.

## Test results

| Check | Result |
|---|---|
| Rust tests, Clippy, format | 251 pass |
| Unit tests | 1,338 of 1,338 |
| Test pictures | all pass on both graphics systems |
| Editor | 32 groups, 632 rows, all pass ([output](milestone-5/editor-checks.txt)) |
| Published page | 64 of 64 ([output](milestone-5/player.txt)) |
| Adversarial | 92 of 92 |
| Runner, exit scenario | 62 of 62 each |
| Sound, lost graphics, replays, examples, speed | pass |
| Sizes | within the budgets ([sizes](milestone-5/size.txt)). Story and Code add 145,180 of 150,000 bytes |

The checks were run one by one and side by side, not as one `pnpm verify`. Six groups of the editor, one row of the published page and two of the exit scenario failed at first; they passed after the repairs above
and after two numbers in the checks were brought up to date (there is one more built-in picture now, that of the particles, and more things that can be added). After the repair of the editor its own unit tests and
the groups that had failed were run again, not everything. `pnpm editor:mutants` was not run, as you asked.
