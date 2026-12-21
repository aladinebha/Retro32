# ADR 0016: The 3D viewport shows the engine's own 3D pass from an orbit camera, with the helpers on a second canvas

- **Status:** accepted (Phase 5, slice E6)
- **Date:** 2026-12-21
- **Deciders:** implementing agent, within the approved plan

## Context

The exit criterion of Phase 5 is that a person can create, edit, play and save a simple 2D **and a 3D** game in the browser. For
3D that means looking around a scene, selecting what is in it with a mouse or a finger, moving, turning and scaling it, and seeing
where the game's camera and lights are, on a large screen and on a phone. The 2D viewport (slice E3) already follows one rule:
the picture is the engine's own frame packet for the project, drawn by the engine's own renderer, and everything the editor adds
is drawn on a second canvas above it. Section 24 of the master prompt asks for the viewport to have priority on a small screen and
for the editor to call the command layer only; both hold for 3D too.

## Decision

- **The picture is the engine's 3D pass.** `packetFor3D` (`packet-view.ts`) takes the engine's packet for the project at its first
  step, keeps its 3D pass (the draws, the light and the clear colour are the engine's) and gives it the editor's camera: the view and
  projection matrices, the size of the picture, and the fog flag cleared (the game's fog distances belong to the game's camera, and
  the editor's is somewhere else). The renderer draws it. The editor draws no mesh itself, so a model looks in the editor as it looks
  in the game, up to the choices below.
- **The camera is an orbit camera** (`view3d.ts`): a target, a yaw, a pitch, a distance and a field of view. Orbit turns the yaw
  and pitch (the pitch stops short of straight up and straight down, so the view never flips), pan moves the target in the plane of
  the screen, zoom changes the distance (the wheel is exponential, a pinch is the ratio of the fingers' distances), and the view
  menu has Top, Front, Side, Reset, Frame selection, Fit everything and **Game camera**, which puts the view where the game's own
  camera is (a camera that follows an entity is resolved as the engine does: the eye is the followed entity's position plus
  `offset`, the target its position plus `lookOffset`). All of it is pure functions of numbers, tested without a browser.
- **Helpers and handles are drawn on a second canvas, with no depth test** (`overlay3d.ts`): a ground grid and the two ground
  axes, outlines of the selected entity, frusta of cameras (the active one thicker), an arrow and a cross for a light, dashed boxes
  for meshes that are hidden, dashed collision shapes (trigger zones in another colour), and the handles of the tool. A handle
  that is hidden by a wall cannot be grabbed, so none is hidden. Drawn inside the engine's picture they would pass through the game's
  low resolution, dither and vertex snap, and would not be where the pointer is to the pixel.
- **The picture's pixel size follows the game's.** With *Game look* on the picture is drawn at the game's own coarse size
  times a whole number `k = clamp(round(fit), 1, 16)`, where `fit = min(canvas width / game width, canvas height / game height)`
  in device pixels, and the canvas is made a multiple of `k` on both sides, so the renderer scales by a whole number, fills the
  canvas exactly, and the overlay lands on the picture to the pixel. With it off the picture is drawn at the canvas's size and the
  game's style fields (vertex snap, affine texturing, colour depth, dither) are set to zero. The size of a picture pixel is chosen
  from the game's picture fitted in the canvas, not from the game's exact pixel size, and not from the canvas's height alone (that
  rule gave a picture pixel of five canvas pixels on a phone-sized view, much coarser than the game's own).
- **Picking is the real meshes.** A ray from the pointer through the view is tested against the triangles of the meshes the
  renderer is given (`mesh-shapes.ts` reads them from the same sources `bindAssets` uses), after each entity's world transform, so
  what is clicked is what is drawn, and the nearest hit wins. Cameras, lights, entities with no mesh and hidden meshes have small
  targets of their own; collision shapes are pickable only when shown or when the entity is selected. A second tap on the same
  place passes on to what is behind it (the same `chooseTarget` as in 2D).
- **A drag is a preview and then one command.** The tool's handles (Move: three arrows with a ground-plane slide on the entity
  itself; Rotate: three rings; Scale: three boxes and a box for all axes; Hand: orbit) change a *view copy* of the project while
  the pointer is down (`view-project.ts`, shared with 2D), and the pointer's release sends **one** `edits.setComponent` to the
  command layer, so a drag is one undo step. A drag that ends where it began, within what the stored numbers can show, sends
  nothing; Undo, or any other change to the project, cancels a drag; Escape does too. Snap uses steps of the grid, turns of 15
  degrees and scales of 0.25.
- **What a handle edits depends on what is selected.** An entity with a `Transform3D` edits that. A **camera that follows an entity**
  is not placed by its transform (the engine ignores it) so its Move handles edit `Camera3D.offset` and it gets no rotate or scale
  handles. A **light** has no position, so its Rotate handle is an aim handle that edits `Light.direction`; a light that does have a
  transform moves with it, and a light without one is drawn at (0, 4, 0) so there is something to see.
- **A press-and-drag on an entity that is not selected turns the view; it never picks that entity up.** Only a press on the
  selected entity, with the Move tool, grabs it. A scene is mostly floor and walls, and a drag that moved whatever lay under the
  pointer would move the floor. The Move gizmo's centre counts as a press on the entity (within 12 pixels for a mouse, 20 for a
  finger, 14 for a pen), the arrows are grabbed beyond that.
- **The keyboard does everything the pointer does.** Arrow keys nudge the selected entity right and away along the ground axes
  of the view by a quarter of a unit (the grid step when snapping; ten times with Shift), Page Up and Page Down move it up and down,
  a held key is one change, and with nothing to move the arrows orbit the view. `V R S H` choose the tool, `F` frames the selection,
  `Home` goes to the game's camera, `End` fits everything, `0` resets the view, `+` and `-` zoom, holding Space turns the mouse into
  the Hand, `Escape` cancels a drag (or clears the selection), `Delete` removes the entity.
- **The packet budget is raised for the editor.** The renderer's default refuses a target wider than 2048 pixels; a wide screen at
  device pixel ratio 2 is wider. The editor's own packets are made from the engine's, so `EDITOR_LIMITS` (4096 on a side, two
  such targets a packet) is used for them. This also fixed a latent fault in the 2D viewport on very wide screens.
- **The 3D controller is loaded when a 3D scene is first shown**: it and the modules only it uses are a chunk of their own (42,629
  bytes minified, 15,028 gzipped at level 6, this build), so the main file does not contain it; the service worker keeps it with
  the rest of the build for offline use.

## Alternatives considered

- **A 3D library (three.js and the like) for the viewport.** A second renderer shows a picture that is not the game's (other
  shading, other look), is a large dependency, and makes "what you see is what the game draws" untrue. The engine's renderer is
  already in the page and the packet is already made by the engine.
- **Picking by drawing entity ids into an offscreen target and reading a pixel.** It needs a new pass in the renderer and an
  asynchronous read-back from the GPU. A ray against the triangles is short, exact for the same meshes, and tested in unit
  tests with no GPU.
- **Helpers drawn as lines in the engine's packet.** They would go through the game's low resolution, dither and vertex snap, would
  need drawing code in the renderer that no game uses, and could not be hit-tested to the pixel.
- **Depth-tested helpers** (handles behind a wall hidden). That needs depth from the renderer for the overlay, and a handle that is
  not drawn cannot be grabbed.
- **Moving an entity by dragging it where it lies** (as the 2D viewport does for an unselected sprite). In 3D the floor is under most
  pointers, so the same rule would move the floor on every drag that was meant to look around.

## Consequences

- No new dependency. The main file `editor.js` is 496,700 bytes (117,059 gzipped at level 6); the 3D controller chunk is above.
- The 3D view shows the project **as it starts**, in the engine's own frame, with animations left out (the same view copy as 2D), so a
  mesh that an animation moves is shown where the project puts it. Fog is off in the view; the HUD sprites of a 3D or hybrid
  project are not drawn in it (edit them in the 2D view of a hybrid project, the hierarchy and the inspector).
- A hybrid project has a **2D | 3D** switch above its viewport (3D first); the two views have separate cameras.
- The helpers have no depth test, so a helper behind a wall is drawn over it; the grid is drawn faintly for that reason.
- With *Game look* on, the picture's pixel size is not exactly the game's (see above); the *game camera* view therefore shows the
  game's framing, not necessarily its pixels.
- Not built: snapping to other entities or surfaces, local-space gizmos, editing several entities at once, a depth-aware picture
  of the helpers, orthographic cameras, and a view of what an animation does (the viewport shows the first step).

## As built (slice E6)

- Files (all in `editor/src/`): `math3d.ts` (vectors, quaternions, matrices), `view3d.ts` (the orbit camera and its projection and
  rays), `geometry3d.ts` (world transforms, visuals, picking, outlines, helpers' lines, bounds), `gizmo3d.ts` (handles and the
  maths of dragging them), `mesh-shapes.ts`, `overlay3d.ts`, `viewport3d-controller.ts`, `viewport3d.tsx`; changed:
  `packet-view.ts` (`packetFor3D`, `EDITOR_LIMITS`), `scene-view.ts` (`load(project, '2d' | '3d')`, `draw3D`),
  `view-project.ts` (a preview of any component), `viewport.tsx` (a `lead` slot in its toolbar), `editor-screen.tsx` (the
  2D | 3D switch of a hybrid project).
- Unit tests, 44 new (594 in all): `view3d` 15, `geometry3d` 16, `gizmo3d` 8, `packet3d` 5 (a Gem Garden packet has one 3D pass of 21
  draws with the editor's matrices and no fog; the game look on and off; a 3000-pixel canvas is accepted with the editor's limits
  and refused with the defaults; which examples can be drawn in which view).
- Checked in Chrome (`pnpm editor:check --only viewport3d`, 34 rows, headless Chrome 158 with software rendering, a scripted
  person, not a human): the picture is drawn by the engine's pass (21 draws on Gem Garden) at a whole-number scale; the overlay
  lands on the picture (a pillar's outline against the pillar, 2.5 px tolerance, with the game look off); selecting by click,
  by cycling through what is behind, the floor and the sky; a snapped axis drag gives exactly `[5, 0.5, -1]` and **one** Undo
  restores it; a free axis drag; the ground slide; a 90 degree turn of a ring gives the quaternion `[0, 0.707107, 0, 0.707107]`; a
  scale; arrow keys, Shift, Page Up and a held key as one change; Escape cancels; orbit, wheel, right-button pan and middle-button
  dolly to exact numbers; the Game camera view equals the engine's camera (target `[0, 1, 5]`, distance 8.276, field of view
  60 degrees); Top, Front and Reset; the following camera's eye drag edits `Camera3D.offset` and leaves its transform alone; the
  light's aim handle gives a unit direction and sits under the pointer; collision shapes toggle; the hybrid game's 2D | 3D switch;
  a browser with no WebGL 2 shows a note and the tree still selects; at 390 by 844 with touch events: every button at least 44 CSS
  pixels and inside the screen, a tap selects, a finger drags the selected entity, one finger orbits, a pinch changes the distance
  by the expected ratio, a tap on the sky clears the selection, no sideways scroll; a clean console in both runs. The check
  uses its own projection written from the textbook formula, not the editor's.
- **Not checked**: real touch screens (the touch run sends emulated touch events through Chrome's DevTools protocol), any browser
  but Chrome 158, a real GPU (the picture is drawn by software rendering), a real keyboard on a phone, screen readers, large
  scenes (the biggest drawn is 21 meshes in the 3D view, 83 entities in a 2D scene), and the exact pixel size of a game's own
  picture (see the decision). The check for the alignment of the overlay and the picture uses a pillar seen from the side against the
  sky with the game look off.
