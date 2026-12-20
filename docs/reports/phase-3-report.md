# retro32: Phase 3 report (runtime and scripting)

- **Date:** 2026-12-20
- **Scope authorised:** Phase 3 (Runtime and scripting), master prompt section
  29, approved by you on 2026-12-20 when you asked me to continue with the next
  phases, with the plan in [`docs/plans/phase-3-plan.md`](../plans/phase-3-plan.md).
  Phase 4 had not been started when this report was written.
- **Repository:** local git repository `retro32`, branch `main`, 35 Phase 3
  commits on top of the 42 from Phases 0 to 2. As you decided, there is no
  remote and nothing was pushed.
- **Evidence folder:** [`phase-3/`](phase-3/) holds the log of the final
  `pnpm verify` run, the golden-image, adversarial, size and benchmark reports
  (with a second run of the adversarial suite and of the benchmark), the
  independent security review, and a screenshot of the games page. File paths
  in the text are relative to the repository root.

## Outcome

The exit criterion is met in the environment I could test. Both sample games,
**Coin Run** (2D) and **Gem Garden** (3D), now run their gameplay as TypeScript
scripts. The scripts run in a Worker, on a separate runtime origin, inside a
sandboxed iframe of the play page, under limits, a watchdog and a lockdown of
the Worker's global scope. The adversarial suite passes: **81 of 81 checks** in
Chrome, in the final `pnpm verify`, again in a fresh clone, and again in a
second run on its own.

The scripts play the games exactly like the Phase 2 Rust rules did: the world
hash and the game status match after each of 2,026 replay steps. Every other
automated check passes too: 88 Rust tests, 205 TypeScript unit tests, 41
project-file checks, 12 WebAssembly replay checks in Node and 86 golden-image
and browser checks.

An independent review of the security boundary (a separate Claude agent, **not
a human audit**) found no way for a script to reach the play page, the
network or your files. It found six medium problems, one of them a real
bypass of the Worker's file policy that I reproduced, fixed and tested. All 18
findings have a disposition (see "Review findings").

Two limits matter most. A script's JavaScript memory cannot be capped from the
page; what protects you is that the game runs in a process of its own, which
the play page watches and replaces. And a runaway callback can only be stopped
by ending the whole Worker, which Chrome finished about 1.5 to 2 seconds
after it was asked to.

What is **not** verified: nothing has run on a real GPU, in another browser, on
a phone, with a physical gamepad or on a touch screen, and the isolation has
been tried only in headless Chrome 158 on Linux. The sandbox has had no human
review or penetration test. All timings are CPU times on a 4-core Linux
container.

![Coin Run and Gem Garden on the games page](phase-3/games.png)

The picture shows both games running their scripts inside the framed runtime
page (WebGL2, software rendering), taken with the real shell page, mid-play.

## How to try it

With Rust, Node.js 22.18+ and pnpm 10 installed (details in
[`README.md`](../../README.md)):

```sh
pnpm install
pnpm build
pnpm serve      # then open http://127.0.0.1:8032/play.html
pnpm verify     # every check in this report (about 3 minutes)
```

The copy on your PC also contains the built pages and runtime (`demo/dist` and
`dist/runtime`), so `node tools/src/serve.ts` serves them with only Node.js
installed. It starts two servers: the play page on `http://127.0.0.1:8032` and
the runtime page it frames on `http://localhost:8033`. Both must be reachable;
the page refuses to start if they are on the same host. Set `PORT` and
`RUNTIME_PORT` if a port is taken.

- `play.html?game=coin-run` or `?game=gem-garden`; `&backend=webgpu` or
  `&backend=webgl2` to force a backend; `&touch=1` for the on-screen controls.
- Controls as in Phase 2. New on the page: **Pause**, **Step** (one step while
  paused), **Speed**, **Restart**, **Reload scripts** and **Dump packet**, and
  below the game a script log and an error panel (script errors show
  `file:line:column`, the callback and the entity).
- The game rules are now in `examples/coin-run/scripts/` and
  `examples/gem-garden/scripts/`; the guide is
  [`docs/scripting.md`](../scripting.md). Hot reload needs the whole
  toolchain: edit a script, run `pnpm build:scripts`, press **Reload scripts**.
- To watch the isolation work, `pnpm adversarial` (about 2 minutes, needs
  Chrome) runs hostile scripts and hostile pages against it and writes a table
  to `dist/adversarial-report.md`.

---

## 1. Summary of changes

**Core** (`core/crates/engine`, `core/crates/ffi`; FFI ABI version 3)

- Scripts are project data: an asset kind `script`, a `Script` component
  (`script` plus checked `props`) and top-level `prefabs` for things a script
  spawns. All additions are optional, so schema version 1 files stay valid;
  the loader and the TypeScript validator gained matching checks and 8 new
  invalid fixtures (36 in total).
- Game variables (`vars.rs`, at most 64) that scripts write and that the state
  hash covers; per-step and total spawn caps (1,000 a step, 20,000 live
  entities).
- A script call interface (`script.rs`): one JSON request dispatcher over a
  property table, so a script reads and writes the world only through
  checked calls. The step is split in two (`r32_game_step_begin` and
  `r32_game_step_end`) with the scripts running in between.
- 32 exports (21 in Phase 2), still 0 imports. The WebAssembly memory is
  capped at 128 MiB (2,048 pages) by a linker flag, and `pnpm build:wasm` now
  fails unless the built module really has that maximum.
- The Phase 2 Rust rules of both games stay in `core/crates/samples` behind
  the `reference-rules` feature. They are in a second WASM file used by tests
  only; the shipped core has no game rules.

**Script API and compiler**

- `protocol/scripting/retro32.d.ts` (contract version 1): a `Behavior` class
  with `onStart`, `onUpdate`, `onTriggerEnter`, `onTriggerExit`,
  `onAnimationEvent`, `onSpriteFinished`, `onAnimationFinished` and
  `onDestroy`, and the modules `world`, `input`, `time`, `rng`, `math`,
  `physics`, `vars` and `log`. No clock, no `Math.random`, no network,
  storage or DOM.
- `tools/src/script-compiler.ts` checks each script against `retro32.d.ts`
  with the TypeScript compiler API, refuses forbidden globals, imports other
  than `"retro32"`, `Promise` and every async function, and refuses oversized
  scripts and bad ids. Diagnostics carry file, line, column and a code. esbuild
  bundles each script and writes source maps.

**Script host and Worker** (`scripting/`, new package; `runtime/src/sim-port.ts`)

- The host implements the `retro32` module over the WebAssembly interface:
  behaviors, entity handles, callbacks in a fixed order, limits (20,000
  engine calls and 250 ms of callbacks a step), source-mapped errors and logs.
- The lockdown runs in the Worker before any script loads. It reduces the
  global object to an allow-list (93 names), replaces the rest with stubs that
  say why, and freezes the language, the iterators the host loops with and the
  host's own classes. If it cannot, the Worker refuses to run scripts.
- One module Worker per loaded game holds the core, the host and the compiled
  scripts, so a script call is an ordinary function call and effects have one
  order. The page side (`worker-port.ts`) numbers every request, ends the Worker
  when one is not answered within 1.5 s (10 s while loading), and validates
  every answer; an answer nobody asked for counts as a stray one. The game loop
  in `runtime/` now drives a `SimulationPort`, which is either the Worker or,
  for tests in Node, the host in-process.
- Message validators for all four boundaries (`scripting/src/messages.ts`,
  documented in `protocol/runtime-messages.md` with a test that keeps the two
  in step).

**Isolated origin and pages** (`demo/`, `tools/src/site.ts`)

- The shell page (`play.html`, on `127.0.0.1:8032`) holds no game code. It
  frames the runtime page (`run.html`, on `localhost:8033`) with
  `sandbox="allow-scripts allow-same-origin"`, `allow="gamepad"` and no
  referrer. The runtime page draws the game, maps input and starts the Worker.
- Three Content Security Policies (runtime page, Worker and game files,
  shell), a Permissions-Policy that denies the sensitive features, `nosniff`,
  `no-referrer`, `no-store` and cross-origin resource policy headers.
- A heartbeat in the shell that reports a silent frame after 5 s (20 s while
  loading), a queue that runs the runtime page's commands one at a time, log
  batching, and a limit on how often and how much the shell draws on behalf of
  a frame.
- Hot reload at a step boundary, in the same Worker, marked in the page as
  "cannot be reproduced from its inputs".

**Games** (`examples/coin-run/scripts`, `examples/gem-garden/scripts`)

- Both games' rules (score, win, respawn, HUD, shadow, sparkles) are
  TypeScript scripts. Four replays (`tests/replays/`) now carry hashes for
  the scripted run next to the Rust-rules run.

**Tests and tooling**

- `pnpm adversarial` (new, last step of `pnpm verify`): hostile scripts, a
  hostile page, header checks, hot reload and dead frames in Chrome, against
  two runtimes (the shipped one and a test-only one without the lockdown) and a
  canary server that counts every request that reaches it.
- `pnpm replay:wasm` now checks the scripts against the recorded hashes and
  against the Rust rules at every step; `pnpm golden` plays the replays with the
  scripts in the Worker and drives the shell and the framed game with the
  keyboard, the touch stick and the shell's buttons; `pnpm size` and
  `pnpm bench` cover the two-origin pages; `pnpm build:scripts` recompiles
  scripts; `pnpm serve` runs both origins.

**Documentation**: ADR 0008, `docs/security-model.md`, `docs/scripting.md`,
`protocol/runtime-messages.md`, `docs/architecture.md`, `docs/backlog.md`,
`docs/dependencies.md`, the review in `docs/reports/phase-3/review.md`,
`docs/STATUS.md`, `README.md`, this report.

## 2. Why

The master prompt's Phase 3 asks for an isolated runtime origin, a sandboxed
iframe, a script Worker, a TypeScript API with `retro32.d.ts`, execution,
memory and message limits, runtime logs and errors, and basic hot reload where
it is safe. Section 1 answers each item; the exit-criteria table below maps
them. The decisions behind the shape (ADR 0008):

- **The core and the scripts share one Worker.** Script calls are synchronous
  and happen in a fixed order, which determinism and replays need. The cost is
  that the Worker is the thing to contain, so it is the thing the layers
  surround.
- **Scripts are compiled ahead of time and served as files.** The Worker then
  never needs `eval`, `new Function` or `blob:` modules, and its policy can
  forbid all of them. That policy is the boundary that does not depend on the
  lockdown, which is code in the same realm as the scripts.
- **The layers are independent, and the suite shows it.** Every hostile script
  runs against the shipped Worker and against a test-only Worker without the
  lockdown, to show that the origin, the frame, the policies, the validators
  and the limits hold on their own.
- **Each side distrusts the other.** The page validates every message from the
  Worker; the shell validates every message from the runtime page and shows it
  as text. A sender that misbehaves is removed.
- **A heartbeat.** A page that hangs cannot see that it hangs, so the shell
  watches the frame from outside.
- **Deterministic scripts.** No clock, no unseeded randomness, no promises. The
  replays prove the scripts equal the Rust rules, step by step.

## 3. Files and modules

| Path | What it is |
|---|---|
| `core/crates/engine/src/` | New: `script.rs` (request dispatcher, property table), `vars.rs` (game variables). Changed: `components.rs`, `engine.rs` (two-part step), `json.rs`, `project.rs` (script assets, `Script`, prefabs), `world.rs` (caps, prefab instances) |
| `core/crates/engine/tests/` | `scripting.rs` (5 tests), `parity.rs` (8 more fixtures) |
| `core/crates/ffi/`, `core/.cargo/config.toml` | ABI 3 exports (`r32_game_step_begin/_end`, `r32_s_*`, `r32_s_alive`), the `reference-rules` feature, the memory cap |
| `scripting/src/` | New package: `host.ts`, `lockdown.ts`, `messages.ts`, `worker.ts`, `worker-port.ts`, `simulation.ts`, `sourcemap.ts`, `limits.ts`, `errors.ts`, with tests `lockdown.test.ts`, `messages.test.ts`, `sourcemap.test.ts`, `worker-port.test.ts` (40 tests) |
| `runtime/src/` | New `sim-port.ts`; changes to `game-host.ts`, `engine.ts`, `replay.ts`, `assets.ts`, `project.ts` |
| `demo/` | New: `run.html`, `run.css`, `src/run.ts` (runtime page). Changed: `play.html`, `src/play.ts` (the shell page), `src/core.ts` |
| `tools/src/` | New: `script-compiler.ts`, `script-runner.ts`, `script-test-kit.ts`, `runtime-build.ts`, `site.ts` (two origins, policies, canary), `static-server.ts` (the file server and its path rules), `wasm-memory.ts`, `adversarial.ts`, `adversarial-games.ts` and tests. Changed: `serve.ts` (now only the command that starts the two servers), `golden.ts`, `bench.ts`, `size-report.ts`, `build-demo.ts`, `build-wasm.ts`, `replay-wasm.ts`, `project-validate.ts`, `fixtures.ts` |
| `protocol/` | `scripting/retro32.d.ts`, `runtime-messages.md`, schema additions in `project-schema/project.schema.json` |
| `examples/` | `coin-run/scripts/player.ts`, `sparkle.ts`; `gem-garden/scripts/player.ts`; both `project.json` files |
| `tests/` | 8 new invalid fixtures; replays with `scripted` hashes |
| `docs/` | ADR 0008, `security-model.md`, `scripting.md`, `plans/phase-3-plan.md`, `reports/phase-3/` (this folder), and updates to `architecture.md`, `backlog.md`, `dependencies.md`, `roadmap.md`, `STATUS.md` |

Before this report, STATUS and the evidence files, Phase 3 changed 102 files
(about 13,200 lines added, 600 removed): the core 2,400 lines, the new
scripting package 3,600, the tools 4,000, the demo pages 900, the protocol
files 750, the docs 800. The renderer (`renderer/`) is unchanged, and so are the
Phase 1 and Phase 2 golden images.

## 4. Commands executed

Toolchain: rustc and cargo 1.97.0, Node 22.23.5, pnpm 10.28.0, TypeScript
5.9.3, Biome 2.3.15, esbuild 0.27.7, Chrome for Testing 158.0.8127.88, on
Ubuntu 24.04.5 x64 (4 cores, no GPU).

| Command | Purpose |
|---|---|
| `pnpm verify` | The local CI: `pnpm rust:check` (`cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`), `pnpm lint`, `pnpm typecheck`, `pnpm build:wasm`, `pnpm test`, `pnpm validate:projects`, `pnpm build`, `pnpm replay:wasm`, `pnpm size`, `pnpm golden`, `pnpm adversarial` |
| `git clone` of the local repository into a new folder, `pnpm install --frozen-lockfile`, `pnpm verify` | Fresh-clone check |
| The tarball made for your PC, unpacked into a new folder, then `node tools/src/serve.ts` there with only Node.js, and the pages loaded in Chrome | Check that the copy for your PC starts; this found the bug in `serve.ts` (see "Found while testing") |
| `pnpm adversarial` on its own, and `ADV_ONLY=scripts,page,headers,reload,frozen,crash` runs of single groups | Development of the suite; a final timed run alone |
| `pnpm bench` (twice), `pnpm size` | Timings and sizes |
| `pnpm replay:record-scripted` | Record the scripted hashes in the four replay files, then check them against the Rust rules |
| `pnpm golden` | Phase 3 did not re-bless any image: all 14 Phase 1 and 12 game images are unchanged |
| `git diff` of `pnpm-lock.yaml`, `Cargo.lock` | Dependency check: no new third-party packages or crates |
| `twiggy` on unstripped release builds of both phases | Where the 35.7 KB of WebAssembly growth went (in `docs/backlog.md`) |
| Throwaway scripts outside the repository: server probes of path spellings (before and after the fix), a screenshot script for the games page | Confirm the review's path bypass; the picture above |
| An independent review agent with the repository read-only and a scratch folder | The security review below |

## 5. Build and test results

Final run on commit `22fec9f`, 2026-12-20: `pnpm verify` exit code 0 in 2 min
44 s ([`phase-3/verify-output.txt`](phase-3/verify-output.txt)). The commits
after it add this report, `docs/STATUS.md` and the evidence files of that run;
they change no code. The same checks also passed from a fresh clone of the same
commit (exit 0 in 2 min 50 s), and the core WebAssembly file built there was
byte-identical (SHA-256 `36a8a175…f7990e`). An earlier full run, on commit
`149e979` and also repeated in a fresh clone, passed too; it did not catch the
bug in the command that starts the pages (see "Found while testing"); commit
`ae9f0a1` fixes it without changing any shipped file.

| Check | Result | Evidence |
|---|---|---|
| `cargo fmt --check`, Clippy `-D warnings` | clean | verify-output.txt |
| Rust tests | 88 of 88 pass. Engine: 37 unit, 16 world, 5 hostile-input, 5 scripting (script components and prefabs load, a prefab instance is fresh, spawn caps per step and in total, scripts leave the world hash alone while variables change the state hash, variables survive scene loads), 3 parity. FFI 14 (script exports reach the engine, no game means no script access, load errors). Frame packet 4. Samples 4 | verify-output.txt |
| Biome lint and format | clean, 144 files | verify-output.txt |
| `tsc` strict | clean | verify-output.txt |
| Unit tests | 205 of 205 pass: protocol 59, renderer 16, runtime 42, scripting 40 (lockdown, validators with 5,000 random garbage values, source maps, Worker port), tools 48 (script compiler, script host, both games against the host, site headers and paths, the command that starts the servers, memory-cap reader) | verify-output.txt |
| Project validation | 5 examples valid; each of 36 invalid fixtures rejected for its expected reason | verify-output.txt |
| Build | core WASM 302,246 B with 32 exports, 0 imports, memory 17 pages growing to at most 2,048; test-only core with the Rust rules 308,575 B; `run.js` 93,564 B; `worker.js` 47,901 B; `play.js` 10,723 B; `main.js` 67,733 B | verify-output.txt |
| WASM replays in Node | 12 of 12: 4 Rust-rules replays and 4 scripted replays match their recorded hashes (final hashes `d3f8fb60bd9773b4`, `139223d15bcc4d00`, `c7312f76a7851b2f`, `f40aa85977ea558f` for the rules; `3eaff93b034b61c2`, `e240855fa69d8dbe`, `e0dd3cb83b178e70`, `be674bc8cebad4a8` for the scripts), and scripts against Rust rules agree on the world hash and status after every step of 772, 290, 734 and 230 steps (2,026 in all) | verify-output.txt |
| Golden images and browser checks | 86 of 86 pass | [`phase-3/golden-report.md`](phase-3/golden-report.md) |
| Adversarial tests | 81 of 81 pass | [`phase-3/adversarial-report.md`](phase-3/adversarial-report.md); a second run alone: [`adversarial-second-run.txt`](phase-3/adversarial-second-run.txt), 81 of 81 in 1 min 52 s |

The 86 browser checks:

| Group | Checks | Result |
|---|---:|---|
| Console clean on the renderer demo and on the games page | 4 | pass on both backends |
| Phase 1 images (7 cases × 2 backends) | 14 | all 0.0000% of pixels differ |
| Replays with the scripts in a Worker, in Chrome (4 × 2 backends) | 8 | every state hash and status value matches the recorded scripted run |
| Game frames (3 steps of each game × 2 backends), drawn by the runtime page with the scripts in a Worker | 12 | all 0.0000% of pixels differ from the Phase 2 goldens, which were not re-recorded |
| 3D style controls switched off one at a time (5 × 2) | 10 | as before |
| Interactive play on the games page, through the shell and the sandboxed frame | 13 | the loop runs; ArrowRight moves the player; Space jumps; P pauses and resumes; the touch stick moves the player; the shell's Pause, Step and Resume buttons, its speed menu, Restart (a new Worker, same frame) and the game choice reach the framed game; console clean on both pages |
| Fallback | 5 | as in Phase 1 |
| Pass-target cache | 2 | 4 cached targets on each backend |
| WebGL2 against WebGPU (13 cases + 5 style variants) | 18 | 14 identical; `3d-authentic-f0` 0.0117%, Gem Garden frames 0.0065%, 0.0182% and 0.0026% (limit 0.05%) |

The 81 adversarial checks (Chrome, headless, through the real shell page; the
Worker, runtime page and core that are attacked are byte-identical to the files
`pnpm build` ships, and a row checks that):

| Group | Checks | What they show |
|---|---:|---|
| Hostile scripts with the lockdown on | 25 | an endless loop and a promise loop that starves the Worker are ended by the 1.5 s watchdog; a loop that hangs while loading or in `onStart` is ended after 10 s; a stack overflow, 100,000 engine calls in one step, a variable bomb, a spawn bomb, a log flood and an allocation loop stop at their limits with a source position or leave the shell running; `close()` from inside, forged messages (garbage, unrequested answers, a flood, a 10 MB line, an extra property) end the Worker; **43 escape probes, 42 blocked and the one legitimate import still working**; the global object holds 93 names and is frozen; **27 tamper attempts** on the language, the iterators and the host's classes fail; after any of it another game starts in the same page; a memory bomb takes down only its own frame |
| The same hostile scripts with the lockdown off | 19 | the origin, the policies, the validators and the limits hold alone: nothing reaches the canary server, and 12 probes are still blocked; the checks also list what only the lockdown stops (Date, `Math.random`, `crypto`, `navigator`, `IndexedDB`, `BroadcastChannel`, `caches` and others, reachable here but with no way out) |
| Hostile page | 16 | the frame is sandboxed, out of process and on another origin; neither side reads the other's document, storage or cookies; popups, top navigation and modal dialogs are blocked; messages show as text and malformed or flooding ones are dropped or the frame removed; a third origin cannot frame the runtime; the shell refuses a runtime on another port of its own host; a frozen frame is reported and replaced |
| Headers and servers | 12 | the three Content Security Policies, the Permissions-Policy, `nosniff`, referrer, caching and resource policies, method and path rules (seven spellings of a second name for the Worker file all answer 400), the origins; the shipped Worker has no switch to skip the lockdown |
| Hot reload | 9 | new scripts replace old ones between steps with the world and variables kept; a run is marked as changed; a script that cannot load, or lacks the class, changes nothing; one that fails when it runs stops the game with its position; fixing it recovers; one that hangs while loading ends the Worker |

## 6. Measured sizes and performance

All measurements are automated, on the machine described in section 4. There
are no real-device measurements.

**Sizes** ([`phase-3/size-report.md`](phase-3/size-report.md))

| Artefact | Raw | gzip -9 | Brotli -11 | Target (section 26) |
|---|---:|---:|---:|---:|
| Core WASM | 302,246 B | 109.4 KiB | 92.0 KiB | ≤ 500 KB Brotli |
| Runtime page bundle `run.js` (renderer + runtime + Worker port) | 93,564 B | 31.0 KiB | 27.7 KiB | ≤ 180 KB Brotli for runtime + renderer |
| Script Worker bundle `worker.js` (core wrapper + host + lockdown) | 47,901 B | 16.4 KiB | 14.6 KiB | |
| Shell page bundle `play.js` | 10,723 B | 4.4 KiB | 3.9 KiB | |
| Renderer demo bundle `main.js` | 67,733 B | 22.3 KiB | 19.8 KiB | |
| Coin Run project, two scripts | 44,817 B, 2,042 B | 2.9, 1.0 KiB | 2.2, 0.8 KiB | |
| Gem Garden project, script | 19,419 B, 2,196 B | 2.0, 1.0 KiB | 1.7, 0.9 KiB | |
| **Games page total** (shell, runtime page, Worker, core, Coin Run) | 493.2 KiB | 166.6 KiB | 142.4 KiB | |

Both targets are met; the three JavaScript bundles of the games page add up to
46.2 KiB Brotli. The games page was 110.8 KiB Brotli at the end of Phase 2.
The core grew by 35,693 B (from 266,553 B). `docs/backlog.md` has the
`twiggy` breakdown: the request dispatcher 8.8 KB, the split step 8.3 KB
(offset by 8.4 KB less in the old step), read-only data 5.4 KB, the property
table 4.2 KB, scene and prefab checks 6.8 KB and float formatting for replies
1.9 KB, minus 3.8 KB because the Rust sample rules left the shipped build; about
10 KB is spread over some 350 small functions. Phase 3 added no third-party
dependency (`pnpm-lock.yaml` gained only the new workspace package).

**CPU time** ([`phase-3/bench.md`](phase-3/bench.md), second run in
[`bench-second-run.md`](phase-3/bench-second-run.md)). Headless Chrome 158 with
SwiftShader; CPU milliseconds; GPU execution and the message passing between
page and Worker are not included, so these are not frame rates. For the games,
each replay step runs one fixed step with its scripts inside the Worker, builds
one packet and renders one frame.

| Backend | Replay | Steps | Step mean (run 1 / run 2) | Packet mean | Render mean (run 1 / run 2) | Render p95 (run 1) |
|---|---|---:|---:|---:|---:|---:|
| WebGL2 | coin-run-clear | 772 | 0.085 / 0.163 ms | 0.023 ms | 0.057 / 0.110 ms | 0.1 ms |
| WebGL2 | gem-garden-clear | 734 | 0.126 / 0.164 ms | 0.020 ms | 0.840 / 0.106 ms | 0.2 ms |
| WebGPU | coin-run-clear | 772 | 0.186 / 0.284 ms | 0.045 ms | 0.348 / 0.478 ms | 1.0 ms |
| WebGPU | gem-garden-clear | 734 | 0.212 / 0.357 ms | 0.031 ms | 0.383 / 0.547 ms | 0.9 ms |

Run 1 is the one made with the final build; run 2 was made about three hours
later on the same machine. The means differ by up to about two times between the
two runs on this shared container, so treat them as orders of magnitude. At 60
steps a second, a step with its scripts costs about 1% of a frame or less.
Phase 2 measured 0.020, 0.014, 0.056 and 0.055 ms per step with the Rust rules
on the main thread; the Phase 3 step includes the scripts and every call between
them and the core, so the two are not one-to-one comparable. The WebGL2 Gem
Garden render mean in run 1 (0.840 ms) is far above its p95 (0.2 ms), which
needs a few very slow frames; it did not repeat in run 2 (0.106 ms) and I did
not find the cause. The renderer demo scenes are in the same files and are close
to Phase 1 and 2 (run 1: WebGL2 2D 0.031 ms of core and 0.057 ms of render
time).

**What the attacks cost** (adversarial report, one run each)

| Attack | Observed |
|---|---|
| Endless loop in `onUpdate`, promise loop | the shell ended by the watchdog (limit 1,500 ms); the shell showed "timeout error: the scripts did not answer within 1500 ms" and kept running, at 45 to 54 frames a second during these rows in the headless browser |
| Ended Worker | still alive 1,406 to 1,506 ms after the next game's Worker was up, in the two groups (Chrome is slow to remove a thread that is stuck in a loop) |
| Frame that stops answering (paused in a debugger) | the test saw the shell's report 8,312 ms after the pause (the shell's limit is 5 s of silence, checked once a second; the test's polling is included in the number); the shell drew 150 frames in the next 500 ms; Restart replaced the frame with a working one |
| Memory bomb (Chrome with its JavaScript heap capped at 48 MB, WebGL2) | only the frame died; reported after 9,187 ms; the shell drew 150 frames in the next 500 ms; choosing another game replaced the frame; the canary saw nothing |
| Flood of 5,000 forged messages or one 10 MB line | the Worker was ended and the cause shown; no effect on the shell |

**Not measured:** frame rate, first playable frame, memory and thermal
behaviour on any device; what an uncapped memory bomb does on a small device
(the test runs only with the 48 MB cap, because without a cap it allocates
about 400 MB a step); the procedures for devices are in `tests/devices.md`.

## 7. Security implications

Game scripts are untrusted input, and this phase is the one that makes them
run. [`docs/security-model.md`](../security-model.md) describes the layers,
every limit, what is **not** enforced and what a deployment must do; this
section is the summary.

The layers, each meant to hold if the one inside fails:

1. Separate origin and process for the runtime; the shell refuses to start if
   the two are on one host.
2. A frame sandbox without forms, popups, modals, downloads or top navigation.
   `allow-same-origin` is set because the frame cannot load its own files
   without it, and it is safe only because of layer 1 (master prompt section 18
   asks for exactly this justification; a test starts the page without it to
   show why).
3. A strict policy on the runtime page.
4. A policy on the Worker and on every game file: `connect-src 'none'`, no
   `eval`, no nested Workers, scripts only from `/game/`.
5. A Permissions-Policy that turns off camera, microphone, geolocation,
   sensors, USB, serial, payment and more, leaving the gamepad to the runtime.
6. The lockdown of the Worker's global scope.
7. Validated messages on four boundaries, with size and rate limits and removal
   of a sender that breaks them.
8. Limits and the watchdog (table in the security model).
9. A heartbeat and a process of its own for a frame that crashes or hangs.

Results: in the hostile-script rows, with the lockdown on and off, **nothing
reached the canary server** that counts requests, and in the hostile-page rows
the shell's document, storage and cookies were never visible to the frame. What
each layer cannot do is listed in the security model; the ones to know are in
section 8.

Section 27 checklist, as it applies after Phase 3:

| Item | State |
|---|---|
| Editor and runtime on separate origins; strict runtime CSP; editor never runs project scripts | Done for the development setup: the play page (the stand-in for the editor, which does not exist until Phase 5) and the runtime are different hosts, the policies are strict and checked header by header, and the shell evaluates nothing the frame sends. A deployment must use a different registrable domain (security model, "Requirements for a deployed runtime origin"). |
| Messages schema-validated, size-limited, rate-limited | Done on four boundaries (tested, including 5,000 random garbage values and forged and flooding messages in Chrome). Gap: log lines that ride on a frame answer are limited by the host in the Worker, not again by the page (backlog). |
| Runtime memory, entity count and message rate bounded | Entity count (20,000 live, 1,000 a step), variables, engine calls, messages and the core's WebAssembly memory (128 MiB, checked by the build) are bounded and tested. **The Worker's JavaScript heap is not bounded**; the damage is limited to the game's own process. |
| Worker watchdog | Done: 1.5 s per request, 10 s to load; tested with loops, promise loops and a hang while loading. One callback cannot be interrupted; the whole Worker is ended. |
| No network access without a capability | The Worker's policy has `connect-src 'none'`; no capability mechanism exists yet because none is needed. The canary saw zero requests. |
| No editor cookies or storage exposed to game scripts | Separate origin and process; tested that neither side sees the other's storage or cookies. There is no editor storage yet (Phase 5). |
| Asset import hardening; ZIP protection | Not applicable yet (no importers or archives). Project size (4 MiB), script size (256 KiB each, 1 MiB in all) and counts are limited. |
| MCP pairing and permissions; audit of destructive operations | Not applicable yet (Phase 4). |
| Dependency versions and licences reviewed | No new third-party dependencies in Phase 3 (`docs/dependencies.md`). |
| Secrets never in exports or project assets | No credentials in the repository; the schema has no field meant for secrets. |

Other points:

- **The independent review.** A separate Claude agent, started without memory
  of how the boundary was built, had the repository read-only and one task:
  find a way past the sandbox and prove it. It is a second pair of eyes from the
  same family of models, not a human security audit and not a penetration
  test. Findings and dispositions are in "Review findings" below and in
  [`phase-3/review.md`](phase-3/review.md).
- **Node runs are unsandboxed.** `pnpm replay:wasm`, the unit tests and the
  compiler load a project's compiled scripts into the Node process without the
  lockdown or a policy. They are for projects you trust. **The headless runner
  that Phase 4 builds must sandbox scripts before it runs projects from
  elsewhere**; it is the first item of the Phase 4 plan and is in the backlog.
- **Test hooks ship.** `?hooks=1` and `?test=1` install `window.retro32Play` in
  the runtime page. A script cannot reach it and the shell cannot across
  origins, but anyone who opens the runtime URL in their own browser can use it;
  it acts only on the games that origin serves. It comes out of release builds
  in Phase 8.
- **Test-only code paths.** The suite builds a second runtime without the
  lockdown, through a build-time switch that is not in the shipped Worker (a row
  checks that, and that the attacked files are byte-identical to the shipped
  ones). `compileScripts(..., { unchecked: true })` lets tests compile what the
  compiler would refuse; no shipped build path uses it. Golden and adversarial
  tests still launch Chrome with `--no-sandbox` and software GPU flags, on
  local test pages only.
- No security control was removed or loosened to make a test or demo pass. Where
  a test failed, the code or the test setup was fixed (see "Found while
  testing").

## 8. Known limitations and unverified items

**Not implemented (outside Phase 3 or deferred):**

- The command API, headless mode, MCP relay (Phase 4), the editor (Phase 5),
  character and animation tools (Phase 6), export and templates (Phase 7),
  beta hardening (Phase 8). Hot reload is a development aid: a file watcher,
  and behavior fields that survive a reload, are in the backlog.
- Scripts importing each other (a script may import only `"retro32"`).
- A script runtime with an exact heap and instruction budget (an interpreter in
  WebAssembly would give one at about 0.3 to 1 MB more per game; backlog).
- One runtime origin per game: all games share one, which holds only public
  build output. A script of one game could import another game's compiled
  scripts.
- Everything listed as not implemented in Phase 2 still applies: audio,
  capsule and polygon colliders, rigid bodies, skeletal animation, asset import,
  camera collision, device-loss recovery.
- Story authoring: the data model is designed, nothing is built.

**What the isolation does not do** (the security model's "What is not enforced"
has all 16 items):

- The Worker's JavaScript heap cannot be capped.
- One callback cannot be interrupted; only the Worker can be ended, and a
  thread stuck in a loop took about 1.5 to 2 s to go away.
- The lockdown and the scripts share a realm, so a hole in the lockdown would be
  a real hole; the policies and the origin are what holds without it.
- A hostile script can still ruin its own game, and a hostile frame still costs
  the shell some checked messages (up to 600 a second) before it is cut off.
- `Promise` and `import()` are refused by the compiler but not removed from the
  Worker, so a hand-compiled script can use them. It cannot change the world
  from a promise reaction, only make its own run depend on timing.
- Freezing the language means `obj.toString = f` fails on objects that inherit
  it; classes and object literals with their own methods are unaffected.
- Two allowances in the shell page: inline styles are allowed, and the
  Permissions-Policy is a deny-list.
- Cookies are scoped by host, not port; the shell only checks that the two
  hosts differ. Two subdomains of one domain would be the same site, which is a
  deployment rule.

**Other limitations:**

- Hot reload is not deterministic; the page marks the run as changed and it
  cannot be replayed.
- When a project has several errors, the Rust loader and the TypeScript
  validator can report different ones first (as in Phase 2).
- In the test browser only: after a second headless Chrome was started by the
  same test process, the software WebGPU path failed at its first frame for any
  game. The memory-bomb test therefore runs on WebGL2. Not investigated.
- The plan named `protocol/runtime-messages.schema.json`. I wrote
  `protocol/runtime-messages.md` and the validators instead, with a test that
  fails when the two disagree; a JSON Schema file is in the backlog.

**Not verified:**

- No real GPU, and no browser other than Chrome 158. The isolation in
  particular may behave differently elsewhere: how a Worker's policy is applied,
  how quickly `terminate()` works, and how sites are isolated differ between
  engines.
- No physical gamepad and no touch screen (synthetic gamepad objects and
  pointer events in headless Chrome).
- No frame rate, first-frame, memory or thermal measurement on any device.
- The camera, microphone and geolocation refusals: the policy values are checked
  header by header, but headless Chrome has no such devices, so a refused
  `getUserMedia` call proves little by itself.
- What an uncapped memory bomb does to a small device.
- The tooling on Windows or macOS; everything ran on Linux.
- A human security review. The one review was by another Claude agent.

## 9. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| The sandbox is tested in one browser by one suite and one reviewer | A bypass in another engine, or one nobody tried, would let a script out | Same suite in Firefox and Safari and a human review before games from other people are run (backlog); the layers do not depend on each other |
| A deployed runtime origin that is not a separate site, or a server that does not refuse encoded slashes | Cookies shared with the editor; the Worker's file policy bypassed | Deployment requirements in the security model; the dev servers and 12 header checks show what to copy |
| A script can exhaust JavaScript memory in its Worker | A small device could slow down or kill the tab before the page notices | Process isolation and the heartbeat; an interpreter with a heap cap if a device shows a problem (backlog) |
| Scripts run unsandboxed in Node (`replay:wasm`, tests, compiler) | A hostile project could run code on the machine that tests it | Phase 4's headless runner must sandbox scripts first; until then, only run projects you trust |
| Test hooks ship in the runtime page | Anyone who opens the runtime URL can drive the games that origin serves | Remove from release builds (Phase 8) |
| Golden images and the benchmark depend on one Chrome and SwiftShader version, and timings vary by about two times between runs on this container | A Chrome update can fail `pnpm verify` without a real regression; timings are rough | Keep Chrome pinned; re-bless deliberately; take device measurements before performance work |
| The loader rules exist in Rust and in TypeScript | A rule added to one side only may go unnoticed | Parity test with 36 fixtures; later, generate one from the other (backlog) |
| WebAssembly size grows with features | The budget is 500 KB Brotli; the core is at 92.0 KiB | `pnpm size` in every report; the backlog lists size ideas; no failing size budget yet |
| A runaway `teleport` or `destroy` costs more than a read, and the call counter counts calls, not cost | 20,000 calls can take longer than 20,000 reads | The 1.5 s watchdog bounds a step; a cost budget is in the backlog |

## 10. Recommended next step

1. Try the games on your PC (see "How to try it"), on both backends, and open
   the **Script log**.
2. Review this report. In particular, read the security model's "What is not
   enforced" and the review's disposition table, and decide whether you want a
   human review of the sandbox before games from other people are ever run.
3. Phase 4 (command API, headless testing and MCP) is next. Because you asked
   me to continue, I am starting it with a short plan. It must begin with a
   headless runner that sandboxes scripts (a `worker_threads` Worker with the
   same lockdown, or a browser), because the command API and the MCP relay
   will run projects the person did not write. Tell me if you would rather
   review Phase 3 first.
4. Optional, at any time: run the games page, and `pnpm adversarial`, in
   Firefox and Safari, and on one of the reference devices (R1 to R5 in
   `tests/devices.md`; the pages need an HTTPS host for WebGPU).

---

## Exit criteria

### Phase 3: Runtime and scripting

| Deliverable or criterion | Result | Evidence |
|---|---|---|
| Isolated runtime origin | pass (development setup); deployment rules documented | `tools/src/site.ts`; adversarial: "the two origins differ in host and port", "out-of-process frame", "the shell refuses to run a game from another port of its own host"; security model, "Requirements for a deployed runtime origin" |
| Sandboxed iframe | pass | "sandboxed with the least it needs", "cannot start ... without allow-same-origin", "popups, top navigation and modal dialogs"; ADR 0008 justifies `allow-same-origin` as master prompt section 18 asks |
| Script Worker | pass | `scripting/src/worker.ts`; both games run in it (golden replays, interactive checks, 12 game frames) |
| TypeScript API and `retro32.d.ts` | pass | `protocol/scripting/retro32.d.ts` (contract version 1); compiler tests; both games written against it; `docs/scripting.md` |
| Execution limits | pass | watchdog, step budget, call limit: loop, promise loop, call flood, hang-on-import and hang-on-start rows |
| Memory limits | **partial** | WebAssembly memory capped at 128 MiB and checked by the build; entities, spawns, variables and sizes capped and tested; the Worker's JavaScript heap cannot be capped, and the memory-bomb test runs only with a 48 MB heap cap (§8) |
| Message limits | pass | size, rate, schema and stray-message limits on four boundaries; forged-message rows; validator tests |
| Runtime logs and errors | pass | source-mapped errors with kind, file, line, column, callback and entity; log limits; flood rows; the page's log and error panels |
| Basic hot reload only where safe | pass | 9 hot-reload rows; marked as changed; never in tests or replays; not deterministic by design (§8) |
| **Exit: both sample games can execute gameplay scripts** | **pass** | Coin Run and Gem Garden run on scripts in the Worker in Chrome on both backends; 4 scripted replays match their hashes in Node and in Chrome; scripts equal the Rust rules at all 2,026 steps; 12 game golden frames identical to Phase 2 |
| **Exit: adversarial tests pass** | **pass in the tested environment** | 81 of 81 in the final verify, in a fresh clone and in a second run; one browser, one reviewer (§7, §8) |
| Plan: contracts first (API, schema additions, messages, headers) | pass, one deviation | `retro32.d.ts`, schema additions, ADR 0008; the messages are documented in `runtime-messages.md` with validators and a drift test instead of a JSON Schema file (§8) |
| Plan: Rust rules kept behind `reference-rules`, equivalence test | pass | `scripts-vs-Rust` rows in `replay:wasm` (772, 290, 734, 230 steps) |
| Plan: Node and Chrome adversarial tests; fuzzing of validators | pass | 205 unit tests incl. 5,000 random garbage values; 81 Chrome rows |
| Plan: network canary records zero requests | pass | "nothing reached the canary", canary hits 0 in the script rows, with the lockdown on and off |
| Plan: `pnpm verify` green; WASM size reported against its budget | pass | section 5, section 6; 302,246 B, 92.0 KiB Brotli of 500 KB |
| Plan: no new third-party dependencies | pass | `pnpm-lock.yaml` and `Cargo.lock` diffs; `docs/dependencies.md` |
| Plan: fresh clone verifies | pass | section 5 |
| Real device, GPU, other browser, human security audit | not verified | §8 |

---

## Review findings

An independent review of the security boundary (a separate Claude agent, with
the repository read-only; not a human audit) reported no high-severity finding
and 18 findings in all: 6 medium and 12 low or informational. **12 are fixed in
code with tests, 1 (M2) is fixed in the compiler and documented as not
enforced at run time, and 5 are documented with a backlog item.** I re-ran the
one finding that claimed a bypass before fixing it: it was real. The full table
with evidence is in [`phase-3/review.md`](phase-3/review.md); the six medium
findings:

| # | Finding | Fix | Test or evidence |
|---|---|---|---|
| M1 | `/game/..%2fworker.js` and similar names returned the Worker or page file with the Worker's policy, because the server normalised the path after choosing the policy and the browser matches `/game/` on the URL as written. A script could import files outside `/game/` (public build files, so low impact, but it broke the rule) | Paths with an encoded slash or backslash, `.` or `..` segments, empty segments, NUL or a bad escape get 400; the policy is chosen from the clean path. A deployed server must do the same | `site.test.ts` (3 tests); adversarial row "no file outside /game/ has a second name below it" (7 spellings), the `import_traversal_*` probes |
| M2 | `import()` of other compiled scripts, and promise reactions that run after a whole frame's steps and so depend on the wall clock | The compiler refuses `Promise` and every async function; at run time they stay possible for a hand-compiled script, and the security model says so (item 10) | compiler tests; host test of the run-time refusal |
| M3 | Intrinsics no global names stayed mutable: the array, map, set, string, `matchAll` and generator iterator prototypes (the host loops with them), and the host's own classes | The lockdown freezes one live iterator of each kind and the host's classes (`freezeAlso`) | `lockdown.test.ts` (the same attacks succeed where `freezeAlso` was left out, so the test shows something); adversarial tamper attempts grew from 12 to 27 |
| M4 | The shell did work sized by the frame: it redrew on every message, took a 200 KB unrequested dump and echoed key names of any length | Draws at most ten times a second, accepts a dump only after asking, cuts echoed errors to 200 characters, caps the status text at 4,096 characters | message tests; flood and malformed-message rows still pass |
| M5 | A game that failed to load left a live Worker and core | The port ends the Worker on any failed load | `worker-port.test.ts` (error answer, wrong answer, silent Worker, unsendable message) |
| M6 | The first game was opened outside the command queue, so choosing a game while it loaded could open a second Worker | The first load goes through the queue | restart and game-choice rows; interactive checks |

Of the low findings, the ones fixed: the WebAssembly memory cap was not checked
by the build (L1, now it is); `list()` skipped the holes of a sparse array (L2);
the host's entity-handle cache was never trimmed (L5); the shell compared whole
origins instead of hosts (L6); the heartbeat started only after load (L7); the
compiler read a source path before checking it and used asset ids in file names
unchecked (L9); a doc named a missing test file (L12). Documented with a backlog
item: buffering a file before checking its size (L3), the page's log limit not
applied again to lines on frame answers (L4), unsandboxed Node runs (L8),
hardening notes (L10) and the CPU cost of `teleport` and `destroy` (L11).

### Found while testing, and fixed

| Finding | Fix | Evidence |
|---|---|---|
| `node tools/src/serve.ts` (and `pnpm serve`), the command that starts the pages, never finished starting: Node reported an unsettled top-level await and exited with code 13, because the file imported `site.ts`, which imports the file. I found it only when I unpacked the copy made for your PC into a new folder and ran the command. Every check before passed because none started the command (they call `serveSite` themselves). It never reached your PC, whose copy is still Phase 2 | The file server and its path rules moved to `static-server.ts`; `serve.ts` is only the command | New test "`node tools/src/serve.ts` starts the shell and the runtime origins": it runs the command and asks both origins for a page; it fails on the old code (exit 13) and passes now. The 22 shipped files (`dist/runtime`, `demo/dist`) are byte-identical before and after |
| A game chosen while Restart was pressed started two Workers and lost the first | The shell's commands run one after the other, and Restart reopens the game last asked for | golden "Restart starts a new Worker and a new run"; adversarial restart and game-choice rows |
| A script that logged a lot made the runtime page forward hundreds of messages, and the shell removed it as a flooder | Log lines go to the shell in batches of at most 100, ten times a second | log-flood rows |
| A replay asks the Worker for thousands of answers a second, and the first flood limit ended the game | The limit counts only messages nobody asked for | golden replays with the scripts in a Worker |
| A Worker that answered with the wrong message type left its request pending forever | The port fails the request instead of waiting | `worker-port.test.ts` |
| The lockdown tried to walk the throwing stubs it had just installed, and Chrome's Worker scope has two constants (`TEMPORARY`, `PERSISTENT`) that cannot be deleted | The stubs are skipped; the constants are recorded as inert numbers, and anything else that cannot be removed still fails the lockdown | `lockdown.test.ts`; adversarial "global object" row |
| After the lockdown a script could still add names to the empty classes behind the Worker's global object, where the host's own lookups would find them | They are frozen with the rest of the language | `lockdown.test.ts`; "frozen, its prototype chain is frozen and empty" row |
| Restarting a frozen frame could reuse its process | The old frame is removed and the new one added a second later, so the browser can end the old process first | "Restart then replaces the frozen frame with a new one that runs" |
| The memory-bomb test failed even for a harmless game in a second Chrome (a WebGPU swap-chain failure of the test browser) | The test runs on WebGL2, in a Chrome with a 48 MB JavaScript heap cap; documented | security model item 1; backlog |
| One probe game exceeded the 64 game variables it was probing with | The probe game uses fewer variables, and the test checks the count it expects | full adversarial run |

## Specialist review

As you suggested, a QA / Architecture review ran at the end of the phase. For
Phase 3 it was one independent agent aimed at the sandbox boundary (above). Its
findings and my fixes are in the tables above, and the same kind of review is
planned at the end of every phase. It was not a human review.

## Decisions needed from you

1. Approve Phase 3, or ask for changes to it first. Phase 4 is already
   starting because you asked me to continue; tell me if you want it paused
   until you have reviewed this.
2. Decide whether a human review of the sandbox (and the same suite in Firefox
   and Safari) should happen before any game written by someone else is run. I
   would do it before Phase 7 (export), which is when games leave your PC.
3. Four stale files from earlier phases are still in `Documents\retro32` on your
   PC: `.github/workflows/ci.yml`, `demo/src/assets.ts` and the two files in
   `demo/dist/games/` (old Phase 2 build output). Nothing uses them. You can
   delete them if you like; I left them alone.
