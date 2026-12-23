# ADR 0025: What the person deletes is saved without a question

Status: accepted (Phase 6, C5). Changes a rule of Phase 4 for the editor only.

## Context

`project.save` asks a person before it writes a project that lost content: entities, scenes, assets, prefabs, files, most tiles of a map (Phase 4, because
an agent could empty a project and save it). The editor saves by itself a second after a change, so a person who deleted one entity, and had just read
"Deleted Coin. Undo", was asked a second later whether to save that. With tile painting this would come up after nearly every use of the eraser. A question
that is always answered the same way is not read any more, and then it protects nobody.

## Decision

1. The host can tell the command layer that every change since the last save was made by the person at the screen (`Services.ownChangesOnly`). Then a save does
   not ask about what is gone. The message with Undo is there at the time of the change, and Undo works after the save too.
2. The editor's host knows who changed the project from the record of each command: a change by any other session (an agent) makes the next save ask, until it
   is saved. Nothing can switch this on from outside: it is a function of the host, not a parameter of a command.
3. What another tab or program stored in the meantime is always asked about, and then the losses are named as well, whoever made the changes here.
4. Hosts that agents work with (`retro32 host`, `retro32 mcp`, the relay) do not have the function: every loss is asked about, as before.

## Consequences

- Undo lives in memory: after the page is closed, a deleted entity cannot be brought back from the editor. Versions of a project (a history that is stored)
  are in the backlog.
- Tests: `editor/src/host.test.ts` (own changes are saved, changes of another session ask, both answers), `commands` tests for the rule without the function
  are unchanged, and the phone sweep shows the question that another tab causes.
