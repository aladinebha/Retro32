# ADR 0014: The editor compiles scripts in a lazily loaded Worker, with the TypeScript compiler

- **Status:** accepted (part of the Phase 5 plan; open to revision at review)
- **Date:** 2026-12-20
- **Deciders:** implementing agent, within the approved plan

## Context

`tools/src/script-compiler.ts` type-checks scripts against `retro32.d.ts` with the TypeScript
checker, bans what scripts may not use with an AST pass, and bundles each script with esbuild. It
reads the TypeScript library files from disk and calls esbuild's Node binary. The editor needs the
same diagnostics (the script editor shows them) and compiled scripts (Play runs them), in a page.

## Decision

1. **Split the compiler into a part that does not care where it runs.** The checks, bans and limits
   move to one module that takes the TypeScript module and the text of the library files as
   arguments. The Node tool passes the installed `typescript` and reads the files from disk; the editor's Worker
   passes a bundled copy. The diagnostics are the same code, in the same order.
2. **The bundling step in the page is TypeScript's own transpiler.** Scripts import only `"retro32"`
   (a ban enforces it), so a bundle is the transpiled module with that one import turned into reads
   of `globalThis.__r32`, as the esbuild plugin does. `ts.transpileModule` (target ES2022, source map
   with the sources inline) plus a small transformer does it. The Node tool keeps esbuild, which also
   minifies, so the sizes in `pnpm size` do not change.
3. **A module Worker, loaded the first time a script is edited or a game with scripts is played**, holds
   the compiler and the library text. It is its own file, so the editor's first load does not pay for
   it, and its size is reported.
4. **Evidence that the two bundlers agree:** a test compiles the four example projects with both and
   plays every replay of every example with both: the state hashes must be identical at each checkpoint.
   That is evidence for those games.

## Alternatives considered

- **esbuild-wasm** gives byte-identical output to the Node tool but adds about 12 MB of WebAssembly
  on top of the compiler, for a step that is a transpile and one rewritten import.
- **Sucrase or SWC** strip types fast but do not type-check; the checker is the part that has to be the same.
- **Checking only on the Node side** (a server) is not available to an editor on a static host.

## Consequences

- The editor's script features cost one large lazy file (the TypeScript compiler). It is cached by the
  service worker after the first load.
- Two bundlers exist. A script construct that they lower differently would give different compiled text;
  the replay test is the guard, and `docs/STATUS.md` says it is evidence for four games.
- `typescript` becomes a build input of the editor (it is already a development dependency).

## As built (slice E4)

- The shared part is `scripting/src/script-check.ts` (limits, codes, bans, the type check, diagnostics) and the browser's
  bundler is `scripting/src/script-transpile.ts`; the Node tool (`tools/src/script-compiler.ts`) keeps esbuild. Both take
  the TypeScript module as an argument, plus the text of `retro32.d.ts` and a way to read library files by name, so the same
  code ran from disk in Node and from memory in the Worker.
- The type check's host is built from memory in both (the earlier Node-only host that read the library from disk is gone), so the two
  see the same files. All 12 earlier tests of the Node compiler pass unchanged.
- Imports and re-exports of `"retro32"` become reads of `globalThis.__r32` in a transformer: `import { a as b }`, `import * as ns`,
  `export { a as b } from`, `export * from` and `export * as ns from` were each compared with esbuild's module by what they bind
  (`tools/src/page-compile.test.ts`). A re-export is a hidden constant exported under the wanted name, so it cannot clash with a name
  the script imports.
- The source map names the script by its project path (`scripts/player.ts`) and carries the source, so an error in the running
  game shows the file, line and column the person wrote (tested by mapping a thrown error back).
- The page-compiled output is not minified. The sizes are checked against the same limits (256 KiB a script, 1 MiB in all).
- `compile-worker.js` is 4,063,226 bytes minified: TypeScript 5.9.3 (3.56 MB) and the ES2022 library files. It makes no `eval` and
  no `new Function` and runs under the shell's Content Security Policy; the first compile in a fresh Worker (compiler loaded) took 544 ms
  and the next check 83 ms in headless Chrome 158 on the development container. Those two numbers are one measurement each.
- The evidence that the two bundlers agree is this: the same diagnostics for 18 scripts and 7 limit cases, the same bindings for
  10 import and export forms, and the same state hashes at every checkpoint of all 6 replays of the 4 example games (3,000-odd steps).
  It is evidence for those games and those forms.

