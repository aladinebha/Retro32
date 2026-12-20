# Dependencies

The approved licences are MIT, Apache-2.0, BSD, ISC and Zlib
(`docs/MASTER_PROMPT.md` §8). Audit command: `pnpm licenses list`.

## Shipped code

| Artefact | Third-party code |
|---|---|
| `retro32_ffi.wasm` | none (`cargo tree -p retro32-ffi` lists only the four retro32 crates: ffi, engine, samples, frame-packet) |
| renderer demo bundle `main.js` | none (esbuild metafile: 0 inputs from `node_modules`; inputs come from protocol, renderer, runtime and demo) |
| shell page `play.js` (frames the game, checks its messages) | none (esbuild metafile: 3 inputs, 0 from `node_modules`) |
| runtime page `run.js` (renderer, input, loop, Worker port) | none (41 inputs, 0 from `node_modules`) |
| script Worker `worker.js` (core wrapper, script host, lockdown) | none (22 inputs, 0 from `node_modules`) |
| compiled game scripts (`game/<id>/scripts/*.js`) | none; bundled from the project's own TypeScript by esbuild at build time |

Phase 2 and Phase 3 added no new dependencies, shipped or development
(Phase 3 added one workspace package, `@retro32/scripting`, which has no
dependencies of its own besides the other workspace packages). The engine's
JSON parser, math functions, PRNG and hash are written for this project (ADRs
0006 and 0007), and so are the message validators and the global lockdown
(ADR 0008). The script compiler uses the `typescript` package that was
already a development dependency (its compiler API checks scripts against
`retro32.d.ts`) and `esbuild` to bundle them; neither ships.

Phase 4 added one runtime dependency, to one package that never ships with a
game: **`ws` 8.23.4** (MIT, no dependencies of its own; its two optional native
speed-ups, `bufferutil` and `utf-8-validate`, are not installed) in
`@retro32/relay`, the relay server (a WebSocket server is not in Node's
standard library). It is 208 KB on disk. The relay's clients (the host client,
the agent client) and the MCP server use only standard APIs: the global
`WebSocket` of Node 22 and of browsers, and `node:readline`. `@types/ws` (MIT,
types only) is a development dependency. puppeteer-core already depended on
`ws`, so the installed tree got one package version that was already there and
one type package. The MCP server and the JSON-RPC layer are written for this
project; no MCP SDK is used, so there is no AI-provider or vendor dependency.

Phase 5 (the editor, in progress) adds one runtime dependency to the editor package, which ships in
the editor's page and nowhere else: **`preact` 11** (MIT, no dependencies of its own; the page's UI
library, [ADR 0012](adr/0012-editor-ui-preact.md)). The editor also bundles the **`typescript`**
compiler (a development dependency since Phase 2, Apache-2.0) into a Worker of its own so that scripts are
checked and compiled in the browser with the same checks as the command line
([ADR 0014](adr/0014-editor-scripts-compile-in-a-worker.md)); that file is 4.06 MB minified (the compiler and the
text of the ES2022 library files), loaded only when a script is first checked or played, and not part of
the engine or of an exported game. No other package was added to a build that ships.

## Development dependencies (direct)

| Package | Version | Licence | Purpose | Footprint / notes | Alternatives |
|---|---|---|---|---|---|
| typescript | 5.9 | Apache-2.0 | type checking (`tsc --noEmit`) | no runtime deps | — |
| @biomejs/biome | 2.3 | MIT OR Apache-2.0 | lint + format | native binary, no JS deps | ESLint + Prettier (many deps) |
| esbuild | 0.27 | MIT | bundle demo, text-load shaders | native binary; postinstall only verifies the binary | Rollup, Vite |
| @webgpu/types | 0.1 | BSD-3-Clause | WebGPU type definitions | types only | TS DOM lib (incomplete) |
| @types/node, @types/pngjs, @types/ws | — | MIT | type definitions | types only | — |
| ajv | 8.20 | MIT | JSON Schema 2020-12 validation of project files | 4 small deps (fast-deep-equal, fast-uri, json-schema-traverse, require-from-string) | hand-written validation |
| pngjs | 7 | MIT | read/write golden PNGs | no deps | sharp (native, large) |
| puppeteer-core | 24 | Apache-2.0 | drive headless Chrome for golden tests and benchmarks | largest tree (80 transitive packages per `pnpm list`); does not download a browser | Playwright (larger), raw CDP |

## Transitive licence summary (all development-only)

From `pnpm licenses list` on 2026-12-19:

| Licence | Packages |
|---|---:|
| MIT | 60 |
| Apache-2.0 | 14 |
| ISC | 8 |
| BSD-2-Clause | 5 |
| BSD-3-Clause | 4 |
| MIT OR Apache-2.0 | 3 |
| 0BSD | 1 (`tslib`, pulled in by puppeteer-core) |

`0BSD` is a public-domain-equivalent BSD variant. It is more permissive than
the approved BSD licences but is not literally on the list. The person
accepted it on 2026-12-19 for this development-only use.

## Security notes

- puppeteer-core and its tree only run in development/CI and never ship.
- `pnpm.onlyBuiltDependencies` allows install scripts for `esbuild` only.
