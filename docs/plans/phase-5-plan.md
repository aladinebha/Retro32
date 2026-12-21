# Phase 5 plan: visual editor

**Status: implemented (started 2026-12-20, E1 to E10 done 2026-12-21); awaiting review.** The result
is in [`../reports/phase-5-report.md`](../reports/phase-5-report.md). The text below is the plan as it
was written, with each slice marked and the changes noted in its row; the report lists what differs.

Started because you asked me to start the next phase straight after finishing Phase 4
(2026-12-20). Scope and exit criterion come from `docs/MASTER_PROMPT.md` sections 7.4,
24 and 29.

**Exit:** a human can create, edit, play and save a simple 2D and 3D game in the browser.

I cannot be that human. What I can show is a **scripted person**: a program that uses
the editor in real Chrome with mouse and touch events, at a desktop size and at a phone
size, creates a 2D and a 3D game, edits them, plays them, saves, reloads the page and finds
the games again. That is evidence about the editor's behaviour, not about whether a person
finds it usable; the report keeps the two apart and says what a real person has to try.

## Objective

An installable, mobile-first editor (a PWA) that edits a project **only through the Phase 4
command layer**, in the page, with the project stored in the browser (OPFS, IndexedDB as the
fallback). Hierarchy and inspector, a 2D and a 3D viewport with tools and gizmos, an asset
browser, a script editor, a console with play controls, undo and redo, and ZIP import and
export.

## What the code already gives me (found by reading it, not assumed)

- `commands/` has no Node imports: a `Dispatcher` over a `Document`, with `Services`
  (`store`, `builtins`, `scripts`, `runtime`, `projectSchema`, `scriptApi`) that the host
  provides. The editor is a second host next to the command line.
- `project.schema` lists every component field with its type and limits, so the inspector can
  be generated from it instead of hand-written per component.
- `GameCore.load(projectJson)` followed by `packet(1)` gives the frame of a project at tick 0 with
  no stepping; the shell origin's CSP already allows WebAssembly. The renderer draws that packet.
- The runtime page loads a game from `/game/<id>/…` on the runtime origin and its Worker imports
  scripts from there only (CSP `script-src <runtime>/game/`). A project being edited is in the
  editor's storage, not on that server. This is the one hard problem of the phase (ADR 0013).
- Scripts are compiled by `tools/src/script-compiler.ts` with the TypeScript checker, an AST pass
  that bans things, and esbuild. esbuild and Node's `typescript` loading from disk do not run in
  a page (ADR 0014).
- The core picks the camera that is the live entity with the lowest ID that has a camera
  component, so an editor camera cannot be added to a copy of the project by giving it an ID.
- `history.undo` takes a number of steps, but every command is its own history entry, so a drag
  that sends thirty `component.set` calls would need thirty undos.

## Decisions that shape the plan

1. **Preact, no other UI library** (ADR 0012). 4 KB, JSX through esbuild which the repository
   already uses, no compiler plugin. State is one small external store with a `useStore` hook;
   no router, no state library. Svelte and Solid need a compiler in the build; neither is
   needed here.
2. **The editor calls commands, and only commands, to change anything.** It runs a
   `Dispatcher` in the page with a browser store. It reads the committed project straight from
   the `Document` for display (the viewport needs the whole scene on every change, and
   paging `entity.list` for that would be slow and pointless), and it writes with commands.
   The editor is one session, label `editor`, with the scopes `read`, `edit` and `run`.
   Approvals the command layer asks for (deleting a scene, opening a project over unsaved
   changes, a save that loses content) become a card that shows the command's own summary
   text and has **Approve** and **Cancel**; the person's click is the approval. Autosave
   never approves anything: when a save needs approval, the card stays until the person
   answers. This is the Phase 4 rule kept, at the price of one extra click after deleting
   something; if it turns out to be annoying that is a decision for you, not for me.
3. **One small addition to the command layer**, useful to an agent too: `entity.duplicate` (the
   backlog item; the editor needs it; done, 62 commands). The plan also had a `coalesce`
   parameter ("merge this change into the previous history entry if that entry has the same
   key"); **it was dropped while building E3**: a drag shows a preview on the editor's copy of
   the project and sends one `component.set` with the final values when the pointer is lifted,
   so a drag is one undo step without any change to the command layer (a held arrow key is
   handled the same way). The command log and the revisions stay as they are.
4. **Viewports draw with the real renderer from a copy of the project** that the editor loads
   into its own core instance (no scripts, no stepping): what you see is what the game draws at
   tick 0, with the game's pixel style. **Changed in E3:** the plan was to put an editor camera
   entity into the copy, but the core takes the camera with the lowest entity ID, so that could
   not work. Instead the editor takes the engine's own packet and rewrites the world pass's
   header (size, centre, zoom) and the HUD pass's, in `editor/src/packet-view.ts`; the renderer
   draws that packet unchanged. The copy has the animations left out (the engine would move an
   animated entity at the first tick, away from where it is authored). Grid, selection,
   colliders, the game camera's frame and the handles are drawn on a 2D canvas above the
   picture. Picking is done in TypeScript from component data (sprite frame size, collider
   shapes, mesh bounds), not by reading pixels; the unit tests compare that arithmetic with the
   engine's own numbers (world transforms, the camera's frame, the corners of every sprite).
5. **Play runs the game in the Phase 3 isolated runtime page, unchanged in what it may do.** The
   editor sends the project and the compiled scripts to the runtime page with a new, validated
   message; the page stores them in the Cache of the runtime origin, and a small service worker
   of that origin answers `/game/edit-…` from that cache (ADR 0013). The Worker's CSP does not
   change, and a script still cannot reach the cache or the worker.
6. **Scripts compile in a lazily loaded module Worker** that has the TypeScript compiler, the
   same checks and bans as `tools/src/script-compiler.ts` (one shared module, the compiler passed in),
   and a TypeScript-based replacement for the esbuild bundling step (ADR 0014). A test compiles
   the four example projects both ways and plays their replays with both: the hashes must match.
7. **Storage is OPFS first and IndexedDB second**, both behind the command layer's
   `ProjectStore`, plus a project library (list, create, rename, delete, import, export). ZIP is
   written and read by us (store and deflate through `CompressionStream`), with path, count,
   size and ratio limits, tested with hostile archives.
8. **CodeMirror 6 is loaded when the first script opens**, as its own file. Everything else is in
   the first bundle, whose size is measured and reported.
9. **Layout:** the viewport gets the screen; the hierarchy, inspector, assets, scripts and
   console are bottom sheets on a narrow screen and side panels on a wide one; every control a
   person touches is at least 44 CSS pixels tall on a narrow screen.

## Slices

Each slice is a commit (or a few), with its own checks in real Chrome where it has a screen,
and `STATUS.md` kept true after each. The order puts a working editor first and widens it.

| # | Slice | Done when (checked by) |
|---|---|---|
| E1 | `editor/` package, build into `demo/dist/editor/`, served at `/editor/`; PWA manifest, icons and service worker; app shell with the responsive layout; the editor's command host in the page; browser store (OPFS, IndexedDB fallback) and project library; New, Open, Save | unit tests of both stores; Chrome: the page loads with a clean console, the manifest is valid and the service worker takes control, a project is created, saved, and found again after a reload. **Done**; as built in [ADR 0012](../adr/0012-editor-ui-preact.md) and the check groups `shell`, `storage` and `flow` |
| E2 | Hierarchy, inspector (generated from `project.schema`), scene list, create, delete, duplicate, rename, reparent, undo and redo, history list, autosave with the approval card | Chrome: after each action the stored project is what the commands would have made, undo and redo restore the project byte for byte, and a lossy save shows its card; the unit tests of the editor's host compare the command log with what was done (no Chrome row reads the log). **Done**, with one change: there is **no history-list panel**; Undo and Redo are buttons whose labels name the change they would undo or redo, and the command layer's own log is kept in the host. Check group `edit` |
| E3 | 2D viewport: pan, zoom, select, move, rotate, scale, snap, grid, collider and camera overlays, touch gestures | geometry unit tests (picking, snapping, handles); Chrome: select by click and tap, drag one entity, one undo step undoes the drag |
| E4 | Play: runtime message and service worker, script compile in the Worker, Play, Pause, Step, Restart, speed, console with logs and errors | Chrome: Coin Run edited in the editor plays and is won with the keyboard; a script error shows file, line and column; the hostile-script suite still passes unchanged; a test that a script cannot read the cache |
| E5 | Script editor: CodeMirror, TypeScript highlighting, diagnostics, new script, attach to an entity, API completions | Chrome: type a script, see the diagnostic, fix it, play it; initial bundle does not contain CodeMirror (measured). **Done**; as built in [ADR 0015](../adr/0015-editor-code-editor-codemirror.md). Hot reload while the game runs was dropped from this slice: the game takes the place of the code, and the runtime's `hotReload` message is not used by the editor yet |
| E6 | 3D viewport: orbit, pan, zoom, picking, translate, rotate and scale gizmos, light and camera helpers | math unit tests; Chrome: select and move a crate in Gem Garden; one undo step. **Done**; as built in [ADR 0016](../adr/0016-editor-3d-viewport.md): the picture is the engine's own 3D pass drawn from an orbit camera, the helpers and handles are on a second canvas, picking uses the real mesh triangles, and a drag is one command. The check group `viewport3d` has 34 rows (desktop and phone size, the crate move among them) |
| E7 | Asset browser: built-in sources with previews, add, rename, remove (with the use count), use an asset on an entity | Chrome: add a sprite sheet and a mesh and put them in the scene. **Done**; as built in [ADR 0017](../adr/0017-editor-asset-browser.md): only the engine's 13 built-in sources (importing the person's own files is the later asset pipeline), previews drawn in the page, every change a command and one undo step, rename as one batch, and the command layer now refuses a grid that does not fit its picture and a source of the wrong type. The check group `assets` has 44 rows (a 2D game, a 3D game and phone size) |
| E8 | ZIP import and export, share nothing: the file goes to a download; hostile archives; installability checks; mobile layout polish | hostile-archive tests; Chrome at 390 by 844: every control reachable, targets at least 44 px, no horizontal scroll. **Done**: ZIP in [ADR 0018](../adr/0018-editor-zip-import-export.md) (own ZIP code, Download and Import buttons, imported projects held to a valid project; check group `zip`, 35 rows, 43 after the review); the rest in [ADR 0019](../adr/0019-editor-updates-install-and-phone-sweep.md) (an update bar that saves before reloading, an Install app button from the browser's offer, the game's touch controls on a phone, a sweep of 23 screens at two phone sizes; check groups `pwa` 16 rows and `sweep` 17 rows, 21 after the review, which also measures contrast). The installability rows were already in group `shell` (E1) |
| E9 | The scripted-person scenario: build a 2D and a 3D game from the templates, edit, play, save, reload, export and import, at both sizes; screenshots | `pnpm editor:check`, part of `pnpm verify`. **Done**; as built in [ADR 0020](../adr/0020-editor-scripted-person-scenario.md): the check group `scenario` (26 rows: a 2D game and a 3D game at desktop size and a 2D game on a phone, each made from an empty template, played, saved, reopened and, for 2D, exported and imported, through the screens only), `editor:check` is part of `pnpm verify`, and `pnpm editor:mutants` runs it against copies of the build broken on purpose (4 copies, 11 after the review). The screenshots are kept in `/tmp/retro32-editor-check/` while the machine lives, and a contact sheet goes into the report in E10 |
| E10 | Independent review, report, STATUS, README, copy to your PC | as in Phases 3 and 4. **Done**: an independent reviewer (a separate agent with no part in the build) tried to break the editor and the boundary around the game (0 high, 7 medium, 8 low, 9 informational findings; the boundary held); every finding is answered in [`../reports/phase-5/review.md`](../reports/phase-5/review.md) and the fixes are in [ADR 0021](../adr/0021-editor-review-fixes.md). The final run of `pnpm verify` was in a fresh clone. The tarball is attached to the thread: the automatic copy to your PC could not be made this time (the device tools were no longer available) |

## Verification

`pnpm editor:check` starts the two origins, launches Chrome and drives the editor, as
`pnpm golden` and `pnpm runner:check` do for the other parts. It reports automated results only. Unit
tests (`node --test`) cover the pure parts: stores, ZIP, geometry, inspector field mapping,
selection and snapping, the layout rules that do not need a browser. `pnpm verify` gets the
new steps, and the final run is again in a fresh clone.

**Not verifiable here, and listed as not verified at the end:** a real touch screen, any
browser but Chrome 158, OPFS and the PWA install flow on real devices, screen readers and
keyboard-only use beyond what the tests press, offline use of the play mode (the runtime origin
is a second origin), a real person's use of the editor.

## Not in Phase 5

Sprite and animation tools, tilemap tools and the character tools (Phase 6; the renderer has
no tilemap pass yet), asset import from files (PNG, glTF; the asset pipeline), audio, the AI
connection panel (the editor has no relay connection yet; it is listed in the backlog), export of
a game as a static site (Phase 7), live inspection of a running game, a storyboard or
dialogue view (story authoring tools, planned later).

## Risks

- **Play from the editor is the part most likely to go wrong.** It adds a service worker and a
  message to the isolation boundary. Mitigation: the plan keeps the Worker's CSP as it is, the
  adversarial suite runs unchanged, and new adversarial rows cover the cache and the worker.
- **The TypeScript compiler is large** (several MB). It loads only when a script is edited or
  a game with scripts is played. The size is reported, not hidden.
- **Two script bundlers** (esbuild in Node, TypeScript in the page) can differ. The hash test
  on four games is evidence for those games, not a proof for every script.
- **Editor scope is large for one phase.** If a slice does not reach its check, it is cut from the
  report's claims and listed, not described as done.
