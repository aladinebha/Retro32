# ADR 0020: A scripted person makes, plays, saves and exports a 2D and a 3D game through the editor's screens, and copies of the build that are broken on purpose show that the checks can fail

- **Status:** accepted (Phase 5, slice E9)
- **Date:** 2026-12-21
- **Deciders:** implementing agent, within the approved plan

## Context

The exit criterion of Phase 5 is "a human can create, edit, play and save a simple 2D and 3D game in the browser". No human is available to this
work, so what can be shown is a program that plays the part of a person, in a real browser, and the report has to say that it is a program.

The check groups of E1 to E8 each looked at one part (the library, the tree and inspector, the viewports, play, the script editor, assets, ZIP,
updates, the phone sweep), most of them starting from a sample project and with their own selectors. Two things were missing:

1. **One continuous path.** Nothing went from an empty project to a game that has a picture and a script, is played, is closed, is opened again
   and is taken out of the browser as a file and brought back in. A bug that appears only between two parts (a dialog that takes the first
   letters of a name, a script that is stored but not attached, a project that plays before reload and not after) would pass every group.
2. **No sign that the checks can fail.** A check that has only ever passed proves little. The sweep had a test of its own (planted defects); the
   other groups did not.

## Decision

- **A group `scenario` plays the person, through the screens only.** It finds every control by its name or its place on the screen as a screen
  reader or an eye would (a button called "New script", the field called "Name"), clicks and taps, types into fields after putting the
  cursor in them (a triple click selects what is there), holds a key down, and puts a finger on the game's stick (touch events sent to the
  browser). It calls nothing of the editor's code and writes nothing to the project by any other way. What it knows, it reads from four places:
  the screen (what is drawn, in pixels), the game's own status line (its tick, its scene and the values the script keeps), the browser's own
  storage (the project's files, read back from OPFS), and a file that was downloaded and is read by another program (`unzip`).
- **Three paths.** *A 2D game at desktop size:* a new project from the empty 2D template with a name that is typed; the hero sprite sheet added
  from the asset list and put in the scene; a script made with New script and its text replaced, with the compiler's verdict read from the
  screen and the stored file compared with the text; the script put on the sprite with Add component; Play; the sprite starts in the middle,
  walks while the arrow key is held and stops when it is let go, and the picture agrees; the console holds the start line and no error;
  the tab is sent to a blank page and back to the editor's address, and everything is there and plays the same; Download gives a ZIP that `unzip` accepts, with the script as
  written; Import ZIP through the file chooser makes a second project that plays the same. *A 3D game:* the empty 3D template, the gem mesh, a
  script that turns it; the game's own value for the angle grows at the speed the script says, the frame is shaded and changes between two
  moments, and after a reload it plays again. *A 2D game on a phone* (390 by 844, touch): the same by taps in the sheets, a finger dragged on the
  stick walks the sprite, reload, and Download ZIP in the Inspector sheet is read by `unzip`.
  Every path ends by asking whether the whole run was clean: no console error or warning, no failed request, no policy violation.
- **What a row measures is a change, not a constant.** "The sprite walks" is x before and after (160 to 207 in 785 ms in one run on 2026-12-21 and 160 to 205 in 768 ms in the final one) and
  again after the key is let go; "the picture agrees" is the leftmost drawn column of the frame in screen pixels (323 to 414, then 323 to 412); "the mesh
  turns" is the angle of the game's own value (0.47 to 1.65, then 0.52 to 1.67, in about 700 ms) and the number of shades and of differing samples in the frame.
- **The script text is pasted in one piece**, by one text input event after Select All, not typed key by key: a script of a few hundred
  characters typed through the code editor takes minutes, and typing is what the `script` group checks. The names of projects and of scripts are
  typed.
- **A finding, fixed:** keys typed in the moment a dialog opened went to the page behind it, because the dialog took the focus in an effect that runs after the
  first paint. The first letters of a name were lost (`walker` became `lker`). The dialogs (New project, Rename and the other text questions, the
  yes-or-no questions, the Add asset sheet) now take the focus in a layout effect, before the browser paints; a person who types at once
  keeps all their letters. The scenario still clicks into a field before typing, as a person does.
- **The editor check is now part of `pnpm verify`** (after `exit-scenario`). It needs Chrome, as `golden`, `runner:check` and `exit-scenario` do,
  and adds about six minutes (6 min 7 s in the final fresh-clone run; about ten on a busier machine earlier).
- **Copies of the build that are broken on purpose** (`pnpm editor:mutants`, not part of `verify` because it adds about six minutes (369 s in the final run) and
  checks the check, not the product). Each copy of `demo/dist` has one place in the built `editor.js` changed, found by something that survives
  minifying and required to occur exactly once, so that a later build that moves it stops the tool with a message instead of "breaking"
  nothing. The scenario is run against each copy with the new `--dist <dir>` option of `editor:check` (which also keeps the real report
  file from being overwritten). The tool runs the group the copy is meant to be seen by,
  expects a failing row whose name matches a pattern written for that copy, and expects a copy changed in no way to pass. A copy is
  removed again after it behaved as expected and kept, with its path printed, when it did not.

  The first four copies were chosen in slice E9. The independent review of Phase 5 broke the build in 19 places of its own; the check meant for
  the break **did not notice seven of them** (six changes: the message gate counts twice, once for the window and once for the origin).
  Each got a row, and its copy was added here (the last seven rows of the table).

  | Copy | Group | What is broken | What the check said (run of 2026-12-21) |
  |---|---|---|---|
  | `unchanged` | scenario | nothing | 26 rows pass |
  | `no-autosave` | scenario | the project is never saved | 4 failures: the sheet is not in the stored project, the stored script is not the text, the script is not attached, and the run stops at "timed out waiting for the project to be saved" |
  | `bad-zip` | scenario | the ZIP writer writes a wrong signature for the central directory | 2 failures, exactly the rows where `unzip` reads the downloaded file (the desktop card and the phone sheet); 24 rows pass, among them the import of the same file, because the editor's own reader trusts what its own writer wrote |
  | `no-scripts-in-play` | scenario | Play hands the game no compiled scripts | the run stops at "timed out waiting for the game to run" with the game's phase `error` (a game that names a script it was not given does not start) |
  | `frame-origin-unchecked` | play | the editor takes messages from the game frame's window whatever origin they come from | 1 failure: the row for the message gate (27 rows pass) |
  | `frame-source-unchecked` | play | the editor takes messages from any window of the runtime's origin, not only from the game frame | 1 failure: the same row (27 rows pass); the two copies fail it for different messages |
  | `zip-crc-unchecked` | zip | the ZIP reader does not compare a file with its checksum | 1 failure: the row for a wrong checksum (42 rows pass); the file was then refused for another reason, which the row's pattern does not accept |
  | `zip-overlap-unchecked` | zip | the ZIP reader accepts entries whose data share bytes | 1 failure: the row for two entries that share bytes (42 rows pass); the file was then refused as invalid text instead |
  | `play-no-flush` | script | Play does not first send what is being typed in the code editor to the project | 2 failures: the row where a script that throws is typed and played at once, and the end of the group (11 rows pass) |
  | `colour-any` | edit | the colour field's own pattern is "anything" | 1 failure: the colour row (25 rows pass); the command layer still refused "zzz", with its own, less helpful, sentence, and the row asks for the field's sentence |
  | `never-unsaved` | edit | the top bar never says "Unsaved changes" | 1 failure: the row for the bar's word right after a change (25 rows pass); the bar said "Saved" while the change was waiting |

## Alternatives considered

1. **Leave it to the group checks.** Cheaper, and blind to what happens between the parts (see Context).
2. **Type the script key by key.** Closer to a person and slow; the `script` group already types into the editor, so the same key presses
   would be checked twice and the scenario would take minutes longer.
3. **A language model driving Chrome through a tool server.** The nearest thing to an unscripted person, and not repeatable: its path and its
   verdict change from run to run, so it cannot be part of `verify`. Not done; recorded as a way to learn more once it is available.
4. **Mutation testing of the source** (a tool that changes operators in the TypeScript files and runs the unit tests). Many hundreds of runs and
   mostly noise for a user interface; the copies here break one thing a person would notice, in the built file, and name it.
5. **Put `editor:mutants` into `verify`.** About six more minutes on every run for something that changes only when a check or the build's shape
   changes. It is run at the end of each phase, and its output goes into the phase report.

## Consequences

- A bug in the part of the editor a first-time person touches (a name, a sprite, a script, Play, a reload, a file out and in) now fails the
  check at the step where it shows, with the screen's text and a screenshot of the page, not three groups away.
- `pnpm verify` takes about six minutes longer (11 min 46 s in all in the final run).
- The scenario is the author's own idea of what a person does. A person who clicks the wrong thing, changes their mind, undoes, drags a
  thing off the screen or reads a message and does something else is covered only by the earlier groups, each on its part (refusals, undo,
  the question before a lossy save, hostile files).
- The ZIP rows show why an outside reader matters: with a wrong signature the editor still imported its own file.
- `typeInto` (click, wait for focus, type) stays in the scenario although the dialogs now take the focus before painting, because a person
  clicks a field before typing and the scenario should not rely on the focus alone.

## As built (slice E9)

- New: `tools/src/editor-check-scenario.ts` (group `scenario`, 26 rows and one not-verified row), `tools/src/editor-mutants.ts` (`pnpm editor:mutants`).
  Changed: `tools/src/editor-check.ts` (the group, `--dist`), `tools/src/editor-kit.ts` (`shellDir`, `distArg`), `tools/src/editor-check-pwa.ts`
  (copies the served build, not a fixed folder), `tools/src/editor-check-zip.ts` (exports the download and file chooser helpers), `package.json`
  (`verify` runs `editor:check`; `editor:mutants`), `editor/src/dialogs.tsx`, `library-screen.tsx` and `assets.tsx` (focus before paint).
- The screenshots of the scenario (`scenario-2d-before.png`, `-after`, `-imported`, `scenario-3d-play.png`, `scenario-phone-play.png`) are written
  to `/tmp/retro32-editor-check/` and are not part of the repository.
- **Not checked**: a human doing this (reading the screens, choosing what to make, typing the script key by key, wrong clicks, changing their
  mind); real keys and a real touch screen (the keys are sent by the browser's debugging protocol, the fingers are emulated touch events), a real phone,
  browsers other than Chrome 158, a script of any size beyond a few lines, games other than a walking sprite and a turning mesh (no collisions,
  sound, animations, 3D movement by keys, a 2D + 3D game), the editor's other tools in the same run (moving things in the viewport, the
  undo history, the asset browser's own preview and rename), a ZIP made by another program (the exported ZIP is read by `unzip`; the hostile
  archives are in the `zip` group), a project larger than the samples, and the time a person would take (the scenario is faster than any person, and its
  waits are those of a program: a poll every 80 to 200 milliseconds). The broken copies are eleven things of many (the review found
  six changes that no check noticed, which is the reason to expect more); a break of another kind may go unseen.
