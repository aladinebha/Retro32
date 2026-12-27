# 0060: Scripts share code, and each takes its own copy of it

- Status: accepted (milestone 8)
- Date: 2026-12-27

## Context

Until now a script could import `"retro32"` and nothing else (ADR 0008). Five of the example games had the same function in several files, and a long game has a dozen kinds of enemies that walk, stop and are hurt in the same
way. What was missing is a way to write such a thing once.

Scripts run in a Worker that loads each compiled script as one module from an address of its own. Its policy, the published game, the offline copy and the hot reload all count on that.

## Decision

1. **A script can import other scripts of the project by their path**: `import { stop } from './moves'`. Nothing else can be imported, as before. A script without a default export is code for others: it needs no asset, and nothing
   in a scene can run it.
2. **The compiler puts a copy of what is imported into each script.** The Worker still loads one self-contained module for each script asset. Nothing changed in the sandbox, in the way files are loaded and published, or in the
   project format. The page's compiler puts the parts below each other as functions that fill an object with their exports, and joins their source maps; the Node tool lets esbuild do it. A test holds the two together: the same
   messages for the same mistakes, and the same values in what they make.
3. **There is no state in shared code.** With copies, a `let` at the top of a shared file would look like something that all scripts have in common, and would not be. The compiler refuses it (`RETRO32-1010`) and points to `vars`,
   which is part of the saved game, of the state hash and of the replays. A `const` that holds a list can still be changed by the script that has the copy; the guide says so.
4. **No circles.** Which of two scripts is ready first would depend on who asks. `import type` is allowed, because nothing is left of it when the game runs.
5. **A change is held against everybody who uses it.** `script.write` and `script.validate` also check the scripts that import a file, however far away, and report what broke there. `script.delete` refuses to take away a file that
   others import, and `script.list` says who uses what.

## Consequences

- A shared file of 20 KB that 30 scripts use is there 30 times. In the example game that uses it, all scripts together grew from 18,760 to 18,875 characters. If a real game suffers from this, the copies can become one module that the Worker
  loads first, without a change for whoever writes scripts.
- Which files belong together is read from the text, without the compiler (`script-imports.ts`), so that the editor's page and the commands do not have to load TypeScript for it. An import that is only in a comment brings a file
  along that nobody needs, and nothing else.
- Moon Under the Hill now has its directions and stops in one file. Its two recorded games end with the same state hashes as before.
