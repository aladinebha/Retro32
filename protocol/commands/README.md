# Command definitions

One JSON file per command, generated from the definitions in `commands/src/defs/`
by `pnpm gen:commands`. Do not edit them: a test (`tools/src/commands.test.ts`)
fails when a file differs from what the code would generate, when a command has no
file, or when the table the relay uses to check scopes
(`relay/src/methods.generated.ts`) differs from the catalog.

| File | What it holds |
|---|---|
| `index.json` | The protocol name (`retro32-commands/1`) and the list of commands with their file, scope and title |
| `<group>.<name>.json` | One command: `name`, `title`, `description` (written for an agent), `scope` (`read`, `edit`, `run` or `export`), `mutates`, `transactional` (all-or-nothing validation of the project), `needsApproval` (may answer `CONFIRMATION_REQUIRED`), `worksWithoutProject`, the JSON Schema of its `params` and of its `result`, and `examples` that the tests run |

How a call works (envelope, `revision`, `ifRevision`, `dryRun`, batches,
approvals, and the error codes with their JSON-RPC numbers) is at the top of [`docs/commands.md`](../../docs/commands.md),
which is generated from the same definitions and has every command in full.
The formats of inputs, conditions, replays and tests are in [`formats.md`](formats.md).
How to call commands from a terminal, a program or an agent is in
[`docs/headless.md`](../../docs/headless.md).

Rules the definitions keep, so that every caller (editor, test, agent) can rely on them:

- A command that changes the project validates the **whole** project before it is
  committed; if the result would be invalid nothing happens (`VALIDATION_FAILED`
  with the list of problems).
- A change returns the new `revision` and `changed`. `ifRevision` refuses a change
  made on an old revision (`REVISION_CONFLICT`); `dryRun: true` reports without changing.
- Every change is one entry in the history (`history.list`), undone by `history.undo`.
  `commands.batch` makes several changes one entry.
- Scopes are enforced by the dispatcher (host) and, for sessions that come through
  the relay, by the relay as well, from the same table.
- A command that discards unsaved work, deletes a scene, or saves in a way that overwrites what
  changed on disk, deletes files or loses content answers `CONFIRMATION_REQUIRED` until a person
  approves the exact call (`project.save`, `project.open`, `project.create`, `scene.delete`).
- A result larger than 1,000,000 characters is refused with advice on how to ask for less.
