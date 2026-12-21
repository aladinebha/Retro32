# retro32: Phase 5 report (the visual editor)

- **Date:** 2026-12-21
- **Scope authorised:** Phase 5 (Visual editor), master prompt section 29 and sections 7.4 and 24. You asked on 2026-12-20 for each phase to
  start straight after the one before it; the plan is [`docs/plans/phase-5-plan.md`](../plans/phase-5-plan.md). Phase 6 starts right after this
  report for the same reason.
- **Repository:** local git repository `retro32`, branch `main`. Phase 5 is the 25 commits `97a4236^..aa09293` (the plan, slices E1 to E9,
  the review's fixes, the checks' fixes and the documents; the first one is `97a4236`), plus the commit that adds this report and its evidence; later commits in the log belong to Phase 6 or correct these documents. As you decided,
  there is no remote and nothing was pushed.
- **Evidence folder:** [`phase-5/`](phase-5/) holds the log of the final `pnpm verify` run in a fresh clone, the editor, adversarial, golden,
  runner and size reports it wrote, the output of `pnpm editor:mutants`, a contact sheet of what the scripted person saw, and the independent
  review (its complete original text and my answer to every finding). File paths in the text are relative to the repository root.

## Outcome

**The exit criterion, "a human can create, edit, play and save a simple 2D and 3D game in the browser", has not been shown by a human, and I
cannot be one.** What is shown is a **scripted person**: a program that uses the editor's screens only, with mouse, keyboard and touch events sent
through Chrome's DevTools protocol, in headless Chrome 158 on Linux, at a desktop size and at a phone size. It makes, plays, saves, reopens and
exports a game, three times (`pnpm editor:check --only scenario`, 26 rows):

- **A 2D game on a desktop.** A new project from the empty 2D template, named by typing in the dialog; the hero sprite sheet added from the asset
  list and put in the scene; a script made with New script, its text pasted in, attached with Add component; Play. The sprite starts at x 160, walks
  right while the arrow key is held (160 to 205 in 768 ms in the final run) and stops when the key is let go; the leftmost drawn column of the frame
  moves from 323 to 412. The page is left and opened again: everything is there and the game walks the same (160 to 205). Download ZIP gives a file that `unzip` accepts with the
  script as written; Import ZIP through the file chooser makes a second project that plays the same.
- **A 3D game on a desktop.** The empty 3D template, the gem mesh, a script that turns it; the game's own angle goes from 0.52 to 1.67 in about
  700 ms, the frame has 6 shades and 214 sampled points differ between two moments; after a reload it plays again (the angle grows by 0.77 in about 700 ms).
- **A 2D game on a phone** (390 by 844, touch): the same by taps in the sheets; a finger dragged on the on-screen stick walks the sprite (x 160 to
  199); after a reload it plays again (160 to 198.5); Download ZIP in the Inspector sheet is read by `unzip`.

Each path ends with a clean console: no error or warning, no failed request, no policy violation.

**What this does not show, and it matters.** The paths are my idea of what a person does; the script text is pasted in one piece (typing it would
take minutes); the keys and fingers are events from a program, not hands on a keyboard or a screen. Nothing here shows that a person finds the
editor usable, understandable or fast, or that it works on a real phone, in another browser or on another computer. The first thing the exit
criterion needs from you is to make a small game in it (see "How to try it" and §10).

**What else was done to find out what is wrong.** An independent review (a second Claude agent; **not a human audit**) tried to break the editor
and the boundary around the game and found 0 high, 7 medium, 8 low and 9 informational problems; the boundary held. Every finding is answered in
[`phase-5/review.md`](phase-5/review.md): 13 fixed in code with a check that fails without the fix, 1 half fixed, 6 fixed in words, 4 left as
written-down limits. The final `pnpm verify` in a fresh clone **failed twice before it passed**, each time on one row of the editor check that raced
with the page (§5); both were mistakes of the check, not of the editor, and both are fixed.

## How to try it

With Rust, Node.js 22.18+, pnpm 10 and Chrome installed (details in [`README.md`](../../README.md)):

```sh
pnpm install
pnpm build            # the core, the pages and the editor
pnpm serve            # then open http://127.0.0.1:8032/editor/ in Chrome
pnpm editor:check     # the scripted person, all 15 groups (about 6 minutes); --only <group> runs one
pnpm verify           # every check in this report (about 12 minutes)
```

**A ten-minute path for a person**, which is the test the exit criterion is waiting for (Chrome is the only browser that was tried):

1. Open the editor, choose **New project**, pick **Empty 2D game**, give it a name.
2. In the **Assets** tab add the hero sprite sheet as a sprite sheet; add it to the scene; drag it about with the **Move** tool; press Undo.
3. In the **Scripts** tab choose **New script**, name it `walker`, and replace its text with this; give the hero a **Script** component (Add
   component) that uses it:

   ```ts
   import { Behavior, input, vars } from 'retro32';

   export default class Walker extends Behavior {
     onUpdate(dt: number): void {
       const t = this.entity.transform2D;
       if (!t) return;
       const move = input.axis('move');
       t.x += move.x * 60 * dt;
       vars.set('walker', [t.x, t.y]);
     }
   }
   ```
4. Press **Play** and walk with the arrow keys. Make a mistake in the script on purpose and see where the console puts it.
5. Reload the page: the project is in the library. **Download ZIP** from its card.
6. Do the same on a phone if you can reach the editor from one. The editor and the game must be on two different host names (the README says why),
   which a phone that reaches your PC by its address may not give you; I did not try it. Tell me what was hard to find, what was confusing and what
   broke. Nothing the checks measure can tell me that.

---

## 1. Summary of changes

**The editor** is `editor/` (14,991 lines of TypeScript and TSX, 1,558 lines of CSS, 5,605 lines of unit tests), a Preact app built by esbuild into
`demo/dist/editor/` and served at `/editor/` by the same two-origin site as the games. It is an installable app (manifest, icons, a service worker
that keeps the build for offline use and takes a new build only when a person asks). It edits a project **only through the Phase 4 command layer**,
which runs in the page as one session (`editor`, scopes `read edit run`); a drag is one `component.set` sent when the pointer is lifted, so it is one
undo step; the approvals the layer asks for become a card with the command's own words, and autosave never approves anything.

| Slice | What a person gets | Detail |
|---|---|---|
| E1 | Library of projects (new from a template or a copy of a sample, open, delete), autosave, projects in the browser's private file system (OPFS) with IndexedDB and then memory as fallbacks | ADR 0012 |
| E2 | Scene list and entity tree (add from presets, duplicate, delete, nest, rename), an inspector generated from the project's own JSON Schema, Undo and Redo by button and keyboard | `entity.duplicate` is the one command added (62) |
| E3 | 2D viewport: the engine's own frame drawn by the engine's own renderer, with a grid, collision shapes and handles on a second canvas; Move, Rotate, Scale, Hand, snap, pan, zoom, pinch | picking uses the sprite's rectangle |
| E4 | Play, Pause, Step, Restart, speed, Stop, and a console with the script's lines and its errors at file, line and column; the game runs on the runtime origin in a sandboxed frame | ADR 0013, ADR 0014; `putGame`, a service worker and a Worker that compiles scripts in the page |
| E5 | Script editor: CodeMirror 6 loaded when the first script opens, TypeScript colouring and problems, suggestions from the script API; New script, attach, delete | ADR 0015 |
| E6 | 3D viewport: orbit camera, picking on the real mesh triangles, Move, Rotate, Scale handles, camera and light helpers, the game camera's view | ADR 0016 |
| E7 | Asset browser: the engine's 13 built-in sources with previews; add, rename, remove (with the use count), put on an entity | ADR 0017 |
| E8 | Download ZIP and Import ZIP with the editor's own hostile-input reader; an update bar that saves before it reloads; Install app; the game's touch controls on a phone; a sweep of 23 screens at two phone sizes | ADR 0018, ADR 0019 |
| E9 | A scripted person makes, plays, saves, reopens and exports a 2D game, a 3D game and a phone game; copies of the build broken on purpose show that the checks can fail | ADR 0020 |
| E10 | An independent review, its fixes, this report | ADR 0021 |

**The checks** are `pnpm editor:check`, 15 groups that start the two origins, launch Chrome and drive the editor (`shell`, `storage`, `flow`,
`edit`, `viewport`, `viewport3d`, `assets`, `zip`, `pwa`, `sweep`, `scenario`, `crash`, `phone`, `play`, `script`: 361 rows passed, 0 failed and 5 recorded as not verified in the final run), and
`pnpm editor:mutants`, which runs them against 11 copies of the built editor that are broken on purpose. `editor:check` is now the last step of
`pnpm verify`.

**After the review** (5 fix commits and 2 for the checks): a scene of any size the engine loads can be opened (no recursion in the tree, a one-pass
cycle check, the engine's limits in the schema and the command layer, an error screen with a way back); a project that another tab deleted is not
put back unasked; a save question that no longer fits the project is withdrawn; the bar says *Saved* only when nothing is on its way; dialogs keep
Tab inside and put the page behind out of reach; field and button edges reach 3:1 and the sweep measures contrast; the message gate for the game's
frame is one function with its own tests; the ZIP reader refuses a hidden second archive whose end stops short and checks a project's limits before
the first write. [ADR 0021](../adr/0021-editor-review-fixes.md) has the twelve decisions.

## 2. Why

- **The editor calls commands and nothing else** (master prompt 24: "UI components must not create parallel mutation logic"). That is why Undo,
  the approvals, the revisions and an agent's edits are the same mechanism as the editor's, and why the editor needed one new command, not a
  second way to change a project.
- **The game never runs in the editor's page** (ADR 0013). The editor holds the person's projects, so a game's scripts, which are somebody's code,
  run on the runtime origin, in the Phase 3 sandbox, unchanged. The cost is a service worker on that origin and a checked `putGame` message.
- **Scripts compile in a Worker in the page** (ADR 0014) with the same checks and bans as the command line, because esbuild and Node's TypeScript
  loading do not run in a page. The price is a 4 MB file, loaded on first use, which the size report names.
- **Our own ZIP code** (ADR 0018) because the library would have been wrapped in the checks (paths, limits, overlap, two ends) that matter more than
  the format; about 500 lines with a test for each refusal.
- **A scripted person, then broken copies of the build** (ADR 0020), because the exit criterion needs a person and I cannot supply one; a program that
  uses only the screens is the nearest evidence, and a check that has never been seen to fail is not evidence at all.

## 3. Files and modules

| Path | What |
|---|---|
| `editor/src/` | the app: `app-state.ts` (library, open, close, import), `host.ts` (the command host, approvals, autosave), `save-status.ts`, `storage/` (OPFS, IndexedDB, memory, the library), `editor-screen.tsx`, `hierarchy.tsx`, `inspector.tsx`, `schema-form.tsx`, `viewport*.ts(x)`, `view2d.ts`, `view3d.ts`, `geometry2d.ts`, `geometry3d.ts`, `gizmo3d.ts`, `packet-view.ts`, `play-*.ts(x)`, `compile-*.ts`, `code-editor.ts`, `script-*.ts`, `asset-*.ts`, `assets.tsx`, `zip.ts`, `project-zip.ts`, `dialogs.tsx`, `approvals.tsx`, `error-boundary.tsx`, `update*.ts(x)`, `sw.ts`, `styles.css` |
| `demo/src/` | the runtime page's side of Play: `edit-store.ts`, `edit-game.ts`, `sw.ts`, `run.ts` |
| `scripting/src/`, `tools/src/script-compiler.ts` | one set of compile checks for the command line and the editor; the `putGame` message |
| `commands/src/` | `entity.duplicate`; the engine's limits in the document and the schema; `project.save`'s approval for a removed project |
| `protocol/` | the project schema's limits; the validator's one-pass cycle check |
| `tools/src/editor-*.ts` | the check kit and the 15 groups, the broken-copy tool, the build, the site that serves two origins (`site.ts`) |
| `docs/adr/0012` to `0021` | the decisions |

## 4. Commands executed

All in `/root/retro32` or in a fresh clone of it, on this machine (Linux, Chrome 158, Node 22.23.5, Rust 1.97.0, pnpm 10.28.0):

- Every slice: `pnpm lint`, `npx tsc -p tsconfig.json`, `pnpm test`, `node tools/src/build-editor.ts`, and `node tools/src/editor-check.ts --only <group>`
  after each change to the editor, against a copy of the build (`--dist`) when the report must not be overwritten.
- The review's fixes: the same, plus `pnpm gen:commands`, and `pnpm editor:mutants` (369 s in the final run; its output is in the evidence folder).
- The final runs: `git clone` of the repository into a new directory, `pnpm install --frozen-lockfile`, `pnpm verify`, three times (§5).
- Repeats of single groups after the two fixes to the checks: `--only script` four times, `--only flow` four times, `--only edit` five times.

## 5. Build and test results

**The final run** is in a fresh clone at commit `8468860`: `pnpm verify` exits 0 in 706 s (11 min 46 s) on this machine, after `pnpm install --frozen-lockfile`.
The commits after it change documents and one comment in `tools/src/editor-mutants.ts` (its time estimate); no code that runs was changed. `pnpm lint` and
`pnpm typecheck` were run again after them (pass). `pnpm editor:mutants` was run in the working directory on the same code (369 s).

| Check | Command | Result |
|---|---|---|
| Rust format, Clippy (`-D warnings`), tests | `pnpm rust:check` | pass; 96 tests (as in Phase 4: the core did not change) |
| Lint and format | `pnpm lint` | pass (Biome, 379 files) |
| Type check | `pnpm typecheck` | pass (`tsc`, strict) |
| Build | `pnpm build` | pass; core WASM 318,507 B (32 exports, 0 imports); the editor: `editor.js` 546,592 B, `compile-worker.js` 4,063,260 B, 16 chunks, build `acd786e13261` |
| Unit tests | `pnpm test` | **685 of 685 pass** (protocol 59, renderer 16, runtime 42, scripting 45, demo 5, commands 77, relay 53, editor 238, tools 150); Phase 4 ended at 665 |
| Project validation | `pnpm validate:projects` | 7 examples valid; 36 invalid fixtures rejected, each for its expected reason |
| WASM replays in Node | `pnpm replay:wasm` | 12 of 12 pass |
| Size report | `pnpm size` | §6 |
| Golden images and browser checks | `pnpm golden` | 86 of 86 pass ([report](phase-5/golden-report.md)) |
| Adversarial tests | `pnpm adversarial` | 92 of 92 pass ([report](phase-5/adversarial-report.md)) |
| Runner checks against real Chrome | `pnpm runner:check` | 60 of 60 pass ([report](phase-5/runner-report.md)) |
| Example projects under the sandboxed runner | `pnpm examples:test` | 4 projects: 4, 4, 4 and 6 tests and replays pass |
| Exit scenario (an agent through relay, host and MCP) | `pnpm exit-scenario` | 62 of 62 checks in 69.5 s |
| **The editor, driven by a scripted person** | `pnpm editor:check` | **361 rows pass, 0 fail, 5 recorded as not verified** ([report](phase-5/editor-report.md)): shell 10, storage 33, flow 14, edit 26, viewport 32, viewport3d 34, assets 44, zip 43, pwa 16, sweep 21, scenario 26, crash 6, phone 8, play 28, script 20 |
| Broken copies of the build | `pnpm editor:mutants` (not part of `verify`) | 11 copies, run in 369 s on the final code: the unchanged copy passes its 26 rows and each of the 10 broken ones fails on a row that says what was broken (rows that failed: autosave off 4, bad ZIP signature 2, no scripts in Play 1, frame gate by origin 1, frame gate by window 1, ZIP checksum 1, ZIP overlap 1, Play without the typed text 2, colour field 1, the bar's word for unsaved work 1). Three copies also stop their group on a timeout, and for "no scripts in Play" that stop is the only failing row (its message says the game never ran) ([output](phase-5/mutants-output.txt)) |

Where the time went in the run: 83 s up to and including the size report (Rust, lint, types, build, 685 tests, validation, replays), about 2 min 12 s
for the golden images and the adversarial suite, 45 s for the runner checks, about 80 s for the example tests and the exit scenario, and about
6 min 7 s for the editor check (taken from the times of the files the steps wrote).

**What failed before it passed.** The run is the third. The first two each ran everything and stopped on one row of the editor check:

| Run | Result | What it was | Fix |
|---|---|---|---|
| 1 (12:35 UTC, 714 s) | 360 rows passed, **1 failed**: a code-editor row that expects a marker in the gutter after a mistake is typed, read 0 markers while the status already said "1 problem" | a race in the check: the status line is the page's own and shows the new count a moment before CodeMirror draws its gutter marker in the view's next measure | `1967e3c`: the row polls for the marker for up to three seconds and reports the last count it saw; the group then passed 4 of 4 repeated runs |
| 2 (12:52 UTC, 725 s) | the `flow` group stopped at a click on "Delete Star Catcher" that opened no dialog | after the browser's Back button the library is on screen at once with its buttons greyed out until the project is saved and the list is read, **as designed**; a click on a greyed-out button does nothing; the check clicked in that moment | `8468860`: the check kit's `press` and a new `click` wait until a control is not greyed out, as a person does, and say so if it stays; the four clicks on library buttons right after a navigation use it; `flow` passed 4 of 4 repeated runs |
| 3 (13:06 UTC, 706 s) | **passed**: exit 0; 361 editor rows passed, 0 failed | | |

The logs of runs 1 and 2 are in the evidence folder (`verify-output-run1.txt`, `verify-output-run2.txt`) next to the one that passed. **A check that
fails once in about 360 rows and passes on the next run is a weak check**, as the review said about the `edit` group (finding M6); the two fixes
make these two rows wait for what they need, and the repeated runs below are the only evidence that they now do. Other rows of the same kind (read
the page straight after an action) may exist.

**Repeats, after the two fixes** (`--dist` copies of the same build, so that the report is not overwritten; each run is one group):

| Group | Runs | Result |
|---|---|---|
| `script` (the group of the first failure) | 4 | 4 of 4 pass, 20 rows each |
| `flow` (the group of the second) | 4 | 4 of 4 pass, 14 rows each |
| `edit` (finding M6: the review saw it fail in 4 of 10 runs before its fix) | 5 | 5 of 5 pass, 26 rows each; and once more in the final run |

Four or five clean runs of a group cannot show that a race that struck once in about 360 rows is gone; they show that nothing else broke. The
evidence is the change itself, which makes each row wait for what it reads. I claim no more than "no failure in the runs I made".

## 6. Measured sizes and performance

From `pnpm size` in the final fresh clone ([`phase-5/size-report.md`](phase-5/size-report.md)); Brotli at the highest setting, 1 KiB = 1,024 bytes.

| Budget (master prompt) | Measured | |
|---|---|---|
| Initial editor JavaScript at most 250 KB Brotli, without the lazy code editor | **111.3 KiB** (the entry `editor.js` 102.9 KiB and four small chunks it imports at once; 556.0 KiB raw, 139.7 KiB gzip) | within |
| Runtime and renderer JavaScript at most 180 KB Brotli | the games page's JavaScript: `run.js` 28.9 KiB + `worker.js` 15.6 KiB + `play.js` 4.3 KiB = 48.8 KiB (the whole games page, with the core and Coin Run, is 149.6 KiB) | within |
| Core WASM at most 500 KB Brotli | **96.6 KiB** (318,507 B raw) | within |

| What the editor loads | Raw | Brotli |
|---|---:|---:|
| First load: initial JavaScript, styles and page | 577.4 KiB | 115.9 KiB |
| With a 2D project open (first load, the 2D viewport, the core) | 969.6 KiB | 236.8 KiB |
| With a 3D project open (first load, the 3D viewport, the core) | 996.5 KiB | 245.5 KiB |
| Lazy, when the first script is opened: CodeMirror | 496.4 KiB | 141.0 KiB |
| Lazy, at the first Play or the first script check: the TypeScript compiler (`compile-worker.js`) | 3,968.0 KiB | 816.4 KiB |
| The editor's service worker | 1.7 KiB | 0.8 KiB |

Since Phase 4 the games page grew from 512.9 KiB raw (148.3 KiB Brotli) to 516.7 KiB (149.6 KiB): `run.js` by 2,770 bytes, `play.js` and
`worker.js` by 559 bytes each (from the Phase 5 changes in `demo/` and `scripting/`). The core's WASM did not change.

**Timings in the editor check** (one measurement each, headless Chrome with software rendering on this machine; a person's phone will differ, and
none of this was measured on one): Ctrl+S puts the change in storage in 81 ms; a scene that is one chain of 10,000 entities is imported and its
10,000 rows drawn in 976 ms (the validator takes 39 ms for it in Node; before the fix it took 3.9 s, and the page was left blank); each of the 20
hostile ZIP files is refused in 20 to 143 ms; from pressing Play on Coin Run to a running game 894 ms; the first compile in a fresh compile Worker
took 544 ms and the next check 83 ms (ADR 0014). The reviewer's slow case (a valid script with a mapped type of 5,000 keys, 183 KiB) took 12 s to
check; that is limit M5, left as it is.

The CPU time per frame of the engine (`pnpm bench`) was not run again: nothing under the renderer or the core changed.

## 7. Security implications

The editor holds what is worth protecting (the person's projects, in the shell origin's storage), so the design keeps three things away from it:
a game's scripts, a stranger's project file, and a stranger's ZIP file. The details are in
[`docs/security-model.md`](../security-model.md), "Phase 5: the editor, and the game it plays"; in short:

- **The game runs on the runtime origin**, another site, in a frame with `allow-scripts allow-same-origin` and nothing more; the editor takes a
  message from it only from the frame's own window **and** the runtime origin (one function with its own tests), checks it against the protocol, and
  removes the frame at more than 600 messages in a second or more than 20 refused ones. The Worker's policy, the allow-list and the lockdown did not
  change; the adversarial suite still passes (92 rows), with 11 new rows for the stored game and the service worker.
- **The ZIP reader treats every byte as hostile**: names, counts, sizes and growth, overlapping entries, a second archive hidden in the comment,
  checksums, links, encryption. What is inside is held to the engine's own limits before the first write, and a project that would open with
  problems is not imported and leaves nothing in storage. 20 hostile files are given to the real browser, each refused with its own sentence.
- **The independent review's boundary tests held**: eleven attacks from a hostile game page at a canary server produced no request at it; markup in
  project names, entity names, tags, logs and compile errors showed as text everywhere.
- **Left open on purpose** (security model, "not enforced"): two tabs on one project, a valid but slow TypeScript check, a tree that draws every row,
  a connection without a request that Chrome opened in 3 of the review's 11 attacks, and a same-site rule that compares host names only.

## 8. Known limitations and unverified items

**Not verified, and the first is the exit criterion's own words:**

1. **A human making, editing, playing and saving a game.** Everything above is a program's.
2. A real phone or touch screen, soft keyboards and input methods in the code editor, a ZIP file downloaded on a phone, whether a real phone's
   browser gives the game's frame the same touch screen as the page.
3. Any browser but Chrome 158: OPFS and `createWritable`, `CompressionStream('deflate-raw')`, and service workers with Cache storage in a frame of
   another site (what Play needs) are not shown to work elsewhere. Installing the editor as an app, its update flow and OPFS quotas on a real device.
4. Screen readers and keyboard-only use beyond what the checks press. Contrast is computed from the page's CSS on emulated phone screens only; text
   over pictures or gradients and the code editor's own text are not covered.
5. Large scenes and slow devices: the editor's drawing was measured to 83 entities by me and to 20,000 flat entities by the reviewer (before the
   editor refused more than the engine loads), with no virtualisation; the 4 MB compile worker, the 90 second compile limit and the slow TypeScript
   check were not measured on a phone; compile-worker timings are one measurement each.
6. What the picture shows: the 2D view is the engine's frame with animations and HUD behaviours left out; 2D picking uses the sprite's rectangle,
   not its pixels; the 3D view forces WebGL2 and uses raised packet limits; no hybrid (2D + 3D) game was made and played end to end; the inspector's
   hints for unset values are a copy of the engine's defaults.
7. Play on a deployed runtime origin (it needs HTTPS and another registrable domain), two tabs on one project in a browser but Chrome, any
   language-model agent against the editor (the editor has no relay connection), the Windows items of earlier phases.
8. The "Not checked" lists of ADRs 0015 to 0021.

**Not built** (STATUS, "Not implemented"): importing the person's own pictures and models (the asset pipeline), dragging an asset into the
viewport, a history-list panel, the story tools (storyboard, chapters, dialogue and cutscene views) that the roadmap planned for this phase,
tilemap tools, the AI connection panel, hot reload while a game runs, locking a project between tabs.

## 9. Risks

- **The editor has been used only by programs.** A person will find things nothing here finds. The review found six changes to the build that no
  check noticed; the checks were extended and the broken copies are 11 now, which is a reason to expect that others remain.
- **The checks race.** Two rows failed a final run and were fixed (§5). A full run is about 360 rows; I would not assume that it is green on a
  slower machine.
- **Slow valid scripts** hold up every command for the time the TypeScript check takes (12 s for the reviewer's 183 KiB script on this machine).
- **Two tabs on one project** can overwrite each other's work if "Save anyway" is answered.
- **Play depends on a service worker and Cache storage in a cross-site frame**, which other browsers treat differently.
- **A 4 MB compile worker** loads when a script is first edited or played.
- The two script bundlers (esbuild in Node, TypeScript in the page) can differ; the hash test covers four games.

## 10. Recommended next step

1. **Make a small game in the editor yourself** (the path under "How to try it") and tell me where it was hard, confusing or broken. It is the one
   thing the exit criterion needs that no program here can supply.
2. **Phase 6 (character and animation tools)** starts now, as you asked for each phase. It builds on the viewport and the asset browser; the
   tilemap and sprite tools need a renderer pass that does not exist yet (`TILEMAP_2D`).
3. If you can, try an AI client on `retro32 mcp <folder>` (the Phase 4 item that is still open).

---

## Exit criteria

### Phase 5: Visual editor

| Deliverable or criterion | Result | Evidence |
|---|---|---|
| Project management (library, new, open, delete, rename, import, export) | pass | groups `flow`, `storage`, `zip` |
| Hierarchy and inspector | pass | group `edit` (26 rows); 62 commands; the inspector is generated from `project.schema` |
| 2D viewport and tools | pass | group `viewport` (desktop, keyboard, emulated touch) |
| 3D viewport and gizmos | pass | group `viewport3d` (34 rows) |
| Asset browser | pass for the engine's 13 built-in sources; importing the person's files is the later asset pipeline | group `assets` (44 rows) |
| Script editor (CodeMirror loaded lazily, TypeScript colouring, diagnostics, API types) | pass | group `script` (20 rows); initial JavaScript does not contain it (§6) |
| Console and play controls | pass | group `play` (28 rows) |
| OPFS with IndexedDB fallback; autosave | pass | group `storage` (33 rows) |
| Undo and redo through the same command log | pass | group `edit`; `host.test.ts` |
| ZIP import and export; path and size validation | pass | group `zip` (43 rows, 20 hostile files); `zip.test.ts` |
| Editor and runtime on separate origins, validated messages; the editor never evaluates scripts | pass | group `play`; the adversarial suite; security model |
| Mobile-first layout; targets at least 44 CSS pixels; essential workflows without a mouse | pass for emulated phone sizes | groups `sweep` (21 rows), `phone`, `scenario` (phone path); **no real phone** |
| Installable PWA | pass for what a browser reports (manifest, service worker, offer event) | groups `shell`, `pwa`; **not installed on a device** |
| Initial editor JavaScript at most 250 KB Brotli (without the lazy code editor) | pass | §6 |
| Sprite and animation tools, tilemap tools, basic 3D character tools, AI connection panel (listed in master prompt 24 under "main editor areas") | **not built**: Phase 6 and later, or optional | plan, "Not in Phase 5" |
| **Exit: a human can create, edit, play and save a simple 2D and 3D game in the browser** | **not verified with a human; shown for a scripted person in headless Chrome 158** | group `scenario` (26 rows); §Outcome |
| Plan: `pnpm verify` green in a fresh clone | pass on the third run | §5 |
| Plan: independent review | done; 24 findings answered | `phase-5/review.md` |
| Real device, other browser, human use, screen reader, Windows | not verified | §8 |

### Deviations from the plan

The plan is left as it was approved, with each slice marked; these are the differences.

- **No `coalesce` parameter on commands.** A drag shows a preview on the editor's copy and sends one `component.set` on release, so a drag is one undo
  step without a change to the command layer.
- **No editor camera entity in the viewport's copy.** The core takes the camera with the lowest entity id, so the editor rewrites the packet's header
  instead (plan, decision 4; `editor/src/packet-view.ts`).
- **No history-list panel.** Undo and Redo are buttons whose labels name the change; the command log is in the host and its unit tests.
- **No hot reload while a game runs.** Restart replaces the game.
- **The story tools were not built**, although the roadmap said "planned for 5": storyboard, chapters, dialogue and cutscenes remain on the roadmap.
- **Importing the person's own pictures and models is not in this phase**; the asset browser offers the engine's 13 built-in sources.
- **`editor:check` is part of `pnpm verify`** (it adds about six minutes); **`editor:mutants` is not** (about six minutes).
- **The automatic copy to your PC was not made**: the tools for it were no longer available this time, so the tarball is attached to the thread.

---

## Review findings

The independent review (a separate Claude agent on a snapshot of the repository at the end of E9; **not a human audit**) found **0 high, 7 medium,
8 low and 9 informational** problems. Every one is answered in [`phase-5/review.md`](phase-5/review.md) with the commit and the test, and the
reviewer's complete report is [`phase-5/review-original.md`](phase-5/review-original.md). The five that matter most:

| # | Finding | Fix | Evidence |
|---|---|---|---|
| M1, M2, M3 | A ZIP under 100 KiB made a project whose tree could not be drawn (a blank page, again after every reload), the validator took 3.9 s for a chain of 10,000 entities, and the editor saved a project the engine would not load | No recursion in the tree, a one-pass cycle check, the engine's limits in the schema and the command layer, an error screen with a way back | `project-view.test.ts`, `project-limits.test.ts`; groups `zip` and `crash` |
| M4 | A project deleted in one tab was silently recreated by another tab's autosave, which kept saying "Saved" | Reading no longer creates the folder; `project.save` asks before it puts a removed project back | `host.test.ts`; group `storage`, 5 two-tab rows |
| M6, M7 | A racy row, and a gate for the game's messages that nothing tested | The row waits; the gate is one function with unit tests and a browser row; 7 broken copies join the tool | `play-session.test.ts`; `mutants-output.txt` |
| L7, L8 | The New project dialog did not keep Tab inside; control edges were at 1.3 to 1.6:1 | One hook for all dialogs; edges at 3:1; the sweep measures contrast | groups `flow`, `sweep` |
| M5, L4 | A valid but slow TypeScript check holds up every command; two tabs on one project can overwrite each other | Left as written-down limits | security model, STATUS Risks |

### Found while testing, and fixed

These came from my own runs, not from the review.

| Finding | Fix | Evidence |
|---|---|---|
| Keys typed in the moment a dialog opened went to the page behind it (`walker` became `lker`) | Dialogs take the focus in a layout effect, before the first paint | scenario group |
| A save was "finished" before the library knew the new name, so a download right after a rename had the old name | The save waits for the library | `app-state.test.ts` |
| The row for a script that throws read the previous run's console line | Play clears the console the moment it is pressed | `play-session.test.ts`; row "typed and played at once" |
| Two rows of the final run raced with the page (§5) | Both wait for what they need | repeated runs |

## Specialist review

One QA and architecture review ran at the end of the phase, as in Phases 3 and 4. It covered the editor, the boundary around the game, the ZIP
reader, the documents' claims and the checks themselves, and it is the main reason the numbers above are what they are. It was not a human review.

## Decisions needed from you

1. **Try the editor** (§10, item 1) and tell me what a person finds. Phase 6 is already starting, so nothing waits for this.
2. Whether **two tabs on one project** must be safe before Phase 7 (a lock between tabs is a piece of work of its own), and whether the editor
   should get a **panel that connects an AI client** to the project that is open in it (today the relay and MCP work on projects on a machine, not on
   the editor's browser storage).
3. Four stale files from earlier phases are still in `Documents\retro32` on your PC: `.github/workflows/ci.yml`, `demo/src/assets.ts` and the two
   files in `demo/dist/games/`. Nothing uses them. I cannot delete files there; you can.
4. This time the copy to your PC could not be made automatically; the tarball `retro32-phase5.tar.gz` is attached to the thread. Unpack it over a
   fresh folder rather than over `Documents\retro32`, so that nothing of yours is replaced.
