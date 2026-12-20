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
