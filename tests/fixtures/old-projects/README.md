# Projects of older versions

`version-1.zip` holds every state in which a project of version 1 was committed to this repository: 24 folders, named after the project and the
commit. The newest state of each project is the one of commit `a78188f`, the last one before version 2, with its scripts, pictures, tests and
recorded games. They were made with `git show`, and they do not change any more.

`tools/src/old-projects.test.ts` opens each of them, stores it in the new form, opens it again, sends it through a ZIP file and compares.
`tools/src/old-games.test.ts` plays the 18 recorded games and 38 tests that came with them. When the project format changes again, a file for the
version before it goes here next to this one.
