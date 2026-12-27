# retro32

A lightweight game engine for 2D and 3D that runs in the browser, with a visual editor. It began with arcade games in the
spirit of the Neo Geo and low-poly games in the spirit of the first PlayStation, and can now also draw smooth light, wet
streets and surfaces with depth. The consoles are an inspiration only: retro32 does not emulate hardware or run ROMs.

![Where the Wind Sleeps, one of the six small games that a new project can start from](docs/reports/phase-6/phase-6-where-the-wind-sleeps.png)

The core is Rust compiled to WebAssembly, everything around it is TypeScript, and pictures are drawn with WebGPU or
WebGL2. A person builds a game in the editor. A program can build the same game through typed commands, on the command
line or as an MCP server for an AI client.

**Status, 27 December 2026.** The first six phases and the milestones 1 to 8 are built: the engine, the editor, stories with
chapters and endings, sound, looks and lamps, films, figures from Blender, long games, and publishing a game as files for
any website. All checks were made by programs, in headless Chrome 158 on a computer without a graphics card. **No human
has tested the editor yet, and nothing was timed on a real phone, laptop or graphics card.** [`docs/STATUS.md`](docs/STATUS.md) says
what works, what was measured and what is not verified. The product vision is in
[`docs/MASTER_PROMPT.md`](docs/MASTER_PROMPT.md), and what comes next in [`docs/roadmap.md`](docs/roadmap.md).

## What is here

| Path | Contents |
|---|---|
| `core/` | Rust workspace compiled to `wasm32-unknown-unknown`: the engine (`crates/engine`: ECS, project loader, fixed-step world, collision, input, animation, state hash, script interface, frame packets), the Phase 2 Rust rules of the two sample games (`crates/samples`, test builds only), the frame-packet writer and the C-ABI module (`crates/ffi`) |
| `protocol/` | Frame-packet spec, TypeScript reader/validator/dumper, test vectors, project JSON Schema, the script API (`scripting/retro32.d.ts`) and the runtime messages |
| `renderer/` | TypeScript renderer: 2D sprite pipeline and retro 3D pipeline, each on WebGPU and WebGL2 |
| `runtime/` | Browser host: fixed-step clock, keyboard/gamepad/touch input, WASM wrapper, built-in art and meshes, game loop, replay runner |
| `scripting/` | Script host, global lockdown, message validators, the Worker and its port (what runs and guards the gameplay scripts) |
| `demo/` | Renderer demo (`index.html`), the shell page (`play.html`) and the runtime page it frames (`run.html`) |
| `editor/` | The visual editor (Phases 5 and 6): a Preact app that edits a project only through the command layer running in the page, with the project in the browser's private storage; scene tree, inspector, 2D and 3D viewports, asset browser, sprite editor, character editor with a timeline, tile painting, stories as text, script editor (CodeMirror, loaded when the first script opens), a gallery of six templates, Play in the isolated runtime page, ZIP export and import, installable as an app |
| `commands/` | The command layer: 156 typed commands over a project document with revisions, undo/redo, approvals, scopes, audit records and a JSON-RPC 2.0 dispatcher |
| `relay/` | The relay (pairing codes, scoped sessions, limits, audit logs) and the MCP server that an AI client talks to over standard input and output |
| `tools/` | Build, script compiler, the two-origin servers, the `retro32` command line, the host and the sandbox runner that plays a game in headless Chrome (`tools/src/headless/`), the exit scenario (`tools/src/scenario/`), size report, benchmark, golden-image, interaction, adversarial and runner tests, WASM replay check, project validation, packet dump |
| `examples/` | Coin Run (2D) and Gem Garden (3D) projects with their TypeScript scripts, Star Catcher (2D) and Crystal Rush (3D), which the exit scenario's scripted agent built, the six templates (Fox Dash, Treasure Trail, Lantern Night, Tin Garden, Moon Under the Hill, Where the Wind Sleeps; see [`docs/templates.md`](docs/templates.md)), plus empty 2D, 3D and hybrid projects |
| `tests/` | Golden images, replays, invalid-project fixtures and the device test plan (`tests/devices.md`) |
| `docs/` | Status, roadmap, architecture, security model, scripting guide, command reference (`commands.md`), headless guide (`headless.md`), ADRs, backlog, dependencies, credits, plans and reports |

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
pnpm verify           # the full local check (this project's CI): Rust fmt/clippy/tests, lint, typecheck, build,
                      # unit tests, project validation, WASM replays, size, golden images, adversarial tests,
                      # runner checks, example tests, the exit scenario and the editor check (24 min 27 s in a fresh
                      # clone on the development container, 16 min 35 s of it for the editor check)
```

The editor is at `http://127.0.0.1:8032/editor/` while `pnpm serve` runs (the game it plays comes from the
runtime origin, `http://localhost:8033`; the editor refuses to play if both were the same host). Only Chrome 158 was
tried; other browsers are not verified.

Individual steps: `pnpm rust:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`,
`pnpm validate:projects`, `pnpm replay:wasm`, `pnpm size`, `pnpm golden`
(`pnpm golden:update` to re-bless), `pnpm adversarial` (hostile scripts and pages in Chrome; about two
minutes; `ADV_ONLY=crash,reload` runs parts), `pnpm runner:check` (the headless runners against real
Chrome), `pnpm player:check` (the page of a published game in Chrome: saving, errors, slow lines, a phone's size; about a minute), `pnpm examples:test` (the tests that ship with each example), `pnpm exit-scenario` (a scripted
agent builds and tests a 2D and a 3D game through the relay and MCP; about 80 seconds),
`pnpm editor:check` (a scripted person drives the editor in headless Chrome: 32 groups, about
17 minutes; `--only <group>` runs one
and overwrites `dist/editor-report.md` with just that group; `--dist <copy of demo/dist>` runs against a copy and writes no report), `pnpm editor:mutants` (runs the check against
copies of the built editor that are broken on purpose, to show it can fail; about 12 minutes, not part of
`pnpm verify`), `pnpm build:editor` (only the editor; run it again after every change to `editor/`),
`pnpm gen:commands` (regenerate the command reference after changing a command),
`pnpm build:scripts` (recompile game scripts, then choose Reload scripts on the page), `pnpm bench`,
`pnpm dump <packet.bin>`.

### Command line (Phase 4)

`pnpm retro32 help` lists the commands of the `retro32` tool: `describe` (the command reference), `call` (one
command), `check` and `test` (validate a project and run its tests and replays: local CI with no editor and no
network), `publish` (plays the game, then writes the files to give away, see [`docs/publishing.md`](docs/publishing.md)), `serve` (JSON-RPC over standard input and output), `mcp <folder>` (an MCP server for an AI client on
this machine) and `relay`, `host` and `mcp --relay` (an AI client reaches a project through a relay, with a person
approving the risky calls at the host's terminal). Games run in headless Chrome by default. The guide is
[`docs/headless.md`](docs/headless.md); the commands are in [`docs/commands.md`](docs/commands.md); what the
sandbox does and does not stop is in [`docs/security-model.md`](docs/security-model.md). No language-model agent has
been tried with it yet (see `docs/STATUS.md`, "Not verified").

Demo URL parameters: `backend=auto|webgpu|webgl2`, `mode=2d|3d|hybrid`,
`frame=<n>`, `autoplay=0`.

Games page (`play.html`) URL parameters: `game=coin-run|gem-garden`,
`backend=auto|webgpu|webgl2`, `touch=1` (show the on-screen controls on a
desktop). Open it from `127.0.0.1:8032` while the runtime server runs on `localhost:8033`:
the page refuses to start if both were the same origin. Controls: arrow keys or WASD to move, Space or Z to jump, Enter to
restart after a clear, P or Escape to pause; a standard gamepad works too.

## License

MIT OR Apache-2.0 (`LICENSE-MIT`, `LICENSE-APACHE`). What ships with the editor and the games is listed with its
licences in the `LICENSES.txt` of each build. All demo and sample-game art is generated in code
(`runtime/src/art.ts`, `runtime/src/meshes.ts`); see `docs/credits.md`.
