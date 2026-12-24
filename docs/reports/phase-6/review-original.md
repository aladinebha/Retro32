# Phase 6 review (ee55c08..b9d4939)

Independent review in `/tmp/r32rev6`. The findings were reproduced on the built editor, on the command layer or in a running game (R12 is read from the code, as are the few parts marked so); the scripts are
`tools/src/tmp-*.ts` in this clone (run them with `node tools/src/tmp-x.ts` from `/tmp/r32rev6`). The core module and `dist/headless`, `dist/runtime` were copied from
`/root/retro32/dist` (same commit) because the clone had none. No finding is rated high: nothing I found loses saved work, opens a security hole, or stops
the exit criterion altogether. **R1 and R2 should be fixed first**: R1 sits on the documented first path of the exit criterion (start with the ready-made person and change its walk).

## Findings

| Id | Severity | What happens | Cause | Proposed fix |
|---|---|---|---|---|
| R1 | medium (fix first) | In the ready-made person's `walk` 3 of 9 moments, and in the animal's `walk` and `run` 4 of 9 each, cannot be moved or deleted in the timeline; posing a limb there writes a second key half a millisecond after the old one, so the limb jumps, and the timeline draws the two keys as one | `editor/src/character-model.ts:167-172` (`keysOf` rounds to 1/1000 s), `commands/src/characters.ts:129-130` (`SAME_TIME` 0.0005, strict `<`) | Let the timeline carry the real key times and round only what is shown (and do not make ready-made keys that lie between thousandths) |
| R2 | medium | Undo of a deleted clip puts the clip at the end of its list. The state hash depends on that order, so after delete, Undo, save, the project's own recorded game fails | `commands/src/document.ts:307-316` (`applyRemove` of an object member undoes as `set`, which appends) | Remember the place of a removed member and put it back there |
| R3 | medium | After a bone or part that a movement uses was deleted, that movement cannot be copied, and the keys of a moment where that bone has one cannot be dragged on "Whole body": both are refused because of the bone that is gone | `commands/src/defs/movements.ts:205` and `:401` (`checkNames` in `animation3D.create` and `animation3D.copyPose` also checks tracks that only come along) | Check only names that the caller gives; let orphaned tracks come along or drop them |
| R4 | medium | `sprite.slice` with `was` leaves tile maps alone: the painted level shows other pictures, and a frame that the map uses can be left out without a refusal. The command says that "the entities of the sheet are changed to go on showing the same pictures" | `commands/src/defs/sprites.ts:319` (`renumber`, which uses `showing()` at `:117`: only `SpriteRenderer`) | Renumber the cells of `Tilemap2D` in scenes and prefabs too, or refuse; at least say it in the description and result |
| R5 | medium | A story whose passages lead round in a circle without a line is accepted with no warning, and the game then stands still for good (`freeze`). ADR 0027 says a story that loads "can be played to its end" | `commands/src/story-check.ts` (no check for circles), `core/crates/engine/src/story.rs:788-799` (the budget only spreads the circle over steps) | Refuse, or warn about, a circle of passages in which nothing is said, chosen or waited for; correct the ADR |
| R6 | medium | Renaming the clip `walk` of a sheet that "Use as hero" made a hero of: the hero does not walk any more. The message sends the person to the script file; the name is in the hero's settings, which are not changed. Deleting the clip is not refused and says nothing | `commands/src/defs/sprites.ts:868` and `:904` (`animation2D.rename`/`.delete` do not look at `Script.props`), `editor/src/edit.ts:629` (`renameClip`) | Follow (or at least name) the clip settings of scripts on entities that show the sheet |
| R7 | medium | A hero that was just added cannot be deleted: the camera follows it, and the person reads "nothing was changed: the project would be invalid (1 problem), first: scene "main": entity 1: Camera3D.follow needs an entity with Transform3D" | `editor/src/edit.ts:157` (`deleteEntity`), `commands/src/defs/world.ts` (`entity.delete`) | In the editor, take the `follow` of cameras off in the same change (one undo), and say so |
| R8 | medium | **Use as hero** in an "Empty 3D game" succeeds, but the hero and its floor are never drawn: that kind of project has no 2D pass. No message, `project.validate` is clean. (A mesh in a 2D game is refused with a sentence.) | `editor/src/edit.ts:523` (`useAsset`, mode `hero`), `editor/src/presets.ts:105` (`hero2dPlan`), `core/crates/engine/src/packet.rs:201-215` | Refuse with the sentence that meshes have, or offer to make it a 2D + 3D game |
| R9 | low | Renaming any part to the name of a bone takes the movement away from that bone, silently: the nearer entity wins. Only the rename of something that already is moved is checked | `commands/src/defs/world.ts:223-247` (`renameInClips` returns when the old name is not in a clip) | Also refuse a new name that a clip uses and that would be found first |
| R10 | low | "Use as hero" again, or on another sheet, adds a second hero on the same spot; both obey the same keys and the camera stays with the first, while the sprite editor says "… is the hero now" | `editor/src/presets.ts:105-130`, `editor/src/sheet-editor.tsx:1135` | Ask whether to replace the hero, or put the new one beside it and say that there are two |
| R11 | low | A sheet whose clips have none of the known names becomes a hero that loops its first clip (for example `attack`), standing and walking, with no word about it | `commands/src/defs/heroes.ts:42` and `:59` (`clipsFor`, `missingClips`) | Say in the result and as a message which clips were not found, and where to name them |
| R12 | low | The `characters` check looks as if it covers moving and deleting keys of the ready-made walk, but it only ever moves and deletes a key it has placed itself, so it could not see R1; the random undo test says "back to the start, exactly" but compares without regard to the order of members and never removes a member of an object, so it could not see R2 | `tools/src/editor-check-characters.ts:292-336`, `commands/src/document.test.ts:205-256` | Move, delete and pose at every ready-made key; in the random undo test remove object members too and compare `JSON.stringify` |

## Evidence

### R1: keys of the ready-made walk

`node tools/src/tmp-half.ts` (each key as the timeline shows it, looked up again with `sameTime`):

```
person idle 2.6 3 keys shown, not found again: -
person walk 0.82 9 keys shown, not found again: 0.103 0.308 0.513
person run 0.56 9 keys shown, not found again: -
animal walk 0.5 9 keys shown, not found again: 0.063 0.188 0.313 0.438
animal run 0.42 9 keys shown, not found again: 0.053 0.158 0.263 0.368
```

In the built editor (`node tools/src/tmp-b2.ts`): New project, *Empty 3D game*; Add, *Hero*; *Pose and animate*; movement `walk`; press `.` once.

```
# first key: "." then what the timeline says: [{"posing":"walk@0.103",…},true]                  <- "Delete the key" is greyed out on a key
# drag key 1 by 12 px: … "clip \"walk\" has no keys at 0.103 s; it has keys at 0, 0.1025, 0.205, 0.3075, …"
# at the first key: turn the right arm by a number (60):
    before  rotation.x [[0,0.558505],[0.1025,0.394923],[0.205,0],…]
    after   rotation.x [[0,0.558505],[0.1025,0.394923],[0.103,1.047198],[0.205,0],…]
# drag a limb there with the mouse: left shin rotation.x [[0,-0.063316],[0.1025,-0.198138],[0.103,-0.530929],[0.205,-0.321247]]
# timeline shows how many keys: 0 0.103 0.103 0.205 0.308 0.41 0.513 0.615 0.718 0.82
```

The arm turns 37 degrees within half a millisecond, and the old key cannot be seen or reached (`tmpx/double-key.png`). `Hero` and `Ama` of *Where the Wind Sleeps* have the same
three moments in `walk`. A movement whose length is changed can get such keys too (keys are kept to 6 digits, shown to 3).

### R2: delete, Undo, save

`node tools/src/tmp-order3.ts` works on a copy of Tin Garden: `animation2D.delete` of `robot`/`hurt`, `history.undo`, `project.save`.

```
opened wait,walk,up,down,land,water,hurt,glad
delete + undo wait,walk,up,down,land,water,glad,hurt dirty false
== examples/tin-garden   (retro32 test)
  pass  replay both-gardens (1.8 s): 3313 steps, 56 state hashes match
== tmpx/tin-order
  FAIL  replay both-gardens (1.7 s): the game no longer reaches the recorded state: step 1740 expected 1d347acd3317b47e, got 5d16b01f70809e45
```

`animation3D.delete` has the same effect: `idle,walk,run,jump,fall,wave` becomes `idle,run,jump,fall,wave,walk` after the undo (`tmp-order2.ts`). In a run of 1,496 successful calls,
82 undos changed the order of something (`tmp-anim.ts`); the content was the same every time.

### R3: a movement after a bone was deleted

`node tools/src/tmp-bone.ts`:

```
## delete the left forearm: {"removed":[21,22,23],…}
## move the keys of a moment (what a drag on "Whole body" does): ERR NOT_FOUND nothing below entity 3 "P" is called "left forearm"; its bones are …
## copy of walk (what "Copy of walk" does): ERR NOT_FOUND nothing below entity 3 "P" is called "left forearm"; its bones are …
```

"Copy of walk" gives the same error in the built editor (`tmp-b2.ts`). The refused drag on "Whole body" I showed with the command only.

### R4: tiles after `was`

`node tools/src/tmp-t1.ts`: a sheet of 3 tiles, a map that shows 0, 1, 2 beside each other, then the frames in another order with `was: [1, 2, 0]`.

```
## slice was: {"frameCount":3,"cut":"rects","dropped":0,…}
## map after: … "rows":["012"],"legend":{"0":0,"1":1,"2":2} …          <- unchanged, so every cell shows another picture (it should be 2, 0, 1)
## slice delete frame used by map: {"frameCount":3,"cut":"rects","dropped":0,…}   <- frame 2 left out (null in `was`), not refused
```

The sprite editor does warn a person before a cut (`sheet-editor.tsx:344`) and ADR 0024 mentions it; an agent gets the opposite promise from the description of the command.

### R5: a story without an end

`node tools/src/tmp-ring.ts`: 1,200 steps with regular presses. The first text is `Hello. / -> a / == a / -> b / == b / -> a`.

```
ring warnings [] validate {"valid":true,…} after 20 s: {"DialoguePlayer":{"playing":true,"moment":"starting","dialogue":"ring","passage":"b","line":"Hello.",…,"freeze":true}}
quiet warnings [] validate {"valid":true,…} after 20 s: {… "moment":"starting","dialogue":"quiet",…,"freeze":true}
```

### R6: the walk of a hero

Editor (`tmp-b4.ts`): Add, *Hero seen from the side*; *Edit frames and clips*; rename `walk` to `stroll`:

```
["Renamed. Look into scripts/walker-2d.ts: it has the name \"walk\" in quotes."], clips ["stroll","idle"], Script {"script":"walker-2d","props":{"idle":"idle","walk":"walk"}}
```

Running game (`tmp-ren.ts`, 30 steps with the stick to the right):

```
before the rename, walking:          "SpriteAnimator":{"clip":"walk",…}  velocity [50,0]
after walk -> stroll, walking:       "SpriteAnimator":{"clip":"idle",…}  velocity [50,0]
```

`animation2D.delete` of the clip: `{"scripts":[],…}`, and `project.validate` is clean (`tmp-hero.ts`).

### R7: deleting the hero

3D (`tmp-b2.ts`, Delete with the Hero selected): `nothing was changed: the project would be invalid (1 problem), first: scene "main": entity 1: Camera3D.follow needs an entity with Transform3D`.
2D (`tmp-b3.ts`, after *Use as hero*): the same with `Camera2D.follow needs an entity with Transform2D`. In both cases the entity stays.

### R8: a hero nobody sees

`tmp-b4.ts`: *Empty 3D game*, bring in a sheet, *Use as hero*, Play. The scene has `Hero` and `Floor`, there is no message, and the game shows an empty sky (`tmpx/b4-play-13.png`). In *Empty 2D + 3D game*
the same steps show the hero on its floor (`tmpx/b4-play-18.png`). `packet.rs` writes sprites only for the kinds 2d and hybrid. *Add to scene* with a sheet has no check for this either (`asset-model.ts:223`; read, not run).

### R9: a name that takes a movement away

`tmp-bone.ts`, end of `left shin` at 0.2 s of `walk`, before and after the part `pelvis` was renamed to `left shin` (accepted without a word):

```
before {"end":[-0.0651,0.0974,-0.0529]}
after  {"end":[-0.0654,0.1047,-0.1496]}
```

### R10, R11

`tmp-b1.ts` (*Use as hero* pressed twice): `["Camera",…,follow 2], ["Hero",[160,168]], ["Floor"], ["Hero 2",[160,168]]`.
The sentence "… is the hero now" for this case was read in the code (`sheet-editor.tsx:1135`), not seen on the screen.
`tmp-hero.ts`, a sheet with the clips `attack` and `marche`: result `"clips":{}`, and the hero's animator starts with `{"clip":"attack"}`.

### R12: the checks

`editor-check-characters.ts:292-336` puts a new key in the middle between the second and third key of `walk` (`between`, a round moment), drags that one and deletes that one; the second key (0.1025, one of the three
that fail) is only used to work out the middle. Some tests do compare the stored text after an undo (`tools/src/commands.test.ts:229` and `:276`, `editor/src/host.test.ts:59`), but only after creating,
duplicating and setting. The one test I found that undoes the deletion of a clip (`editor/src/edit-sheets.test.ts:115-120`) only asks whether the clip is there again, not where.

## Checked and found in order

- **PNG reader:** 400 random round trips and 20,000 damaged files with repaired chunk checksums: only `PngError`, at most 3 ms each. A file of 33 KB that unpacks to 2048 x 2048 at 16 bits takes 226 ms; data longer than the picture is refused at once.
- **Commands:** about 11,000 random calls over five of the templates, not Treasure Trail (most were refused, as random calls are): no crash, no invalid project, no failed call that changed something, and undo and redo restored the content (but see R2 for the order). In the last 3,800 every changed project was also loaded into the real core, which refused none. 2,000 more calls on keys (`tmp-anim.ts`), also with the core; there one key had another value than was asked for, in a clip squeezed to 0.0011 s whose keys lie 13 millionths of a second apart (not followed up).
- **Limits:** 1,025th chunk of a map refused; `segments` over 32 refused; a story of 1,000 passages in 52 ms; `find` on noisy 2048 x 2048 pictures at most 0.44 s.
- **Odd sheets in the editor** (transparent, 1 x 1, 37 x 23, 2048 x 2048, 3000 x 40): all brought in, or offered smaller, without console errors. Heroes made by command of a transparent, a 1 x 1 and a 1024 x 2 picture load in the core.
- **Odd timeline use:** length 0.01 s and back to 1 s keeps the keys; a very long name with accents; a movement without keys played; Play and Stop of the game while posing; undo while posing.
- **First steps after what they point to was deleted** (Hero, Garden): a sentence says that it is not there; nothing breaks.
- **HTML in stories:** markup is accepted as plain text, and there is no `innerHTML` or the like in `editor`, `runtime` or `demo` (searched).
- **Templates:** all recorded tests and replays of the six pass here. I read most of the main scripts of five of them (not Lantern Night) for dead ends (fires, doors, the king, falling, the board, the runner) and found none.
- **Undo and redo of "Use as hero"**, six steps back and forward: the stored project is the same text as before.
- **"105 commands"** is right (`protocol/commands`).

## Not looked at

- Rust engine code beyond what the findings needed: collision of tiles and stairs, blending, fog, text layout; native against WebAssembly; golden pictures.
- Whether the levels themselves have places without a way out (I read scripts, not maps); the story text of Lantern Night.
- ZIP import with hostile pictures and stories beyond reading the limits; two tabs that both save; touch and phone screens; keyboard-only use; the Story tab and tile painting in the browser.
- `tilemap.setCells`, `tilemap.query` and `picture.delete` never succeeded in the random runs; the first two I only used in fixed cases, the last not at all.
- Truth of `docs/STATUS.md` in general: only the statements named above were held against the code. `pnpm verify`, the mutants and the whole `editor:check` were not run, as asked.
