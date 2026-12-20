# retro32

A lightweight, browser-native 2D and 3D game engine for Neo Geo-inspired
arcade games and PlayStation-era-inspired low-poly games. These consoles are
visual inspirations only: retro32 does not emulate hardware or run ROMs.

**Status:** Phases 0 (foundations), 1 (dual rendering proof), 2 (shared
engine core) and 3 (runtime and scripting) are implemented; Phase 3 is awaiting
review ([report](docs/reports/phase-3-report.md)). See
[`docs/STATUS.md`](docs/STATUS.md) for what works, what was measured and
what is not verified. The product vision is in
[`docs/MASTER_PROMPT.md`](docs/MASTER_PROMPT.md); phase status and approved
additions (such as story authoring tools) are in [`docs/roadmap.md`](docs/roadmap.md).

## What is here

| Path | Contents |
|---|---|
| `core/` | Rust workspace compiled to `wasm32-unknown-unknown`: the engine (`crates/engine`: ECS, project loader, fixed-step world, collision, input, animation, state hash, script interface, frame packets), the Phase 2 Rust rules of the two sample games (`crates/samples`, test builds only), the frame-packet writer and the C-ABI module (`crates/ffi`) |
| `protocol/` | Frame-packet spec, TypeScript reader/validator/dumper, test vectors, project JSON Schema, the script API (`scripting/retro32.d.ts`) and the runtime messages |
| `renderer/` | TypeScript renderer: 2D sprite pipeline and retro 3D pipeline, each on WebGPU and WebGL2 |
| `runtime/` | Browser host: fixed-step clock, keyboard/gamepad/touch input, WASM wrapper, built-in art and meshes, game loop, replay runner |
| `scripting/` | Script host, global lockdown, message validators, the Worker and its port (what runs and guards the gameplay scripts) |
| `demo/` | Renderer demo (`index.html`), the shell page (`play.html`) and the runtime page it frames (`run.html`) |
| `tools/` | Build, script compiler, the two-origin servers, size report, benchmark, golden-image, interaction and adversarial tests, WASM replay check, project validation, packet dump |
| `examples/` | Coin Run (2D) and Gem Garden (3D) projects with their TypeScript scripts, plus empty 2D, 3D and hybrid projects |
| `tests/` | Golden images, replays, invalid-project fixtures and the device test plan (`tests/devices.md`) |
| `docs/` | Status, roadmap, architecture, security model, scripting guide, ADRs, backlog, dependencies, credits |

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
pnpm build            # Rust → WASM, then the shell pages into demo/dist and the runtime (page, Worker, core,
                      # compiled scripts) into dist/runtime
pnpm serve            # two origins: http://127.0.0.1:8032/ (renderer demo, /play.html the games page) and the
                      # runtime it frames at http://localhost:8033/
node tools/src/serve.ts   # the same servers without pnpm install, if the build output exists
pnpm verify           # the full local check (this project's CI): Rust fmt/clippy/tests, lint, typecheck,
                      # unit tests, project validation, build, WASM replays, size, golden images, adversarial tests
```

Individual steps: `pnpm rust:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`,
`pnpm validate:projects`, `pnpm replay:wasm`, `pnpm size`, `pnpm golden`
(`pnpm golden:update` to re-bless), `pnpm adversarial` (hostile scripts and pages in Chrome; about four
minutes; `ADV_ONLY=crash,reload` runs parts), `pnpm build:scripts` (recompile game scripts, then choose
Reload scripts on the page), `pnpm bench`, `pnpm dump <packet.bin>`.

Demo URL parameters: `backend=auto|webgpu|webgl2`, `mode=2d|3d|hybrid`,
`frame=<n>`, `autoplay=0`.

Games page (`play.html`) URL parameters: `game=coin-run|gem-garden`,
`backend=auto|webgpu|webgl2`, `touch=1` (show the on-screen controls on a
desktop). Open it from `127.0.0.1:8032` while the runtime server runs on `localhost:8033`:
the page refuses to start if both were the same origin. Controls: arrow keys or WASD to move, Space or Z to jump, Enter to
restart after a clear, P or Escape to pause; a standard gamepad works too.

## License

MIT OR Apache-2.0. All demo and sample-game art is generated in code
(`runtime/src/art.ts`, `runtime/src/meshes.ts`); see `docs/credits.md`.
