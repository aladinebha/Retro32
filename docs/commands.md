# Command reference

Protocol `retro32-commands/1`. This file is generated from the command definitions by `pnpm gen:commands`; do not edit it. The same information, as JSON with the JSON Schemas of the parameters and results, is in `protocol/commands/`.

## How commands work

- Every call is a JSON-RPC 2.0 request whose method is the command name and whose params are named. Every result is an object that carries "revision".
- A command that changes the project also returns "changed". All changes are all-or-nothing: the whole project is validated, and if it would be invalid nothing happens (VALIDATION_FAILED).
- Pass "ifRevision" to a changing command to make it fail with REVISION_CONFLICT if the project is no longer at that revision. Pass "dryRun": true to see what would happen.
- Group changes that belong together with commands.batch: one revision, one undo step, validated once at the end.
- Entities are identified by scene id and entity id. Entity ids start at 1 within each scene. The number of a deleted entity is not given out again while the project stays loaded; after the project is saved and opened again, the numbers above the highest one that is left can be used again.
- Some commands need a person to approve them (CONFIRMATION_REQUIRED). Nothing has happened yet. Tell the person, wait for them to approve in the retro32 host, then repeat the exact call with the "confirmation" id from the error.
- Errors name what went wrong and what to do next. The symbolic code is in error.data.code.
- Reads are cheap. The project is small enough to read part by part (project.outline, scene.get, entity.get, component.get).
- A command that is not in the list does not exist in this version: there is no asset.import (pictures come in with sprite.import, sounds with sound.import), project.export, scene.snapshot or render.* yet. Build the same result with the listed commands (for example entity.get, then entity.create with the same components).

### Errors

| code | JSON-RPC number |
|---|---|
| `INVALID_REQUEST` | -32600 |
| `METHOD_NOT_FOUND` | -32601 |
| `INVALID_PARAMS` | -32602 |
| `INTERNAL` | -32603 |
| `PERMISSION_DENIED` | -32001 |
| `CONFIRMATION_REQUIRED` | -32002 |
| `REVISION_CONFLICT` | -32003 |
| `NOT_FOUND` | -32004 |
| `INVALID_STATE` | -32005 |
| `VALIDATION_FAILED` | -32006 |
| `LIMIT_EXCEEDED` | -32007 |
| `RUNNER_UNAVAILABLE` | -32008 |
| `RUNNER_FAILED` | -32009 |
| `NOT_SUPPORTED` | -32010 |

## Commands

- **animation2D**: [`animation2D.create`](#animation2dcreate), [`animation2D.delete`](#animation2ddelete), [`animation2D.preview`](#animation2dpreview), [`animation2D.rename`](#animation2drename), [`animation2D.setFrames`](#animation2dsetframes)
- **animation3D**: [`animation3D.copyPose`](#animation3dcopypose), [`animation3D.create`](#animation3dcreate), [`animation3D.delete`](#animation3ddelete), [`animation3D.preview`](#animation3dpreview), [`animation3D.rename`](#animation3drename), [`animation3D.setKeyframes`](#animation3dsetkeyframes), [`animation3D.setPose`](#animation3dsetpose), [`animation3D.share`](#animation3dshare), [`animation3D.unshare`](#animation3dunshare)
- **api**: [`api.describe`](#apidescribe)
- **asset**: [`asset.add`](#assetadd), [`asset.builtins`](#assetbuiltins), [`asset.list`](#assetlist), [`asset.remove`](#assetremove), [`asset.rename`](#assetrename), [`asset.update`](#assetupdate)
- **character**: [`character.create`](#charactercreate)
- **cinematic**: [`cinematic.create`](#cinematiccreate), [`cinematic.delete`](#cinematicdelete), [`cinematic.get`](#cinematicget), [`cinematic.list`](#cinematiclist), [`cinematic.removeTrack`](#cinematicremovetrack), [`cinematic.setTrack`](#cinematicsettrack), [`cinematic.update`](#cinematicupdate)
- **commands**: [`commands.batch`](#commandsbatch)
- **component**: [`component.get`](#componentget), [`component.remove`](#componentremove), [`component.set`](#componentset)
- **dialogue**: [`dialogue.createPlayer`](#dialoguecreateplayer), [`dialogue.delete`](#dialoguedelete), [`dialogue.deleteCharacter`](#dialoguedeletecharacter), [`dialogue.list`](#dialoguelist), [`dialogue.read`](#dialogueread), [`dialogue.rename`](#dialoguerename), [`dialogue.setCharacter`](#dialoguesetcharacter), [`dialogue.write`](#dialoguewrite)
- **entity**: [`entity.create`](#entitycreate), [`entity.delete`](#entitydelete), [`entity.duplicate`](#entityduplicate), [`entity.get`](#entityget), [`entity.group`](#entitygroup), [`entity.insert`](#entityinsert), [`entity.list`](#entitylist), [`entity.update`](#entityupdate)
- **history**: [`history.list`](#historylist), [`history.redo`](#historyredo), [`history.undo`](#historyundo)
- **language**: [`language.add`](#languageadd), [`language.lines`](#languagelines), [`language.list`](#languagelist), [`language.original`](#languageoriginal), [`language.remove`](#languageremove), [`language.tidy`](#languagetidy), [`language.translate`](#languagetranslate)
- **look**: [`look.list`](#looklist), [`look.set`](#lookset)
- **mesh**: [`mesh.createPrimitive`](#meshcreateprimitive), [`mesh.get`](#meshget), [`mesh.setGeometry`](#meshsetgeometry)
- **model**: [`model.export`](#modelexport), [`model.import`](#modelimport)
- **note**: [`note.delete`](#notedelete), [`note.list`](#notelist), [`note.read`](#noteread), [`note.rename`](#noterename), [`note.write`](#notewrite)
- **parallax**: [`parallax.set`](#parallaxset)
- **particles**: [`particles.add`](#particlesadd)
- **picture**: [`picture.delete`](#picturedelete), [`picture.list`](#picturelist)
- **prefab**: [`prefab.delete`](#prefabdelete), [`prefab.get`](#prefabget), [`prefab.list`](#prefablist), [`prefab.set`](#prefabset)
- **progress**: [`progress.beginning`](#progressbeginning), [`progress.delete`](#progressdelete), [`progress.list`](#progresslist), [`progress.rename`](#progressrename), [`progress.set`](#progressset)
- **project**: [`project.create`](#projectcreate), [`project.get`](#projectget), [`project.open`](#projectopen), [`project.outline`](#projectoutline), [`project.save`](#projectsave), [`project.schema`](#projectschema), [`project.update`](#projectupdate), [`project.validate`](#projectvalidate)
- **replay**: [`replay.delete`](#replaydelete), [`replay.get`](#replayget), [`replay.list`](#replaylist), [`replay.play`](#replayplay), [`replay.save`](#replaysave)
- **runtime**: [`runtime.assert`](#runtimeassert), [`runtime.diff`](#runtimediff), [`runtime.logs`](#runtimelogs), [`runtime.run`](#runtimerun), [`runtime.saved`](#runtimesaved), [`runtime.screenshot`](#runtimescreenshot), [`runtime.snapshot`](#runtimesnapshot), [`runtime.state`](#runtimestate), [`runtime.status`](#runtimestatus), [`runtime.step`](#runtimestep), [`runtime.stop`](#runtimestop)
- **scene**: [`scene.create`](#scenecreate), [`scene.delete`](#scenedelete), [`scene.get`](#sceneget), [`scene.list`](#scenelist), [`scene.update`](#sceneupdate)
- **script**: [`script.delete`](#scriptdelete), [`script.getApi`](#scriptgetapi), [`script.list`](#scriptlist), [`script.read`](#scriptread), [`script.validate`](#scriptvalidate), [`script.write`](#scriptwrite)
- **skeleton**: [`skeleton.addBone`](#skeletonaddbone), [`skeleton.attach`](#skeletonattach), [`skeleton.create`](#skeletoncreate), [`skeleton.mirror`](#skeletonmirror), [`skeleton.query`](#skeletonquery)
- **sound**: [`sound.delete`](#sounddelete), [`sound.import`](#soundimport), [`sound.list`](#soundlist), [`sound.make`](#soundmake), [`sound.measure`](#soundmeasure), [`sound.presets`](#soundpresets), [`sound.set`](#soundset)
- **sprite**: [`sprite.colors`](#spritecolors), [`sprite.createHero`](#spritecreatehero), [`sprite.draw`](#spritedraw), [`sprite.get`](#spriteget), [`sprite.import`](#spriteimport), [`sprite.renamePalette`](#spriterenamepalette), [`sprite.setFont`](#spritesetfont), [`sprite.setFrameMetadata`](#spritesetframemetadata), [`sprite.setPalette`](#spritesetpalette), [`sprite.slice`](#spriteslice)
- **test**: [`test.delete`](#testdelete), [`test.get`](#testget), [`test.list`](#testlist), [`test.run`](#testrun), [`test.write`](#testwrite)
- **text**: [`text.delete`](#textdelete), [`text.list`](#textlist), [`text.set`](#textset)
- **tilemap**: [`tilemap.create`](#tilemapcreate), [`tilemap.query`](#tilemapquery), [`tilemap.setCells`](#tilemapsetcells)
- **variable**: [`variable.delete`](#variabledelete), [`variable.list`](#variablelist), [`variable.rename`](#variablerename), [`variable.set`](#variableset)
- **voice**: [`voice.list`](#voicelist), [`voice.set`](#voiceset)

## animation2D

### animation2D.create

**Make an animation clip.** Adds a named clip to a sprite sheet. Every entity that shows the sheet and has a SpriteAnimator can play it: name it in the animator's `clip` to start with it, or play it from a script (`this.entity.playSprite("walk")`). true starts again at the end, false plays once, "pingpong" plays there and back.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `frames` | list of integer 0–4095 | required | Frame numbers of the sheet, in the order they are shown; a number may come more than once. |
| `fps` | number 0.01–120 |  | Frames per second; default 8. |
| `loop` | boolean or any value |  |  |
| `next` | string (pattern) |  | With `loop` false: the clip that plays after this one. |
| `events` | list of object |  | Names sent to scripts (`onAnimationEvent`) when the clip reaches a frame. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `seconds` | number | required | How long the clip takes once through. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a walk that sends "step" when a foot comes down:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "animation2D.create",
  "params": {
    "id": "hero",
    "name": "walk",
    "frames": [
      0,
      1,
      2,
      3
    ],
    "fps": 8,
    "events": [
      {
        "frame": 1,
        "name": "step"
      }
    ]
  }
}
```

Example, a blink that goes back to standing:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "animation2D.create",
  "params": {
    "id": "hero",
    "name": "blink",
    "frames": [
      1,
      0
    ],
    "fps": 10,
    "loop": false,
    "next": "walk"
  }
}
```

### animation2D.delete

**Delete an animation clip.** Removes a clip from a sprite sheet. Refused (and nothing changes) while an animator starts with it, another clip goes on with it, a tile moves with it, a dialogue uses it as a face or a background, or a cinematic plays it: the message names where. A script whose settings name it finds nothing to play afterwards; the result lists them.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `settings` | list of object | required | Settings of scripts, on whoever shows the clip, that are the name of the clip, which is gone. Give them another one. |
| `scripts` | list of string | required | Script files that have the name in quotes and may play the clip; they are not changed. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### animation2D.preview

**See when a clip shows what.** The frames of a clip in the order they are shown, with the time each one appears and its place in the picture, and the events with their times: once through, there and back for "pingpong". The game plays the same (runtime.screenshot shows it as a picture).

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |

Result:

| name | type | | description |
|---|---|---|---|
| `seconds` | number | required | How long it takes once through. |
| `loop` | any value | required | true, false or "pingpong". |
| `shown` | list of object | required |  |
| `events` | list of object | required |  |
| `next` | string |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### animation2D.rename

**Rename an animation clip.** Gives a clip another name and changes everything in the project that names it: the animators that start with it, the clips that go on with it, the tiles that move with it, the dialogues that use it as a face or a background, the cinematics that play it, and the settings of scripts on entities that show the sheet. Scripts are not changed; the result lists those that may name it.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `to` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `updated` | integer ≥ 0 | required | How many animators, clips, settings and lines of dialogues were changed with it. |
| `settings` | list of object | required | Settings of scripts, on whoever shows the clip, that are the name of the clip. They were changed too. |
| `scripts` | list of string | required | Script files that have the name in quotes and may play the clip; they are not changed. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### animation2D.setFrames

**Change an animation clip.** Changes the frames, the speed, how the clip repeats, what follows it, or its events; what is left out stays. An empty `events` list removes them and null removes `next`. true starts again at the end, false plays once, "pingpong" plays there and back.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `frames` | list of integer 0–4095 |  | Frame numbers of the sheet, in the order they are shown; a number may come more than once. |
| `fps` | number 0.01–120 |  | Frames per second. |
| `loop` | boolean or any value |  |  |
| `next` | string (pattern) or null |  |  |
| `events` | list of object |  | Names sent to scripts (`onAnimationEvent`) when the clip reaches a frame. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `seconds` | number | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, faster:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "animation2D.setFrames",
  "params": {
    "id": "hero",
    "name": "walk",
    "fps": 12
  }
}
```

## animation3D

### animation3D.copyPose

**Copy a pose to another time.** Copies the keys that a clip has at one time to another time, or into another clip. With `mirror`, left and right change places: the second step of a walk is the first one in the mirror. With `move`, the keys leave the old time.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | The character: the id of the entity that its bones hang from. |
| `name` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `from` | number 0–3600 | required | Where the keys are, in seconds. |
| `to` | number 0–3600 | required | Where they shall be. |
| `toClip` | string (pattern) |  | The clip that gets the keys; default the same one. |
| `mirror` | boolean |  | Left and right change places. |
| `move` | boolean |  | Takes the keys away where they were. |
| `bones` | list of string (at most 128 characters) |  | Only the keys of these; default all, also those of the character itself. |
| `sides` | list of exactly 2 of string (at most 32 characters) |  | With `mirror`: the words for the two sides in the names; default ["left", "right"]. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `keys` | integer ≥ 0 | required | How many keys were copied. |
| `times` | list of number | required | When the clip that got them has keys now. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, the other half of a walk:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "animation3D.copyPose",
  "params": {
    "scene": "main",
    "entity": 3,
    "name": "walk",
    "from": 0,
    "to": 0.5,
    "mirror": true
  }
}
```

### animation3D.create

**Make a movement.** Adds a named clip to a character: how its bones turn over time. Give `poses`, each with a time and the bones that are not at rest then (in degrees), or `tracks` as the project file has them, or neither for a clip that stands still until it gets keys. The entity gets an AnimationPlayer if it has none; scripts play the clip with `this.entity.animation.play('walk')`. true starts again at the end, false plays once, "pingpong" plays there and back. With `over`, the name of a bone, the clip moves only that bone and all that hangs from it, and plays over what the rest of the body does: a wave while the legs walk. `play` starts it beside the other clip, and it ends by itself, or, if it repeats, with `this.entity.animation.stop(name)`. In a clip that starts again, the pose of the start is that of the end too, so it never jumps. It works for any entity with a transform, also without bones and in 2D: a door, a platform, a coin that turns.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | The character: the id of the entity that its bones hang from. |
| `name` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `duration` | number 0.001–3600 |  | Seconds that the clip takes once through; default the time of the last pose or key, or 1. |
| `loop` | boolean or any value |  |  |
| `next` | string (pattern) |  | With `loop` false: the clip that plays after this one. |
| `over` | string (at most 128 characters) |  | The bone that this clip is for. |
| `interpolation` | "smooth" \| "linear" \| "step" |  | What happens between two keys: smooth goes in a curve without corners, linear straight, step stays at a key until the next one. Default smooth. |
| `events` | list of object |  | Names sent to scripts (`onAnimationEvent`) at a time of the clip. |
| `poses` | list of object |  |  |
| `tracks` | list of object |  |  |
| `start` | boolean |  | The character starts with this clip. The first one it gets is that anyway. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `duration` | number | required |  |
| `keys` | integer ≥ 0 | required | How many keys the clip has. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a wave of the hand:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "animation3D.create",
  "params": {
    "scene": "main",
    "entity": 3,
    "name": "wave",
    "loop": false,
    "next": "idle",
    "poses": [
      {
        "time": 0.3,
        "bones": {
          "right arm": {
            "degrees": [
              0,
              0,
              150
            ]
          }
        }
      },
      {
        "time": 0.6,
        "bones": {
          "right arm": {
            "degrees": [
              0,
              0,
              120
            ]
          }
        }
      },
      {
        "time": 0.9,
        "bones": {
          "right arm": {
            "degrees": [
              0,
              0,
              150
            ]
          }
        }
      },
      {
        "time": 1.3,
        "bones": {
          "right arm": {
            "degrees": [
              0,
              0,
              0
            ]
          }
        }
      }
    ]
  }
}
```

### animation3D.delete

**Delete a movement.** Removes a clip from a character. Refused while a cinematic plays it, the character starts with it or another clip goes on with it (the message says so). When it is the only one, the AnimationPlayer goes with it.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | The character: the id of the entity that its bones hang from. |
| `name` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `settings` | list of object | required | Settings of scripts, on whoever shows the clip, that are the name of the clip, which is gone. Give them another one. |
| `scripts` | list of string | required | Script files that have the name in quotes and may play the clip; they are not changed. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### animation3D.preview

**See where a movement puts the bones.** Where the bones of a character are at some moments of a clip, in metres from where the character stands, worked out by the engine as in the game: the joint and the end of each bone, and the box around the whole body (its lowest point says whether the feet touch the ground). It also lists the keys, the names that the clip moves, and those that nobody has. The game is not touched.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | The character: the id of the entity that its bones hang from. |
| `name` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `samples` | integer 1–16 |  | How many moments, spread evenly over the clip; default 5. |
| `times` | list of number 0–3600 |  | The moments themselves, in seconds. |
| `bones` | list of string (at most 128 characters) |  | Only these bones; default all. |

Result:

| name | type | | description |
|---|---|---|---|
| `duration` | number | required |  |
| `loop` | any value | required | true, false or "pingpong". |
| `interpolation` | string | required |  |
| `keys` | list of number | required | When the clip has keys, in seconds. |
| `moves` | list of string | required | The names that its tracks move; "" is the character itself. |
| `missing` | list of string | required | Names that nobody below the character has: their tracks move nothing. |
| `poses` | list of object | required |  |
| `closes` | boolean |  | For a clip that starts again: whether it ends as it begins. If not, it jumps. |
| `next` | string |  |  |
| `over` | string |  | The bone that the clip is for: in the game nothing moves but that and what hangs from it, and the poses here show the clip alone. |
| `events` | list of object |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### animation3D.rename

**Rename a movement.** Gives a clip of a character another name, also where the character starts with it, where other clips go on with it, in cinematics, and in the settings of its script. Scripts that play it by name are listed, not changed.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | The character: the id of the entity that its bones hang from. |
| `name` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `to` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `settings` | list of object | required | Settings of scripts, on whoever shows the clip, that are the name of the clip. They were changed too. |
| `scripts` | list of string | required | Script files that have the name in quotes and may play the clip; they are not changed. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### animation3D.setKeyframes

**Change a movement key by key.** Changes the tracks of a clip as the project file has them (angles in radians), its length, how it repeats, what follows it, or its events; what is left out stays. Each track you give replaces the one of the same target and property; one without keys goes. With `stretch`, a new duration makes the whole movement slower or faster. null removes `next` and `over`. true starts again at the end, false plays once, "pingpong" plays there and back. With `over`, the name of a bone, the clip moves only that bone and all that hangs from it, and plays over what the rest of the body does: a wave while the legs walk. `play` starts it beside the other clip, and it ends by itself, or, if it repeats, with `this.entity.animation.stop(name)`.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | The character: the id of the entity that its bones hang from. |
| `name` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `duration` | number 0.001–3600 |  | Seconds that the clip takes once through. |
| `stretch` | boolean |  | With `duration`: moves all keys and events along, so that the movement takes that long. |
| `loop` | boolean or any value |  |  |
| `next` | string (pattern) or null |  |  |
| `over` | string (at most 128 characters) or null |  |  |
| `interpolation` | "smooth" \| "linear" \| "step" |  | What happens between two keys: smooth goes in a curve without corners, linear straight, step stays at a key until the next one. |
| `events` | list of object |  | Names sent to scripts (`onAnimationEvent`) at a time of the clip. |
| `tracks` | list of object |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `duration` | number | required |  |
| `times` | list of number | required | When the clip has keys now, in seconds. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, twice as fast:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "animation3D.setKeyframes",
  "params": {
    "scene": "main",
    "entity": 3,
    "name": "walk",
    "duration": 0.5,
    "stretch": true
  }
}
```

Example, the head looks around:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "animation3D.setKeyframes",
  "params": {
    "scene": "main",
    "entity": 3,
    "name": "idle",
    "tracks": [
      {
        "target": "head",
        "property": "rotation.y",
        "keys": [
          [
            0,
            0
          ],
          [
            1,
            0.4
          ],
          [
            2,
            0
          ]
        ]
      }
    ]
  }
}
```

### animation3D.setPose

**Pose a character at a time of a clip.** Puts keys into a clip that bring bones into a pose at a time: turned (degrees), moved and stretched from how they are at rest. Bones and values that are left out keep the keys they have. A bone that had no keys starts from rest at the start of the clip. null takes the keys of a bone at that time away, and `clear` those of everybody (without a pose, it deletes the moment). In a clip that starts again, its start and its end are one moment: a pose at one of them is at both.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | The character: the id of the entity that its bones hang from. |
| `name` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `time` | number 0–3600 | required | Seconds into the clip. |
| `bones` | object (any content) |  | By the name of the bone. |
| `self` | object or null |  |  |
| `clear` | boolean |  | First takes away every key that the clip has at this time. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `times` | list of number | required | When the clip has keys now, in seconds. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a step forward with the left leg:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "animation3D.setPose",
  "params": {
    "scene": "main",
    "entity": 3,
    "name": "walk",
    "time": 0,
    "bones": {
      "left leg": {
        "degrees": [
          30,
          0,
          0
        ]
      },
      "left shin": {
        "degrees": [
          -5,
          0,
          0
        ]
      }
    }
  }
}
```

### animation3D.share

**Give movements to the model.** Lets a model have the movements of a figure, so that the project has them once, however many figures there are: ten soldiers with thirty movements are no larger than one. They leave the AnimationPlayer of this figure, and those of all others that show this model and have the very same ones, and each names the model instead. Nothing looks different. A figure can still have movements of its own, which go before those of its model. To change a shared one, take it back with animation3D.unshare, change it, and share it again.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | The character: the id of the entity that its bones hang from. |
| `model` | string (pattern) |  | The mesh that gets them; default the one that bends with the bones of the figure. |
| `names` | list of string (pattern) |  | Only these; default all. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `model` | string | required |  |
| `shared` | list of string | required | The movements that the model got or had already. |
| `figures` | integer ≥ 1 | required | How many figures have them from the model now. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, all movements of a soldier:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "animation3D.share",
  "params": {
    "scene": "main",
    "entity": 3
  }
}
```

### animation3D.unshare

**Give a figure its own movements.** Copies movements that a figure has from its model (animation3D.share) into its own AnimationPlayer, where they can be changed without changing those of the other figures. Its own go before those of the model. When it has all of them itself, it does not name the model any more.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | The character: the id of the entity that its bones hang from. |
| `names` | list of string (pattern) |  | Only these; default all. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `model` | string | required |  |
| `own` | list of string | required | The movements that the figure got. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, one soldier walks in another way:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "animation3D.unshare",
  "params": {
    "scene": "main",
    "entity": 3,
    "names": [
      "walk"
    ]
  }
}
```

## api

### api.describe

**Describe the commands.** Without parameters: the list of commands you may call (name, scope, one-line summary) with the conventions that apply to all of them. With `method`: the full description of one command, with the JSON Schema of its parameters and result and examples. With `group` (the part before the dot, for example "entity"): the full descriptions of that group. With `full: true`: the full descriptions of every command you may call, in one result (the MCP tool list is built from it).

_scope `read`; works without an open project._

Parameters:

| name | type | | description |
|---|---|---|---|
| `method` | string (at most 64 characters) |  |  |
| `group` | string (at most 32 characters) |  |  |
| `full` | boolean |  |  |

Result:

| name | type | | description |
|---|---|---|---|
| `protocol` | string | required |  |
| `engineVersion` | string |  |  |
| `scopes` | list of string |  | The scopes of this session. |
| `errorCodes` | object (any content) |  | Symbolic error codes and their JSON-RPC numbers. |
| `conventions` | list of string |  |  |
| `commands` | list of object |  |  |
| `command` | object (any content) |  | One command in full. |
| `commandsInGroup` | list of object (any content) |  |  |
| `commandsInFull` | list of object (any content) |  | With `full`: every command this session may call, in full. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

## asset

### asset.add

**Add an asset.** Adds an asset to the project. A picture comes from a built-in source (see asset.builtins) or from a PNG file that the project has (picture.list; sprite.import brings one in), a mesh from a built-in source or from a model that the project has (model.import brings one in). An atlas without a `grid` (or `rects`, frames cut by hand) gets the built-in's suggested grid (and, for letters, the characters that its frames show), or the whole picture as one frame, and the frames have to fit the picture. A sound names a sound file that the project has (sound.import brings one in, sound.make needs none). A script asset names a script file that exists (write it with script.write first, or use script.write with `asset`). Components refer to assets by id.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `kind` | "atlas" \| "texture" \| "mesh" \| "sound" \| "script" | required | atlas: an image cut into frames (sprites); texture: an image for meshes; mesh: 3D geometry; sound: an effect, music or ambience; script: a gameplay script. |
| `source` | string (at most 128 characters) | required |  |
| `grid` | object |  | How an atlas image is cut into frames: frame i is at column i mod columns and row i div columns. |
| `rects` | list of list of exactly 4 of integer 0–4095 |  | Frames cut by hand, instead of a grid: frame i is the i-th rectangle [x, y, width, height] in the pixels of the picture. |
| `repeat` | boolean |  | Textures only: repeat (wrap) the image when UVs go past 1; default true. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string | required |  |
| `handle` | integer ≥ 1 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, the built-in hero art as an atlas:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "asset.add",
  "params": {
    "id": "hero",
    "kind": "atlas",
    "source": "builtin:hero"
  }
}
```

### asset.builtins

**List the built-in art and meshes.** The art and meshes that come with the engine, which asset kinds each can back, its size, and (for images) the grid that cuts it into frames. Use asset.add with one of these sources; sprite.import brings in a PNG file of your own. The sounds that come with it are in sound.presets.

_scope `read`; works without an open project._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `builtins` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### asset.list

**List assets.** Lists the assets of the project. `handle` is the number the engine uses for the asset (its position in the list plus one). For sprite sheets it gives the number of frames and the names of the clips; sprite.get has the rest. For sounds it gives their length; sound.list has the rest.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `kind` | "atlas" \| "texture" \| "mesh" \| "sound" \| "script" |  | atlas: an image cut into frames (sprites); texture: an image for meshes; mesh: 3D geometry; sound: an effect, music or ambience; script: a gameplay script. |

Result:

| name | type | | description |
|---|---|---|---|
| `assets` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### asset.remove

**Remove an asset.** Removes an asset. Refused (and nothing changes) if a component still uses it: the message names where. Handles of the assets after it move up by one. A picture, a model or a sound file that no other asset uses goes with it. For a script asset the file stays unless `deleteFile` is true. For a sound, `scripts` names the scripts that have its id in quotes and may play it: they need a change.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `deleteFile` | boolean |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `scripts` | list of string |  | For sounds: scripts that have the id in quotes. They are not changed. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### asset.rename

**Rename an asset.** Gives an asset another id and changes every component (of entities and prefabs), scene, character, dialogue and texture that names it. The asset keeps its place in the list and its handle. A script file keeps its path. Scripts play sounds by their ids and are not changed: `scripts` names those that have the old one in quotes.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `to` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `updated` | integer ≥ 0 | required | How many components, scenes, characters and lines of dialogues were changed with it. |
| `scripts` | list of string |  | For sounds: scripts that have the id in quotes. They are not changed. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a better name for the player art:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "asset.rename",
  "params": {
    "id": "hero",
    "to": "player"
  }
}
```

### asset.update

**Change an asset.** Changes the source, the cut (atlases: `grid`, or `rects` for frames cut by hand), `repeat` or `detail` (textures; `detail: false` takes it away) of an asset. A new cut replaces the old one; sprite.slice works one out from the size of the picture. Frames that components use must still exist, the source must be a picture (a file of the project or a built-in) or a mesh as the kind asks, and the frames must lie inside the picture: the change is refused otherwise. The length of a sound file is measured anew. A picture or a sound file that is no longer used stays in the project (picture.delete, sound.delete).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `source` | string (at most 128 characters) |  |  |
| `grid` | object |  | How an atlas image is cut into frames: frame i is at column i mod columns and row i div columns. |
| `rects` | list of list of exactly 4 of integer 0–4095 |  | Frames cut by hand, instead of a grid: frame i is the i-th rectangle [x, y, width, height] in the pixels of the picture. |
| `repeat` | boolean |  |  |
| `detail` | object or boolean |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

## character

### character.create

**Add a person, an animal or a creature.** Adds a low-poly 3D character that can stand, walk, run and jump: a person (also: fall, wave) or a four-legged animal, a fox unless its colours say otherwise (also: sit). Or a creature: a shape with two eyes on one bone that breathes, to build on with skeleton.addBone and skeleton.attach. It is made of bones, simple shapes and clips, all in the project, so everything about it can be changed: skeleton.query shows its bones, skeleton.attach adds a hat or a sword, animation3D.setPose changes a movement, mesh.setGeometry a shape (for all characters that share it). With `player` it is moved by the keys, the stick or the finger: it gets a box to collide with, a CharacterController3D and a small script that shows the movement that fits. It needs something to stand on, and a camera that follows it (`camera`). Without, it stands there and plays its first clip; scripts play the others (`entity.animation.play`).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `kind` | "person" \| "animal" \| "creature" | required |  |
| `name` | string (at most 128 characters) |  | Default "Person", "Fox" or "Creature". |
| `position` | list of exactly 3 of number -10000–10000 |  | Where its feet are; default [0, 0, 0]. |
| `facing` | number -3600–3600 |  | Degrees about the vertical: 0 (the default) looks to -z, away from the usual camera, and 180 looks into it. |
| `height` | number 0.1–100 |  | Metres; default 1.7 for a person, 0.85 for an animal, up to the tips of its ears, and 0.9 for a creature. |
| `colors` | object (any content) |  | Other colours for its parts. A person has skin, hair, top, trousers, shoes, eyes; an animal has fur, belly, dark (legs, eyes, nose); a creature has body, eyes. |
| `player` | boolean |  | Whether the player moves it; default false. |
| `camera` | boolean |  | Whether the camera of the scene follows it, from behind and above (Camera3D `follow`, `offset` and `lookOffset`); default false. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | integer ≥ 1 | required |  |
| `name` | string | required |  |
| `bones` | object (any content) | required | The entity id of each new bone, by its name. |
| `clips` | list of string | required | Its movements. |
| `meshes` | list of string | required | The mesh assets it is made of; characters of one kind share them. |
| `script` | string |  | The file of the script that chooses the movements of a `player`. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, the hero of the game:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "character.create",
  "params": {
    "scene": "main",
    "kind": "person",
    "name": "Hero",
    "player": true,
    "camera": true,
    "colors": {
      "top": "#c03040"
    }
  }
}
```

Example, a grey wolf that looks into the camera:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "character.create",
  "params": {
    "scene": "main",
    "kind": "animal",
    "name": "Wolf",
    "facing": 180,
    "height": 1.1,
    "colors": {
      "fur": "#7c8088"
    }
  }
}
```

## cinematic

### cinematic.create

**Create a cinematic.** Adds a scene that plays by itself: on tracks, with cameras, movements, clips, texts, sounds and events. While it plays, the player and the scripts of the scene stand still. Whoever skips it finds the game exactly as whoever watched it to the end. Without a camera track the camera of the scene is seen. It plays when the game comes into the scene ("opens"), from a dialogue ("[cinematic the-bridge]") or from a script (cinematics.play("the-bridge")).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | The id of a cinematic: lower-case letters, digits, "-" and "_". |
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `seconds` | number 0.1–600 | required | How long it is, in seconds. |
| `name` | string (at most 128 characters) |  | A name of 1 to 128 characters. |
| `opens` | boolean |  | It plays when the game comes into its scene. |
| `once` | string (at most 32 characters) |  | A variable that is true or false. It is set at the end, and after that the cinematic does not open its scene again. |
| `skippable` | boolean |  | false: nobody can skip it. Otherwise the first press shows the hint and the second one skips. |
| `skipHint` | integer 1–4294967295 |  | An entity that is only seen after the first press, for example a text "Press again to skip". |
| `hud` | boolean |  | What the game shows on the screen stays there while it plays. |
| `bars` | number 0–0.8 |  | Black bars above and below: how much of the height they take, both together. 0.2 is a usual size. |
| `next` | object |  |  |
| `markers` | list of object |  | Moments with a name, for the people who make it. |
| `tracks` | list of object (any content) |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, six seconds with two shots, a line of text, and a door that is open afterwards:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "cinematic.create",
  "params": {
    "id": "the-bridge",
    "scene": "main",
    "seconds": 6,
    "opens": true,
    "tracks": [
      {
        "id": "camera",
        "type": "camera",
        "shots": [
          {
            "time": 0,
            "keys": [
              {
                "time": 0,
                "centre": [
                  0,
                  0
                ]
              },
              {
                "time": 3,
                "centre": [
                  80,
                  0
                ],
                "zoom": 2
              }
            ]
          },
          {
            "time": 3,
            "blend": 0.5,
            "keys": [
              {
                "time": 0,
                "centre": [
                  200,
                  -40
                ]
              }
            ]
          }
        ]
      },
      {
        "id": "words",
        "type": "text",
        "entity": 7,
        "items": [
          {
            "time": 0.5,
            "seconds": 2,
            "text": "The bridge was long."
          }
        ]
      },
      {
        "id": "events",
        "type": "event",
        "items": [
          {
            "time": 5,
            "type": "set",
            "var": "bridge_seen",
            "value": true
          }
        ]
      }
    ]
  }
}
```

### cinematic.delete

**Delete a cinematic.** Removes a cinematic. Refused (and nothing changes) while a dialogue plays it: the message names where. `scripts` lists the scripts that may play it.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | The id of a cinematic: lower-case letters, digits, "-" and "_". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `scripts` | list of string | required | Script files that have the id in quotes and may play it. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### cinematic.get

**Read a cinematic.** The whole cinematic as it stands in the project, with all of its tracks, and what plays it.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | The id of a cinematic: lower-case letters, digits, "-" and "_". |

Result:

| name | type | | description |
|---|---|---|---|
| `cinematic` | object (any content) | required |  |
| `playedBy` | list of string | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### cinematic.list

**List the cinematics.** Lists the scenes that play by themselves, with their length, their tracks and what plays them. cinematic.get reads one as a whole.

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `cinematics` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### cinematic.removeTrack

**Remove a track of a cinematic.** Takes a track with everything on it out of a cinematic.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | The id of a cinematic: lower-case letters, digits, "-" and "_". |
| `track` | string (pattern) | required | The id of a track, unique in its cinematic. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### cinematic.setTrack

**Add or replace a track of a cinematic.** Writes one track as a whole: a new one, or the one with the same id, which it replaces. The items need not be in order. `before` puts it in front of another track; a new one goes to the end. When two tracks change the same thing, the later one counts.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | The id of a cinematic: lower-case letters, digits, "-" and "_". |
| `track` | object (any content) | required | A track: {"id", "type", "name"?} and what its type needs. All times are seconds from the beginning of the cinematic, but the keys of a shot count from the shot. At most 500 items. camera: {"shots": [{"time", "name"?, "blend"? (seconds in which the picture goes over from the shot before; without it a cut), "follow"? (an entity id: the places are seen from it), "shake"?: {"strength", "speed"?}, "interpolation"?, "keys": [...]}]}; a key of a 2D game is {"time", "centre": [x, y], "zoom"?, "rotation"?}, one of a 3D game {"time", "eye": [x, y, z], "target": [x, y, z], "fovY"? (degrees), "roll"?}; a 2D + 3D game also says "view": "2d" or "3d". move: {"entity", "interpolation"?, "keys": [{"time", "position"?, "rotation"? (radians; three angles in 3D), "scale"?}]}. clip: {"entity", "items": [{"time", "clip", "speed"?, "blend"?}]}. text: {"entity" (one with Text2D), "speaker"? (another one, for the name), "items": [{"time", "seconds", "who"? (a character of the story), "text"}]}. sound: {"items": [{"time", "sound", "as"?: "sound" \| "music" \| "ambience", "volume"?, "fade"?, "entity"?}]}; music without "sound" is silence. show: {"entity", "items": [{"time", "visible"}]}. look: {"interpolation"?, "keys": [{"time", "fade"?, "fadeColor"?, "glow"?, "grain"?, "vignette"?, "clearColor"?, "fogColor"?, "fogNear"?, "fogFar"?, "light"?, "sun"?, "ambient"?, "ground"?}]}. event: {"items": [{"time", "type": "event", "name"} or {"time", "type": "set" or "add", "var", "value"}]}. "interpolation" is "smooth" (as if left out), "linear" or "step". |
| `before` | string (pattern) |  | The id of a track, unique in its cinematic. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `created` | boolean | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, somebody walks across the bridge:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "cinematic.setTrack",
  "params": {
    "id": "the-bridge",
    "track": {
      "id": "walk",
      "type": "move",
      "entity": 2,
      "interpolation": "linear",
      "keys": [
        {
          "time": 0,
          "position": [
            0,
            0
          ]
        },
        {
          "time": 4,
          "position": [
            160,
            0
          ]
        }
      ]
    }
  }
}
```

### cinematic.update

**Change the settings of a cinematic.** Changes the length of a cinematic, when it plays, how it is skipped, its bars, its markers and where the game goes on after it. What is left out stays, and null takes it away. Its tracks are written with cinematic.setTrack.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | The id of a cinematic: lower-case letters, digits, "-" and "_". |
| `seconds` | number 0.1–600 |  | How long it is, in seconds. |
| `name` | string (at most 128 characters) or null |  |  |
| `opens` | boolean or null |  |  |
| `once` | string (at most 32 characters) or null |  |  |
| `skippable` | boolean or null |  |  |
| `skipHint` | integer 1–4294967295 or null |  |  |
| `hud` | boolean or null |  |  |
| `bars` | number 0–0.8 or null |  |  |
| `next` | object or null |  |  |
| `markers` | list of object or null |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, black bars, and only once:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "cinematic.update",
  "params": {
    "id": "the-bridge",
    "bars": 0.2,
    "once": "bridge_seen"
  }
}
```

## commands

### commands.batch

**Run several commands as one change.** Runs commands that edit the project (and reads) in order as ONE change: all of them are applied or none, the whole project is validated once at the end, and it makes one revision (one undo step). Inside a batch each command sees the changes of the ones before it. A batch cannot hold commands that act outside the project (open, save, run, test) or another batch. Use `ifRevision` and `dryRun` here, not on the commands inside. At most 200 commands.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`; may need a person to approve._

Parameters:

| name | type | | description |
|---|---|---|---|
| `commands` | list of object | required |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |
| `confirmation` | string (at most 64 characters) |  | The id of a confirmation a person approved for this exact call (see CONFIRMATION_REQUIRED). |

Result:

| name | type | | description |
|---|---|---|---|
| `results` | list of object (any content) | required | The result of each command, in order (without their own revision). |
| `count` | integer 0–200 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, add a scene and an entity in it:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "commands.batch",
  "params": {
    "commands": [
      {
        "method": "scene.create",
        "params": {
          "id": "level2",
          "name": "Level 2"
        }
      },
      {
        "method": "entity.create",
        "params": {
          "scene": "level2",
          "name": "Hero",
          "components": {
            "Transform2D": {
              "position": [
                32,
                32
              ]
            }
          }
        }
      }
    ]
  }
}
```

## component

### component.get

**Get components.** Returns the components of an entity, or one component when `name` is given.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `name` | "Transform2D" \| "Transform3D" \| "Tags" \| "SpriteRenderer" \| "SpriteAnimator" \| "Tilemap2D" \| "Parallax2D" \| "Text2D" \| "DialoguePlayer" \| "Camera2D" \| "Collider2D" \| "CharacterController2D" \| "MeshRenderer" \| "Camera3D" \| "Light" \| "ParticleEmitter" \| "Trail" \| "Body3D" \| "Collider3D" \| "CharacterController3D" \| "AnimationPlayer" \| "Bone" \| "SoundSource" \| "Script" |  | A component name. |

Result:

| name | type | | description |
|---|---|---|---|
| `components` | object (any content) | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### component.remove

**Remove a component.** Removes a component from an entity. Refused if another component needs it (a sprite needs its Transform2D).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `name` | "Transform2D" \| "Transform3D" \| "Tags" \| "SpriteRenderer" \| "SpriteAnimator" \| "Tilemap2D" \| "Parallax2D" \| "Text2D" \| "DialoguePlayer" \| "Camera2D" \| "Collider2D" \| "CharacterController2D" \| "MeshRenderer" \| "Camera3D" \| "Light" \| "ParticleEmitter" \| "Trail" \| "Body3D" \| "Collider3D" \| "CharacterController3D" \| "AnimationPlayer" \| "Bone" \| "SoundSource" \| "Script" | required | A component name. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### component.set

**Set a component.** Adds a component to an entity or changes it. By default `value` is a merge patch: the keys you give replace the old values and `null` removes a key, so {"name":"Transform2D","value":{"position":[10,20]}} moves an entity and keeps its rotation and scale. With `replace` the component becomes exactly `value`. Tags is a list and is always replaced. The whole project is validated when the change is committed (a sprite needs a Transform2D, an atlas must exist, …).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `name` | "Transform2D" \| "Transform3D" \| "Tags" \| "SpriteRenderer" \| "SpriteAnimator" \| "Tilemap2D" \| "Parallax2D" \| "Text2D" \| "DialoguePlayer" \| "Camera2D" \| "Collider2D" \| "CharacterController2D" \| "MeshRenderer" \| "Camera3D" \| "Light" \| "ParticleEmitter" \| "Trail" \| "Body3D" \| "Collider3D" \| "CharacterController3D" \| "AnimationPlayer" \| "Bone" \| "SoundSource" \| "Script" | required | A component name. |
| `value` | object (any content) or list of any value | required |  |
| `replace` | boolean |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `created` | boolean | required |  |
| `value` | any value | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, move an entity:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "component.set",
  "params": {
    "scene": "main",
    "entity": 3,
    "name": "Transform2D",
    "value": {
      "position": [
        64,
        96
      ]
    }
  }
}
```

Example, tag an entity:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "component.set",
  "params": {
    "scene": "main",
    "entity": 3,
    "name": "Tags",
    "value": [
      "coin"
    ]
  }
}
```

## dialogue

### dialogue.createPlayer

**Create what shows a dialogue.** Adds an entity with a DialoguePlayer to a scene, with everything that it shows as children, laid out for the size of the picture: `Box`, `Name`, `Line`, `Next` and `Choice 1` to `Choice 6`, and with the layout "stage" (the default, for visual novels) a `Background` and characters at `Left`, `Middle` and `Right`; with "box" there is only the box over the running game, with the `Face` of whoever speaks. They are ordinary entities: move, scale and tint them as you like; the names say what they are for. The box and the buttons are a new picture of the project that can be painted over. Confirm, interact, jump or a tap go on. The built-in letters are added if the project has no sheet with a font.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `dialogue` | string (pattern) |  | What it plays. Without one, a script says it: entity.dialogue.play("intro"). |
| `name` | string (at most 128 characters) |  | The name of the entity; default "Dialogue". |
| `layout` | "stage" \| "box" |  | stage: backgrounds and characters fill the screen. box: a text box over the game. |
| `autoplay` | boolean |  | Whether it starts with the scene; default true. With false a script starts it. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `children` | object (any content) | required | The ids of the children by their names. |
| `addedAssets` | list of string | required | Assets that were added for it. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a visual novel:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "dialogue.createPlayer",
  "params": {
    "scene": "main",
    "dialogue": "intro"
  }
}
```

Example, a box for the talks of an adventure:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "dialogue.createPlayer",
  "params": {
    "scene": "village",
    "layout": "box",
    "autoplay": false
  }
}
```

### dialogue.delete

**Delete a dialogue.** Removes a dialogue. Refused (and nothing changes) while an entity plays it or another dialogue goes there: the message names them. Its characters stay (dialogue.deleteCharacter).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A dialogue id: lower-case letters, digits, "-" and "_". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `scripts` | list of string | required | Script files that have the id in quotes and may play it. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### dialogue.deleteCharacter

**Delete a character.** Removes a character of the story; the sheet stays. Refused (and nothing changes) while a dialogue or a cinematic has lines for the character.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A character id: lower-case letters, digits, "-" and "_". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### dialogue.list

**List the dialogues and characters.** Lists the dialogues of the project with their size and who plays them, and the characters who speak in them, with their sheets and faces. dialogue.read gives the text of one.

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `dialogues` | list of object | required |  |
| `characters` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### dialogue.read

**Read a dialogue as text.** Returns a dialogue as plain text, or with `passage` only that part, in the form that dialogue.write takes. One line is one step. `Mia: Hello!` says it, `Mia (happy): Hello!` with a face (a clip of the sheet), and a line without a name is told by nobody. `- Yes, please! -> tea` is a choice that goes to a passage; without an arrow the indented lines below it are done, and then it goes on. `- [if coins >= 3] Buy it` is only offered then. `== tea` starts a passage, `-> tea` goes there, `-> other-dialogue/tea` too. `[background garden]`, `[show mia happy left]`, `[hide mia]`, `[hide all]`, `[set has_key]`, `[set coins 5]`, `[set name "Zoe"]`, `[add coins -1]`, `[if has_key and coins < 3] -> gate` (or with indented lines below, and `[else]`), `[sound bell]` plays a sound of the project once, `[music calm]` changes the music (`[music calm 3]` within 3 seconds, `[music none]` ends it), `[event open-door]` (scripts get onDialogueEvent), `[wait 0.5]`, `[scene level-2]` (`[scene cave at Door]`: the player comes in at the thing of that name), `[save]` keeps the game, and whoever goes on with it goes on behind this line (`[save at Lantern]`: and stands there), `[end]`. `# ...` is a note. `{coins}` in words shows a game variable; scripts read and set the same ones with `vars`, and every one has to be declared (variable.set, or `fillIn` of dialogue.write). A backslash in front of a character takes its meaning away, for example `Warning\: a storm`.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A dialogue id: lower-case letters, digits, "-" and "_". |
| `passage` | string (pattern) |  | A passage of the dialogue. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string | required |  |
| `text` | string | required |  |
| `passages` | list of string | required | All passages of the dialogue, in order. The first is the start. |
| `warnings` | list of object | required | What can be played but is hardly meant, by line of this text. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### dialogue.rename

**Rename a dialogue.** Gives a dialogue another id and changes the players and the arrows of other dialogues that name it. Scripts are not changed; the result lists those that may name it.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A dialogue id: lower-case letters, digits, "-" and "_". |
| `to` | string (pattern) | required | A dialogue id: lower-case letters, digits, "-" and "_". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `updated` | integer ≥ 0 | required | How many players and arrows were changed with it. |
| `scripts` | list of string | required | Script files that have the id in quotes; they are not changed. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### dialogue.setCharacter

**Create or change a character.** Sets the name, the colour of the name, the sheet and the voice of a character of the story; what is left out stays, and null takes one of them away. A character that is not there yet is created. The clips of the sheet are the character's faces: `normal` (or else the first clip) is the usual one, and a clip `happy-talk` plays while the words of a happy line are written.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A character id: lower-case letters, digits, "-" and "_". |
| `name` | string (at most 64 characters) |  | What stands above the words. {name} in it shows a game variable. Default for a new character: the id with a capital letter. |
| `color` | string (pattern) or null |  |  |
| `atlas` | string (pattern) or null |  |  |
| `voice` | string (pattern) or null |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `created` | boolean | required |  |
| `name` | string | required |  |
| `faces` | list of string | required | The clips of the sheet. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, gives Mia a sheet and a colour:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "dialogue.setCharacter",
  "params": {
    "id": "mia",
    "atlas": "mia",
    "color": "#ffb3c7"
  }
}
```

### dialogue.write

**Write a dialogue as text.** Creates a dialogue, or replaces it, from plain text. One line is one step. `Mia: Hello!` says it, `Mia (happy): Hello!` with a face (a clip of the sheet), and a line without a name is told by nobody. `- Yes, please! -> tea` is a choice that goes to a passage; without an arrow the indented lines below it are done, and then it goes on. `- [if coins >= 3] Buy it` is only offered then. `== tea` starts a passage, `-> tea` goes there, `-> other-dialogue/tea` too. `[background garden]`, `[show mia happy left]`, `[hide mia]`, `[hide all]`, `[set has_key]`, `[set coins 5]`, `[set name "Zoe"]`, `[add coins -1]`, `[if has_key and coins < 3] -> gate` (or with indented lines below, and `[else]`), `[sound bell]` plays a sound of the project once, `[music calm]` changes the music (`[music calm 3]` within 3 seconds, `[music none]` ends it), `[event open-door]` (scripts get onDialogueEvent), `[wait 0.5]`, `[scene level-2]` (`[scene cave at Door]`: the player comes in at the thing of that name), `[save]` keeps the game, and whoever goes on with it goes on behind this line (`[save at Lantern]`: and stands there), `[end]`. `# ...` is a note. `{coins}` in words shows a game variable; scripts read and set the same ones with `vars`, and every one has to be declared (variable.set, or `fillIn` of dialogue.write). A backslash in front of a character takes its meaning away, for example `Warning\: a storm`. A name that speaks for the first time becomes a character (`newCharacters`); it gets the sheet with the same id if there is one, otherwise dialogue.setCharacter gives it one. If a line is wrong nothing is changed and the message says which lines and what to write instead. dialogue.createPlayer makes the entity that shows the dialogue in a scene.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A dialogue id: lower-case letters, digits, "-" and "_". |
| `text` | string (at most 400000 characters) | required | The dialogue, with line breaks. |
| `keepOthers` | boolean |  | The passages in the text take the place of those with the same names, or are added at the end; all others stay. Default false: the text is the whole dialogue. |
| `fillIn` | list of "passages" \| "pictures" \| "sounds" \| "variables" |  | What the text names and is not there yet is made instead of being a mistake. "passages": empty ones, to be written later. "variables": the game variables that the text sets are declared, with the type that it uses them as. "pictures": plain drawings of the people who are shown, with every face that they make, and of the backgrounds. They are drawn from the names, so that a story can be played before it has any art: a place looks like a room, a town, a beach, a forest, mountains or a garden, and its clips like night, evening, rain or snow. Bring in a better one with sprite.import and `replace`. A plain picture that nobody changed gets the clips that it lacks. "sounds": those that the engine has under these names (sound.presets lists them, for example calm, mystery, bell and door). |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `created` | boolean | required |  |
| `passages` | integer ≥ 1 | required |  |
| `newCharacters` | list of object | required |  |
| `newVariables` | list of object | required | The variables that `fillIn` declared. |
| `drawn` | list of string | required | The sheets that `fillIn` drew. |
| `newSounds` | list of string | required | The sounds of the engine that `fillIn` brought in. |
| `warnings` | list of object | required | What can be played but is hardly meant. Line 0 is about the whole dialogue. |
| `players` | list of string | required | The entities that play it. Empty: dialogue.createPlayer makes one, or a script plays it. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a short talk with a choice:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "dialogue.write",
  "params": {
    "id": "intro",
    "text": "== start\nMia: You came! Tea?\n- Yes, please! -> tea\n- Only water.\n  Mia (sad): Oh. All right.\n\n== tea\n[set had_tea]\nMia (happy): Here you are.\n",
    "fillIn": [
      "variables"
    ]
  }
}
```

Example, changes one passage of a long story:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "dialogue.write",
  "params": {
    "id": "intro",
    "keepOthers": true,
    "text": "== tea\nMia (happy): Careful, it is hot.\n"
  }
}
```

Example, a story that has no pictures yet, with plain ones:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "dialogue.write",
  "params": {
    "id": "storm",
    "text": "[background harbour storm]\n[show captain]\nCaptain (worried): The ropes!\n",
    "fillIn": [
      "pictures"
    ]
  }
}
```

## entity

### entity.create

**Create an entity.** Adds an entity to a scene and returns its id (ids are assigned by the project and start at 1; the number of a deleted entity is not given out again while the project stays loaded). `components` are given by name, for example {"Transform2D":{"position":[32,32]},"SpriteRenderer":{"atlas":"hero"}}. A child needs a `parent` that exists in the same scene. Use commands.batch to create several entities as one change.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (at most 128 characters) | required | A name of 1 to 128 characters. |
| `parent` | integer 1–4294967295 |  | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `components` | object (any content) |  | Components by name. Names: Transform2D, Transform3D, Tags, SpriteRenderer, SpriteAnimator, Tilemap2D, Parallax2D, Text2D, DialoguePlayer, Camera2D, Collider2D, CharacterController2D, MeshRenderer, Camera3D, Light, ParticleEmitter, Trail, Body3D, Collider3D, CharacterController3D, AnimationPlayer, Bone, SoundSource, Script. Each value follows the schema that project.schema shows for that name; the whole project is validated when the change is committed. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a coin:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "entity.create",
  "params": {
    "scene": "main",
    "name": "Coin",
    "components": {
      "Transform2D": {
        "position": [
          100,
          120
        ]
      },
      "SpriteRenderer": {
        "atlas": "coin"
      }
    }
  }
}
```

Example, a 3D crate:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "entity.create",
  "params": {
    "scene": "main",
    "name": "Crate",
    "components": {
      "Transform3D": {
        "position": [
          0,
          0.5,
          0
        ]
      },
      "MeshRenderer": {
        "mesh": "cube",
        "texture": "crate"
      }
    }
  }
}
```

### entity.delete

**Delete an entity.** Deletes an entity and its descendants. If something else still refers to a deleted entity (a camera that follows it, a cinematic that moves it, a chapter that begins there) the change is refused and nothing is deleted.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `removed` | list of integer 1–4294967295 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### entity.duplicate

**Duplicate an entity.** Copies an entity with all its descendants into the same scene, under the same parent. The copies get new ids. Links among the copies point to the copies (a copied child is under the copied parent, a camera that follows a copied entity follows its copy); links to entities that were not copied stay as they were. The copy of `id` is named like the original with " copy" added; its descendants keep their names. Returns the id of the copy of `id` and every pair of original and copy. One change: one undo removes all the copies.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `copies` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, duplicate a coin:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "entity.duplicate",
  "params": {
    "scene": "main",
    "id": 5
  }
}
```

### entity.get

**Get an entity.** Returns one entity with all of its components. Use entity.list to find ids, and component.get when you only need one component.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |

Result:

| name | type | | description |
|---|---|---|---|
| `entity` | object (any content) | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### entity.group

**Put entities into a group.** Makes an entity in the middle of others and puts them below it, so that they move, turn and scale together. Everything stays where it is. The entities must have the same parent; the group takes their place under it. Returns the id of the group.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `ids` | list of integer 1–4294967295 | required |  |
| `name` | string (at most 128 characters) | required | A name of 1 to 128 characters. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a row of coins:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "entity.group",
  "params": {
    "scene": "main",
    "ids": [
      5,
      6,
      7
    ],
    "name": "Coins"
  }
}
```

### entity.insert

**Insert copied entities.** Puts a set of entities into a scene, as entity.get returns them: what was copied from this scene or another one. They get new ids. An `id` in the list only says who is whose `parent`, and who a camera follows, within the list: a parent that is not in the list is left out, or is `parent` when that is given, and a camera that follows somebody who is not in the list follows nobody. Returns every pair of id in the list and new id. One change: one undo removes all of them.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entities` | list of object | required |  |
| `parent` | integer 1–4294967295 |  | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `copies` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a post with a lamp on it:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "entity.insert",
  "params": {
    "scene": "main",
    "entities": [
      {
        "id": 1,
        "name": "Post",
        "components": {
          "Transform2D": {
            "position": [
              40,
              80
            ]
          }
        }
      },
      {
        "id": 2,
        "name": "Lamp",
        "parent": 1,
        "components": {
          "Transform2D": {
            "position": [
              0,
              -20
            ]
          }
        }
      }
    ]
  }
}
```

### entity.list

**List entities.** Lists the entities of a scene (id, name, parent, tags, component names), optionally only those with a name containing `name`, a tag, a component (`has`) or a parent. At most `limit` per call (default 100); when `next` is given, call again with `after` set to it.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (at most 128 characters) |  | Part of the name (case-insensitive). |
| `tag` | string (at most 64 characters) |  |  |
| `has` | "Transform2D" \| "Transform3D" \| "Tags" \| "SpriteRenderer" \| "SpriteAnimator" \| "Tilemap2D" \| "Parallax2D" \| "Text2D" \| "DialoguePlayer" \| "Camera2D" \| "Collider2D" \| "CharacterController2D" \| "MeshRenderer" \| "Camera3D" \| "Light" \| "ParticleEmitter" \| "Trail" \| "Body3D" \| "Collider3D" \| "CharacterController3D" \| "AnimationPlayer" \| "Bone" \| "SoundSource" \| "Script" |  | A component name. |
| `parent` | integer 1–4294967295 |  | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `limit` | integer 1–500 |  |  |
| `after` | integer 1–4294967295 |  | An entity id (unique within its scene; not given out again while the project stays loaded). |

Result:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entities` | list of object | required |  |
| `total` | integer ≥ 0 | required | How many entities match. |
| `next` | integer 1–4294967295 |  | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### entity.update

**Rename or move an entity.** Renames an entity or changes its parent (`null` makes it a root entity). An entity cannot be moved under itself or its own descendants. The clips of a character find its bones and parts by their names, and a story the thing at which the player comes in: they go on finding one that is renamed.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `name` | string (at most 128 characters) |  | A name of 1 to 128 characters. |
| `parent` | integer 1–4294967295 or null |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

## history

### history.list

**List the changes made.** The changes made to the open project, oldest first, with the revision each made and who made it. `undoDepth` is how many of them history.undo can revert for you: your own, or everything for the person whose project it is.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `limit` | integer 1–200 |  | How many of the newest changes (default 50). |

Result:

| name | type | | description |
|---|---|---|---|
| `entries` | list of object | required |  |
| `undoDepth` | integer ≥ 0 | required |  |
| `redoDepth` | integer ≥ 0 | required |  |
| `dirty` | boolean | required |  |
| `nextUndo` | string |  |  |
| `nextRedo` | string |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### history.redo

**Redo.** Repeats the last change that you have undone (or `steps` of them). A new change of yours after an undo ends your redo line; changes of others do not, unless they worked on the same place.

_scope `edit`; changes the project (or its files)._

Parameters:

| name | type | | description |
|---|---|---|---|
| `steps` | integer 1–100 |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |

Result:

| name | type | | description |
|---|---|---|---|
| `redone` | list of string | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |

### history.undo

**Undo.** Reverts your last change (or your last `steps` changes) in one new revision, also when others have changed the project since: what they did stays. A batch counts as one change. Refused if somebody else has worked on the same place afterwards, or if the result would be an invalid project. You cannot undo the changes of others; only the person whose project it is can, and for them undo goes back through all changes in the order they were made.

_scope `edit`; changes the project (or its files)._

Parameters:

| name | type | | description |
|---|---|---|---|
| `steps` | integer 1–100 |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |

Result:

| name | type | | description |
|---|---|---|---|
| `undone` | list of string | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |

## language

### language.add

**Add a language.** Adds a language to the game. All its texts are missing then: language.lines lists them, and language.translate fills them in.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A language tag in small letters: "fr", "de", "pt-br". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `missing` | integer ≥ 0 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, french:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "language.add",
  "params": {
    "id": "fr"
  }
}
```

### language.lines

**List the texts of a language.** Lists the texts of the game with what a language has for them, in the order of the story: who says it, where it is, the words and their translation. Without `state` only those that are open: missing, changed or too long. At most `limit` per call (default 200); when `next` is given, call again with `after` set to it.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A language tag in small letters: "fr", "de", "pt-br". |
| `state` | "open" \| "missing" \| "changed" \| "long" \| "done" \| "all" |  | "open" (the default) is missing, changed or long. |
| `find` | string (at most 100 characters) |  | Words in the text, in its translation, in the name of the speaker or in the place (case-insensitive). |
| `limit` | integer 1–500 |  |  |
| `after` | string (at most 201 characters) |  | What the text is found by: the id of a line or a choice, or its place, such as "@scene/hill/12" or "@character/mia" (language.lines gives it). |

Result:

| name | type | | description |
|---|---|---|---|
| `lines` | list of object | required |  |
| `total` | integer ≥ 0 | required | How many match. |
| `next` | string |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### language.list

**List the languages of the game.** Lists the languages of the game with how much of each is there. `missing` texts are shown in the language of the project, `changed` ones have other words there than those that were translated, and for `long` ones the game has no room, so the original is shown. `gone` counts what belongs to no text any more (language.tidy), and `letters` has the letters that no font of the game can show. language.lines gives the texts themselves.

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `texts` | integer ≥ 0 | required | How many texts the game has. |
| `languages` | list of object | required |  |
| `original` | string |  | The language that the project is written in, if somebody has said it. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### language.original

**Say which language the project is written in.** Says in which language the texts of the project itself are written. A published game offers it by its name beside the translations.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A language tag in small letters: "fr", "de", "pt-br". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### language.remove

**Remove a language.** Removes a language with everything that was translated into it. The recordings stay in the project.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A language tag in small letters: "fr", "de", "pt-br". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `lines` | integer ≥ 0 | required | How many texts went with it. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### language.tidy

**Remove what is no longer needed from a language.** Removes the translations whose texts are not in the game any more. Do it when the story is settled: a text that comes back would find its translation.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A language tag in small letters: "fr", "de", "pt-br". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `removed` | integer ≥ 0 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### language.translate

**Translate texts.** Writes translations, by the keys that language.lines gives; null takes one away. `{name}` in a text is a game variable or a value and has to stay as it is; `lost` lists the texts whose translation shows fewer or others than the original. Giving the same words again says that a changed text is right as it is. When the game may have other words by now than those that were translated, give `{ "text": …, "of": … }` with the words that were: then the text counts as changed, and not as done.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A language tag in small letters: "fr", "de", "pt-br". |
| `lines` | object (any content) | required | Key to translation, at most 500 in one call. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `open` | integer ≥ 0 | required | How many texts are still missing, changed or too long. |
| `lost` | list of string |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, two lines:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "language.translate",
  "params": {
    "id": "fr",
    "lines": {
      "hello.a3f2k": "Bonjour !",
      "@character/king": "Le roi"
    }
  }
}
```

## look

### look.list

**List the looks and the particles.** The looks that come with the engine (look.set gives one to the project or to a scene) and the particles that are ready to use (particles.add puts them into a scene).

_scope `read`; works without an open project._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `looks` | list of object | required |  |
| `particles` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### look.set

**Change how a scene looks.** Changes how the pictures of a scene look, or, without `scene`, those of every scene that does not say anything else. Nothing of it changes how the game plays. `look` is a merge patch with a `preset` ("modern": as fine as the window, smooth textures, light on every pixel and soft shadows; "ps1": coarse pixels, textures that swim, corners that jump and few colours; "game-boy": coarse pixels in four greens) and single parts that can be set alone: output, lines, textures, antialias, lighting, shadows, fog, vertexSnap, affine, colorBits, dither, palette, glow, grain, vignette (project.schema with part "look" describes them). A patch with a preset begins anew: what was set before is gone. `fade` is how the game comes into a scene: {"seconds":1,"color":"#000000"}. `light`, only with `scene`, is what is left of a 2D picture where no lamp shines: "#202840" is a night, and an entity with {"Light":{"kind":"lamp","range":80}} makes a light in it. `wet`, only with `scene`, is a ground after rain in a 3D scene, which mirrors what stands on it: {"height":0,"strength":0.6,"puddles":0.4,"streaks":0.5,"ripples":0.2}. null takes any of the four away.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) |  | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `look` | object (any content) or null |  |  |
| `fade` | object (any content) or null |  |  |
| `light` | string (at most 9 characters) or null |  |  |
| `wet` | object (any content) or null |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `look` | object (any content) |  | The look of the scene or the project now, as it is written there. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a level as on a PS1:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "look.set",
  "params": {
    "scene": "main",
    "look": {
      "preset": "ps1"
    }
  }
}
```

Example, modern, but with the grain of an old film:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "look.set",
  "params": {
    "look": {
      "preset": "modern",
      "grain": 0.15
    }
  }
}
```

Example, night:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "look.set",
  "params": {
    "scene": "main",
    "light": "#202840"
  }
}
```

Example, a street after rain:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "look.set",
  "params": {
    "scene": "main",
    "wet": {
      "puddles": 0.5
    }
  }
}
```

## mesh

### mesh.createPrimitive

**Make a mesh from a simple shape.** Adds a mesh asset that is made from a few numbers instead of triangles: a cube, a ball, a cylinder, a cone, a capsule or a plane. Show it with a MeshRenderer (entity.create, or skeleton.attach for a part of a character). Many entities can share one mesh and have other colours (`tint`), sizes (`scale`) and textures. A cylinder or cone with 4 corners is a box or a pyramid whose flat sides look forward.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `primitive` | "cube" \| "sphere" \| "cylinder" \| "cone" \| "capsule" \| "plane" | required | cube: a box; sphere: a ball; cylinder and cone stand upright; capsule: a cylinder with round ends, for arms and legs; plane: a flat ground that faces up. |
| `size` | list of exactly 3 of number 0.01–100 |  | [width, height, depth] in metres; default [1, 1, 1]. The middle of the shape is at the origin. |
| `segments` | integer 3–32 |  | Corners around a round shape; default 8. Fewer look more like an old console. |
| `taper` | list of exactly 2 of number 0–4 |  | [width, depth] of the top as a part of the bottom: [1, 1] straight, [0, 0] a point, [1, 0] a roof. |
| `smooth` | boolean |  | Shades a round shape as if it had no corners; default false. |
| `colors` | list of string (pattern) |  | The colour of the top and that of the bottom, or one for all; default white. The tint of what shows the mesh is multiplied with it. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string | required |  |
| `handle` | integer ≥ 1 | required |  |
| `triangles` | integer ≥ 1 | required |  |
| `bounds` | object | required | The lowest and the highest corner, in metres. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, an arm:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "mesh.createPrimitive",
  "params": {
    "id": "arm",
    "primitive": "capsule",
    "size": [
      0.1,
      0.3,
      0.1
    ],
    "segments": 6
  }
}
```

Example, a roof:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "mesh.createPrimitive",
  "params": {
    "id": "roof",
    "primitive": "cube",
    "size": [
      4,
      1.5,
      3
    ],
    "taper": [
      1,
      0
    ],
    "colors": [
      "#c05030",
      "#803020"
    ]
  }
}
```

### mesh.get

**Read a mesh.** How a mesh asset is made (its simple shape with every value, if it is one), its triangles, the box around it, and which entities show it.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string | required |  |
| `source` | string | required |  |
| `triangles` | integer ≥ 1 | required |  |
| `bounds` | object | required | The lowest and the highest corner, in metres. |
| `usedBy` | list of object | required | At most 100 are listed. |
| `primitive` | string |  |  |
| `shape` | object |  | Only for simple shapes. What the project leaves out is filled in. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### mesh.setGeometry

**Change the shape of a mesh.** Changes how a mesh asset is made: another simple shape, or other values of the one it has. Values that are left out stay as they are, and null puts one back to what is usual. Everything that shows the mesh changes with it (mesh.get says who). Only simple shapes have values; giving `primitive` turns any mesh into one.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `primitive` | "cube" \| "sphere" \| "cylinder" \| "cone" \| "capsule" \| "plane" |  | cube: a box; sphere: a ball; cylinder and cone stand upright; capsule: a cylinder with round ends, for arms and legs; plane: a flat ground that faces up. |
| `size` | list of exactly 3 of number 0.01–100 or null |  |  |
| `segments` | integer 3–32 or null |  |  |
| `taper` | list of exactly 2 of number 0–4 or null |  |  |
| `smooth` | boolean or null |  |  |
| `colors` | list of string (pattern) or null |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `triangles` | integer ≥ 1 | required |  |
| `bounds` | object | required | The lowest and the highest corner, in metres. |
| `shownBy` | integer ≥ 0 | required | How many entities and prefabs show it. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, longer arms, for everybody who has them:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "mesh.setGeometry",
  "params": {
    "id": "arm",
    "size": [
      0.1,
      0.45,
      0.1
    ]
  }
}
```

## model

### model.export

**Give out a figure as a file for Blender.** Makes a glTF 2.0 file (`.glb`) of an entity in 3D with everything below it: its meshes with their colours and pictures, its bones, and the movements of its AnimationPlayer. Blender and other programs open it, and model.import brings it into another project. `notes` says what is not in it: lamps, scripts and collisions, for example, and the events of movements. The project is not touched.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer ≥ 1 | required | The figure or the thing: the entity that everything of it hangs from. |
| `turn` | boolean |  | Whether it is turned round: glTF figures look towards +z, and those of retro32 towards -z. Default true for what has bones or movements. |

Result:

| name | type | | description |
|---|---|---|---|
| `file` | string | required | A name for the file. |
| `data` | string | required | The file as base64 text. |
| `bytes` | integer ≥ 0 | required | How large the file is. |
| `meshes` | integer ≥ 0 | required |  |
| `bones` | integer ≥ 0 | required |  |
| `clips` | list of string | required | The movements in it. |
| `notes` | list of string | required | What is not in it, as sentences. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### model.import

**Bring in a figure or a thing from Blender.** Brings a glTF 2.0 file (`.glb`, or `.gltf` with the files that it names) into a 3D game: meshes as model files of the project, pictures as textures, and for a figure its bones as entities and its movements as clips of an AnimationPlayer. Everything about it can then be changed like what is made here: things hang from its bones (skeleton.attach), and animation3D.* changes its movements. It reads meshes of triangles (at most 200000 triangles), up to 128 bones for a mesh, the colour and the PNG picture of a material, and movements of place, turn and size; `notes` says what was left out, and an error what cannot be read (compressed meshes, for example). With `player` the player moves it, as with character.create: the movements for standing, walking, running, jumping and falling are found by their names. With `replace` a changed file is brought in again, in the place of the one with that `id`: meshes are always those of the new file. Movements and pictures that were changed here stay (`kept`), as do sizes, turned bones, things that hang from bones, events, colours and movements made here. A dry run says what would happen.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | What the figure is called in the project: its files are in assets/<id>/, and its assets are called after it. |
| `data` | string (at most 89478488 characters) | required | The file as base64 text. |
| `file` | string (at most 128 characters) |  | What the file is called: "fox.glb". The project remembers it, to say later where the figure came from. |
| `beside` | object (any content) |  | For a .gltf file: the files that it names, by their names ({"fox.bin": …}). |
| `pictures` | object (any content) |  | PNG pictures to use instead of those in the file, by their number in it from 0: for pictures that are JPEG or too large. |
| `replace` | boolean |  | Brings the file in again, in the place of the figure with this id. |
| `take` | list of string (at most 128 characters) |  | With `replace`: movements and pictures that shall be as in the file, although they were changed or deleted here. |
| `scene` | string (pattern) |  | The scene that it is put into. Left out, only its meshes and pictures come into the project. |
| `name` | string (at most 128 characters) |  | What the entity is called; default the id. |
| `position` | list of exactly 3 of number -10000–10000 |  | Where its feet are; default [0, 0, 0]. |
| `facing` | number -3600–3600 |  | Degrees about the vertical: 0 (the default) looks to -z, away from the usual camera, and 180 looks into it. |
| `height` | number 0.01–1000 |  | How high it is, in metres; default as in the file, or 1.7 for a figure that is smaller than 5 cm or larger than 20 m there. |
| `turn` | boolean |  | Whether it is turned round: glTF figures look towards +z, and those of retro32 towards -z. Default true for what has bones or movements. |
| `travel` | boolean |  | Keeps the way that a movement goes over the ground. Default false: it walks on the spot, because in a game the controller moves it. |
| `clips` | list of string (at most 128 characters) |  | Only these movements; default all. A figure has at most 64. |
| `player` | boolean |  | Whether the player moves it; default false. |
| `camera` | boolean |  | Whether the camera of the scene follows it, from behind and above; default false. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string | required |  |
| `meshes` | list of string | required | The mesh assets. |
| `textures` | list of string | required | The texture assets. |
| `clips` | list of string | required | The movements that are in the file, by the names that they have in the project. |
| `notes` | list of string | required | What was left out or changed, as sentences. |
| `height` | number | required | How high it is now, in metres. |
| `triangles` | integer ≥ 0 | required |  |
| `entity` | integer ≥ 1 |  | The figure in the scene. |
| `bones` | integer ≥ 0 |  | How many bones it has. |
| `script` | string |  | The file of the script that chooses the movements of a `player`. |
| `figures` | integer ≥ 0 |  | With `replace`: how many figures in the scenes were changed. |
| `replaced` | list of string (at most 128 characters) |  | With `replace`: movements and pictures that are now as in the file. |
| `added` | list of string (at most 128 characters) |  | With `replace`: what the file has now and did not have before: bones, meshes, pictures, movements. |
| `kept` | list of string (at most 128 characters) |  | With `replace`: movements and pictures that were changed here, so they stay as they are. Name them in `take` to have those of the file. |
| `gone` | list of string (at most 128 characters) |  | With `replace`: bones and movements that the file does not have any more; they stay in the project. |
| `away` | list of string (at most 128 characters) |  | With `replace`: movements of the file that were not taken before, or were deleted here; they stay away unless `take` names them. |
| `removed` | list of string (at most 128 characters) |  | With `replace`: meshes and pictures that the file does not have any more, and that are gone now. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

## note

### note.delete

**Delete a note.** Removes a note from the project. Nothing else changes, because nothing in a game depends on a note.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) | required | The name of a note: lower-case letters, digits, "-" and "_". Its file is plan/<name>.md. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### note.list

**List the notes.** Lists what the makers of the game wrote for themselves: the world, the characters, ideas, what is still open. Read them before you write for the game. No note ever goes to the engine or into a published game.

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `notes` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### note.read

**Read a note.** Returns the text of a note. note.list shows which there are.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) | required | The name of a note: lower-case letters, digits, "-" and "_". Its file is plan/<name>.md. |

Result:

| name | type | | description |
|---|---|---|---|
| `text` | string | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### note.rename

**Give a note another name.** Changes the name of a note. Its text stays as it is.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) | required | The name of a note: lower-case letters, digits, "-" and "_". Its file is plan/<name>.md. |
| `to` | string (pattern) | required | The name of a note: lower-case letters, digits, "-" and "_". Its file is plan/<name>.md. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### note.write

**Write a note.** Writes a note, or replaces the text of one. It is plain text; Markdown is fine.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) | required | The name of a note: lower-case letters, digits, "-" and "_". Its file is plan/<name>.md. |
| `text` | string (at most 200000 characters) | required |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `created` | boolean | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, what is known about a place:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "note.write",
  "params": {
    "name": "the-hill",
    "text": "# The hill\n\nNobody has been inside since the bell was lost.\n"
  }
}
```

## parallax

### parallax.set

**Make a parallax layer.** Lets an entity, and everything under it, follow the camera only in part, so that it looks far away (or near). `factor` 1 moves with the level as usual, 0.5 half as fast, 0 stays on the screen, and more than 1 is in front. When the camera shows the top-left corner of the level, a layer is where it was put. `repeat` draws it again and again, that many world units apart, so a small picture fills the whole width; `scroll` moves it by itself (clouds, or an endless road). It changes only how things are drawn: colliders stay where they are. Values that are left out stay as they are (new layers: factor [0.5, 0.5], no repeat, no scroll). component.remove with "Parallax2D" makes it a normal entity again.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) |  | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 |  | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `prefab` | string (pattern) |  | A prefab, instead of `scene` and `entity`. |
| `factor` | list of exactly 2 of number -8–8 |  | [across, down]: how much of the camera movement it takes part in. |
| `repeat` | list of exactly 2 of number 0–65536 |  | [across, down]: the distance between copies in world units; 0 is no copies. |
| `scroll` | list of exactly 2 of number -8192–8192 |  | [across, down]: world units per second it moves by itself. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `created` | boolean | required | The entity was not a layer before. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, hills far away that repeat:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "parallax.set",
  "params": {
    "scene": "main",
    "entity": 4,
    "factor": [
      0.25,
      1
    ],
    "repeat": [
      256,
      0
    ]
  }
}
```

Example, clouds that drift:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "parallax.set",
  "params": {
    "scene": "main",
    "entity": 5,
    "factor": [
      0.1,
      1
    ],
    "repeat": [
      320,
      0
    ],
    "scroll": [
      -6,
      0
    ]
  }
}
```

## particles

### particles.add

**Add particles to a scene.** Puts an entity with a ParticleEmitter into a scene, ready to be seen, and returns its id. `kind`: fire (flames that rise and shine over what is behind them); smoke (grey clouds that rise, grow and vanish); sparks (a shower of bright points that fly off and fall. good for a hit: rate 0, and entity.burst(20) in a script); magic (little stars that turn and float); dust (fine specks that hang in the light); snow (flakes that fall slowly over the whole picture); rain (drops that fall fast over the whole picture); leaves (leaves that sail down and turn). Without `position` weather is put over the whole picture and everything else in its middle; with `parent` it is where that entity is and goes with it. `change` is a merge patch for the component, for example {"rate":60,"color":"#80ff80"}; afterwards component.update changes it like any other. A script can stop it and let go of some at once: `entity.particles.playing = false`, `entity.burst(20)`.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `kind` | "fire" \| "smoke" \| "sparks" \| "magic" \| "dust" \| "snow" \| "rain" \| "leaves" | required |  |
| `in` | "2d" \| "3d" |  | Whether they fly in the 2D or in the 3D world of a hybrid game. Default: that of the parent, or 3d when the project has it. |
| `position` | list of number |  | Two numbers in 2D (pixels), three in 3D (metres). |
| `name` | string (at most 128 characters) |  | A name of 1 to 128 characters. |
| `parent` | integer 1–4294967295 |  | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `change` | object (any content) |  | A merge patch for the ParticleEmitter. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `atlas` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, snow over the whole picture:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "particles.add",
  "params": {
    "scene": "main",
    "kind": "snow"
  }
}
```

Example, a camp fire:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "particles.add",
  "params": {
    "scene": "main",
    "kind": "fire",
    "position": [
      120,
      180
    ]
  }
}
```

## picture

### picture.delete

**Delete a picture file.** Deletes a PNG file of the project. Refused while an asset shows it (asset.remove removes the asset and its picture).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `path` | string (pattern) (at most 128 characters) | required | A picture file, for example assets/hero.png. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### picture.list

**List the picture files.** Lists the PNG files of the project with their size and the assets that show them. sprite.import brings a picture in.

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `pictures` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

## prefab

### prefab.delete

**Delete a prefab.** Deletes a prefab. Scripts that spawn it by id will fail at run time, so search the scripts first (script.read).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A prefab id (lower-case letters, digits, "-", "_"). |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### prefab.get

**Get a prefab.** Returns one prefab: its id, name and components. Use prefab.list to see which prefabs exist.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A prefab id (lower-case letters, digits, "-", "_"). |

Result:

| name | type | | description |
|---|---|---|---|
| `prefab` | object (any content) | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### prefab.list

**List prefabs.** Lists the prefabs (entity templates that scripts spawn with world.spawn).

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `prefabs` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### prefab.set

**Create or replace a prefab.** Creates a prefab, or replaces the prefab with the same id. A prefab is one entity: it has no parent, and a camera in it cannot follow another entity.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A prefab id (lower-case letters, digits, "-", "_"). |
| `name` | string (at most 128 characters) | required | A name of 1 to 128 characters. |
| `components` | object (any content) |  | Components by name. Names: Transform2D, Transform3D, Tags, SpriteRenderer, SpriteAnimator, Tilemap2D, Parallax2D, Text2D, DialoguePlayer, Camera2D, Collider2D, CharacterController2D, MeshRenderer, Camera3D, Light, ParticleEmitter, Trail, Body3D, Collider3D, CharacterController3D, AnimationPlayer, Bone, SoundSource, Script. Each value follows the schema that project.schema shows for that name; the whole project is validated when the change is committed. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `created` | boolean | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

## progress

### progress.beginning

**How the game stands at a chapter.** Works out a saved game that stands where a chapter, a quest or an ending opens: everything that it needs is done, and the variables have the values that this asks for. `assumed` says which ones. runtime.run with `from` starts the game there in one step; the `save` can also go into a test, or be changed first.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | The id of a chapter, a quest or an ending: lower-case letters, digits, "-" and "_". |

Result:

| name | type | | description |
|---|---|---|---|
| `save` | object (any content) | required | What to give to runtime.run or to a test as `save`. |
| `assumed` | list of string | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### progress.delete

**Delete a chapter, a quest or an ending.** Removes it. Refused (and nothing changes) while another one, a dialogue or a script asks for it, and while something is a part of it, unless `parts` says that those go too. The message names them.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | The id of a chapter, a quest or an ending: lower-case letters, digits, "-" and "_". |
| `parts` | boolean |  | Delete everything that is a part of it, too. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `deleted` | list of string | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### progress.list

**List the chapters, quests and endings.** Lists the acts, chapters, quests and endings of the game in their order, with the conditions that they wait for in the words of the story. `setBy` names every place that changes a variable of those conditions. `gaps` says what is missing: an ending that nobody can reach and why, a dialogue that nothing plays, a passage that is still empty, a scene that nothing leads to.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `in` | string (pattern) |  | Only this one and what is a part of it. |

Result:

| name | type | | description |
|---|---|---|---|
| `nodes` | list of object | required |  |
| `setBy` | object (any content) | required | For each variable that a condition asks for: the dialogues, scripts and quests that change it. |
| `gaps` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### progress.rename

**Give a chapter, a quest or an ending another id.** Changes the id, and with it every condition, dialogue and call of `progress` in a script that names it. Its name for people is the `label` (progress.set). A saved game that knows it by its old id begins that one anew.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | The id of a chapter, a quest or an ending: lower-case letters, digits, "-" and "_". |
| `to` | string (pattern) | required | The id of a chapter, a quest or an ending: lower-case letters, digits, "-" and "_". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `updated` | integer ≥ 0 | required | How many places were changed with it. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### progress.set

**Add or change a chapter, a quest or an ending.** Adds an act, a chapter, a quest or an ending, or changes one; what is left out stays, and null takes it away. Nobody switches them by hand: each is locked until it is part of something open and its `needs` hold, and done when `done` holds, or, without `done`, when all its parts are that are not optional. So a dialogue or a script only changes a variable, and the engine does the rest. States go forward only and are part of the saved game. Dialogues can ask for them ("[if the-gate is done]"), and scripts with progress.state("the-gate").

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | The id of a chapter, a quest or an ending: lower-case letters, digits, "-" and "_". |
| `kind` | "act" \| "chapter" \| "quest" \| "ending" |  | What it is, for people and for the map. The engine gives it no meaning. Needed for a new one. |
| `label` | string (at most 128 characters) or null |  |  |
| `about` | string (at most 1000 characters) or null |  |  |
| `in` | string (pattern) or null |  |  |
| `before` | string (pattern) or null |  |  |
| `optional` | boolean |  | What it is a part of can be done without it. |
| `needs` | string (at most 2000 characters) or null |  |  |
| `done` | string (at most 2000 characters) or null |  |  |
| `failed` | string (at most 2000 characters) or null |  |  |
| `gives` | list of object or null |  |  |
| `start` | object or null |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `created` | boolean | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a first chapter:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "progress.set",
  "params": {
    "id": "the-gate",
    "kind": "chapter",
    "label": "The gate",
    "start": {
      "scene": "garden"
    }
  }
}
```

Example, a quest in it that is done when a variable says so:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "progress.set",
  "params": {
    "id": "find-key",
    "kind": "quest",
    "in": "the-gate",
    "done": "has_key"
  }
}
```

Example, one that can be left out, and what it gives:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "progress.set",
  "params": {
    "id": "flowers",
    "kind": "quest",
    "in": "the-gate",
    "optional": true,
    "done": "flowers >= 3",
    "gives": [
      {
        "type": "add",
        "var": "coins",
        "value": 10
      }
    ]
  }
}
```

Example, a good end:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "progress.set",
  "params": {
    "id": "good-end",
    "kind": "ending",
    "needs": "the-gate is done",
    "done": "trust >= 3"
  }
}
```

## project

### project.create

**Create a project.** Starts a new project in memory from a template (one scene "main" with a camera; a 3D project also has a light). Nothing is written to disk until project.save. If the open project has unsaved changes, or changes of others that they could still undo, a person has to approve throwing them away (CONFIRMATION_REQUIRED).

_scope `edit`; changes the project (or its files); may need a person to approve; works without an open project._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | The project id: 3 to 64 lower-case letters, digits and "-"; it never changes after the project is created. |
| `name` | string (at most 128 characters) | required |  |
| `kind` | "2d" \| "3d" \| "hybrid" | required | The project kind: 2d (sprites), 3d (meshes) or hybrid (both). |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `confirmation` | string (at most 64 characters) |  | The id of a confirmation a person approved for this exact call (see CONFIRMATION_REQUIRED). |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string | required |  |
| `name` | string | required |  |
| `kind` | string | required |  |
| `scenes` | integer ≥ 0 | required |  |
| `files` | integer ≥ 0 | required |  |
| `entryScene` | string | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |

Example, a 2D game:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "project.create",
  "params": {
    "id": "coin-dash",
    "name": "Coin Dash",
    "kind": "2d"
  }
}
```

### project.get

**Read the project JSON.** Returns the project JSON, or the part at `path` (a JSON Pointer such as "/settings/render2d" or "/scenes/0/entities/3"). The whole project of a large game can be big: read parts, or use project.outline, scene.get and entity.get.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `path` | string (at most 512 characters) |  | A JSON Pointer; empty or left out means the whole project. |

Result:

| name | type | | description |
|---|---|---|---|
| `path` | string | required |  |
| `value` | any value | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### project.open

**Open the project from disk.** Loads the project in the host's project folder (the host decides which folder; commands never name paths). A project with problems opens anyway, and the problems are listed: the first change has to fix all of them. A project of an older version is converted (`convertedFrom`), and stored in the new form when it is saved; one of a newer version is refused. If the open project has unsaved changes, or changes of others that they could still undo, a person has to approve throwing them away.

_scope `edit`; changes the project (or its files); may need a person to approve; works without an open project._

Parameters:

| name | type | | description |
|---|---|---|---|
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `confirmation` | string (at most 64 characters) |  | The id of a confirmation a person approved for this exact call (see CONFIRMATION_REQUIRED). |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string | required |  |
| `name` | string | required |  |
| `kind` | string | required |  |
| `scenes` | integer ≥ 0 | required |  |
| `files` | integer ≥ 0 | required |  |
| `valid` | boolean | required |  |
| `issues` | list of string | required | Problems found, as sentences that name the place (at most 20). |
| `convertedFrom` | integer ≥ 1 |  | The older version of the project format that the project had. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |

### project.outline

**Outline of the project.** A short overview of the project: its scenes, assets, prefabs and files, and whether it has unsaved changes. Start here.

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string | required |  |
| `name` | string | required |  |
| `kind` | string | required |  |
| `entryScene` | string | required |  |
| `scenes` | list of object | required |  |
| `assets` | list of object | required |  |
| `prefabs` | list of string | required |  |
| `scripts` | list of string | required |  |
| `replays` | list of string | required |  |
| `tests` | list of string | required |  |
| `dirty` | boolean | required | True if the project changed since it was opened or last saved. |
| `undoDepth` | integer ≥ 0 | required |  |
| `redoDepth` | integer ≥ 0 | required |  |
| `valid` | boolean | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### project.save

**Save the project to disk.** Writes the project and its files to the host's project folder. A project with problems is not saved. A person has to approve (CONFIRMATION_REQUIRED, one request that says everything) when the folder holds a project this session has not read or that changed on disk since it was read or last saved, when the project that was read or saved is no longer there (it was removed by someone else), when files the project no longer has would be deleted, and when the save would lose content: entities, scenes, assets or prefabs that the folder has and the project does not, or a file that becomes less than half its size. A save that only adds or changes things never asks, and neither does one in the editor when the person there made every change themselves.

_scope `edit`; changes the project (or its files); may need a person to approve._

Parameters:

| name | type | | description |
|---|---|---|---|
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `confirmation` | string (at most 64 characters) |  | The id of a confirmation a person approved for this exact call (see CONFIRMATION_REQUIRED). |

Result:

| name | type | | description |
|---|---|---|---|
| `saved` | boolean | required |  |
| `files` | integer ≥ 0 | required | Files that the project has in the folder. |
| `bytes` | integer ≥ 0 | required | Bytes of all of them. |
| `written` | integer ≥ 0 | required | Files that were new or different and have been written. |
| `removed` | integer ≥ 0 | required |  |
| `kept` | string |  | The project was in an older form: the folder, beside the project, that holds its files as they were. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |

### project.schema

**Describe the parts of a project.** The JSON Schema of the parts of a project, so you can write them correctly the first time. `part` is "components" (the list of component names with what each is for), a component name such as "SpriteRenderer" or "Collider2D" (its fields, their types and limits), or "settings", "scene", "environment", "entity", "prefab", "asset" or "cinematic". References inside the schema are already filled in. The schema is what the project is validated against whenever a change is committed.

_scope `read`; works without an open project._

Parameters:

| name | type | | description |
|---|---|---|---|
| `part` | string (at most 32 characters) |  | "components", a component name, or one of settings, scene, environment, look, fade, entity, prefab, asset, cinematic. Without it: the list of parts. |

Result:

| name | type | | description |
|---|---|---|---|
| `parts` | list of string |  | Without `part`: what can be asked for. |
| `part` | string |  |  |
| `components` | list of object |  |  |
| `schema` | object (any content) |  | The JSON Schema of the part. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### project.update

**Change project settings.** Changes the name, the kind, the scene the game starts in, the settings (simulation rate and seed, render2d, render3d, input actions, asset defaults), or what a published game says about itself (`publish`: who made it, one or two sentences about it, the moment whose picture is on its title page, and `next`, the game that follows it on the same website; an empty text or null takes one away). `settings` is a merge patch: objects are merged key by key, a value replaces the old one, `null` removes a key. Example: {"settings":{"render2d":{"virtualWidth":256},"input":{"actions":{"fire":{"keys":["KeyX"]}}}}}.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (at most 128 characters) |  |  |
| `kind` | "2d" \| "3d" \| "hybrid" |  | The project kind: 2d (sprites), 3d (meshes) or hybrid (both). |
| `entryScene` | string (pattern) |  | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `settings` | object (any content) |  | A merge patch for /settings (project.schema with part "settings" describes it). |
| `publish` | object |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### project.validate

**Check the project.** Checks the whole project (schema, references between components, assets, scripts, pictures and sounds) and lists the problems. A project that changes only through commands is always valid; this is for a project opened from disk.

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `valid` | boolean | required |  |
| `total` | integer ≥ 0 | required |  |
| `issues` | list of string | required | At most 100. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

## replay

### replay.delete

**Delete a replay.** Deletes a replay file from the project (undo brings it back).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) | required | A name: lower-case letters, digits, "-" and "_" (at most 64), starting with a letter or digit. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `path` | string | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### replay.get

**Get a replay.** Returns the content of a replay file: the simulation settings, the save it begins from (if it does not begin from the start), the inputs in runs of equal steps, and the state hashes.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) | required | A name: lower-case letters, digits, "-" and "_" (at most 64), starting with a letter or digit. |

Result:

| name | type | | description |
|---|---|---|---|
| `name` | string | required |  |
| `path` | string | required |  |
| `replay` | object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### replay.list

**List replays.** Lists the replays of the project (replays/*.json): how many steps each runs and whether the file is valid.

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `replays` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### replay.play

**Play a replay.** Starts the game fresh (ending the running one) with the seed and the save of the replay, gives it the recorded inputs, and compares the state hash at every recorded step. A game that still behaves the same passes. The hashes were taken every 60 steps and after the last step, so the first hash that differs shows that behaviour changed somewhere before that step (and after the one before it), and a deviation that is gone again before the next hash is not seen. The game stays running at the end, so you can read its state. `maxMs` limits the wall-clock time (default 60000); a replay that does not finish in time is not passed.

_scope `run`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) | required | A name: lower-case letters, digits, "-" and "_" (at most 64), starting with a letter or digit. |
| `runner` | "sandbox" \| "trusted" |  | "sandbox" (default): headless Chrome with the network blocked. "trusted": in the host process with no protection, only if the person who started the host allowed it. |
| `maxMs` | integer 100–600000 |  |  |

Result:

| name | type | | description |
|---|---|---|---|
| `name` | string | required |  |
| `passed` | boolean | required |  |
| `tick` | integer ≥ 0 | required |  |
| `expectedSteps` | integer ≥ 0 | required |  |
| `complete` | boolean | required | True if all the recorded inputs were played. |
| `checked` | integer ≥ 0 | required | How many recorded hashes were compared. |
| `mismatches` | list of object | required | The hashes that differ (at most 10). |
| `failure` | object |  | Why the game stopped: kind "script" (a script threw), "api" (a script used the API wrongly), "limit" (a script went over a limit), "load" or "timeout". `terminated` means the game was ended and cannot be read any more. |
| `stoppedBecause` | string |  |  |
| `wallMs` | number ≥ 0 |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### replay.save

**Save the run as a replay.** Saves what the running game has been given so far as the replay replays/<name>.json: the inputs of every runtime.step since runtime.run, and the state hash every 60 ticks and at the end. A run that began from a saved game takes that save with it, so a mistake far into a game is played again without everything before it. replay.play runs it again and says whether the game still reaches the same states, so a replay is a check that nothing changed how the game behaves. Refused when no game is running, when it has not run yet, when a script failed, and when the project or its scripts changed since the game started (start it again first).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) | required | A name: lower-case letters, digits, "-" and "_" (at most 64), starting with a letter or digit. |
| `description` | string (at most 500 characters) |  | What the replay shows. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `path` | string | required |  |
| `steps` | integer ≥ 1 | required |  |
| `inputRuns` | integer ≥ 1 | required |  |
| `hashes` | integer ≥ 1 | required |  |
| `replaced` | boolean | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, save the run that cleared the level:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "replay.save",
  "params": {
    "name": "clear",
    "description": "Collects every coin and reaches the flag."
  }
}
```

## runtime

### runtime.assert

**Check the game state.** Checks conditions about the running game and reports each one with what was found. A condition that does not hold is a result, not an error (`passed` is false). A condition is an object with one subject and, for most subjects, one comparison (equals, notEquals, gt, gte, lt, lte, or approx with tolerance). Subjects: {"var": "score", "gte": 3} (a game variable; "path": "/x" looks inside it); {"status": "won", "equals": true} (a field of the game status); {"node": "the-gate", "is": "done"} (a chapter, a quest or an ending: locked, open, done or failed); {"entity": {"name": "Hero"}, "component": "Transform2D", "path": "/position/0", "approx": 48, "tolerance": 0.5} (a value of one entity picked by id, name or tag); {"entity": {"tag": "boss"}, "exists": false}; {"count": {"tag": "coin"}, "equals": 0} (entities matching name, tag or has); {"tick": {"gte": 600}}; {"event": {"kind": "enter", "a": 2}, "since": 0, "atLeast": 1}; {"event": {"kind": "sound", "b": "slash"}} (a sound began); {"hash": "<16 hex digits>"} and {"worldHash": "…"}; {"failed": false}. A "message" is shown when the condition fails.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `conditions` | list of object (any content) | required |  |

Result:

| name | type | | description |
|---|---|---|---|
| `passed` | boolean | required | True if every condition holds. |
| `tick` | integer ≥ 0 | required |  |
| `results` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

Example, the player collected three coins and stands near x = 48:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "runtime.assert",
  "params": {
    "conditions": [
      {
        "var": "collected",
        "gte": 3
      },
      {
        "entity": {
          "name": "Hero"
        },
        "component": "Transform2D",
        "path": "/position/0",
        "approx": 48,
        "tolerance": 1
      }
    ]
  }
}
```

### runtime.diff

**Compare game states.** Compares a snapshot with another snapshot or with the game now (`to` "current", the default; taken with the same filter as `from`): the status and variables that differ, the entities that appeared or vanished, and, for every entity that changed, the values that are different. Lists at most 200 entities and 20 values each; `truncated` says when there are more.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `from` | string (pattern) | required | A name of 1 to 40 letters, digits, "-" and "_". |
| `to` | string (at most 40 characters) |  | A snapshot name or "current" (default). |

Result:

| name | type | | description |
|---|---|---|---|
| `from` | object | required |  |
| `to` | object | required |  |
| `identical` | boolean | required | True if nothing differs. |
| `status` | list of object | required |  |
| `vars` | list of object | required |  |
| `added` | list of object | required |  |
| `removed` | list of object | required |  |
| `changed` | list of object | required |  |
| `truncated` | boolean | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### runtime.logs

**Read the game log.** The lines the game wrote with `log` (at most 500 are kept, the newest last), with the tick each was written at. `clear` forgets them after reading, so the next call shows only new lines; only a session that may run the game (scope "run") can use it, because it changes what the next reader sees.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `limit` | integer 1–500 |  | Lines to return (default 100). |
| `clear` | boolean |  | Forget the lines that were returned. |

Result:

| name | type | | description |
|---|---|---|---|
| `lines` | list of object | required |  |
| `total` | integer ≥ 0 | required |  |
| `dropped` | integer ≥ 0 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### runtime.run

**Start the game.** Starts the project as a game, from tick 0, ending the game that was running. The scripts are compiled first (VALIDATION_FAILED with diagnostics if they do not compile). The game runs in headless Chrome with no way to reach the network and does not move by itself: advance it with runtime.step. It runs the project as it is now; after changing the project, start it again (runtime.status says when the game is out of date). A game begins from the start and knows nothing of earlier ones, unless it is told to go on: with `goOn` where the last game was saved, or with a `save` where that one was. With `from` it begins at a chapter, a quest or an ending, as if everything before it were done.

_scope `run`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `seed` | integer 0–4294967295 |  | Seed of the random numbers of the game; default: the seed in the project settings. |
| `runner` | "sandbox" \| "trusted" |  | "sandbox" (default): headless Chrome with the network blocked. "trusted": in this process with no protection, only if the person who started the host allowed it. |
| `goOn` | boolean |  | Go on where the last game was saved, like somebody who comes back later (runtime.saved says where that is). |
| `save` | object (any content) |  | What a game has kept (the `record` of runtime.saved). The game begins where that one was saved, with its variables; if it was not saved, it begins from the start, with the variables that always stay. |
| `from` | string (pattern) |  | Begin where this chapter, quest or ending opens; progress.beginning says what is assumed for that. |
| `language` | string (pattern) |  | Play the game in this language (language.list); what is not translated is shown as the project has it. |

Result:

| name | type | | description |
|---|---|---|---|
| `runId` | integer ≥ 1 | required |  |
| `runner` | string | required |  |
| `seed` | integer ≥ 0 | required |  |
| `stepHz` | integer ≥ 1 | required |  |
| `tick` | integer ≥ 0 | required |  |
| `scene` | string | required |  |
| `hash` | string | required | State hash: equal hashes mean equal states. |
| `scripts` | integer ≥ 0 | required |  |
| `buttons` | list of string | required | The button actions that `buttons` can name, in the order of the project settings. |
| `warnings` | list of string | required |  |
| `ms` | number ≥ 0 | required |  |
| `from` | object |  | Where a saved game goes on. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

Example, start with another seed:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "runtime.run",
  "params": {
    "seed": 7
  }
}
```

Example, go on where the last game was saved:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "runtime.run",
  "params": {
    "goOn": true
  }
}
```

Example, begin with the second chapter:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "runtime.run",
  "params": {
    "from": "the-bridge"
  }
}
```

### runtime.saved

**What the game has kept.** What the running game, or the one that ended last, has kept: `place` says where its saved game goes on, and `record` is all of it, with the variables that always stay. Both are missing when nothing was kept. A game saves with `saves.save()` in a script, with [save] in a dialogue, or at a Save point; variables with "keep": "always" are kept by themselves. Give the `record` to runtime.run as `save`, or put it into a test as its `save`, to begin there again. runtime.run with `goOn` does it in one step.

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `place` | object |  | Where a saved game goes on. |
| `record` | object (any content) |  | What to give to runtime.run or to a test as `save`. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### runtime.screenshot

**Take a screenshot.** A PNG picture of what the game draws now (base64 text), made by the same renderer the game uses in a browser; headless Chrome draws it in software, so it shows what is drawn, not how fast. Only the sandboxed runner can draw.

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `width` | integer ≥ 1 | required |  |
| `height` | integer ≥ 1 | required |  |
| `backend` | string | required |  |
| `png` | string | required | The PNG file, base64. |
| `bytes` | integer ≥ 0 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### runtime.snapshot

**Remember the game state.** Takes a snapshot of the game now (entities and components, status, variables) and keeps it under `name` until the host ends, to compare with runtime.diff. At most 8 snapshots are kept; using a name again replaces that snapshot. A filter (`tag`, `has`, `entityName`) takes part of the world. It keeps something on the host, so it needs the "run" scope; reading the game (runtime.state, runtime.diff) does not.

_scope `run`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) | required | A name of 1 to 40 letters, digits, "-" and "_". |
| `tag` | string (at most 64 characters) |  | Only entities with this tag. |
| `has` | "Transform2D" \| "Transform3D" \| "Tags" \| "SpriteRenderer" \| "SpriteAnimator" \| "Tilemap2D" \| "Parallax2D" \| "Text2D" \| "DialoguePlayer" \| "Camera2D" \| "Collider2D" \| "CharacterController2D" \| "MeshRenderer" \| "Camera3D" \| "Light" \| "ParticleEmitter" \| "Trail" \| "Body3D" \| "Collider3D" \| "CharacterController3D" \| "AnimationPlayer" \| "Bone" \| "SoundSource" \| "Script" |  | A component name. |
| `entityName` | string (at most 128 characters) |  | Only entities with exactly this name. |

Result:

| name | type | | description |
|---|---|---|---|
| `name` | string | required |  |
| `tick` | integer ≥ 0 | required |  |
| `entities` | integer ≥ 0 | required |  |
| `chars` | integer ≥ 0 | required |  |
| `hash` | string | required |  |
| `replaced` | boolean | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### runtime.state

**Read the game state.** Reads the running game: its entities with their components, the game status and variables, and the events (trigger overlaps, animation markers, events and ends of dialogues, sounds that began) since a tick. With `sounds` it tells what is heard now. Pick entities by `ids`, `name`, `tag` or `has` (a component), choose components with `fields`, and page with `limit` and `after` (the `next` of the previous page). This reads without changing the game. The answer is at most 60,000 characters; parts that do not fit are named in `omitted`.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `ids` | list of integer 1–4294967295 |  | Only these entities. |
| `name` | string (at most 128 characters) |  | Only entities with exactly this name. |
| `tag` | string (at most 64 characters) |  | Only entities with this tag. |
| `has` | "Transform2D" \| "Transform3D" \| "Tags" \| "SpriteRenderer" \| "SpriteAnimator" \| "Tilemap2D" \| "Parallax2D" \| "Text2D" \| "DialoguePlayer" \| "Camera2D" \| "Collider2D" \| "CharacterController2D" \| "MeshRenderer" \| "Camera3D" \| "Light" \| "ParticleEmitter" \| "Trail" \| "Body3D" \| "Collider3D" \| "CharacterController3D" \| "AnimationPlayer" \| "Bone" \| "SoundSource" \| "Script" |  | A component name. |
| `fields` | list of "Transform2D" \| "Transform3D" \| "Tags" \| "SpriteRenderer" \| "SpriteAnimator" \| "Tilemap2D" \| "Parallax2D" \| "Text2D" \| "DialoguePlayer" \| "Camera2D" \| "Collider2D" \| "CharacterController2D" \| "MeshRenderer" \| "Camera3D" \| "Light" \| "ParticleEmitter" \| "Trail" \| "Body3D" \| "Collider3D" \| "CharacterController3D" \| "AnimationPlayer" \| "Bone" \| "SoundSource" \| "Script" |  | Only these components (default: all; an empty list gives none). |
| `limit` | integer 1–500 |  | Entities per page (default 25). |
| `after` | integer 0–4294967295 |  | Continue after this entity id. |
| `entities` | boolean |  | Include entities (default true). |
| `status` | boolean |  | Include the game status (default true). |
| `vars` | boolean |  | Include the game variables (default true). |
| `events` | object |  | Include the events that happened at or after tick `since`. |
| `sounds` | boolean |  | Include what is heard now: music, ambience, and every sound with how loud it is and from which side it comes (default false). |

Result:

| name | type | | description |
|---|---|---|---|
| `tick` | integer ≥ 0 | required |  |
| `hash` | string | required |  |
| `worldHash` | string | required |  |
| `scene` | string |  |  |
| `memoryBytes` | integer ≥ 0 |  |  |
| `total` | integer ≥ 0 |  | How many entities match. |
| `entities` | list of object (any content) |  |  |
| `next` | integer ≥ 0 |  | Pass as `after` to get the next page. |
| `status` | object (any content) |  |  |
| `vars` | object (any content) |  |  |
| `events` | list of object (any content) |  |  |
| `sounds` | object (any content) |  |  |
| `omitted` | list of string |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

Example, where is the player?:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "runtime.state",
  "params": {
    "name": "Hero",
    "fields": [
      "Transform2D"
    ]
  }
}
```

Example, only the status and variables:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "runtime.state",
  "params": {
    "entities": false
  }
}
```

### runtime.status

**Status of the game.** Says whether a game is running and where it is: tick, scene, state hash, memory, the button actions, whether a script failed, and whether the project changed since the game started (`stale`: start it again to run the new project).

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `running` | boolean | required |  |
| `runId` | integer ≥ 1 |  |  |
| `runner` | string |  |  |
| `seed` | integer ≥ 0 |  |  |
| `stepHz` | integer ≥ 1 |  |  |
| `tick` | integer ≥ 0 |  |  |
| `scene` | string |  |  |
| `hash` | string |  |  |
| `worldHash` | string |  | Hash of the entities and components alone (the game variables are not in it). |
| `memoryBytes` | integer ≥ 0 |  |  |
| `scripts` | integer ≥ 0 |  |  |
| `buttons` | list of string |  |  |
| `language` | string |  | The language that the game was started in, when that is not the one of the project. |
| `stale` | boolean |  |  |
| `failure` | object |  | Why the game stopped: kind "script" (a script threw), "api" (a script used the API wrongly), "limit" (a script went over a limit), "load" or "timeout". `terminated` means the game was ended and cannot be read any more. |
| `status` | object (any content) |  |  |
| `totals` | object |  |  |
| `recorded` | object |  | What runtime.step has recorded so far, for replay.save. |
| `snapshots` | list of string |  |  |
| `blocked` | list of string |  | What the sandbox stopped the game from doing (network requests, policy violations). |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### runtime.step

**Advance the game.** Advances the running game by `ticks` fixed steps (60 per second of game time by default) while holding the inputs `move`, `look`, `buttons`, and `press` or `pointer` (mouse and fingers); or by a `sequence` of such items. Input is deterministic: the same inputs from the same start give the same game. With `until` (conditions, see runtime.assert) the call stops as soon as all of them hold, checked every `every` ticks (default 10; the game may run up to `every - 1` ticks past the moment they became true); `stoppedBecause` says why it stopped: "ticks" (ran them all), "condition", "failure" (a script failed: the game stays readable) or "time" (`maxMs` was reached: call again to continue). The result carries the state hash and the status of the game.

_scope `run`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `ticks` | integer 1–5000000 |  | How many ticks to run, holding the inputs beside it. |
| `move` | list of exactly 2 of integer -127–127 |  | Two whole numbers from -127 to 127: x and y (move: right and up are positive; look: the same). |
| `look` | list of exactly 2 of integer -127–127 |  | Two whole numbers from -127 to 127: x and y (move: right and up are positive; look: the same). |
| `buttons` | list of string (at most 64 characters) |  | Names of the button actions that are held down (settings.input.actions of the project; runtime.status lists them). |
| `press` | list of exactly 2 of integer 0–4095 |  | For games that use the mouse and fingers (settings.input.pointer) or have a DialoguePlayer: the pixel of the picture, x from the left and y from the top, where the mouse button or a finger is held down. A tap is an item with `press` for a tick or more, then an item without it. |
| `pointer` | list of exactly 2 of integer 0–4095 |  | The pixel of the picture where the mouse is without being pressed (use instead of `press`). |
| `device` | "keyboard" \| "gamepad" \| "touch" |  | What the player uses, for games that name the buttons (`input.device` in scripts). Default: keyboard. |
| `sequence` | list of object |  | Several items run one after the other (use instead of `ticks` and the inputs beside it). |
| `until` | list of object (any content) |  | Stop as soon as all of these hold. |
| `every` | integer 1–600 |  | With `until`: check every this many ticks (default 10). |
| `maxMs` | integer 100–120000 |  | Wall-clock budget of the call in milliseconds (default 20000). |

Result:

| name | type | | description |
|---|---|---|---|
| `tick` | integer ≥ 0 | required |  |
| `steps` | integer ≥ 0 | required | Ticks run by this call. |
| `complete` | boolean | required | True if the call did what it was asked: ran all the ticks, or `until` was met. |
| `stoppedBecause` | "ticks" \| "condition" \| "failure" \| "time" | required |  |
| `stepMs` | number ≥ 0 | required | CPU time of the simulation inside the game, in milliseconds. |
| `wallMs` | number ≥ 0 | required |  |
| `until` | list of object |  | The conditions as last checked. |
| `saved` | object |  | Where the game was saved last, if it was saved during this call (runtime.saved has the rest). |
| `failure` | object |  | Why the game stopped: kind "script" (a script threw), "api" (a script used the API wrongly), "limit" (a script went over a limit), "load" or "timeout". `terminated` means the game was ended and cannot be read any more. |
| `hash` | string |  |  |
| `status` | object (any content) |  | The game status (score, state, ...). Read more with runtime.state. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

Example, run right for one second:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "runtime.step",
  "params": {
    "ticks": 60,
    "move": [
      127,
      0
    ]
  }
}
```

Example, jump, then wait until the game is won:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "runtime.step",
  "params": {
    "sequence": [
      {
        "ticks": 20,
        "buttons": [
          "jump"
        ]
      },
      {
        "ticks": 600,
        "move": [
          127,
          0
        ]
      }
    ],
    "until": [
      {
        "status": "won",
        "equals": true
      }
    ]
  }
}
```

Example, tap the middle of a picture of 320 by 224 pixels:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "runtime.step",
  "params": {
    "sequence": [
      {
        "ticks": 2,
        "press": [
          160,
          112
        ]
      },
      {
        "ticks": 10
      }
    ]
  }
}
```

### runtime.stop

**End the game.** Ends the running game and frees what it used. Snapshots taken before stay available, and so does what the game has kept (runtime.saved).

_scope `run`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `stopped` | boolean | required |  |
| `tick` | integer ≥ 0 |  | The tick the game had reached. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

## scene

### scene.create

**Create a scene.** Adds an empty scene. `setEntry` makes it the scene the game starts in. Add entities with entity.create.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (at most 128 characters) | required | A name of 1 to 128 characters. |
| `environment` | object (any content) |  | Scene environment: clearColor, fogColor, fogNear, fogFar, light (project.schema with part "environment" describes it). |
| `sound` | object (any content) |  | What the scene sounds like: music, ambience (ids of sounds) and echo (project.schema with part "scene" describes it). |
| `setEntry` | boolean |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `index` | integer ≥ 0 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a second level:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "scene.create",
  "params": {
    "id": "level-2",
    "name": "Level 2"
  }
}
```

### scene.delete

**Delete a scene.** Deletes a scene and every entity in it. A person has to approve this (CONFIRMATION_REQUIRED). The entry scene and the last scene cannot be deleted: change the entry first with project.update.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`; may need a person to approve._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |
| `confirmation` | string (at most 64 characters) |  | The id of a confirmation a person approved for this exact call (see CONFIRMATION_REQUIRED). |

Result:

| name | type | | description |
|---|---|---|---|
| `removedEntities` | integer ≥ 0 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### scene.get

**Get a scene.** Returns a scene. `entities` chooses how much of each entity: "summary" (default: id, name, parent, tags, component names), "full" (everything) or "none".

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entities` | "none" \| "summary" \| "full" |  |  |

Result:

| name | type | | description |
|---|---|---|---|
| `scene` | object (any content) | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### scene.list

**List scenes.** Lists the scenes of the project with the number of entities in each and which one the game starts in.

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `scenes` | list of object | required |  |
| `entryScene` | string | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### scene.update

**Change a scene.** Renames a scene, or changes its environment or what it sounds like (its music and ambience, and the echo of the room). `environment` and `sound` are merge patches: the keys you give replace the old values, `null` removes a key.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (at most 128 characters) |  | A name of 1 to 128 characters. |
| `environment` | object (any content) |  | Scene environment: clearColor, fogColor, fogNear, fogFar, light (project.schema with part "environment" describes it). |
| `sound` | object (any content) |  | What the scene sounds like: music, ambience (ids of sounds) and echo (project.schema with part "scene" describes it). |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a cave with its own music:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "scene.update",
  "params": {
    "id": "main",
    "sound": {
      "music": "cave-song",
      "echo": {
        "seconds": 3
      }
    }
  }
}
```

## script

### script.delete

**Delete a script.** Deletes a script file. Refused if another script imports from it, or if a script asset still names it, unless `removeAsset` removes the asset too (and then the entities that use it must be changed first).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `path` | string (pattern) (at most 128 characters) | required | A script file, for example scripts/player.ts. |
| `removeAsset` | boolean |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### script.getApi

**The script API.** The TypeScript declarations of the `retro32` module that scripts import: Behavior (the base class with its callbacks), world, input, time, rng, math, physics, vars and log. Read this before writing a script.

_scope `read`; works without an open project._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `declarations` | string | required |  |
| `chars` | integer ≥ 0 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### script.list

**List scripts.** Lists the script files of the project, their size, the asset (if any) that registers them, and which of them share code: `imports` are the scripts that one takes something from, `importedBy` those that take something from it.

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `scripts` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### script.read

**Read a script.** Returns the source text of a script file. Use script.list to see which scripts the project has.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `path` | string (pattern) (at most 128 characters) | required | A script file, for example scripts/player.ts. |

Result:

| name | type | | description |
|---|---|---|---|
| `path` | string | required |  |
| `source` | string | required |  |
| `chars` | integer ≥ 0 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### script.validate

**Check scripts.** Checks one script and those that import from it, or all of them, with the engine's compiler: types against the script API, and the things scripts may not use (the clock, unseeded random numbers, timers, imports of anything but retro32 and other scripts of the project).

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `path` | string (pattern) (at most 128 characters) |  | A script file, for example scripts/player.ts. |

Result:

| name | type | | description |
|---|---|---|---|
| `ok` | boolean | required |  |
| `checked` | integer ≥ 0 | required |  |
| `diagnostics` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### script.write

**Write a script.** Creates or replaces a script file (TypeScript, written against the API that script.getApi returns: a default-exported class that extends Behavior). With `asset` the script is also registered as an asset with that id (created if it does not exist), so entities can use it through the Script component. Scripts can share code: `import { hurt } from './fight'` takes what scripts/fight.ts exports, and a script that is only imported needs no class and no asset. The result lists the compiler's diagnostics for the script, and for those that import it: the file is written either way, so you can fix it with another script.write. At most 256 KiB per script, 1 MiB in all, 256 scripts.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `path` | string (pattern) (at most 128 characters) | required | A script file, for example scripts/player.ts. |
| `source` | string (at most 262144 characters) | required |  |
| `asset` | string (pattern) |  | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `path` | string | required |  |
| `chars` | integer ≥ 0 | required |  |
| `created` | boolean | required |  |
| `diagnostics` | list of object | required |  |
| `asset` | string |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a script that does nothing yet:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "script.write",
  "params": {
    "path": "scripts/player.ts",
    "asset": "player",
    "source": "import { Behavior } from 'retro32';\nexport default class Player extends Behavior {}\n"
  }
}
```

## skeleton

### skeleton.addBone

**Add a bone.** Adds one bone to a character, below the character itself or below another bone, with the meshes that hang from it. See skeleton.create, which adds many.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | The character: the id of the entity that its bones hang from. |
| `name` | string (at most 128 characters) | required | The name of a bone. |
| `parent` | string (at most 128 characters) |  | The bone that this one hangs from; default the character itself. |
| `position` | list of exactly 3 of number -10000–10000 |  | Where its joint is, seen from the joint of its parent: the point it turns about. Default the tip of the parent. |
| `degrees` | list of exactly 3 of number -3600–3600 |  | Turned by [x, y, z] degrees: about z first, then about x, then about y. |
| `tip` | list of exactly 3 of number -10000–10000 |  | Where the bone ends, seen from its joint: [0, -0.3, 0] hangs down. For the tools and for the place of its parts. |
| `parts` | list of object |  | Meshes that hang from the bone. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `parts` | list of integer ≥ 1 | required | The entity ids of the parts, in order. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a tail:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "skeleton.addBone",
  "params": {
    "scene": "main",
    "entity": 3,
    "name": "tail",
    "parent": "hips",
    "position": [
      0,
      0.05,
      0.1
    ],
    "tip": [
      0,
      0.1,
      0.4
    ]
  }
}
```

### skeleton.attach

**Hang a mesh from a bone.** Adds a part to a character: an entity with a mesh that hangs from a bone and moves with it. Without a position it is put in the middle of the bone. Change it later with component.set, or change its shape for all who have it with mesh.setGeometry.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | The character: the id of the entity that its bones hang from. |
| `bone` | string (at most 128 characters) | required | The name of a bone. |
| `mesh` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (at most 128 characters) |  | What the part is called; default the name of its bone and "shape". |
| `position` | list of exactly 3 of number -10000–10000 |  | Where its middle is, seen from the joint of the bone; default the middle of the bone. |
| `degrees` | list of exactly 3 of number -3600–3600 |  | Turned by [x, y, z] degrees: about z first, then about x, then about y. |
| `scale` | list of exactly 3 of number -1000–1000 |  | Stretched along x, y and z. |
| `tint` | string (pattern) |  | The colour of the part (#rrggbb): the mesh is multiplied with it. Parts can share a mesh and have other colours. |
| `texture` | string (pattern) |  | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `unlit` | boolean |  | Shows the colours as they are, without light: for eyes and lamps. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `name` | string (at most 128 characters) | required | A name of 1 to 128 characters. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a hat:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "skeleton.attach",
  "params": {
    "scene": "main",
    "entity": 3,
    "bone": "head",
    "mesh": "cone",
    "name": "hat",
    "position": [
      0,
      0.45,
      0
    ],
    "tint": "#802020"
  }
}
```

### skeleton.create

**Give a character bones.** Adds bones below an entity with a Transform3D, and the meshes that hang from them, as one change. A bone is a joint: what hangs from it turns with it, about its joint. Parents come before their children. Forward is -z, up is +y, and the left hand of a character is at -x. Bones are entities, so entity.* and component.* work on them too; clips move them by their names (animation3D.create). character.create makes a whole person or animal; skeleton.mirror makes the right side of a body from the left one.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | The character: the id of the entity that its bones hang from. |
| `bones` | list of object | required |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `bones` | object (any content) | required | The entity id of each new bone, by its name. |
| `parts` | list of integer ≥ 1 | required | The entity ids of the parts, in order. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, an arm with a hand:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "skeleton.create",
  "params": {
    "scene": "main",
    "entity": 3,
    "bones": [
      {
        "name": "left arm",
        "position": [
          -0.25,
          1.2,
          0
        ],
        "tip": [
          0,
          -0.3,
          0
        ],
        "parts": [
          {
            "mesh": "arm",
            "tint": "#3060c0"
          }
        ]
      },
      {
        "name": "left forearm",
        "parent": "left arm",
        "tip": [
          0,
          -0.28,
          0
        ],
        "parts": [
          {
            "mesh": "arm",
            "tint": "#e0b090"
          }
        ]
      }
    ]
  }
}
```

### skeleton.mirror

**Make one side of a body like the other.** Builds the right side of a character from its left one (or the other way round): everything whose name has the word `from` in it, with all that hangs from it, gets a twin on the other side whose name has `to` instead. A twin that is there already is put where the mirror says and gets the same mesh and colours; what only the other side has (a sword in one hand) stays. Clips are not changed: animation3D.copyPose mirrors those.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | The character: the id of the entity that its bones hang from. |
| `from` | string (at most 32 characters) |  | The word in the names of the side that is there; default "left". |
| `to` | string (at most 32 characters) |  | The word in the names of the side that is made; default "right". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `made` | list of string | required | The twins that are new. |
| `updated` | list of string | required | The twins that were there. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, the right arm and leg from the left ones:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "skeleton.mirror",
  "params": {
    "scene": "main",
    "entity": 3
  }
}
```

### skeleton.query

**Read the bones of a character.** The bones of a character as a tree: where each joint is, how it is turned at rest, how long the bone is, and the parts that hang from it; and the clips of the character. `joint` and `end` say where the bone begins and ends in metres from where the character stands, worked out by the engine: at rest, or `time` seconds into `clip`.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | The character: the id of the entity that its bones hang from. |
| `clip` | string (at most 64 characters) |  |  |
| `time` | number 0–3600 |  | With `clip`; default 0. |

Result:

| name | type | | description |
|---|---|---|---|
| `name` | string | required |  |
| `bones` | list of object | required |  |
| `parts` | list of object (any content) | required | What hangs from the character itself, not from a bone. |
| `clips` | list of object | required |  |
| `bounds` | object |  | The box around everything that is seen of it, in metres from where the character stands. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

## sound

### sound.delete

**Delete a sound file.** Deletes a sound file of the project that no asset plays (`unused` in sound.list). asset.remove removes a sound together with its file.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `path` | string (pattern) (at most 128 characters) | required | A sound file, for example assets/door.wav. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### sound.import

**Bring in a sound file.** Puts a WAV, MP3 or OGG file into the project (`assets/<id>.wav` and so on) and makes a sound of it. `data` is the file as base64 text. A sound has at most 8 MB and 10 minutes; a WAV file is made smaller first (16 bits, 32,000 samples a second, one channel if both are the same), and the title and cover picture of an MP3 file are left out. WAV is best for short effects, MP3 for long music and speech, OGG for music that has to loop without a gap. Only bring in what you made or may use; sound.make makes sounds without a file. It is heard when something plays it: the music of a scene (scene.update with `sound`), a SoundSource component, a step of a dialogue, or a script (`audio.play`).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `data` | string (at most 44739248 characters) | required | The sound file as base64 text. |
| `group` | "effects" \| "music" \| "ambience" \| "voice" \| "interface" |  | What it belongs to, so that a player can make all of its kind softer. Default effects. Music and ambience start again at their end unless `loop` is false. |
| `volume` | number 0–2 |  | How loud it is; default 1. |
| `loop` | boolean |  | Whether it starts again at its end. |
| `loopFrom` | number 0–600 |  | Seconds at which it goes on when it starts again: what is before is heard only once. |
| `vary` | number 0–0.5 |  | By how much of its pitch it is different each time, so that steps and blows do not sound alike: 0.1 is 10 percent up or down. |
| `replace` | boolean |  | Put the sound in the place of the one that the asset has. Its group, volume and the like stay unless they are given. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `source` | string | required | The file in the project, or the kind of recipe. |
| `seconds` | number ≥ 0 | required |  |
| `replaced` | boolean | required |  |
| `bytes` | integer ≥ 0 | required |  |
| `format` | "wav" \| "mp3" \| "ogg" |  |  |
| `channels` | integer 1–2 |  |  |
| `rate` | integer ≥ 1 |  | Samples a second. |
| `codec` | "vorbis" \| "opus" |  |  |
| `note` | string |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### sound.list

**List the sounds.** Lists the sounds of the project: how long they are, what they belong to, where they are used, and what kind of file they are. `unused` names sound files that no asset plays (sound.delete removes one).

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `sounds` | list of object | required |  |
| `unused` | list of string | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### sound.make

**Make a sound without a file.** Makes a sound from a recipe that the engine plays itself, so that no file and no licence is needed. Give one of three things. `preset`: one that comes with the engine (coin, jump, land, step, hit, slash, clash, hurt, break, explosion, shot, magic, power-up, lose, door, splash, bell, click, confirm, cancel, talk-high, talk-low, adventure, battle, calm, mystery, desert, victory, defeat, wind, rain, sea, fire, night; sound.presets describes them), for effects also higher or lower with `pitch` and longer or shorter with `length`. `tone`: up to eight layers of simple waves with a beginning and an end, for effects: {"layers":[{"wave":"square","from":900,"to":300,"fall":0.2}]}. `tune`: music in notes, with instruments (tones that are made for the note C4) and tracks of lines such as "C4 - E4 . | G4,C5 - - x!": a word is one step, "-" holds the note, "." is silence, "," sounds together, "|" is only for the eye, "x" plays a drum as it was made, "!" is louder and "?" softer; t and d are a quarter tone up and down. Shorter tracks start again until the longest is over. project.schema with part "asset" describes every field. Listen to it in numbers with sound.measure.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `preset` | string (at most 64 characters) |  | The id of a sound that comes with the engine (sound.presets). |
| `pitch` | number 0.25–4 |  | With an effect from `preset`: how high it is, 2 is an octave higher. To change only how it is played, use `pitch` of audio.play or SoundSource. |
| `length` | number 0.1–8 |  | With an effect from `preset`: how long it is, 2 is twice as long. |
| `tone` | object (any content) |  | The recipe of an effect. |
| `tune` | object (any content) |  | A piece of music in notes. |
| `group` | "effects" \| "music" \| "ambience" \| "voice" \| "interface" |  | What it belongs to, so that a player can make all of its kind softer. Default effects. Music and ambience start again at their end unless `loop` is false. |
| `volume` | number 0–2 |  | How loud it is; default 1. |
| `loop` | boolean |  | Whether it starts again at its end. |
| `loopFrom` | number 0–600 |  | Seconds at which it goes on when it starts again: what is before is heard only once. |
| `vary` | number 0–0.5 |  | By how much of its pitch it is different each time, so that steps and blows do not sound alike: 0.1 is 10 percent up or down. |
| `replace` | boolean |  | Put the sound in the place of the one that the asset has. Its group, volume and the like stay unless they are given. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `source` | string | required | The file in the project, or the kind of recipe. |
| `seconds` | number ≥ 0 | required |  |
| `replaced` | boolean | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a sword through the air:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sound.make",
  "params": {
    "id": "slash",
    "preset": "slash"
  }
}
```

Example, a deep, slow explosion:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sound.make",
  "params": {
    "id": "big-bang",
    "preset": "explosion",
    "pitch": 0.6,
    "length": 1.8
  }
}
```

Example, a door bell of two notes:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sound.make",
  "params": {
    "id": "doorbell",
    "tone": {
      "layers": [
        {
          "wave": "sine",
          "from": 660,
          "fall": 0.6
        },
        {
          "wave": "sine",
          "from": 520,
          "at": 0.4,
          "fall": 1
        }
      ]
    }
  }
}
```

Example, four bars of music:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sound.make",
  "params": {
    "id": "song",
    "group": "music",
    "tune": {
      "tempo": 120,
      "steps": 2,
      "instruments": {
        "bass": {
          "sustain": true,
          "layers": [
            {
              "wave": "triangle",
              "from": 261.63,
              "fall": 0.08
            }
          ]
        },
        "drum": {
          "layers": [
            {
              "wave": "noise",
              "from": 9000,
              "fall": 0.06,
              "low": 3000
            }
          ]
        }
      },
      "tracks": [
        {
          "instrument": "bass",
          "notes": [
            "A2 - E3 - A2 - G2 - | F2 - C3 - G2 - E2 -"
          ]
        },
        {
          "instrument": "drum",
          "volume": 0.5,
          "notes": [
            "x . x? x"
          ]
        }
      ]
    }
  }
}
```

### sound.measure

**Listen to a sound in numbers.** Tells what a sound is like for somebody who cannot hear it: how loud it is (in decibels: 0 is as loud as it gets, -20 is soft, -60 is next to nothing), and for each of `parts` pieces of the same length its loudness, its strongest pitch in Hertz (left out for noise) and how bright it is. It measures recipes and WAV files as they are, before `volume`. MP3 and OGG files can only be opened by a browser, so for them the answer has only the length.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `parts` | integer 1–64 |  | Pieces to measure; default 8. |

Result:

| name | type | | description |
|---|---|---|---|
| `seconds` | number ≥ 0 | required |  |
| `peak` | number ≥ 0 |  | The loudest sample, 1 is the most that can be played. |
| `loudness` | number |  | The loudness of the loudest half second in decibels. |
| `parts` | list of object |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### sound.presets

**List the sounds that come with the engine.** Effects, music and ambiences that come with the engine as recipes, made for it and free to use and change. sound.make puts one into the project. With `group` only those of one kind.

_scope `read`; works without an open project._

Parameters:

| name | type | | description |
|---|---|---|---|
| `group` | "effects" \| "music" \| "ambience" \| "voice" \| "interface" |  | What it belongs to, so that a player can make all of its kind softer. Default effects. Music and ambience start again at their end unless `loop` is false. |

Result:

| name | type | | description |
|---|---|---|---|
| `presets` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### sound.set

**Change how a sound is played.** Changes the group, the volume, the loop or the variation of a sound, wherever it is played. null takes a value away, so that the default counts. sound.make and sound.import with `replace` change the sound itself.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `group` | "effects" \| "music" \| "ambience" \| "voice" \| "interface" or null |  |  |
| `volume` | number 0–2 or null |  |  |
| `loop` | boolean or null |  |  |
| `loopFrom` | number 0–600 or null |  |  |
| `vary` | number 0–0.5 or null |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, steps that do not sound alike:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sound.set",
  "params": {
    "id": "footstep",
    "vary": 0.15
  }
}
```

## sprite

### sprite.colors

**List the colours of a sprite sheet.** The colours that can be seen in the picture of a sprite sheet, the most used first (at most 64 are listed), and its palettes: the same picture in other colours (sprite.setPalette). Ask for this before making a palette, which names colours exactly as they are in the picture.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |

Result:

| name | type | | description |
|---|---|---|---|
| `colors` | list of object | required |  |
| `colorCount` | integer ≥ 0 | required | How many different colours there are, also those that are not listed. |
| `palettes` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

Example, the colours of the hero:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sprite.colors",
  "params": {
    "id": "hero"
  }
}
```

### sprite.createHero

**Add a 2D character that the player moves.** Adds an entity that shows a sprite sheet and is moved by the keys, the stick or the finger: it gets a box to collide with (the part of the picture that is not empty), a CharacterController2D whose speeds suit its size, and a small script that plays the clip that fits and turns the picture to the side where it goes. Clips that are called idle, walk, jump and fall are found (also stand, run and the like); others are named in `clips`. A sheet without clips gets "walk" of its frames, and one without a clip for standing gets "idle" of the first picture of its walk. View "side" is for platform games: it falls, so it needs something to stand on (a tile map with solid tiles, or a Collider2D). View "top" is for games seen from above: it walks to all sides, and plays "walk-up" and "walk-down" if the sheet has them. For a person or an animal in 3D use character.create.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `atlas` | string (pattern) | required | The sprite sheet (an asset of the kind "atlas"). |
| `name` | string (at most 128 characters) |  | Default "Hero". |
| `position` | list of exactly 2 of number -1000000–1000000 |  | [x, y]: where its feet are; default [0, 0]. |
| `view` | "side" \| "top" |  | How the game is seen; default "side". |
| `clips` | object |  | Which clip of the sheet shows which movement, where the names do not say it. |
| `camera` | boolean |  | Whether the camera of the scene follows it; default false. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | integer ≥ 1 | required |  |
| `name` | string | required |  |
| `clips` | object (any content) | required | The clip that is played for each movement: idle, walk, jump, fall. What is not there has no clip. |
| `script` | string | required | The file of the script that chooses the clips. |
| `made` | list of string |  | Clips that the sheet did not have and has now. |
| `missing` | list of "idle" \| "walk" |  | Movements that no clip of the sheet is called after, so the picture does not change with them. Name them in `clips`, or rename the clips. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, the hero of a platform game:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sprite.createHero",
  "params": {
    "scene": "main",
    "atlas": "hero",
    "position": [
      160,
      176
    ],
    "camera": true
  }
}
```

Example, seen from above, with clips of other names:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sprite.createHero",
  "params": {
    "scene": "main",
    "atlas": "hero",
    "name": "Knight",
    "view": "top",
    "clips": {
      "walk": "walk"
    }
  }
}
```

### sprite.draw

**Draw a picture as text.** Draws pixel art from text and puts it into the project as a sprite sheet (or with `kind` "texture" as a texture for meshes): every character of a line is one pixel, and `palette` gives its colour; a dot and a space are clear. Every frame is a list of lines, and all frames have the same size, at most 256 pixels on a side. The sheet is cut into these frames, in this order. With `replace` the drawing takes the place of the picture the asset has: pivots and clips stay, and have to fit the new frames.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `palette` | object (any content) | required | The colour of each character: {"r": "#e04040"}. "#rrggbbaa" sets how solid it is. |
| `frames` | list of list of string (at most 512 characters) | required | The frames, each a list of lines from top to bottom. |
| `kind` | "atlas" \| "texture" |  | atlas (the default): a sprite sheet; texture: a picture for meshes. |
| `repeat` | boolean |  | Textures only: repeat (wrap) the image when UVs go past 1; default true. |
| `replace` | boolean |  | Put the picture in the place of the one that the asset has. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string | required |  |
| `source` | string | required | The file in the project. |
| `width` | integer ≥ 1 | required |  |
| `height` | integer ≥ 1 | required |  |
| `replaced` | boolean | required |  |
| `frameCount` | integer ≥ 1 |  |  |
| `cut` | "grid" \| "rects" |  |  |
| `columns` | integer ≥ 1 |  |  |
| `rows` | integer ≥ 1 |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a coin of two frames:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sprite.draw",
  "params": {
    "id": "coin",
    "palette": {
      "o": "#a86810",
      "y": "#f8c830",
      "w": "#fff8c0"
    },
    "frames": [
      [
        ".oo.",
        "owyo",
        "oyyo",
        ".oo."
      ],
      [
        ".oo.",
        ".oo.",
        ".oo.",
        ".oo."
      ]
    ]
  }
}
```

### sprite.get

**Read a sprite sheet.** How a sprite sheet (an atlas asset) is cut into frames, where their pivots and solid parts are, its animation clips, and which entities show it. Lists up to 256 frames from `from` on. `pivot` is left out for frames that use the project's default pivot (settings.assetDefaults.spritePivot).

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `from` | integer 0–4095 |  | The first frame to list; default 0. |
| `limit` | integer 1–256 |  |  |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string | required |  |
| `source` | string | required |  |
| `cut` | "grid" \| "rects" | required | grid: equal frames that touch; rects: a rectangle for each frame. |
| `frameCount` | integer ≥ 1 | required |  |
| `frames` | list of object | required |  |
| `clips` | list of object | required |  |
| `usedBy` | list of object | required | At most 100 are listed. |
| `picture` | object |  |  |
| `columns` | integer ≥ 1 |  |  |
| `pivot` | list of exactly 2 of number |  | For every frame without its own. |
| `bounds` | list of exactly 4 of number |  | For every frame without its own. |
| `characters` | string |  | For letters: the character of each frame, in frame order (sprite.setFont). |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

Example, the frames and clips of a sheet:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sprite.get",
  "params": {
    "id": "hero"
  }
}
```

### sprite.import

**Bring in a picture.** Puts a PNG file into the project (`assets/<id>.png`) and makes a sprite sheet of it, or with `kind` "texture" a texture for meshes. `data` is the file as base64 text: at most 17825792 bytes and 2048 by 2048 pixels. A sheet is cut as sprite.slice does it (`cell`, `rects` or `find`); without a cut the whole picture is one frame. With `replace` the new picture takes the place of the one the asset has: its frames, pivots and clips stay, and have to fit, unless a new cut is given. Only the picture itself is kept: notes, dates, places and colour profiles that the file holds are left out.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `data` | string (at most 23767724 characters) | required | The PNG file as base64 text. |
| `kind` | "atlas" \| "texture" |  | atlas (the default): a sprite sheet; texture: a picture for meshes. |
| `repeat` | boolean |  | Textures only: repeat (wrap) the image when UVs go past 1; default true. |
| `replace` | boolean |  | Put the picture in the place of the one that the asset has. |
| `cell` | list of exactly 2 of integer 1–1024 |  | Frame size [width, height] in pixels. |
| `origin` | list of exactly 2 of integer 0–4095 |  | With `cell`: where the first frame starts; default [0, 0]. |
| `spacing` | list of exactly 2 of integer 0–1024 |  | With `cell`: empty pixels between frames [across, down]; default [0, 0]. |
| `frames` | integer 1–4096 |  | With `cell`: how many frames to make, when the last row is not full. |
| `rects` | list of list of exactly 4 of integer 0–4095 |  | Frames cut by hand: frame i is the i-th rectangle. |
| `find` | object |  | Finds the pictures by themselves: whatever has transparent pixels all around it becomes a frame, row by row and from left to right. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string | required |  |
| `source` | string | required | The file in the project. |
| `width` | integer ≥ 1 | required |  |
| `height` | integer ≥ 1 | required |  |
| `replaced` | boolean | required |  |
| `frameCount` | integer ≥ 1 |  |  |
| `cut` | "grid" \| "rects" |  |  |
| `columns` | integer ≥ 1 |  |  |
| `rows` | integer ≥ 1 |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a picture of one red pixel:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sprite.import",
  "params": {
    "id": "dot",
    "data": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=="
  }
}
```

### sprite.renamePalette

**Rename a palette.** Gives a palette of a sprite sheet another name, also in every sprite and tile map that wears it. Scripts are not changed; the result lists those that may name it.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `to` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `updated` | integer ≥ 0 | required |  |
| `scripts` | list of string | required | Scripts that have the old name in quotes. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### sprite.setFont

**Say which characters a sheet shows.** Makes a sprite sheet of letters into a font, so that Text2D can write with it: `chars` has one character for each frame, in frame order. Without `widths` every character is as wide as what is drawn in its frame (an empty frame, for the space, gets a third of the widest letter), so draw the letters at the left edge of their frames. A character that a text needs and the font lacks is shown as a similar one (without its accent, in the other case) or as a question mark. `chars` null makes the sheet an ordinary one again (refused while a text is written with it). The built-in letters (asset.add with builtin:letters) are a font already.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `chars` | string (at most 1024 characters) or null | required |  |
| `widths` | list of integer 0–1024 |  | The width of each character in pixels. |
| `spacing` | integer -64–64 |  | Pixels between two characters; default 1. |
| `lineHeight` | integer 1–1024 |  | Pixels from the top of one line to the top of the next; default: the height of the tallest frame. |
| `shadow` | integer 1–16 |  | How many pixels the shadow of a text lies to the right and below; default 1. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `characters` | integer ≥ 1 |  |  |
| `widths` | list of integer ≥ 0 |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, ten digits in the first ten frames:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sprite.setFont",
  "params": {
    "id": "digits",
    "chars": "0123456789"
  }
}
```

### sprite.setFrameMetadata

**Set the pivot, the solid part and the movement of frames.** Sets the pivot (the pixel that lands on the entity's position) and the bounds (the solid part) of the listed frames, or of the whole sheet when `frames` is left out. A frame without its own values uses the sheet's. null removes a value. A SpriteRenderer with a `pivot` of its own keeps that one. `clip` is for tile maps: wherever a tile is painted with one of the listed frames, it shows that clip of the sheet over and over (water, torches, grass), every one in step, and is as solid as before.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `frames` | list of integer 0–4095 |  | The frames to change; left out: the values of the whole sheet. |
| `pivot` | list of exactly 2 of number -4096–4096 or null |  |  |
| `bounds` | list of exactly 4 of number -4096–4096 or null |  |  |
| `clip` | string (pattern) or null |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, feet in the middle of the bottom edge, for every frame:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sprite.setFrameMetadata",
  "params": {
    "id": "hero",
    "pivot": [
      16,
      32
    ]
  }
}
```

Example, one frame leans forward:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sprite.setFrameMetadata",
  "params": {
    "id": "hero",
    "frames": [
      2
    ],
    "pivot": [
      14,
      32
    ]
  }
}
```

Example, the tile of frame 8 moves:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sprite.setFrameMetadata",
  "params": {
    "id": "tiles",
    "frames": [
      8
    ],
    "clip": "water"
  }
}
```

### sprite.setPalette

**Give a sprite sheet a palette.** Makes (or replaces) a palette of a sprite sheet: which colours of the picture are shown as which others. A sprite or a tile map then wears it with `palette` (component.set), and a script with `entity.sprite.palette = "red"`; one picture gives a hero in blue and one in red. Colours have to be named exactly as they are in the picture (sprite.colors lists them); those that are not in it are listed in `unused`. `colors` null deletes the palette (refused while something wears it). A sheet has at most 32 palettes with 64 colours each, and each palette takes as much graphics memory as the picture.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (pattern) | required | A clip name: lower-case letters, digits, "-" and "_". |
| `colors` | object (any content) or null | required |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `unused` | list of string | required | Colours of the palette that the picture does not have. |
| `scripts` | list of string | required | After deleting: scripts that have the name in quotes and may ask for it. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a hero in red:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sprite.setPalette",
  "params": {
    "id": "hero",
    "name": "red",
    "colors": {
      "#3a6ea5": "#a53a3a"
    }
  }
}
```

### sprite.slice

**Cut a sprite sheet into frames.** Cuts the picture of a sprite sheet again. Give `cell` (the size of one frame) for equal frames, as many as fit, row by row, with `origin` and `spacing` if the sheet has a border or gaps; `find` for pictures of any size that transparent pixels separate; or `rects` for frames cut by hand. Clips and the pivots of frames that still exist stay as they are; the data of frames that are gone is dropped. Without `was`, whoever shows frame 3 shows the new frame 3 afterwards, painted tile maps too. Refused if a clip, an entity or a tile map uses a frame that would be gone (the message says where), or if a frame lies outside the picture.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `cell` | list of exactly 2 of integer 1–1024 |  | Frame size [width, height] in pixels. |
| `origin` | list of exactly 2 of integer 0–4095 |  | With `cell`: where the first frame starts; default [0, 0]. |
| `spacing` | list of exactly 2 of integer 0–1024 |  | With `cell`: empty pixels between frames [across, down]; default [0, 0]. |
| `frames` | integer 1–4096 |  | With `cell`: how many frames to make, when the last row is not full. |
| `rects` | list of list of exactly 4 of integer 0–4095 |  | Frames cut by hand: frame i is the i-th rectangle. |
| `find` | object |  | Finds the pictures by themselves: whatever has transparent pixels all around it becomes a frame, row by row and from left to right. |
| `was` | list of integer 0–4095 or null |  | With `rects`, when frames are deleted, added in between or put in another order: the number each frame had before, or null for a new one. The clips, the frame data, the entities and the tile maps of the sheet are changed to go on showing the same pictures. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `frameCount` | integer ≥ 1 | required |  |
| `cut` | "grid" \| "rects" | required |  |
| `dropped` | integer ≥ 0 | required | How many frames lost the pivot or bounds they had of their own, because they are gone. |
| `columns` | integer ≥ 1 |  |  |
| `rows` | integer ≥ 1 |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, frames of 32 by 32 pixels, as many as fit:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sprite.slice",
  "params": {
    "id": "hero",
    "cell": [
      32,
      32
    ]
  }
}
```

Example, two frames of different sizes:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "sprite.slice",
  "params": {
    "id": "hero",
    "rects": [
      [
        0,
        0,
        32,
        32
      ],
      [
        32,
        8,
        24,
        24
      ]
    ]
  }
}
```

## test

### test.delete

**Delete a test.** Deletes a test file from the project (undo brings it back).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) | required | A name: lower-case letters, digits, "-" and "_" (at most 64), starting with a letter or digit. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `path` | string | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### test.get

**Get a test.** Returns the content of a test file: its description, seed, save and steps, exactly as test.write took them.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) | required | A name: lower-case letters, digits, "-" and "_" (at most 64), starting with a letter or digit. |

Result:

| name | type | | description |
|---|---|---|---|
| `name` | string | required |  |
| `path` | string | required |  |
| `test` | object | required | A test: a game started fresh from the project, then steps in order. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### test.list

**List tests.** Lists the tests of the project (tests/*.test.json) with the number of steps and whether the file is valid.

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `tests` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### test.run

**Run tests.** Runs one test (`name`) or all tests of the project. Every test starts its own fresh game from the project as it is now, so tests do not affect each other or the game you are running (with the trusted runner, the running game is ended first). A test fails at its first condition that does not hold, and the report says the step, the tick, the condition and what was found, with the game status and the last log lines. `maxMs` is the wall-clock budget of the whole call (default 60000); tests that did not get their turn are reported as skipped.

_scope `run`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) |  | A name: lower-case letters, digits, "-" and "_" (at most 64), starting with a letter or digit. |
| `runner` | "sandbox" \| "trusted" |  | "sandbox" (default): headless Chrome with the network blocked. "trusted": in the host process with no protection, only if the person who started the host allowed it. |
| `maxMs` | integer 100–600000 |  |  |

Result:

| name | type | | description |
|---|---|---|---|
| `passed` | boolean | required | True if tests ran, all passed and none was skipped. |
| `ran` | integer ≥ 0 | required |  |
| `failed` | integer ≥ 0 | required |  |
| `skipped` | integer ≥ 0 | required |  |
| `tests` | list of object | required |  |
| `runner` | string | required |  |
| `ms` | number ≥ 0 | required |  |
| `note` | string |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

Example, run all tests:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "test.run",
  "params": {}
}
```

### test.write

**Write a test.** Creates or replaces the test tests/<name>.test.json. A test starts the game fresh, or from a `save` (see runtime.saved), and runs its `steps` in order; a step holds inputs for some ticks (`ticks` with `move`, `look`, `buttons`, `press` or `pointer`, or a `sequence`), may wait `until` conditions hold within those ticks, and then checks its `assert` conditions. The first condition that does not hold fails the test, with what was found. The test is checked when written: the shape, the conditions, and the button names against the project. test.run runs it.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) | required | A name: lower-case letters, digits, "-" and "_" (at most 64), starting with a letter or digit. |
| `test` | object | required | A test: a game started fresh from the project, then steps in order. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `path` | string | required |  |
| `steps` | integer ≥ 1 | required |  |
| `replaced` | boolean | required |  |
| `checks` | integer ≥ 0 | required | How many conditions (assert and until) the test holds. |
| `warning` | string |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, walk right and expect to have moved:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "test.write",
  "params": {
    "name": "walk",
    "test": {
      "description": "The hero walks to the right.",
      "steps": [
        {
          "name": "starts at the left",
          "assert": [
            {
              "entity": {
                "name": "Hero"
              },
              "component": "Transform2D",
              "path": "/position/0",
              "lt": 40
            }
          ]
        },
        {
          "name": "walk for a second",
          "ticks": 60,
          "move": [
            127,
            0
          ],
          "assert": [
            {
              "entity": {
                "name": "Hero"
              },
              "component": "Transform2D",
              "path": "/position/0",
              "gt": 60
            }
          ]
        }
      ]
    }
  }
}
```

## text

### text.delete

**Delete a text that scripts show.** Deletes a text for scripts. Refused while a script has its name in quotes: the message names the script.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) | required | The name of a text, as in texts.get("found"): lower-case letters, digits, "-" and "_". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### text.list

**List the texts that scripts show.** Lists the texts that scripts get with texts.get("name"), with the scripts that have the name in quotes.

_scope `read`._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `texts` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### text.set

**Write a text that a script shows.** Writes a text for scripts: texts.get("found", { n: 3 }) gives the one called "found" with 3 in the place of {n}. Words that stand here instead of in a script can be translated (language.lines), and changed without reading code.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (pattern) | required | The name of a text, as in texts.get("found"): lower-case letters, digits, "-" and "_". |
| `text` | string (at most 2000 characters) | required |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `created` | boolean | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, what a chest says:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "text.set",
  "params": {
    "name": "found",
    "text": "You found {n} coins!"
  }
}
```

## tilemap

### tilemap.create

**Create a tile map.** Adds an entity with a tile map to a scene and returns its id. A tile is a frame of the sprite sheet `atlas`, and is solid where the sheet says so: give its frames `bounds` with sprite.setFrameMetadata, for example [0, 0, 16, 16] for a whole block. `rows` draws the first tiles as text: a character is a cell, a dot empties it, a space leaves it as it is, and `legend` gives the tile of every other character. The entity stands at the top-left corner of cell 0, 0 (its rotation and scale do not count). Use a map of its own for what is behind and in front, with `solid: false` where nothing should be stopped.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (at most 128 characters) | required | A name of 1 to 128 characters. |
| `atlas` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `parent` | integer 1–4294967295 |  | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `position` | list of exactly 2 of number -1000000–1000000 |  | [x, y] of the top-left corner of cell 0, 0. |
| `cell` | list of exactly 2 of integer 1–1024 |  | Width and height of a cell in world units; default: the size of frame 0. |
| `layer` | integer -32768–32767 |  | Higher layers are drawn in front, and layers below 0 behind; default 0. In the same layer and order, a map is behind the sprites. |
| `order` | integer -32768–32767 |  | Order within the layer; default 0. |
| `solid` | boolean |  | false: nothing is stopped by this map; default true. |
| `tint` | string (pattern) |  | A colour that the tiles are multiplied with, "#rrggbb" or "#rrggbbaa". |
| `at` | list of exactly 2 of integer -16384–16383 |  | With `rows`: [column, row] of the first character; default [0, 0]. |
| `rows` | list of string (at most 4096 characters) |  | A piece of the map as text, one line for each row: a character is a cell, a dot empties it, a space leaves it as it is, and `legend` gives the tile of every other character. |
| `legend` | object (any content) |  | The tile of each character of `rows`, for example {"#": 1, "=": 0}. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `tiles` | integer ≥ 0 | required | Cells with a tile. |
| `chunks` | integer ≥ 0 | required | Chunks of 16 x 16 cells. |
| `extent` | list of exactly 4 of integer -16384–32768 |  | The smallest rectangle with all tiles; left out for an empty map. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a floor with a step, from the frames 0 (grass) and 1 (earth) of a sheet:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tilemap.create",
  "params": {
    "scene": "main",
    "name": "Ground",
    "atlas": "tiles",
    "layer": 1,
    "at": [
      0,
      11
    ],
    "rows": [
      "......====",
      "======####",
      "##########"
    ],
    "legend": {
      "=": 0,
      "#": 1
    }
  }
}
```

### tilemap.query

**Read a tile map.** Returns what a tile map is made of, how far it reaches, and its cells as text: `rows` with a `legend`, in the form that tilemap.setCells takes. Without `rect` the whole map is read, if it is at most 65536 cells large (`extent` says how large it is); with it, that part.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) |  | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 |  | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `prefab` | string (pattern) |  | A prefab, instead of `scene` and `entity`. |
| `rect` | list of exactly 4 of integer -16384–32768 |  | A rectangle of cells: [column, row, columns, rows]. |

Result:

| name | type | | description |
|---|---|---|---|
| `atlas` | string | required |  |
| `frames` | integer ≥ 1 | required | How many tiles the sheet has. |
| `cell` | list of exactly 2 of number | required | Width and height of a cell in world units. |
| `position` | list of exactly 2 of number | required | [x, y] of the top-left corner of cell 0, 0 (relative to the parent, if the entity has one). |
| `solid` | boolean | required | Whether the solid tiles stop anything. |
| `tiles` | integer ≥ 0 | required | Cells with a tile. |
| `chunks` | integer ≥ 0 | required | Chunks of 16 x 16 cells. |
| `extent` | list of exactly 4 of integer -16384–32768 |  | The smallest rectangle with all tiles; left out for an empty map. |
| `at` | list of exactly 2 of integer -16384–16383 |  | [column, row] of the first character of `rows`. |
| `rows` | list of string |  |  |
| `legend` | object (any content) |  | The tile of each character; a dot is an empty cell. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

Example, the whole map:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tilemap.query",
  "params": {
    "scene": "main",
    "entity": 7
  }
}
```

Example, what is around column 40:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tilemap.query",
  "params": {
    "scene": "main",
    "entity": 7,
    "rect": [
      32,
      0,
      16,
      14
    ]
  }
}
```

### tilemap.setCells

**Paint a tile map.** Changes cells of a tile map, in one undo step: `rect` fills a rectangle with `tile`, `rows` draws a piece as text, and `cells` sets single cells. They are done in this order, so a later one paints over an earlier one; `clear` empties the whole map first. In `rows`, a character is a cell, a dot empties it, a space leaves it as it is, and `legend` gives the tile of every other character. Columns go to the right and rows go down from cell 0, 0; both may be negative. Everything else of the map stays as it is. One call writes at most 65536 cells.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) |  | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 |  | An entity id (unique within its scene; not given out again while the project stays loaded). |
| `prefab` | string (pattern) |  | A prefab, instead of `scene` and `entity`. |
| `clear` | boolean |  | Empty the whole map first. |
| `rect` | list of exactly 4 of integer -16384–32768 |  | A rectangle of cells: [column, row, columns, rows]. |
| `tile` | integer -1–4095 |  | The number of a frame in the sheet; -1 empties the cell. |
| `at` | list of exactly 2 of integer -16384–16383 |  | With `rows`: [column, row] of the first character; default [0, 0]. |
| `rows` | list of string (at most 4096 characters) |  | A piece of the map as text, one line for each row: a character is a cell, a dot empties it, a space leaves it as it is, and `legend` gives the tile of every other character. |
| `legend` | object (any content) |  | The tile of each character of `rows`, for example {"#": 1, "=": 0}. |
| `cells` | list of list of exactly 3 of integer -16384–16383 |  | Single cells, each [column, row, tile]; tile -1 empties the cell. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `cellsChanged` | integer ≥ 0 | required | Cells that have another tile than before. |
| `tiles` | integer ≥ 0 | required | Cells with a tile. |
| `chunks` | integer ≥ 0 | required | Chunks of 16 x 16 cells. |
| `extent` | list of exactly 4 of integer -16384–32768 |  | The smallest rectangle with all tiles; left out for an empty map. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, a hole two cells wide in the floor:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tilemap.setCells",
  "params": {
    "scene": "main",
    "entity": 7,
    "rect": [
      12,
      12,
      2,
      2
    ],
    "tile": -1
  }
}
```

Example, three platforms:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tilemap.setCells",
  "params": {
    "scene": "main",
    "entity": 7,
    "at": [
      20,
      6
    ],
    "rows": [
      "===       ",
      "     ===  ",
      "        =="
    ],
    "legend": {
      "=": 0
    }
  }
}
```

Example, two single cells:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tilemap.setCells",
  "params": {
    "scene": "main",
    "entity": 7,
    "cells": [
      [
        3,
        9,
        2
      ],
      [
        4,
        9,
        2
      ]
    ]
  }
}
```

## variable

### variable.delete

**Delete a game variable.** Removes the declaration of a variable, or of a family (`begins`). Refused (and nothing changes) while a dialogue, a text or a script uses the variable: the message names them.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) |  | The name: letters, digits and "_", at most 32, not beginning with a digit. |
| `begins` | string (pattern) |  | Instead of `id`: a family, for names that scripts make up, such as "door_" for `door_1`, `door_2`. An empty text allows every name. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### variable.list

**List the game variables.** Lists the game variables that the project declares, with their types and how often and where they are used. Stories and scripts share them, and may only use names that are declared (variable.set). At most `limit` per call (default 200); when `next` is given, call again with `after` set to it.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `find` | string (at most 64 characters) |  | Part of the name, the label or the group (case-insensitive). |
| `limit` | integer 1–500 |  |  |
| `after` | string (pattern) |  | The name: letters, digits and "_", at most 32, not beginning with a digit. |

Result:

| name | type | | description |
|---|---|---|---|
| `variables` | list of object | required |  |
| `total` | integer ≥ 0 | required | How many variables match. |
| `next` | string |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### variable.rename

**Rename a game variable.** Gives a variable another name, in the declaration, in all dialogues and texts, and in scripts where the name stands in vars.get, vars.set or vars.delete. `scripts` lists the files that still have the old name in quotes somewhere else.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | The name: letters, digits and "_", at most 32, not beginning with a digit. |
| `to` | string (pattern) | required | The name: letters, digits and "_", at most 32, not beginning with a digit. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `updated` | integer ≥ 0 | required | How many places were changed with it. |
| `scripts` | list of string | required | Script files that have the old name in quotes in another place; look at them. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### variable.set

**Declare or change a game variable.** Declares a game variable, or changes the declaration of one; what is left out stays, and null takes it away. Stories (`[set coins 5]`, `{coins}`) and scripts (`vars.get("coins")`) may only use declared names, so that a name with a typing mistake is found. Without `start` a variable is not there until something is put into it, and counts as 0, as false and as no text. A number is kept between `min` and `max`.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) |  | The name: letters, digits and "_", at most 32, not beginning with a digit. |
| `begins` | string (pattern) |  | Instead of `id`: a family, for names that scripts make up, such as "door_" for `door_1`, `door_2`. An empty text allows every name. |
| `type` | "any" \| "int" \| "number" \| "bool" \| "text" \| "list" |  | "int" is a whole number, "number" any number, "bool" true or false, "text" words, "list" up to 16 numbers, and "any" takes all of them. Left out for a new variable: what its uses and `start` say. |
| `start` | number or boolean or string (at most 256 characters) or list of number or null |  | What it holds when the game begins. |
| `min` | number or null |  |  |
| `max` | number or null |  |  |
| `keep` | "saved" \| "always" \| "never" or null |  |  |
| `group` | string (at most 64 characters) or null |  |  |
| `label` | string (at most 128 characters) or null |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `created` | boolean | required |  |
| `type` | "any" \| "int" \| "number" \| "bool" \| "text" \| "list" | required | "int" is a whole number, "number" any number, "bool" true or false, "text" words, "list" up to 16 numbers, and "any" takes all of them. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, coins that begin at 3 and never go below 0:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "variable.set",
  "params": {
    "id": "coins",
    "type": "int",
    "start": 3,
    "min": 0
  }
}
```

Example, one for each door that a script names:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "variable.set",
  "params": {
    "begins": "door_",
    "type": "bool"
  }
}
```

Example, a best score, which stays when a new game begins:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "variable.set",
  "params": {
    "id": "best",
    "type": "int",
    "start": 0,
    "keep": "always"
  }
}
```

## voice

### voice.list

**List the lines and their recordings.** Lists what is said in the dialogues, line by line, with the sound that is its recording: what somebody reads aloud in front of a microphone. With `language` the lines as they are in it, and its own recordings; where it has none, the recording of the original is heard. At most `limit` per call (default 200); when `next` is given, call again with `after` set to it.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `language` | string (pattern) |  | A language tag in small letters: "fr", "de", "pt-br". |
| `missing` | boolean |  | Only the lines without a recording. |
| `who` | string (at most 64 characters) |  | Only what this character says; an empty text for what nobody says. |
| `limit` | integer 1–500 |  |  |
| `after` | string (at most 201 characters) |  | What the text is found by: the id of a line or a choice, or its place, such as "@scene/hill/12" or "@character/mia" (language.lines gives it). |

Result:

| name | type | | description |
|---|---|---|---|
| `lines` | list of object | required |  |
| `total` | integer ≥ 0 | required |  |
| `next` | string |  |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### voice.set

**Give a line its recording.** Says which sound is heard while the words of a line are there; null takes it away. `line` is the id of the line (voice.list). With `language` it is the recording in that language. The sound is an asset like any other: sound.import brings the file in, best with the group "voice".

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `line` | string (at most 201 characters) | required | What the text is found by: the id of a line or a choice, or its place, such as "@scene/hill/12" or "@character/mia" (language.lines gives it). |
| `sound` | string (pattern) or null | required |  |
| `language` | string (pattern) |  | A language tag in small letters: "fr", "de", "pt-br". |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `changes` | list of object |  | Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). `place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much. |
| `moreChanges` | integer ≥ 1 |  | Dry run only: how many more places would be different than the ones listed. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

Example, what Mia says first:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "voice.set",
  "params": {
    "line": "hello.a3f2k",
    "sound": "mia-hello"
  }
}
```
