# ADR 0006: Deterministic simulation without third-party math

- **Status:** accepted (part of the Phase 2 plan the person approved on 2026-12-19; open to revision at review)
- **Date:** 2026-12-19
- **Deciders:** implementing agent, within the approved plan

## Context

The master prompt asks for a fixed-step simulation, a deterministic PRNG and
a state hash (section 29, Phase 2), and for headless, replayable tests
(section 21). A replay recorded with one build must reproduce exactly in
another: the native Rust tests and the WebAssembly build in every browser.

Floating-point results are reproducible across IEEE-754 platforms only when
the same operations run in the same order with the same rounding. Two things
break that: platform math libraries (`sin`, `cos`, `atan2`, `powf` differ in
their last bits between systems) and fused multiply-add, which some
compilers and CPUs use when allowed.

## Decision

- `core/crates/engine/src/math.rs` implements `sqrt`, `floor`, `sin`, `cos`,
  `atan2`, `min`/`max` and quaternion/vector operations using only IEEE-754
  add, subtract, multiply and divide in a fixed order. No `libm`, no
  `f32::mul_add`, no `powi`. Rust does not contract `a * b + c` into a fused
  operation on its own.
- Randomness is PCG32 (`rng.rs`) seeded from `simulation.seed`, with
  reference test vectors.
- `Engine::state_hash` is FNV-1a 64 over a canonical encoding of all
  simulation state (IDs ascending, floats by their bit patterns, NaN
  canonicalised). Render-only data is excluded.
- Rendering is decoupled: interpolation (`alpha`) only affects packets, never
  state.
- Replay files under `tests/replays/` are the contract. They are checked by
  the native test, by the WASM build in Node and by the WASM build in Chrome.

## Alternatives considered

| Option | Pros | Cons |
|---|---|---|
| `libm` crate | Complete, well tested | Results are portable between targets only if every target uses it; adds code; still one more dependency to audit |
| Fixed-point arithmetic | Bit-exact by construction | Rewrites every system; awkward for 3D; slower in WASM than f32 |
| Platform math (`f32::sin`) | Zero effort | Not reproducible across platforms; breaks replays |
| Own f32 functions (chosen) | No dependencies; reproducible; small | Accuracy is ours to test (unit tests compare with reference values within tolerances); slower than hardware `sqrt` |

## Consequences

- The engine crate keeps zero dependencies besides `frame-packet`.
- Every new system must use `math.rs` and avoid `f32` methods that call
  into platform libraries; Clippy cannot enforce this, so review must.
- Replays give a strong regression signal: any behaviour change shows up as
  a hash change and needs a deliberate re-bless
  (`R32_BLESS=1 cargo test -p retro32-samples --test replays`).

## Verification

- 35 state hashes and 12 status checks across four replays match between
  the native build, the WASM build in Node (`pnpm replay:wasm`) and the WASM
  build in Chrome on both backends (`pnpm golden`), 2026-12-19, last
  re-checked after the review fixes and the size work.
- Replays record the simulation settings (`fixedStepHz`, `seed`) and are
  refused, not reported as a hash mismatch, when the project no longer
  matches them.
- Sensitivity tests: a different seed or a single changed input changes the
  hash (`core/crates/samples/tests/replays.rs`).
- Not yet verified: other browsers and real devices (Firefox, Safari, ARM
  phones). They are expected to match because WebAssembly specifies f32
  arithmetic exactly, but that has not been run.
