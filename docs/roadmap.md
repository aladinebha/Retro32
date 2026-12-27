# Roadmap

The phases and their exit criteria are defined in `docs/MASTER_PROMPT.md`
(Part X, section 29). This file tracks where the project stands against them
and records additions the person has approved since the master prompt was
written. Each phase needed the person's approval to start. On 2026-12-20 the
person asked for the next phase to start straight after the one before it,
without waiting; they can say "stop" at any time.

| Phase | Scope (summary) | State |
|---|---|---|
| 0 — Foundations | workspaces, WASM build, lint/test, CI, size reporter, docs, schemas, examples, device test plan | implemented; checks run locally (`pnpm verify`, ADR 0004) |
| 1 — Dual rendering proof | 2D and 3D vertical slices from validated frame packets on WebGPU and WebGL2 | implemented; reviewed and accepted 2026-12-19 |
| 2 — Shared engine core | ECS, scene model, fixed-step simulation, PRNG and state hash, transforms, collision, input, animation clock, resource handles, packets from engine state | implemented 2026-12-19; the person approved continuing on 2026-12-20 ([report](reports/phase-2-report.md)) |
| 3 — Runtime and scripting | isolated runtime origin, sandboxed iframe, script Worker, `retro32.d.ts` | implemented 2026-12-20; the person asked to continue ([report](reports/phase-3-report.md)) |
| 4 — Command API, headless testing and MCP | typed command layer, deterministic stepping, assertions, MCP relay | implemented 2026-12-20; awaiting review ([report](reports/phase-4-report.md)) |
| 5 — Visual editor | PWA editor: scene editor, inspector, asset browser, playtest | implemented 2026-12-21; awaiting review ([report](reports/phase-5-report.md)); shown by a scripted person in headless Chrome, not by a human |
| 6 — Character and animation tools | sprite and 3D character tools, animation clips; the genre templates below | implemented 2026-12-24; awaiting review ([report](reports/phase-6-report.md)); shown by a scripted person in headless Chrome, not by a human |
| 7 — Export and templates | static game export (the genre templates came earlier, in Phase 6) | not started; its place in the order depends on the proposal below |
| 8 — Beta and optimisation | performance, device validation, hardening | not started |

## A new direction, asked for on 2026-12-24

The person wrote a second brief, [`PRODUCT_EVOLUTION_PROMPT.md`](PRODUCT_EVOLUTION_PROMPT.md): retro32 as an instrument for complete games of many hours, with a
Game Director, a Cinematic Studio, asset and audio pipelines and a new shell. The audit and the proposal are done. On the same day the person approved its first
milestone, *solid ground*, which is implemented ([report](reports/milestone-1-report.md)). The later milestones were not approved then; that evening the person
asked to continue with them (below). Milestone 3 takes in the export of Phase 7; Phase 8 waits.

Then the person asked for a first large game in 3D and approved the order of its plan with "we need sound before, and then A":

On the evening of the same day they decided to go on with the milestones first ("better to continue with the milestones and not the game for now"). So after sound comes milestone 2,
*the instrument*, which is built and waits for the person's half hour of use ([report](reports/milestone-2-report.md)). Milestone 3, *a game for others*, is built too ([report](reports/milestone-3-report.md)) and waits for a real phone, a real laptop and a second player. Milestone 4, *the whole story on one page*, is built ([report](reports/milestone-4-report.md)), and so is milestone 5, *the atmosphere* ([report](reports/milestone-5-report.md)), whose looks wait to be timed on a real phone and laptop; milestone 6, *cinematics*, is built ([report](reports/milestone-6-report.md)), and milestone 7, the characters, is built as well ([report](reports/milestone-7-report.md)); milestone 8, long games, is built too ([report](reports/milestone-8-report.md)). The game's plan stands; what was begun of step A is on the local branch `parked/fight-pack`, untested.

| Step | State |
|---|---|
| Sound in the engine, the editor, the commands and the ten example games ([sound.md](sound.md)) | implemented 2026-12-24; nobody has listened to it yet |
| A. The fight pack: what the engine lacks for fights in 3D (scripts that share code, prefabs with children, messages between entities, overlap questions, turning, saved games, mouse look, leaving out what the camera cannot see) | put aside |
| B. A grey room with three plain figures, for the person to play. Nothing goes on before they say that it feels right | |
| C to G. The first chapter of that game | |

On 2026-12-27 the person gave that game a new look, much closer to life. What the engine lacked for it was built the same day: wet ground that mirrors, skies behind the fog, surfaces with depth, sixteen
lamps, and three qualities of picture that the player chooses ([ADR 0061](adr/0061-wet-ground-and-the-other-side.md), [0062](adr/0062-skies-and-light-from-below.md), [0063](adr/0063-surfaces-with-depth.md)).
Still missing, besides step A: cloth and hair that swing, movements that blend by weight, feet that stay on the ground, faces that move, lamps with shadows. The figures themselves cannot be made here at
that level: they come from Blender, from a pack with a licence that allows it, or from a generator with the person's own account.

The game has a repository of its own, which is private. This one is about the engine ([ADR 0064](adr/0064-public-engine-private-game.md)).

## Ideas from OpenGame and OpenDesign

On 2026-12-25 the person named two projects to be inspired by: [OpenGame](https://github.com/nexu-io/opengame), a studio in which a coding agent writes web games, and
[OpenDesign](https://open-design.ai), the design tool that it belongs to. Both are under Apache 2.0. Only ideas are taken over: no code, no pictures and no sounds.

| Idea | Where it goes |
|---|---|
| Before a game counts as ready, the machine plays it as different players: a skilled one has to win, one who does nothing must not | milestone 3: publishing plays the game first, once doing nothing and once pressing at random, and says where it breaks. A skilled player is a recorded game of the author |
| The cover is a picture of the real game | milestone 3 |
| The game is looked at in the size of a phone (390 by 844) | milestone 3 |
| A card of a game has a cover, a title and one button | milestone 3: the title page of a published game |
| "Re-style": other characters, scenes and music, and the same rules | not planned yet; proposed to the person as a milestone of its own |
| Kinds of games that the templates here do not have: match-three, racing, survival | not planned yet |

Good practice found in their code (read on 2026-12-25 at [`b04a5bd`](https://github.com/nexu-io/opengame/tree/b04a5bd0d046902b480cdda3230a81b57f7807d6) and
[`d135716`](https://github.com/nexu-io/open-design/tree/d135716440d37817a35256debba056e291543eff)). It is written anew here, in the way of this engine:

| Practice | Where it was seen | Here |
|---|---|---|
| Held keys are let go when the command key goes down | `game-feel-craft.md` | done: a Mac reports no release while it is held, so a hero ran on for ever |
| Of two opposite directions the later one counts | `game-feel-craft.md` | done: before, both keys together stopped the hero |
| A picture with more than 99.5% of one colour shows nothing | `game-projects.ts` | milestone 3, in the try-out before publishing |
| The picture and the state before and after a press are compared, to see that a game answers | `game-projects.ts` | milestone 3, exactly: with the state hash |
| The finished files are looked through before they go out: files that are missing or very large, every address outside | `apps/daemon/src/deploy.ts` | milestone 3 |
| The browser's store is tried before it is trusted; a full or a blocked store is told; what other games on the same site keep is never touched | `packages/opengame-sdk/src/modules/storage.ts` | milestone 3 |
| No spinner without an end: after 15 seconds the page says that it takes longer than usual. An error says what happened, why, and what one can do | `craft/state-coverage.md` | milestone 3 |
| Loud moments do not crackle, sound stops when the page is hidden, a touch that the system takes away is no tap, previews are locked in | `SafeAudioKit.js`, `OneHandInput.js`, `import-export-routes.ts` | was here before |

Their example games are not a source: many are close to games of other people.

## Approved additions

### Templates for the main genres (asked for 2026-12-22)

The person asked for "good templates for main genres, like infinite runner games, board games, similar to Ren'Py games", and for the
whole thing to feel smooth. They are built in the middle of Phase 6, after its 2D tools and before its 3D ones
([plan](plans/phase-6-plan.md)); Phase 7 keeps the export.

| Template | What it shows | What the engine needs first |
|---|---|---|
| Endless runner | a world made while you run, speed that grows, score, parallax background | clips on sheets, parallax, text |
| Board game | a board, turns, tapping a square, a computer opponent | tap and mouse input, text |
| Visual novel | backgrounds, portraits, dialogue, choices, more than one ending | text, tap input, the dialogue player, pictures of your own |
| Platformer, top-down adventure, 3D explorer | the genres the engine already plays, as starting points | tile maps |

### Story authoring tools (approved 2026-12-19)

The person asked whether writing the game itself (story, storyboard,
chapters, small animations) could be part of retro32, and approved adding it
to the roadmap. Dialogues are built (Phase 6); the other parts are not. The intent is that a game can be
planned and played back as a story before final art exists.

| Capability | What it covers | Planned phase |
|---|---|---|
| Story structure | Chapters and scenes as building blocks; a flow view showing how they connect and branch | built in milestone 4: the map of acts, chapters, quests and endings ([progress.md](progress.md)) |
| Storyboard view | Each scene as a sequence of panels using rough sketches or placeholder sprites, playable before final art | planned for 5, **not built in it** |
| Dialogue and events | A simple script format and visual editor for conversations, choices, flags and triggers | built in 6 (`dialogue.*`, `DialoguePlayer`, the Story tab; written as text) |
| Small animations and cutscenes | A timeline for sprites, cameras, text boxes and effects, saved as data the engine plays directly | runtime playback of clips in 2–3, a timeline for the clips of one character in 6; a timeline for whole scenes is **not built** |

Architectural constraints that follow from the master prompt:

- Story, dialogue and cutscene data are versioned, schema-validated project
  JSON with stable IDs, like every other project file (section 23).
- The runtime plays them back deterministically from the fixed-step clock, so
  they can be replayed and tested headlessly (section 21).
- Every operation is reachable through the typed command API, so an external
  agent can create chapters, panels, lines of dialogue and timeline keys the
  same way a person does in the editor (section 19).
- Dialogue scripts are data, not executable code; any scripting hooks run in
  the sandboxed script Worker (section 18).

The Phase 2 design ([`design/story-data-model.md`](design/story-data-model.md))
answers the open questions: dialogue is a small retro32 JSON format run by
the core (Ink and Yarn were considered; no third-party format is adopted),
and storyboard panels are camera shots that play as a slideshow cutscene and
can be converted into timeline keys. Of that design the dialogues are built ([ADR 0027](adr/0027-dialogues.md)); the rest is a design only.
