# retro32: Phase 0 and Phase 1 report

- **Date:** 2026-12-19
- **Scope authorised:** Phase 0 (Foundations) and Phase 1 (Dual rendering
  proof), master prompt section 30. Phase 2 has not been started.
- **Repository:** local git repository `retro32`, branch `main`, 19 commits.
- **Evidence folder:** [`phase-1/`](phase-1/) holds the logs and reports of
  the final run. File paths in the text are relative to the repository root.

## Outcome

Both vertical slices work. The Rust core, compiled to WebAssembly, writes a
versioned frame packet; the TypeScript renderer validates it and draws a 2D
sprite scene, a retro 3D scene and a hybrid of both, on WebGPU and on WebGL2.
Every automated check passes: 14 Rust tests, 80 TypeScript unit tests, 13
project-file checks and 45 golden-image, fallback and cross-backend checks.

What is **not** verified: the GitHub Actions workflow has never run (there
is no remote repository), and nothing has run on a real GPU, another browser
or a phone. All rendering evidence comes from headless Chrome 158 with
software rendering (SwiftShader).

![Golden images](phase-1/renders.png)

## How to try it

Requirements and commands are in [`README.md`](../../README.md). In short,
with Rust, Node.js 22.18+ and pnpm 10 installed:

```sh
pnpm install
pnpm build
pnpm serve      # then open http://127.0.0.1:8032/
pnpm verify     # every check in this report
```

The copy on your PC also contains a prebuilt demo in `demo/dist`, so
`node tools/src/serve.ts` shows it with only Node.js installed. URL options:
`?mode=2d|3d|hybrid`, `&backend=auto|webgpu|webgl2`, `&frame=200&autoplay=0`.

---

## 1. Summary of changes

There was no existing repository. The only input was the master prompt,
now kept as `docs/MASTER_PROMPT.md`, so the section 31 inspection found no
code, build, tests or CI to reuse or reconcile. Everything below is new.

**Phase 0 (Foundations)**

- pnpm workspaces (`protocol`, `renderer`, `demo`, `tools`) and a Cargo
  workspace in `core/` (`retro32-frame-packet`, `retro32-ffi`).
- Rust build to `wasm32-unknown-unknown`: no third-party crates, no imports,
  release profile tuned for size.
- TypeScript strict type checking, Biome lint and format, `node:test` unit
  tests, esbuild bundling, rustfmt and Clippy with `-D warnings`.
- GitHub Actions workflow (`.github/workflows/ci.yml`) and a local
  equivalent, `pnpm verify`.
- Size reporter (`pnpm size`): raw, gzip and Brotli sizes.
- ADR template and three ADRs; `docs/STATUS.md`, `architecture.md`,
  `credits.md`, `backlog.md`, `dependencies.md`, `roadmap.md`.
- Project JSON Schema (2020-12) with semantic checks, empty valid 2D, 3D and
  hybrid examples, and 10 invalid fixtures.
- Device test plan in `tests/devices.md`.

**Phase 1 (Dual rendering proof)**

- Frame packet format 1.0 (`protocol/frame-packet.md`): little-endian,
  4-byte aligned, a header, a pass table and one payload per pass, with
  versioning rules. Pass kinds `PASS_2D_SPRITES` and `PASS_3D_SCENE` are
  implemented; `PASS_2D_TILEMAP`, `PASS_2D_EFFECTS`, `PASS_UI_OVERLAY` and
  `PASS_DEBUG` are specified as reserved and skipped with a warning.
- Rust packet writer (`no_std` + `alloc`) that refuses out-of-range values;
  TypeScript validator, record accessors, dumper and reference encoder; four
  shared test vectors (`empty`, `sprites-2d`, `scene-3d`, `hybrid`).
- 2D renderer: atlas grid frames, layer and order sorting, flips about the
  pivot, rotation, tint, alpha and additive blending, pixel snapping,
  culling and batching, drawn into a 320×224 virtual canvas and upscaled
  with nearest-neighbour filtering at an integer vertical scale.
- 3D renderer: mesh draws from packet records, camera and model transforms,
  a low-resolution target (320×240 for the authentic preset), vertex
  snapping, affine texture interpolation, Gouraud vertex lighting, linear
  fog, colour quantisation with 4×4 Bayer dithering, alpha cut-outs, and
  three presets (`authentic-3d-retro`, `clean-3d-retro`, `enhanced-3d-retro`).
- Both renderers on WebGPU (WGSL) and WebGL2 (GLSL ES 3.00) with matching
  uniform layouts. `auto` picks WebGPU and falls back to WebGL2 with a
  visible warning, including when a WebGPU pipeline fails to build.
- Demo page with 2D, 3D and hybrid modes, backend selection, 3D preset and
  style controls, and diagnostics. Demo scenes are deterministic functions
  of the frame number, computed in the WASM core.
- Golden-image tests, fallback tests, a pass-target cache probe,
  per-control 3D style checks, a CPU benchmark and a packet dump tool.

**After review.** A QA and architecture review of the first Phase 1 build
found eleven problems; all are fixed and covered by tests (section
"Review findings" below). Writing this report found two more problems (a
dev-server path check and a lenient fixture check) and one gap in test
coverage (3D style controls checked only together); all three are fixed.

## 2. Why

- The master prompt authorises Phase 0 followed by Phase 1, and asks for a
  minimal but genuine vertical slice for both 2D and 3D before any engine
  work (sections 29, 30, 33).
- One versioned packet format for both renderers keeps the renderer a pure
  consumer of validated data (section 10) and lets later phases generate
  packets from engine state without changing the renderer.
- WebGPU with a WebGL2 fallback follows section 13. Both backends are held
  to the same images so that either can be trusted.
- Golden images, fallback checks and real size and timing measurements are
  the Phase 1 evidence the master prompt asks for, instead of claims.

## 3. Files and modules

Line counts cover tracked `.rs`, `.ts`, `.wgsl`, `.vert`, `.frag` and
`.html` files, including tests and comments.

| Path | Lines | Contents |
|---|---:|---|
| `core/crates/frame-packet`, `core/crates/ffi` | 1,585 | Packet constants and writer; C-ABI exports `r32_*`, deterministic demo scenes, matrix math; Rust tests and test-vector generation |
| `protocol/src` | 983 | Validator, accessors, encoder, dumper and their tests |
| `protocol/frame-packet.md`, `protocol/test-vectors/`, `protocol/project-schema/` | | Spec, 4 binary vectors, project schema |
| `renderer/src/frame-renderer.ts`, `index.ts`, `shaders.d.ts`, `renderer.test.ts` | 558 | Backend choice and fallback, resources, budgets, pass dispatch; renderer tests |
| `renderer/src/renderer-2d` | 169 | Sprite batcher |
| `renderer/src/renderer-3d` | 215 | Uniform packing, primitives, presets |
| `renderer/src/shared` | 302 | Backend contract, layout, resource table, math |
| `renderer/src/backends` | 896 | WebGPU and WebGL2 backends |
| `renderer/src/shaders` | 285 | WGSL and GLSL sources |
| `demo/` | 544 | Demo page, WASM loader, procedural art, test hooks |
| `tools/src` | 766 | Build, size, bench, golden, validation, dump, dev server, Chrome lookup |
| `examples/`, `tests/fixtures/`, `tests/golden/` | | 3 example projects, 10 invalid fixtures, 14 golden PNGs |
| `docs/`, `tests/devices.md`, `README.md` | | Status, roadmap, architecture, 3 ADRs, backlog, dependencies, credits, device plan |
| `.github/workflows/ci.yml` | | CI workflow (not yet run) |

Commits, oldest first:

| Commit | Subject |
|---|---|
| 95d1b07 | chore: set up Rust and pnpm workspaces with lint, typecheck and test tooling |
| 2308799 | feat(protocol): add frame packet 1.0 writer, validating reader, dumper and shared test vectors |
| b0a8766 | feat(renderer): render 2D sprite and retro 3D passes on WebGPU and WebGL2 |
| 7228de3 | feat(demo): drive 2D, 3D and hybrid demo scenes from the WASM core |
| b08399f | feat(protocol): add project JSON Schema and empty 2D, 3D and hybrid examples |
| 25bce9e | test: add golden-image, fallback, size, benchmark and project validation tools |
| bb98d4a | ci: add GitHub Actions workflow for Rust and web checks |
| 6b0b44f | docs: add README, architecture, credits, backlog and device test plan |
| f9f477f | fix(protocol): refuse out-of-range values in the Rust packet writer |
| 8b7e7de | fix(protocol): enforce renderer budgets, payload gaps and atlas bounds |
| 1ead01b | fix(renderer): fall back on WebGPU pipeline failure and register resources after upload |
| 5d1686d | fix(renderer): mirror flipped sprites about their pivot |
| 354e666 | fix(core): bound atlas grid math and apply preset dither strength and lighting |
| 75123c2 | test(tools): tighten golden checks and add fallback, cache and style-control checks |
| 980d1fd | feat(protocol): require schema and engine versions, project id and entry scene |
| 4a6b6e7 | fix(tools): keep the dev server inside its folder and reject malformed escapes |
| 0eeb2e2 | ci: install the Rust wasm target and components explicitly |
| 7bbc818 | docs: add the roadmap with story authoring tools and move the device plan |
| (last) | docs: add STATUS and the Phase 1 report with evidence |

Only the final tree was verified with `pnpm verify`; intermediate commits
were not built one by one.

## 4. Commands executed

Toolchain: rustc and cargo 1.97.0, Node 22.23.5, pnpm 10.28.0, TypeScript
5.9.3, Biome 2.3.15, esbuild 0.27.7, Chrome for Testing 158.0.8127.88, on
Ubuntu 24.04.5 x64 (4 cores, no GPU).

| Command | Purpose |
|---|---|
| `git status`, `rustc --version`, `cargo --version`, `node --version`, `pnpm --version` | Inspection and toolchain check |
| `pnpm install`, `pnpm install --frozen-lockfile` | Install development dependencies; confirm the lockfile is current |
| `pnpm verify` | Runs, in order: `pnpm rust:check` (`cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`), `pnpm lint` (`biome check .`), `pnpm typecheck` (`tsc -p tsconfig.json`), `pnpm test` (`node --test`), `pnpm validate:projects`, `pnpm build` (`cargo build --release --target wasm32-unknown-unknown -p retro32-ffi`, then esbuild), `pnpm size`, `pnpm golden` |
| `R32_BLESS=1 cargo test` | Generate the shared test vectors from the Rust writer (once) |
| `pnpm golden:update` | Deliberate re-bless after the dither-strength fix; only `3d-clean-f240` changed (both backends) |
| `pnpm bench` | CPU timings, three runs |
| `pnpm dump protocol/test-vectors/hybrid.bin` | Packet dump |
| `pnpm licenses list`, `pnpm list`, `cargo tree` | Licence and dependency audit |
| `actionlint -shellcheck= .github/workflows/ci.yml` | Static check of the workflow (actionlint 1.7.12 built with `go install` into a temporary folder; not a project dependency) |
| Temporary source edits followed by `pnpm golden`, then restored | Mutation tests of the golden thresholds (removed `FLIP_X`, hero moved 1 px, additive blend changed to alpha) |
| Temporary edits followed by `pnpm validate:projects` and `node --test tools/src/tools.test.ts`, then restored | Proof that the new fixture-reason and dev-server checks fail on the old behaviour |

## 5. Build and test results

Final run, 2026-12-19: `pnpm verify` exit code 0 in 11.7 s
([`phase-1/verify-output.txt`](phase-1/verify-output.txt)).

| Check | Result | Evidence |
|---|---|---|
| `cargo fmt --check`, Clippy `-D warnings` | clean | verify-output.txt |
| Rust tests | 14 of 14 pass: `retro32-ffi` 10 (grid lookup and overflow, bad grids, determinism, style sanitising, style reaching the packet, unknown mode, 3 math), `retro32-frame-packet` 4 (layout sizes, writer refuses what the reader rejects, writer reuse, shared vectors) | verify-output.txt |
| Biome lint and format | clean, 55 files | verify-output.txt |
| `tsc` strict | clean | verify-output.txt |
| Unit tests | 80 of 80 pass. Protocol 59: Rust vectors decode, the TypeScript encoder reproduces them byte for byte, 47 single-defect rejections, truncation reaches at least 3 distinct checks, 4,604 of 5,000 fixed-seed random corruptions rejected and none throws, budgets, alignment, resources, dumper. Renderer 16: layout and integer scaling, resource IDs never reused and registered only on commit, atlas grids, meshes, sorting, batch merging, pivot and tint, flips, rotation, camera, zoom, snapping, culling, normal matrix, uniform layout. Tools 5: examples, fixture reasons, image comparison, console gating, dev server. | verify-output.txt |
| Project validation | 3 examples valid; each of 10 invalid fixtures rejected for its expected reason | verify-output.txt |
| Build | WASM 34,809 B with 8 exports (7 functions and memory) and 0 imports; demo `main.js` 62,023 B; test-only fault page built | verify-output.txt |
| Golden images | 45 of 45 pass | [`phase-1/golden-report.md`](phase-1/golden-report.md) |

The 45 golden checks:

| Group | Checks | Result |
|---|---:|---|
| Console clean (no errors, no `retro32:` warnings) | 2 | pass on both backends |
| Images against committed goldens (7 cases × 2 backends) | 14 | all 0.0000% of pixels differ |
| 3D style controls switched off one at a time (5 × 2) | 10 | snap 3.13%, affine 10.06%, quantisation 59.30%, dither 38.82%, fog 41.68% of pixels change (minimum 0.1%) on both backends |
| Fallback | 5 | `auto` without WebGPU uses WebGL2 and warns; `webgpu` without WebGPU fails loudly; `auto` with a broken WebGPU pipeline uses WebGL2 and warns; `webgpu` with a broken pipeline fails loudly; `auto` with WebGPU uses WebGPU |
| Pass-target cache | 2 | 12 internal resolutions leave 4 cached targets on each backend |
| WebGL2 against WebGPU (7 cases + 5 style variants) | 12 | 11 identical; `3d-authentic-f0` differs in 0.0117% of pixels (limit 0.05%) |

Thresholds (ADR 0003): a pixel differs when a channel differs by more than
2; a case fails above 0.005% differing pixels (15 pixels at 640×480). With
these values, removing `FLIP_X` failed 2 checks, moving the hero by 1 pixel
failed 8 and switching the sparkles from additive to alpha blending failed 8;
with the source restored, 0 failed. The earlier 0.5% allowance let all
three mutations pass, which is why it was tightened.

![3D style controls](phase-1/style-controls.png)

The picture above (WebGPU, frame 240) shows the authentic preset and each
control switched off: the floor's kinked checker lines straighten without
affine mapping, the fog gradient shows hard bands without dithering and
turns smooth without quantisation, and the distant floor and pillars appear
in full colour without fog.

## 6. Measured sizes and performance

All measurements are automated, on the machine described in section 4.
There are no real-device measurements.

**Sizes** ([`phase-1/size-report.md`](phase-1/size-report.md))

| Artefact | Raw | gzip -9 | Brotli -11 | Target (section 26) |
|---|---:|---:|---:|---:|
| Core WASM | 34,809 B | 14.5 KiB | 12.7 KiB | ≤ 500 KB Brotli |
| Demo bundle (renderer + protocol + demo code) | 62,023 B | 20.1 KiB | 17.9 KiB | ≤ 180 KB Brotli for runtime + renderer |
| Demo page | 2,953 B | 1.1 KiB | 0.9 KiB | |
| Total | 97.4 KiB | 35.8 KiB | 31.5 KiB | |

The shipped artefacts contain no third-party code: `cargo tree` lists only
the two retro32 crates, and the esbuild metafile shows no input from
`node_modules`.

**CPU time per frame** ([`phase-1/bench.md`](phase-1/bench.md)). Headless
Chrome 158 with SwiftShader, 600 frames after a 60-frame warm-up. "Core" is
building the packet in WASM and copying it out; "render" is validation,
batching, uniform packing and command submission. GPU execution is not
included, so these numbers are not frame rates and say nothing about
devices.

| Backend | Mode | Core mean | Render mean | Render p95 |
|---|---|---:|---:|---:|
| WebGL2 | 2D | 0.014 ms | 0.073 ms | 0.2 ms |
| WebGL2 | 3D | 0.017 ms | 0.027 ms | 0.1 ms |
| WebGL2 | hybrid | 0.005 ms | 0.024 ms | 0.1 ms |
| WebGPU | 2D | 0.026 ms | 0.230 ms | 0.5 ms |
| WebGPU | 3D | 0.024 ms | 0.174 ms | 0.4 ms |
| WebGPU | hybrid | 0.018 ms | 0.189 ms | 0.5 ms |

Three runs the same day gave render means within 0.06 ms of each other.
Chrome rounds `performance.now()` to 0.1 ms in this setup, so percentiles
are coarse. WebGPU costs more CPU per frame here; likely causes, not yet
profiled, are one queue submit per pass and a validation error scope every
frame.

**Not measured:** frame rate, first playable frame, memory and thermal
behaviour on any device. The method for each is in `tests/devices.md`.

## 7. Security implications

Frame packets are treated as untrusted input:

- Every offset, length, count, enum, flag, reserved field, float and
  resource ID is checked before any GPU work; a bad packet is rejected as a
  whole and the frame returns `{ ok: false }`.
- Renderer budgets bound what one packet can cost: 8 MiB, 16 passes, 16,384
  sprites or 4,096 draws per pass, 2,048 pixels per target side and
  4,194,304 target pixels per packet. At most 4 pass targets are cached.
- Fuzz-style evidence: 5,000 fixed-seed random corruptions never throw;
  truncations are caught by several different checks.
- Resource IDs are never reused within a session and are registered only
  after a successful upload.
- The WASM core imports nothing, so it has no access to the page. Shaders
  are fixed strings in the bundle, and no code is generated or evaluated at
  run time.

Section 27 checklist, as it applies after Phase 1:

| Item | State |
|---|---|
| Editor and runtime on separate origins; strict runtime CSP; editor never runs project scripts; no editor storage exposed to scripts | Not applicable yet: no editor or runtime exists (Phases 3 and 5). The demo page has no Content-Security-Policy. |
| Messages schema-validated, size-limited, rate-limited | Frame packets: validated and size-limited. No message channel exists yet, so no rate limiting. |
| Runtime memory, entity count and message rate bounded | Renderer memory and work per packet bounded by budgets. No entities yet. |
| Worker watchdog; asset import hardening; ZIP traversal and bomb protection | Not applicable yet (no workers, importers or archives). |
| No network access without a capability | The renderer and core make no network requests; the demo fetches only its own WASM file. |
| MCP pairing and server-side permissions; confirmation and audit of destructive operations | Not applicable yet (Phase 4). |
| Dependency versions and licences reviewed | Yes, `docs/dependencies.md`. All development-only. One package, `tslib` (0BSD), is outside the approved list and needs your decision. |
| Secrets never in exports or project assets | No credentials in the repository (pattern scan of tracked files found none). The project schema has no field meant for secrets. |

Other points:

- The development server binds to 127.0.0.1 only. Two bugs were fixed: a
  malformed `%` escape crashed it, and a request such as
  `/..%2fdist-other/file` could read a sibling folder whose name starts with
  the served folder's name. Both are tested now.
- Golden tests launch Chrome with `--no-sandbox` and `--enable-unsafe-webgpu`
  to render headless on a machine without a GPU. That browser only loads
  the local test pages and is closed afterwards.
- The demo page exposes test hooks on `window` (`retro32Test`,
  `retro32Bench`, `retro32TargetCacheProbe`). They are harmless in a demo
  but must not ship in exported games.
- Install scripts are allowed for `esbuild` only (`pnpm.onlyBuiltDependencies`).

## 8. Known limitations and unverified items

**Not implemented (outside Phase 1 or deferred):**

- No engine yet: ECS, scenes loaded from project files, fixed-step
  simulation, input, collision and audio are Phase 2. The core only builds
  demo packets.
- No isolated runtime, script Workers, command API, MCP relay, editor,
  character tools or export (Phases 3 to 7).
- Packet 1.0 covers a subset of the payload fields listed in master prompt
  section 10: no tilemaps or parallax layer parameters (`PASS_2D_TILEMAP`),
  no effect or shader IDs, no debug geometry, no material IDs (one texture
  per draw), no posed or dynamic vertex streams, and no 3D transparency
  modes other than alpha cut-outs. These are reserved for later minor
  versions or pass kinds, per the versioning rules.
- Resources are created through an in-process API, not yet a serialised
  resource-update channel. Only atlases, textures and meshes exist (no
  palettes, materials, tile sets, fonts or animation data).
- No 2D palette quantisation, CRT effects or point lights.
- No device-loss recovery: after a lost WebGPU device or WebGL context,
  frames return an error until the page is reloaded.
- WebGL2 `getError()` is only checked on capture frames, because it forces
  a GPU sync.

**Not verified:**

- The GitHub Actions workflow has never run. `actionlint` finds no problems
  and `pnpm verify` runs the same steps locally, but "clean CI" in the Phase
  0 exit criterion is not proven.
- No real GPU. Golden images are SwiftShader output; real GPUs may differ
  slightly in rasterisation.
- Only Chrome 158 was used. Firefox, Safari, Edge and mobile browsers are
  untested, so browser support is not claimed.
- Fallback was tested by hiding `navigator.gpu` and by a test build with
  broken WGSL, not in a browser that really lacks WebGPU.
- The tooling has only run on Linux. On Windows, the Chrome lookup and the
  SwiftShader flags have not been tried, and a different Chrome version may
  need a deliberate `pnpm golden:update`.
- No frame rate, first-frame, memory or thermal measurement on any device.

## 9. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Golden images depend on one Chrome and SwiftShader version | A Chrome update can fail CI without a real regression | Pin the Chrome version in CI; re-bless deliberately and review the diff images |
| CI not proven | Problems in the workflow show up only when it first runs | Push to a private GitHub repository early in Phase 2 |
| WebGPU submits once per pass and opens an error scope per frame | CPU cost grows with pass count | Batch submits per frame (backlog) before larger scenes |
| Later passes are stretched onto the first pass's presentation rectangle | A hybrid scene with 3D and 2D at different aspect ratios would look stretched | Keep hybrid passes at the same aspect for now; design shared presentation in Phase 2 |
| Budgets are chosen, not measured | Limits may be too tight or too loose for real games | Revisit with device measurements |
| No device-loss recovery | A lost GPU device needs a page reload | Re-create the device and re-upload resources (backlog) |
| Demo test hooks on `window` | Could leak into exports if copied | Keep them in the demo only; exclude from the runtime build |

## 10. Recommended next step

1. Review this report and try the demo on your PC with `?backend=webgpu`
   and `?backend=webgl2`. A phone test needs the demo on an HTTPS host,
   because WebGPU only runs in secure contexts (`tests/devices.md`).
2. Confirm or change the proposed reference devices R1 to R5 in
   `tests/devices.md`, so later performance work has fixed targets.
3. Decide on `tslib` under 0BSD (development-only).
4. Decide where CI should run, for example a private GitHub repository.
5. If you are satisfied, approve Phase 2 (shared engine core). I would then
   send a short Phase 2 plan before writing code, including the data model
   for story chapters and scenes that the roadmap assigns to Phase 2.

---

## Exit criteria

### Phase 0: Foundations

| Deliverable or criterion | Result | Evidence |
|---|---|---|
| Monorepo/workspaces | pass | `pnpm-workspace.yaml`, `core/Cargo.toml`; `pnpm install --frozen-lockfile` and `cargo test` succeed |
| Rust WASM build | pass | `pnpm build:wasm`: 34,809 B, 8 exports, 0 imports (verify-output.txt) |
| TypeScript build and lint/test setup | pass | `pnpm lint`, `pnpm typecheck`, `pnpm test` (80/80), `pnpm build:demo` (verify-output.txt) |
| CI pipeline | pass (exists) | `.github/workflows/ci.yml`; actionlint clean |
| Size reporter | pass | `pnpm size`, `phase-1/size-report.md` |
| ADR template | pass | `docs/adr/0000-template.md`; ADRs 0001 to 0003 |
| `docs/STATUS.md` | pass | `docs/STATUS.md` |
| `docs/architecture.md` | pass | `docs/architecture.md` |
| `docs/credits.md` | pass | `docs/credits.md` |
| `docs/backlog.md` | pass | `docs/backlog.md` |
| Initial project schemas and empty valid 2D, 3D and hybrid examples | pass | `protocol/project-schema/project.schema.json`, `examples/`; `pnpm validate:projects` |
| Device test plan | pass | `tests/devices.md` (reference devices proposed, not confirmed) |
| **Exit: clean CI** | **not verified** | Workflow never ran on GitHub (no repository). All its steps pass locally in `pnpm verify` |
| **Exit: Rust compiles to WASM** | **pass** | verify-output.txt |
| **Exit: size is reported** | **pass** | `phase-1/size-report.md` |
| **Exit: example projects validate** | **pass** | verify-output.txt; 10 invalid fixtures also rejected for their expected reasons |

### Phase 1: Dual rendering proof

| Deliverable or criterion | Result | Evidence |
|---|---|---|
| 2D: versioned 2D frame-pass specification | pass (subset of section 10.3, see §8) | `protocol/frame-packet.md`, format 1.0, `PASS_2D_SPRITES` |
| 2D: sprite quad rendering | pass | goldens `2d-f0`, `2d-f200`, `2d-f600-flipped` on both backends |
| 2D: sprite atlas/frame lookup | pass | `r32_set_atlas_grid`; renderer test "atlas grids"; Rust tests `grid_lookup`, `grid_math_cannot_overflow`; hero walk cycle in `2d-f0` vs `2d-f200` |
| 2D: pixel-perfect virtual canvas | pass | 320×224 virtual canvas; layout tests; pixel-snap test; 0.0000% golden diffs |
| 2D: nearest-neighbour upscale | pass | composite shaders; goldens show hard pixel edges (`phase-1/renders.png`) |
| 2D: basic layer ordering | pass | renderer test "sorts by layer, then order, then packet index"; goldens |
| 2D: one sprite animation demo | pass | `?mode=2d` (4-frame walk, parallax hills, additive sparkles) |
| 2D: WebGPU and WebGL2 paths | pass | 2D goldens identical on both backends (cross-backend 0.0000%) |
| 3D: versioned 3D frame-pass specification | pass (subset of section 10.4, see §8) | `protocol/frame-packet.md`, `PASS_3D_SCENE` |
| 3D: mesh drawing from packet data | pass | draw records (mesh, texture, model matrix, tint); goldens `3d-*` |
| 3D: camera and transform | pass | view and projection in the scene header; Rust math tests; orbit camera in `3d-authentic-f0` vs `-f240` |
| 3D: low-resolution offscreen target | pass | 320×240 target for the authentic preset; target-cache checks |
| 3D: nearest-neighbour upscale | pass | goldens |
| 3D: vertex snapping | pass | style check `snap-off` changes 3.13% of pixels on both backends |
| 3D: affine interpolation control | pass | style check `affine-off` changes 10.06% of pixels; `phase-1/style-controls.png` |
| 3D: basic fog and colour quantisation | pass | style checks `fog-off` 41.68%, `quantize-off` 59.30%, `dither-off` 38.82% |
| 3D: WebGPU and WebGL2 paths | pass | 3D goldens on both backends; cross-backend at most 0.0117% |
| Shared: Rust packet writer and TypeScript reader | pass | Rust tests; protocol tests decode Rust-written vectors |
| Shared: shared test vectors | pass | `protocol/test-vectors/*.bin`; Rust `shared_test_vectors_match`; TypeScript encoder reproduces all four byte for byte |
| Shared: backend detection and fallback | pass (in headless Chrome) | 5 fallback checks in `phase-1/golden-report.md` |
| Shared: minimal demo page with 2D/3D mode selector | pass | `demo/index.html` (2D, 3D, hybrid) |
| Shared: golden-image tests | pass | `pnpm golden`, 45/45 |
| Shared: real measurements and known-gaps report | pass | sections 6 and 8 of this report; `docs/STATUS.md` |
| **Exit: both slices render from validated frame packets** | **pass** | Every frame goes through `validatePacket` before GPU work; goldens for 2D, 3D and hybrid |
| **Exit: tests pass within documented tolerance** | **pass** | Tolerances in ADR 0003; all 45 golden checks and all unit tests pass |
| **Exit: fallback verified where possible** | **pass, with limits** | Verified in headless Chrome by hiding WebGPU and by a broken-pipeline build; not verified in a browser without WebGPU or on real GPUs |

---

## Review findings and fixes

A QA and architecture review of the first Phase 1 build reported these
problems. Each is fixed and tested.

| # | Finding | Fix | Test or evidence |
|---|---|---|---|
| 1 | Golden thresholds were too lenient: with a 0.5% allowance, a missing flip, a 1-pixel shift and a wrong blend mode all passed | Per-pixel tolerance 2, case limit 0.005%, cross-backend limit 0.05%, console errors fail | Mutation runs: 2, 8 and 8 failing checks |
| 2 | A WebGPU shader or pipeline failure did not fall back to WebGL2 | Build the device and pipelines in error scopes and check compilation before taking the canvas | Fault-injection fallback checks |
| 3 | A packet could make the renderer allocate without limit (huge targets, many passes or sprites) | Renderer budgets and an LRU cache of at most 4 targets | Budget tests; target-cache checks |
| 4 | Validator gaps: payload gaps, sprite rectangles outside the atlas, mesh id 0 | Added checks | 47 single-defect rejection tests |
| 5 | Resources were registered before their upload succeeded, and the table could be changed from outside | Prepare and commit; private table | `ResourceTable.prepare` test |
| 6 | Preset dither strength and lighting never reached the core | `r32_set_style_3d` takes the strength; new `r32_set_scene_3d` | Rust `style_reaches_the_packet`; style checks; `3d-clean-f240` re-blessed |
| 7 | Atlas grid arithmetic in the core could overflow | Checked arithmetic, frames bounded to u16 | Rust `grid_math_cannot_overflow` |
| 8 | Flips swapped texture coordinates instead of mirroring about the pivot | Negate the local scale | Renderer test "FLIP_X and FLIP_Y mirror about the pivot" |
| 9 | The Rust writer could produce packets the reader rejects | Writer checks | Rust `writer_rejects_what_the_reader_rejects` |
| 10 | Some documentation claimed more than was verified | Corrected architecture and spec wording | `docs/architecture.md`, `protocol/frame-packet.md` |
| 11 | The development server crashed on a malformed URL escape | Answer 400 | Dev-server test |

Found while writing this report and fixed:

| Finding | Fix | Evidence |
|---|---|---|
| The dev server's folder check compared string prefixes, so a sibling folder with a longer name was reachable | Compare whole path segments | Dev-server test; the old check served the sibling file (200 instead of 403) |
| Invalid fixtures only had to fail, not fail for their own reason | Each fixture has an expected reason | `pnpm validate:projects`; a swapped reason fails |
| The 3D style controls were only checked together through presets | Per-control checks on both backends | 10 style checks and 5 cross-backend comparisons |

## Approved during Phase 1: story authoring tools

You asked whether writing the game itself (story, storyboard, chapters,
small animations) could be part of retro32, and approved adding it to the
roadmap without building it now. It is recorded in
[`docs/roadmap.md`](../roadmap.md):

| Capability | Planned phase |
|---|---|
| Chapters and scenes with a flow view of how they connect and branch | Data model in Phase 2, editor in Phase 5 |
| Storyboard view: panels with rough sketches or placeholder sprites, playable before final art | Phase 5 |
| Dialogue and events: a simple script format and editor for conversations, choices, flags and triggers | Format and runtime in Phases 3 and 4, editor in Phase 5 |
| Small animations and cutscenes on a timeline (sprites, cameras, text boxes, effects) | Playback in Phases 2 and 3, timeline editor in Phase 6 |

All of it is planned as versioned, schema-validated project data, played
back deterministically and reachable through the same command API as the editor.
Nothing of it is built.

## Working with specialist agents from Phase 2

You suggested splitting the work into 2D, 3D, Engine, Editor and QA /
Architecture specialists. Phase 1 used one QA / Architecture review pass
(the findings above). From Phase 2, if you approve it, the plan is an
Engine specialist for the Rust core, 2D and 3D specialists when renderer
work resumes, an Editor specialist from Phase 5, and a QA / Architecture
review at the end of each phase. Each specialist works to the same rules:
real commands, recorded evidence, small commits.

## Decisions needed from you

1. Approve Phase 2, or ask for changes to Phase 1 first.
2. Confirm or replace the reference devices R1 to R5 (`tests/devices.md`).
3. Accept or reject `tslib` (0BSD, development-only, pulled in by puppeteer-core).
4. Choose where CI runs (for example a private GitHub repository).
