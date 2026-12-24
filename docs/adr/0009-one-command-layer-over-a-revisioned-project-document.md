# ADR 0009: One command layer over a revisioned project document

- **Status:** accepted (part of the Phase 4 plan the person approved on 2026-12-20; open to revision at review)
- **Date:** 2026-12-20
- **Deciders:** implementing agent, within the approved plan
- Since milestone 1 the store is `commands/src/folder-store.ts` over a folder ([ADR 0032](0032-a-project-in-many-files.md)), and undo is by author ([ADR 0035](0035-everybody-undoes-their-own-changes.md)).

## Context

The editor of Phase 5, automated tests and external AI agents all have to change
and inspect projects. Section 19 and 20 of the master prompt ask for typed
commands with schemas, atomic mutations that return the new revision, `ifRevision`,
batches, undo and redo from a command log, permission scopes, and a human
confirmation for destructive operations. If each caller had its own way to
change a project, each would need its own validation, its own undo and its own
permission checks, and an agent would be able to do things the editor refuses.
An agent also has no editor UI to learn from: what it can do has to be
discoverable from the API itself.

## Decision

1. **Commands are JSON-RPC 2.0 requests over any transport.** The method is
   the command name (`entity.create`), the parameters are named, and every
   result is an object that carries the project's `revision`. The `commands/`
   package holds the registry, the dispatcher and the handlers; it uses no Node
   or browser API, so the editor can run it in the page and the host can run it
   in Node. The host (`tools/src/headless/host.ts`) adds the disk store and the
   runners.
2. **The catalog is code; everything else is generated from it.** Each command is
   defined once in `commands/src/defs/` with its scope, whether it mutates,
   whether it needs a project, whether it may need approval, a description
   written for an agent, JSON Schemas for parameters and result (through a
   small builder), and examples. `pnpm gen:commands` writes `protocol/commands/*.json`,
   `docs/commands.md` and the table the relay uses to check scopes
   (`relay/src/methods.generated.ts`). Tests fail if a generated file drifts,
   if an example does not validate, or if the relay's table and the catalog
   disagree. `api.describe` and `project.schema` let an agent read the catalog
   and the project schema (every field of every component) through the same
   API, and `script.getApi` returns the script API declarations.
3. **Own schema subset validator.** Parameters and results are checked by a
   small JSON Schema validator in `commands/` (249 lines). It has no
   dependency and runs in a browser. It is tested against Ajv (a dev
   dependency of the repository only) on a corpus of schemas and values; the project
   schema itself is still validated with Ajv on the project side.
4. **The project is a document with a revision.** A change is a list of small
   operations (`set`, `insert`, `remove` of a JSON pointer, `file` for scripts,
   replays and tests) that each carry their inverse. One mechanism gives atomic
   batches (`commands.batch`: one revision, one undo step), dry runs, a rollback
   when the whole project would be invalid after the change (`VALIDATION_FAILED`
   lists every problem and nothing changes), `history.undo`/`redo`, and the
   command log (`history.list`). The document is valid after every committed
   revision of a change; the one exception is `project.open`, which loads a project from disk
   that has problems (so that an agent can read and fix it), lists the problems, and requires
   the first change to leave the whole project valid. `ifRevision` refuses a change made on an old revision
   (`REVISION_CONFLICT`).
5. **Scopes** are `read`, `edit`, `run` and `export`; the last three imply read. The dispatcher
   checks the scope of every command, and of every command inside a batch,
   before it runs. A session gets only the scopes the host gives it.
6. **Destructive means "removes work that is hard to get back, overwrites data
   on disk, or discards unsaved work".** Today that is `project.save` when the folder holds a
   project this session has not read or that changed since, when it would delete files from
   disk, or when it would lose content (entities, scenes, assets or prefabs the folder has and the
   project does not, a `project.json` that shrinks to under half, a file that becomes less than half
   its size; the request names the losses and is one request for all of the reasons), `project.open` and
   `project.create` when the document has unsaved changes, and `scene.delete` (always: it removes every
   entity of the scene; a `commands.batch` that holds one asks too). A save that only adds or changes
   things needs nothing. (An earlier draft of this ADR defined destructive as "not undoable with `history.undo`";
   a save to disk is not undoable, and deleting a scene is, so the rule above is what is built.) Such a call
   answers `CONFIRMATION_REQUIRED` with a
   request id and does nothing. A person approves it where the host runs (a
   terminal prompt now, the editor later); the agent repeats the exact call with
   `confirmation`. A request is single use, bound to the method, the parameters,
   the revision, the session and the text the person saw, expires (60 s; 300 s in the host console), and a
   denied request stays denied for its life. At most 3 requests wait per session; the next is denied
   at once. Approval is a method of the host's
   own objects, not a command, so no command can reach it.
7. **Every call is audited and bounded.** An audit record holds the method, scope, outcome,
   revisions, timing and a hash of the parameters, never their content. A token
   bucket limits the rate (50 burst, 25 a second) and a result may not exceed
   1,000,000 characters (the error says how to ask for less).
8. **The disk store** (`tools/src/headless/disk-store.ts`, the only place the
   command layer touches the file system) builds every path from a name the
   command layer accepted, never from a caller's text, does not follow or write
   through symbolic links, checks a file's size before it reads it, accepts only
   valid UTF-8, writes every file to a temporary name in the same folder and renames them
   after all were written (`project.json` last), so that a full disk leaves the old files
   in place (a crash during the renames could leave a mixture), writes JSON in a canonical form, and remembers what it read
   so that it can tell when a file changed under it.

## Alternatives considered

| Option | Pros | Cons |
|---|---|---|
| Agents edit the project files directly | No API to build | No validation, no undo, no permissions, no confirmation; every agent would need to know the file layout |
| JSON Patch (RFC 6902) as the only mutation | Standard | No names for intent, so no scopes, no descriptions, no history that a person can read; no place for scripts or files |
| MCP tools as the only interface | One less layer | The editor and the tests would depend on an agent protocol; stateless transports do not fit a long-lived document |
| Event sourcing with the log as the truth | Replays for free | Much more than needed; undo and the log come from operations with inverses |
| Ajv for command validation | Complete | A dependency in the package the editor loads; the subset is small and is tested against Ajv |

## Consequences

- Every new capability is one definition with a schema and an example; the
  reference, the JSON files and the relay's table follow from it. 61 commands
  exist at the end of Phase 4.
- An agent that can only call tools can learn the commands, the script API and
  every component field, and cannot do anything the editor could not.
- Destructive operations are rare by design (a plain save of an untouched
  folder needs no approval), so approvals do not train people to click yes.
- Validation of the whole project on every change costs time that grows with the
  project; for the games here it is small (one `commands.batch` of 44 commands
  that built the whole 3D scene took 17 ms through the relay).
- Not built: `entity.duplicate`, asset import from files, `project.export`,
  `runtime.reset` (use `runtime.run`) and `input.inject` (inputs are parameters
  of `runtime.step`). They are listed in `docs/backlog.md`.

## Verification

`commands/src/dispatcher.test.ts` (scopes, revisions, confirmations, audit,
limits), `document.test.ts` (random operation sequences: undo to the start gives
the original), `schema.test.ts` (against Ajv), `tools/src/commands.test.ts`
(catalog, generated files, examples, every command through the dispatcher) and
the exit scenario (`pnpm exit-scenario`).
