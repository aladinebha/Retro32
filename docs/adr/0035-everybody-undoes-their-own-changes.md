# 0035: Everybody undoes their own changes, and a dry run shows them

- Status: accepted (milestone 1); extends [ADR 0009](0009-one-command-layer-over-a-revisioned-project-document.md)
- Date: 2026-12-24

## Context

The history was one line. An agent that called `history.undo` took back whatever came last, also the work of the person. The audit of the proposal used that to delete a
person's scene without a question. A dry run said how many places would change and not which.

## Decision

1. **Every change has an author:** the session, and what it calls itself. `history.undo` takes back the newest change *of whoever asks*. The change is moved behind what
   others did since (`commands/src/transpose.ts`) and then reversed. If somebody has worked on the same place since, it cannot be undone, and the message says who and what.
2. **The person at the screen** may also undo in the order in which things happened, whoever did them. An agent may not.
3. **What was undone waits in a line of its own** for each author, so that nobody loses their redo to the work of another.
4. **A dry run lists every place** with what is there and what would be there (`commands/src/changes.ts`), in words for a person and as a path. It says how many more there are when
   the list is cut.

## Consequences

- A test repeats the attack of the audit and finds the person's work untouched.
- This is not a merge of two people typing at the same time: changes still go through one document, one after the other.
