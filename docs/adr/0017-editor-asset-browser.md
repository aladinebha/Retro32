# ADR 0017: The asset browser works on the engine's built-in pictures and meshes, draws its previews in the page, and makes every change a command

- **Status:** accepted (Phase 5, slice E7)
- **Date:** 2026-12-21
- **Deciders:** implementing agent, within the approved plan

## Context

A game is made of what it draws and what it runs: pictures (sprite sheets and textures), 3D shapes (meshes) and scripts. Until this
slice the only way to get an asset into a project in the editor was to pick a template. The exit criterion of Phase 5 is that a person
can create, edit, play and save a simple 2D **and** 3D game, and that needs the person to add a sprite sheet, put it in the scene,
change how it is cut into frames, point a sprite at another sheet, remove what is not used, and do the same with a mesh and a texture.

Two facts shape the slice.

- **The engine can load only its built-in sources today.** The project format names an asset's source as `builtin:<name>` (nine
  pictures and four meshes) or, for a script, a file path. Bringing in the person's own PNG or model files is the asset pipeline of a
  later phase (it needs decoding, packing, size limits and licence notes that belong in the engine and the command layer, not in a
  page). The browser therefore has nothing else to offer yet, and says so.
- **The command layer already has the verbs** (`asset.add`, `asset.update`, `asset.remove`, `asset.list`, `asset.builtins`), and the
  project names assets from four component fields: `SpriteRenderer.atlas`, `MeshRenderer.mesh`, `MeshRenderer.texture` and
  `Script.script`. The editor must call those, as every other part of it does (master prompt, section 24).

## Decision

- **A third tab in the left panel.** The Scene | Assets | Scripts switch sits above the panel, on a phone in the same bottom sheet.
  The Assets tab lists the project's assets in groups (sprite sheets, textures, meshes, scripts), each with a small picture, what it is
  made of and whether anything uses it ("4 frames of 32 × 32 · used by Hero"). Opening one shows its large picture and everything the
  person can do with it.
- **Add asset lists the engine's 13 sources.** One call to `asset.builtins` per editor session gives each source's name, kind of
  data, size or triangle count, a suggested frame grid and a description. Each row shows a picture or mesh and buttons that say what
  the press makes: "Add hero as a sprite sheet" (only for a picture with a suggested grid), "as a texture" (any picture), "as a mesh".
  A press adds one asset and the sheet stays open, so several can be added in turn. The new id is the source's name, then
  `<name>-sheet`, `-texture`, `-mesh` or `-script`, then numbered, so adding the same picture twice never collides.
- **Previews are drawn in the page, not by the renderer.** A picture is copied from the same generator the engine uses
  (`BUILTIN_SOURCES`) onto a 2D canvas at a whole-number scale with nearest-neighbour sampling (a fraction only when it has to
  shrink). A sprite sheet shows the grid on top: every frame outlined and, when a cell is big enough, numbered. A mesh is projected
  by a small painter's algorithm (back faces dropped by their stored normals, flat Lambert shading, sorted far to near). The
  previews exist to recognise an asset; how it renders is what the viewports show. The pure parts (`thumbCrop`, `fitScale`,
  `projectMesh`) have unit tests in Node; the drawing is checked in Chrome by reading the pixels back.
- **Every change is a command, and one change is one undo step.** `Edits` (the editor's only writer) gained `addAsset`,
  `addScriptAsset`, `updateAsset`, `removeAsset`, `renameAsset` and `useAsset`. Frame fields, the source choice and the Repeat switch
  go through `asset.update`. A frame width that cannot fit is refused with the command layer's own message, the field goes back, and
  the project is unchanged.
- **Rename is one batch** (until Phase 6: since then the command `asset.rename` does it, see [ADR 0022](0022-sprite-sheets-frames-and-clips.md)).
  There is no rename command. The editor sends `commands.batch`: `asset.add` under the new id with the same
  source, grid and repeat, one `component.set` for every use in a scene, one `prefab.set` for every patched prefab, and
  `asset.remove` for the old id. The batch is atomic and one Undo undoes all of it. The new id is made from the text the person
  typed (lower-case letters, digits, dashes and underscores, at most 64 characters). The cost is that the asset moves to the end of the list, and the engine's numeric handles of the
  assets after it change (see the consequences).
- **Remove refuses while something uses the asset.** The command layer already refuses (validation of references); the editor asks
  first and says who: "Hero and Crate use hero. Point them at another asset, or remove them, first." Removing an unused asset
  shows a message with an Undo button. Removing a script asset keeps its file; the Scripts tab then offers "Make asset" for a file
  that has none, which registers it again under the same name.
- **Putting an asset to use has two forms.** *Add to scene* makes an entity: a sprite sheet gets a sprite at the middle of the game
  screen (in a 3D or hybrid game it is a screen-space sprite, because that is what a 2D picture is in 3D), a mesh gets a mesh at the
  origin, a texture gets a cube painted with it (or the first mesh the project has), a script gets an entity that runs it. *Use on
  <the selected entity>* patches the field that fits the asset's kind (`SpriteRenderer.atlas`, `MeshRenderer.mesh` or `.texture`,
  `Script.script`), adds the transform when the entity lacks it, keeps the sprite's frame unless it is out of range for the new sheet
  (then 0), and says why when it does not fit ("Font is placed in 2D, and a mesh needs a 3D position. Pick another entity, or use Add
  to scene."). Both are one batch.
- **The command layer was tightened where the check found a hole.** While testing the browser, `asset.update` accepted a grid
  larger than its picture and a source of the wrong type (a mesh named as a picture); the project was valid, and the game then
  failed to load it. `asset.add` and `asset.update` now refuse both when the host can measure the built-in sources
  (`services.builtins`): the grid must fit (the same arithmetic as the renderer's `validateGrid`) and the source must be a known
  built-in of the right type. And the save-loss rule no longer counts a renamed asset as lost: a removed asset that has an added one
  with identical kind, source, grid and repeat is a rename, so saving it asks nothing, and a real removal still asks.
- **No drag and drop yet.** *Add to scene* and *Use on* give the same results with a tap, which also works on a phone; a drop needs
  a world position from the viewport (2D and 3D) and a touch gesture that does not fight panning and orbiting.

## Alternatives considered

1. **Import the person's own files now** (file picker, drag and drop, decode, copy into storage). Rejected for this slice: the
   engine cannot load them, so the editor would invent a second path into a project that the command layer and the schema do not
   validate. It belongs with the asset pipeline, after the editor, with its limits and licence notes decided once.
2. **Draw previews with the engine's renderer** (a WebGL context per preview, or one context rendering to a texture atlas of
   previews). Rejected: browsers limit live WebGL contexts, a list of 13 rows plus thumbnails would need many, software rendering
   (the only thing the checks have) makes each slow, and the preview does not need the engine's lighting to be recognisable. A
   Canvas 2D painter is about a hundred lines and testable in Node.
3. **A new command `asset.rename`.** Rejected for now: it widens the public protocol (the schema files, `docs/commands.md`, the
   MCP tool list) for one editor feature, while the batch gives the same atomic effect with commands that exist. If a second client
   wants rename, the command is easy to add and the editor then calls it.
4. **Let the command layer repair references on remove** (point users at nothing, or delete them). Rejected: removing an entity or
   clearing a field because an asset went away is exactly the kind of silent loss the save rule exists to stop.
5. **Pick the sprite sheet or texture of a component from a gallery in the inspector.** Left for later; the inspector already has a
   select box of the project's assets for these fields, and the browser's *Use on* covers the common case.

## Consequences

- A person can build a simple game out of the engine's own pictures and meshes without leaving the editor. The sheets that hold the same
  screens on a phone were driven by emulated touch events in headless Chrome and not by a finger on a phone. The
  catalogue is small (13 sources); the ADR for the asset pipeline will replace the "Made from" list by the person's own files.
- The browser relies on `asset.builtins`, so it works against any host that implements the command. The tightening of
  `asset.add` and `asset.update` applies only when the host measures built-ins (the editor's does); a host that does not still
  accepts what the project schema allows, as before.
- A rename changes the asset's position in the list, and the engine numbers assets by position (`asset.remove` says "handles of the
  assets after it move up by one"). A recorded replay refers to behaviour, not to handles, but **whether a replay recorded before a
  rename still matches after it was not verified**; the Phase 4 exit scenario does not rename.
- The previews are a copy of what the engine draws, made by other code. A source added to the engine later gets a preview for free
  (it is drawn from the same generator), but a new mesh shape with unusual normals could look different in the preview than in the
  game. The viewports are the truth.
- The main editor bundle grew by 24,191 bytes (`editor.js` 496,700 to 520,891 bytes before gzip) and the stylesheet by 165 lines
  (`editor.css` is 20,326 bytes); the built-in sources were already in the main bundle through the command layer.

## As built (slice E7)

- Files (all in `editor/src/`): `asset-model.ts` (grouping, uses, ids, "used by" text, `planNewEntity`, `planUseOn`, `planRename`),
  `asset-preview.ts` (crops, scales, the mesh projection, the canvas drawing), `assets.tsx` (the list, the details, the Add sheet);
  changed: `edit.ts` (the asset methods and a private `run(steps)`), `ui-state.ts` (the open asset, cleared when it vanishes),
  `editor-screen.tsx` (the third tab), `scripts.tsx` ("Make asset"), `schema-form.tsx` (`Switch` exported), `script-model.ts`
  (`slugFor`), `styles.css`. In the command layer: `commands/src/defs/assets.ts` (`checkSource`, `checkGridFits`),
  `commands/src/losses.ts` (`lostAssets`); `docs/commands.md` and `protocol/commands/asset.add.json`, `asset.update.json` were
  regenerated by `pnpm gen:commands`.
- Unit tests, 22 new (616 in all): `asset-model` 8 (the fields that name an asset equal the schema's asset references; the 13
  sources read from the command layer; ids that never collide; who uses an asset, in every scene and in prefabs; the notes; *Add to
  scene* for each kind, each plan accepted by the command layer; *Use on* with its refusals; the rename batch with one undo,
  prefabs included), `asset-preview` 4 (the sources are made once, a thumbnail shows the first frame, whole-number enlarging and
  fractional shrinking, a mesh's flat-shaded projection with back faces left out), `edit-assets` 7 (the editor's methods against a
  real dispatcher: add with the suggested grid, a picture with no grid is refused as a sheet, frames/source/repeat in one step each
  and a grid that does not fit changing nothing, remove with its refusal and a working Undo, script assets, rename, *Add to scene*
  and *Use on*), one in `commands.test` (a source of the wrong type, one that does not exist, and a grid that does not fit are
  refused and nothing changes), one in `losses.test` (a rename is not a loss, a removal is) and one in `app-state.test` (see the next item).
- Checked in Chrome (`pnpm editor:check --only assets`, 44 rows, headless Chrome 158, a scripted person, not a human): the empty
  state; the Add sheet's 13 rows each with a really drawn picture, its size and description, and buttons that fit the source;
  adding a sheet stores the engine's suggested grid, and the same picture added again as another kind gets another id; Escape
  closes the sheet; the grouped list with drawn thumbnails and "used by" notes; the large picture with every frame outlined
  (teal pixels counted); Frames 4 to 3 stored, a frame width that does not fit refused with the reason and the field reset, one
  Undo restores; another source takes its suggested grid and the large picture is redrawn (the pixels differ); Repeat stored;
  *Add to scene* makes a sprite at `[160, 112]` as one change and the 2D viewport draws it; *Use on Hero* swaps the sheet and one
  Undo puts it back; rename updates every use and asks nothing at save, one Undo undoes it all; an asset in use is not removed
  and the message names who uses it; removing an unused asset asks at save, is stored once the person answers, and its message's
  Undo restores it; a script asset shows its path and Open, removing it keeps the file, and Make asset registers it again; in a 3D
  game: meshes and textures added, mesh pictures drawn as shaded triangles, *Add to scene* puts a cube at the origin and the 3D
  viewport draws it, *Use on Cube* paints it with a texture, a texture makes a painted cube, a sprite sheet is a screen-space
  sprite, a mesh on a sprite is refused with the reason; at 390 by 844 with touch events: the Add sheet fits the screen and every
  control in it is at least 44 CSS pixels, a tap adds a sheet, the details have 44 px targets and the picture fits the sheet, a tap
  on *Add to scene* makes the sprite, no sideways scroll; and a clean console, no failed request and no policy violation in each
  of the three runs.
- A bug that was not about assets turned up when the whole editor check was run after this slice: going back from a project to the
  library showed the library first and read its list a moment later, and the New project button was disabled until the list had
  been read, so a press in that moment did nothing (the `flow` group failed one run in three). `EditorApp.close()` now saves,
  reads the list, and switches to the library in one step, with nothing busy. The new unit test fails on the old code.
- **Not checked, and not built**: importing the person's own files (a later phase); drag and drop from the list; real touch
  screens (the phone run sends emulated touch events through Chrome's DevTools protocol); any browser but Chrome 158; screen readers
  and keyboard-only use beyond what the tests drive; assets in a project that has hundreds (the biggest checked has five); whether
  a replay recorded before a rename still matches after it (see the consequences); the previews against the real renderer's pixels
  (they are different code, compared by eye in screenshots only); *Add to scene* for a texture picks the cube or the project's first
  mesh without asking which; *Use on* keeps a script's other properties when it swaps the script, which may leave properties the
  new script does not declare; the list does not remember which asset was open after a reload.
