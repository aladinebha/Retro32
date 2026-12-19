# retro32

A lightweight, browser-native 2D and 3D game engine for Neo Geo-inspired
arcade games and PlayStation-era-inspired low-poly games. These consoles are
visual inspirations only: retro32 does not emulate hardware or run ROMs.

**Status:** Phase 0 (foundations) and Phase 1 (dual rendering proof) are
implemented. See [`docs/STATUS.md`](docs/STATUS.md) for what works, what was
measured and what is not verified. The product vision and roadmap are in
[`docs/MASTER_PROMPT.md`](docs/MASTER_PROMPT.md).

## What is here

| Path | Contents |
|---|---|
| `core/` | Rust workspace compiled to `wasm32-unknown-unknown`: frame-packet writer and a narrow C-ABI module with deterministic demo scenes |
| `protocol/` | Frame-packet spec, TypeScript reader/validator/dumper, test vectors, project JSON Schema |
| `renderer/` | TypeScript renderer: 2D sprite pipeline and retro 3D pipeline, each on WebGPU and WebGL2 |
| `demo/` | Demo page with 2D / 3D / hybrid modes and live 3D style controls |
| `tools/` | Build, size report, benchmark, golden-image tests, project validation, packet dump |
| `examples/` | Empty but valid 2D, 3D and hybrid project files |
| `tests/` | Golden images and invalid-project fixtures |
| `docs/` | Status, architecture, ADRs, device test plan, backlog, credits |

## Requirements

- Rust 1.85+ (edition 2024) with the `wasm32-unknown-unknown` target
  (`core/rust-toolchain.toml` installs it automatically with rustup)
- Node.js 22.18+ (uses built-in TypeScript type stripping) and pnpm 10
- Google Chrome or Chromium for golden-image tests (`CHROME_PATH` to override)

## Commands

```sh
pnpm install
pnpm build            # Rust → WASM, then bundle the demo into demo/dist
pnpm serve            # http://127.0.0.1:8032/  (open in a WebGPU or WebGL2 browser)
pnpm verify           # everything CI runs: Rust fmt/clippy/tests, lint, typecheck,
                      # unit tests, project validation, build, size report, golden images
```

Individual steps: `pnpm rust:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`,
`pnpm validate:projects`, `pnpm size`, `pnpm golden` (`pnpm golden:update` to
re-bless), `pnpm bench`, `pnpm dump <packet.bin>`.

Demo URL parameters: `backend=auto|webgpu|webgl2`, `mode=2d|3d|hybrid`,
`frame=<n>`, `autoplay=0`.

## License

MIT OR Apache-2.0. All demo art is generated in code (`demo/src/assets.ts`).
