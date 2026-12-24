# 0032: A project in many files, and how an old one becomes a new one

- Status: accepted (milestone 1, decision 6 of the proposal)
- Date: 2026-12-24

## Context

A project was one `project.json`. Moving one thing wrote all of it again, two people could not work on two scenes without a conflict, and the format had never
changed, so nobody knew what happens to old projects when it does.

## Decision

1. **Every scene, dialogue and prefab has a file of its own** (`scenes/<id>.json`, `dialogues/<id>.json`, `prefabs/<id>.json`). `project.json` holds everything
   else, and where the project has a list of scenes it has a list of their ids. `project/src/layout.ts` takes a project apart and puts it together; the editor, the
   commands, agents and the engine still see one project with the same paths as before.
2. **An item may also stand in `project.json` itself.** So a project of version 1, one that was written by hand and an item whose id cannot be a file name
   everywhere (`con`) are read by the same code. The examples in this repository keep this one-file form (`tools/src/one-file.ts`), because a change of an example
   can then be read in one place and the Rust tests load it as it is.
3. **One store for every place** (`commands/src/folder-store.ts` over a `Folder`): a folder on a disk, the browser's private file system, IndexedDB, and memory for ZIP
   files and tests. It replaces two stores that had to agree and did not always.
4. **A save writes what is different.** Parts of the project are frozen objects, so a part that is the same object as at the last save costs nothing; one that is
   new is written out and compared by its hash.
5. **A save that is cut off leaves the old project or the new one.** New files that nothing names come first and `project.json` last. A save that changes or removes more than
   one file first writes down what it is going to do (`saving.json`); whoever opens the project next finishes it. If somebody has worked on the files since, it is left alone.
   IndexedDB does not need this: a save there is one transaction.
6. **Only what is the store's own is removed:** a file that the store has read or written as part of the project. What somebody else put into the folder stays.
7. **Conversion:** `toNewest` (`project/src/migrate.ts`) converts a valid old project when it is opened, one version at a time, always with the same result. Nothing is
   written before the first save. That save first copies every file as it was into `before-version-<n>/`. The editor says that it converted the project, and the list of
   projects has a button that downloads the old files. A project of a newer version is refused with a sentence.

## Consequences

- Moving one thing in a project of 60 scenes writes one file.
- `project.json` of a stored project is not the whole project any more. Programs that read it have to read the parts too; `retro32 call project.get` gives the whole.
- An old editor cannot open a project that was saved in the new form. That is what the copy is for.
- The copy doubles the room a converted project takes until it is deleted by hand (on a disk) or with the project (in the editor).

## Alternatives considered

- **One file for each thing:** more than 10,000 small files for a large project, and an order of things that no file holds.
- **A database file:** no program but ours could compare two versions of it.
- **Keeping the last ten versions of everything:** that is version history, which is a feature of its own and not a way to make a save safe.

## Tests

`commands/src/folder-store.test.ts` cuts five kinds of save and a conversion off before every single write; `tools/src/old-projects.test.ts` takes all 24 projects of
version 1 that this repository ever had, and the 18 of today, through opening, saving, opening and a ZIP file; `tools/src/old-games.test.ts` plays every game that was
recorded with them; `editor/src/storage/contract.ts` runs the same cases against memory and, in Chrome, the private file system and IndexedDB.
