# ADR 0001: Workspace layout and TypeScript toolchain

- **Status:** accepted (pending human review with the Phase 1 report)
- **Date:** 2026-12-19

## Context

Phase 0 needs a monorepo with a Rust WASM build and a TypeScript
build/lint/test setup. The master prompt asks for small dependencies and
measured claims, and does not fix the TypeScript tooling.

## Decision

- **Rust:** a Cargo workspace in `core/` (`retro32-frame-packet`, `retro32-ffi`),
  edition 2024, `wasm32-unknown-unknown`, no third-party crates. Release
  profile uses `panic = "abort"`, `opt-level = "z"`, LTO.
- **JS workspace:** pnpm workspaces with packages `protocol`, `renderer`,
  `demo`, `tools`. Source is TypeScript with explicit `.ts` import extensions.
- **No compile step for tools and tests:** Node 22.18+ runs TypeScript
  directly via built-in type stripping; `erasableSyntaxOnly` keeps sources
  compatible with it. `tsc --noEmit` does strict type checking.
- **Bundling:** esbuild (MIT, single native binary) for the demo bundle;
  shaders are imported as text files.
- **Lint/format:** Biome (MIT OR Apache-2.0, single native binary) instead of
  ESLint + Prettier.
- **Tests:** Node's built-in `node:test` runner instead of Vitest/Jest.
- **Golden images:** puppeteer-core driving an installed Chrome, pngjs for PNG I/O.
- **Schemas:** Ajv (MIT) for JSON Schema 2020-12 validation, dev-only.

All JavaScript dependencies are development-only. The shipped demo bundle
contains no `node_modules` code (verified with esbuild's metafile).

## Alternatives considered

| Option | Why not now |
|---|---|
| Vite + Vitest | larger dependency tree; not needed for a static demo |
| ESLint + Prettier | many transitive packages; Biome covers both |
| wasm-pack / wasm-bindgen | adds generated JS glue; the C ABI is intentionally tiny |
| tsc emit + Node | extra build step for tools/tests that type stripping removes |

## Consequences

- Requires Node ≥ 22.18. Older Node versions cannot run the tools.
- TypeScript features that need transpilation (enums, parameter properties,
  namespaces) are not allowed in source.
- Golden tests need a local Chrome (found automatically, `CHROME_PATH` overrides).

## Verification

`pnpm verify` runs every check locally (see `docs/STATUS.md` for results).
