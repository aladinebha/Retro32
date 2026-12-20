# Command reference

Protocol `retro32-commands/1`. This file is generated from the command definitions by `pnpm gen:commands`; do not edit it. The same information, as JSON with the JSON Schemas of the parameters and results, is in `protocol/commands/`.

## How commands work

- Every call is a JSON-RPC 2.0 request whose method is the command name and whose params are named. Every result is an object that carries "revision".
- A command that changes the project also returns "changed". All changes are all-or-nothing: the whole project is validated, and if it would be invalid nothing happens (VALIDATION_FAILED).
- Pass "ifRevision" to a changing command to make it fail with REVISION_CONFLICT if the project is no longer at that revision. Pass "dryRun": true to see what would happen.
- Group changes that belong together with commands.batch: one revision, one undo step, validated once at the end.
- Entities are identified by scene id and entity id. Entity ids start at 1 within each scene and are never reused.
- Some commands need a person to approve them (CONFIRMATION_REQUIRED). Nothing has happened yet. Tell the person, wait for them to approve in the retro32 host, then repeat the exact call with the "confirmation" id from the error.
- Errors name what went wrong and what to do next. The symbolic code is in error.data.code.
- Reads are cheap. The project is small enough to read part by part (project.outline, scene.get, entity.get, component.get).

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

- **api**: [`api.describe`](#apidescribe)
- **asset**: [`asset.add`](#assetadd), [`asset.builtins`](#assetbuiltins), [`asset.list`](#assetlist), [`asset.remove`](#assetremove), [`asset.update`](#assetupdate)
- **commands**: [`commands.batch`](#commandsbatch)
- **component**: [`component.get`](#componentget), [`component.remove`](#componentremove), [`component.set`](#componentset)
- **entity**: [`entity.create`](#entitycreate), [`entity.delete`](#entitydelete), [`entity.get`](#entityget), [`entity.list`](#entitylist), [`entity.update`](#entityupdate)
- **history**: [`history.list`](#historylist), [`history.redo`](#historyredo), [`history.undo`](#historyundo)
- **prefab**: [`prefab.delete`](#prefabdelete), [`prefab.get`](#prefabget), [`prefab.list`](#prefablist), [`prefab.set`](#prefabset)
- **project**: [`project.create`](#projectcreate), [`project.get`](#projectget), [`project.open`](#projectopen), [`project.outline`](#projectoutline), [`project.save`](#projectsave), [`project.update`](#projectupdate), [`project.validate`](#projectvalidate)
- **scene**: [`scene.create`](#scenecreate), [`scene.delete`](#scenedelete), [`scene.get`](#sceneget), [`scene.list`](#scenelist), [`scene.update`](#sceneupdate)
- **script**: [`script.delete`](#scriptdelete), [`script.getApi`](#scriptgetapi), [`script.list`](#scriptlist), [`script.read`](#scriptread), [`script.validate`](#scriptvalidate), [`script.write`](#scriptwrite)

## api

### api.describe

**Describe the commands.** Without parameters: the list of commands you may call (name, scope, one-line summary) with the conventions that apply to all of them. With `method`: the full description of one command, with the JSON Schema of its parameters and result and examples. With `group` (the part before the dot, for example "entity"): the full descriptions of that group.

_scope `read`; works without an open project._

Parameters:

| name | type | | description |
|---|---|---|---|
| `method` | string (at most 64 characters) |  |  |
| `group` | string (at most 32 characters) |  |  |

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
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

## asset

### asset.add

**Add an asset.** Adds an asset to the project. Art and meshes use a built-in source (see asset.builtins); an atlas without a `grid` gets the built-in's suggested grid. A script asset names a script file that exists (write it with script.write first, or use script.write with `asset`). Components refer to assets by id.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `kind` | "atlas" \| "texture" \| "mesh" \| "script" | required | atlas: an image cut into frames (sprites); texture: an image for meshes; mesh: 3D geometry; script: a gameplay script. |
| `source` | string (at most 128 characters) | required |  |
| `grid` | object |  | How an atlas image is cut into frames: frame i is at column i mod columns and row i div columns. |
| `repeat` | boolean |  | Textures only: repeat (wrap) the image when UVs go past 1; default true. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string | required |  |
| `handle` | integer ≥ 1 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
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

**List the built-in art and meshes.** The art and meshes that come with the engine, which asset kinds each can back, its size, and (for images) the grid that cuts it into frames. Use asset.add with one of these sources; importing your own image files arrives with the asset pipeline.

_scope `read`; works without an open project._

Parameters:

_none_

Result:

| name | type | | description |
|---|---|---|---|
| `builtins` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### asset.list

**List assets.** Lists the assets of the project. `handle` is the number the engine uses for the asset (its position in the list plus one).

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `kind` | "atlas" \| "texture" \| "mesh" \| "script" |  | atlas: an image cut into frames (sprites); texture: an image for meshes; mesh: 3D geometry; script: a gameplay script. |

Result:

| name | type | | description |
|---|---|---|---|
| `assets` | list of object | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### asset.remove

**Remove an asset.** Removes an asset. Refused (and nothing changes) if a component still uses it: the message names where. Handles of the assets after it move up by one. For a script asset the file stays unless `deleteFile` is true.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `deleteFile` | boolean |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### asset.update

**Change an asset.** Changes the source, the grid (atlases) or `repeat` (textures) of an asset. A grid replaces the old one. Frames that components use must still exist: the change is refused otherwise.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `source` | string (at most 128 characters) |  |  |
| `grid` | object |  | How an atlas image is cut into frames: frame i is at column i mod columns and row i div columns. |
| `repeat` | boolean |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

## commands

### commands.batch

**Run several commands as one change.** Runs commands that edit the project (and reads) in order as ONE change: all of them are applied or none, the whole project is validated once at the end, and it makes one revision (one undo step). Inside a batch each command sees the changes of the ones before it. A batch cannot hold commands that act outside the project (open, save, run, test) or another batch. Use `ifRevision` and `dryRun` here, not on the commands inside. At most 200 commands.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`; may need a person to approve._

Parameters:

| name | type | | description |
|---|---|---|---|
| `commands` | list of object | required |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |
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
| `entity` | integer 1–4294967295 | required | An entity id (unique within its scene, never reused). |
| `name` | "Transform2D" \| "Transform3D" \| "Tags" \| "SpriteRenderer" \| "SpriteAnimator" \| "Camera2D" \| "Collider2D" \| "CharacterController2D" \| "MeshRenderer" \| "Camera3D" \| "Light" \| "Collider3D" \| "CharacterController3D" \| "AnimationPlayer" \| "Script" |  | A component name. |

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
| `entity` | integer 1–4294967295 | required | An entity id (unique within its scene, never reused). |
| `name` | "Transform2D" \| "Transform3D" \| "Tags" \| "SpriteRenderer" \| "SpriteAnimator" \| "Camera2D" \| "Collider2D" \| "CharacterController2D" \| "MeshRenderer" \| "Camera3D" \| "Light" \| "Collider3D" \| "CharacterController3D" \| "AnimationPlayer" \| "Script" | required | A component name. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### component.set

**Set a component.** Adds a component to an entity or changes it. By default `value` is a merge patch: the keys you give replace the old values and `null` removes a key, so {"name":"Transform2D","value":{"position":[10,20]}} moves an entity and keeps its rotation and scale. With `replace` the component becomes exactly `value`. Tags is a list and is always replaced. The whole project is validated when the change is committed (a sprite needs a Transform2D, an atlas must exist, …).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entity` | integer 1–4294967295 | required | An entity id (unique within its scene, never reused). |
| `name` | "Transform2D" \| "Transform3D" \| "Tags" \| "SpriteRenderer" \| "SpriteAnimator" \| "Camera2D" \| "Collider2D" \| "CharacterController2D" \| "MeshRenderer" \| "Camera3D" \| "Light" \| "Collider3D" \| "CharacterController3D" \| "AnimationPlayer" \| "Script" | required | A component name. |
| `value` | object (any content) or list of any value | required |  |
| `replace` | boolean |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `created` | boolean | required |  |
| `value` | any value | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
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

## entity

### entity.create

**Create an entity.** Adds an entity to a scene and returns its id (ids are assigned by the project, start at 1 and are never reused). `components` are given by name, for example {"Transform2D":{"position":[32,32]},"SpriteRenderer":{"atlas":"hero"}}. A child needs a `parent` that exists in the same scene. Use commands.batch to create several entities as one change.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (at most 128 characters) | required | A name of 1 to 128 characters. |
| `parent` | integer 1–4294967295 |  | An entity id (unique within its scene, never reused). |
| `components` | object (any content) |  | Components by name. Names: Transform2D, Transform3D, Tags, SpriteRenderer, SpriteAnimator, Camera2D, Collider2D, CharacterController2D, MeshRenderer, Camera3D, Light, Collider3D, CharacterController3D, AnimationPlayer, Script. Each value follows the project schema (protocol/project-schema/project.schema.json); the whole project is validated when the change is committed. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene, never reused). |
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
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

**Delete an entity.** Deletes an entity and its descendants. If something else still refers to a deleted entity (a camera that follows it) the change is refused and nothing is deleted.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene, never reused). |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `removed` | list of integer 1–4294967295 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### entity.get

**Get an entity.** Returns one entity with all of its components. Use entity.list to find ids, and component.get when you only need one component.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene, never reused). |

Result:

| name | type | | description |
|---|---|---|---|
| `entity` | object (any content) | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### entity.list

**List entities.** Lists the entities of a scene (id, name, parent, tags, component names), optionally only those with a name containing `name`, a tag, a component (`has`) or a parent. At most `limit` per call (default 100); when `next` is given, call again with `after` set to it.

_scope `read`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (at most 128 characters) |  | Part of the name (case-insensitive). |
| `tag` | string (at most 64 characters) |  |  |
| `has` | "Transform2D" \| "Transform3D" \| "Tags" \| "SpriteRenderer" \| "SpriteAnimator" \| "Camera2D" \| "Collider2D" \| "CharacterController2D" \| "MeshRenderer" \| "Camera3D" \| "Light" \| "Collider3D" \| "CharacterController3D" \| "AnimationPlayer" \| "Script" |  | A component name. |
| `parent` | integer 1–4294967295 |  | An entity id (unique within its scene, never reused). |
| `limit` | integer 1–500 |  |  |
| `after` | integer 1–4294967295 |  | An entity id (unique within its scene, never reused). |

Result:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `entities` | list of object | required |  |
| `total` | integer ≥ 0 | required | How many entities match. |
| `next` | integer 1–4294967295 |  | An entity id (unique within its scene, never reused). |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |

### entity.update

**Rename or move an entity.** Renames an entity or changes its parent (`null` makes it a root entity). An entity cannot be moved under itself or its own descendants.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `scene` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `id` | integer 1–4294967295 | required | An entity id (unique within its scene, never reused). |
| `name` | string (at most 128 characters) |  | A name of 1 to 128 characters. |
| `parent` | integer 1–4294967295 or null |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

## history

### history.list

**List the changes made.** The changes made to the open project, oldest first, with the revision each made. `undoDepth` is how many changes history.undo can revert.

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

**Redo.** Repeats the last undone change (or `steps` of them). A new change after an undo ends the redo line.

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

**Undo.** Reverts the last change (or the last `steps` changes) in one new revision. A batch counts as one change. Refused if the result would be an invalid project.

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

## prefab

### prefab.delete

**Delete a prefab.** Deletes a prefab. Scripts that spawn it by id will fail at run time, so search the scripts first (script.read).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A prefab id (lower-case letters, digits, "-", "_"). |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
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
| `components` | object (any content) |  | Components by name. Names: Transform2D, Transform3D, Tags, SpriteRenderer, SpriteAnimator, Camera2D, Collider2D, CharacterController2D, MeshRenderer, Camera3D, Light, Collider3D, CharacterController3D, AnimationPlayer, Script. Each value follows the project schema (protocol/project-schema/project.schema.json); the whole project is validated when the change is committed. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `created` | boolean | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

## project

### project.create

**Create a project.** Starts a new project in memory from a template (one scene "main" with a camera; a 3D project also has a light). Nothing is written to disk until project.save. If the open project has unsaved changes, a person has to approve throwing them away (CONFIRMATION_REQUIRED).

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

**Open the project from disk.** Loads the project in the host's project folder (the host decides which folder; commands never name paths). A project with problems opens anyway, and the problems are listed: the first change has to fix all of them. If the open project has unsaved changes, a person has to approve throwing them away.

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

**Save the project to disk.** Writes the project and its files to the host's project folder. A project with problems is not saved. If the folder holds a project this session has not read, or that changed on disk since it was read or last saved, a person has to approve overwriting it, and approve deleting files from the folder that the project no longer has (CONFIRMATION_REQUIRED).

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
| `files` | integer ≥ 0 | required |  |
| `bytes` | integer ≥ 0 | required |  |
| `removed` | integer ≥ 0 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |

### project.update

**Change project settings.** Changes the name, the kind, the scene the game starts in, or the settings (simulation rate and seed, render2d, render3d, input actions, asset defaults). `settings` is a merge patch: objects are merged key by key, a value replaces the old one, `null` removes a key. Example: {"settings":{"render2d":{"virtualWidth":256},"input":{"actions":{"fire":{"keys":["KeyX"]}}}}}.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `name` | string (at most 128 characters) |  |  |
| `kind` | "2d" \| "3d" \| "hybrid" |  | The project kind: 2d (sprites), 3d (meshes) or hybrid (both). |
| `entryScene` | string (pattern) |  | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `settings` | object (any content) |  | A merge patch for /settings (see the project schema). |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

### project.validate

**Check the project.** Checks the whole project (schema, references between components, assets and scripts) and lists the problems. A project that changes only through commands is always valid; this is for a project opened from disk.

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

## scene

### scene.create

**Create a scene.** Adds an empty scene. `setEntry` makes it the scene the game starts in. Add entities with entity.create.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (at most 128 characters) | required | A name of 1 to 128 characters. |
| `environment` | object (any content) |  | Scene environment: clearColor, fogColor, fogNear, fogFar (see the project schema). |
| `setEntry` | boolean |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `index` | integer ≥ 0 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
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
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |
| `confirmation` | string (at most 64 characters) |  | The id of a confirmation a person approved for this exact call (see CONFIRMATION_REQUIRED). |

Result:

| name | type | | description |
|---|---|---|---|
| `removedEntities` | integer ≥ 0 | required |  |
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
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

**Change a scene.** Renames a scene or changes its environment. `environment` is a merge patch: the keys you give replace the old values, `null` removes a key.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `id` | string (pattern) | required | A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `name` | string (at most 128 characters) |  | A name of 1 to 128 characters. |
| `environment` | object (any content) |  | Scene environment: clearColor, fogColor, fogNear, fogFar (see the project schema). |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
| `issues` | list of string |  | Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED. |
| `needsConfirmation` | list of string |  | Dry run only: what a person would have to approve before a real call. |

## script

### script.delete

**Delete a script.** Deletes a script file. Refused if a script asset still names it, unless `removeAsset` removes the asset too (and then the entities that use it must be changed first).

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `path` | string (pattern) (at most 128 characters) | required | A script file, for example scripts/player.ts. |
| `removeAsset` | boolean |  |  |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

Result:

| name | type | | description |
|---|---|---|---|
| `revision` | integer 0–9007199254740991 | required | The revision of the project when the command finished. |
| `changed` | boolean | required | True if the command made a new revision; false if it changed nothing. |
| `dryRun` | boolean |  | Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen. |
| `wouldChange` | boolean |  | Dry run only: true if a real call would make a new revision. |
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

**List scripts.** Lists the script files of the project, their size and the asset (if any) that registers them.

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

**Check scripts.** Checks one script (or all of them) with the engine's compiler: types against the script API, and the things scripts may not use (the clock, unseeded random numbers, timers, imports other than retro32).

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

**Write a script.** Creates or replaces a script file (TypeScript, written against the API that script.getApi returns: a default-exported class that extends Behavior). With `asset` the script is also registered as an asset with that id (created if it does not exist), so entities can use it through the Script component. The result lists the compiler's diagnostics for the script: the file is written either way, so you can fix it with another script.write. At most 256 KiB per script, 1 MiB in all, 256 scripts.

_scope `edit`; changes the project (or its files); all or nothing, supports `dryRun`, allowed in `commands.batch`._

Parameters:

| name | type | | description |
|---|---|---|---|
| `path` | string (pattern) (at most 128 characters) | required | A script file, for example scripts/player.ts. |
| `source` | string (at most 262144 characters) | required |  |
| `asset` | string (pattern) |  | An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit. |
| `ifRevision` | integer 0–9007199254740991 |  | Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing. |
| `dryRun` | boolean |  | Check the change (including validation of the whole project) and report what would happen without changing anything. |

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
