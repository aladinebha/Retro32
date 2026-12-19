# retro32

A lightweight, browser-native 2D and 3D game engine for Neo Geo-inspired
arcade games and PlayStation-era-inspired low-poly games. These consoles are
visual inspirations only: retro32 does not emulate hardware or run ROMs.

**Status:** Phase 0 (foundations) and Phase 1 (dual rendering proof) are
implemented. See [`docs/STATUS.md`](docs/STATUS.md) for what works, what was
measured and what is not verified. The product vision is in
[`docs/MASTER_PROMPT.md`](docs/MASTER_PROMPT.md); phase status and approved
additions (such as story authoring tools) are in [`docs/roadmap.md`](docs/roadmap.md).

## What is here

| Path | Contents |
|---|---|
| `core/` | Rust workspace compiled to `wasm32-unknown-unknown`: frame-packet writer and a narrow C-ABI module with deterministic demo scenes |
| `protocol/` | Frame-packet spec, TypeScript reader/validator/dumper, test vectors, project JSON Schema |
| `renderer/` | TypeScript renderer: 2D sprite pipeline and retro 3D pipeline, each on WebGPU and WebGL2 |
| `demo/` | Demo page with 2D / 3D / hybrid modes and live 3D style controls |
| `tools/` | Build, size report, benchmark, golden-image tests, project validation, packet dump |
| `examples/` | Empty but valid 2D, 3D and hybrid project files |
| `tests/` | Golden images, invalid-project fixtures and the device test plan (`tests/devices.md`) |
| `docs/` | Status, roadmap, architecture, ADRs, backlog, dependencies, credits |

## Requirements

- Rust stable with the `wasm32-unknown-unknown` target (`rustup target add
  wasm32-unknown-unknown`). Tested with Rust 1.97.0; edition 2024 needs at least 1.85.
- Node.js 22.18 or newer (it runs the TypeScript tools directly) and pnpm 10.
  Tested with Node 22.23.5 and pnpm 10.28.0.
- Google Chrome or Chromium for golden-image tests and `pnpm bench` (found automatically on
  Windows, macOS and Linux; set `CHROME_PATH` to override). The tests force software
  rendering (SwiftShader), and the committed goldens were made with Chrome 158 on Linux, so
  another Chrome version may need a deliberate `pnpm golden:update`; see ADR 0003.

## Commands

```sh
pnpm install
pnpm build            # Rust → WASM, then bundle the demo into demo/dist
pnpm serve            # http://127.0.0.1:8032/  (open in a WebGPU or WebGL2 browser)
node tools/src/serve.ts   # the same server without pnpm install, if demo/dist is already built
pnpm verify           # the full local check (this project's CI): Rust fmt/clippy/tests,
                      # lint, typecheck, unit tests, project validation, build, size, golden images
```

Individual steps: `pnpm rust:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`,
`pnpm validate:projects`, `pnpm size`, `pnpm golden` (`pnpm golden:update` to
re-bless), `pnpm bench`, `pnpm dump <packet.bin>`.

Demo URL parameters: `backend=auto|webgpu|webgl2`, `mode=2d|3d|hybrid`,
`frame=<n>`, `autoplay=0`.

## License

MIT OR Apache-2.0. All demo art is generated in code (`demo/src/assets.ts`).
