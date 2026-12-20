# Phase 3 plan: runtime and scripting

**Status: implemented 2026-12-20.** The result, with evidence and what differs
from this plan, is in [`../reports/phase-3-report.md`](../reports/phase-3-report.md).
The text below is the plan as it was written.

Approved by the person on 2026-12-20 ("continue with next phases"). Scope
and exit criterion come from `docs/MASTER_PROMPT.md` section 29: an isolated
runtime origin, a sandboxed iframe, a script Worker, a TypeScript API with a
stable `retro32.d.ts`, execution/memory/message limits, runtime logs and
errors, and basic hot reload only where it is safe.

**Exit:** both sample games execute gameplay scripts; adversarial tests pass.

## Objective

Move the two games' rules (score, win, respawn, HUD, shadow) out of Rust and
into TypeScript scripts that run inside an isolated runtime. Prove the
isolation with hostile scripts: infinite loops, memory bombs, network and DOM
access, message floods, forged messages.

## Contracts first

1. **Script API** (`protocol/scripting/retro32.d.ts`, `declare module
   "retro32"`): `Behavior` lifecycle (`onStart`, `onUpdate`, `onTriggerEnter`,
   `onTriggerExit`, `onAnimationEvent`, `onSpriteFinished`,
   `onAnimationFinished`, `onDestroy`) and the modules `world`, `input`,
   `time`, `rng`, `math`, `physics`, `vars`, `log`. No clock, no
   `Math.random`, no network, no storage, no DOM.
2. **Project schema additions** (additive, schema version 1 stays valid):
   asset kind `script`, component `Script { script, props }`, top-level
   `prefabs`, game `vars` written by scripts.
3. **Boundary messages** (`protocol/runtime-messages.schema.json` and the
   TypeScript validators that implement it): page to Worker and Worker to
   page, runtime page to shell and back. Every message is size-limited,
   rate-limited and schema-validated by its receiver.
4. **Isolation headers** (documented in ADR 0008): CSP, Permissions-Policy,
   Referrer-Policy and nosniff on the runtime origin; a CSP on the Worker
   script itself.

## Architecture

```
shell origin  http://127.0.0.1:8032   editor/play pages, no game code
  └─ iframe  sandbox="allow-scripts allow-same-origin"  (cross-origin)
runtime origin http://localhost:8033  runtime page: renderer, input, loop
  └─ Worker (module, own CSP: connect-src 'none')
        WASM core + script host + compiled game scripts
```

The core and the scripts share one Worker so script calls are synchronous
and deterministic. The page treats the Worker as untrusted and validates
every message it sends. The shell treats the runtime page the same way.

## Implementation order

1. **Core (Rust):** `Script` component and `script` asset kind, prefabs,
   `vars`, live-entity and per-step spawn caps, two-part step (`step_begin`,
   `step_end`), property table and JSON op dispatcher for scripts, FFI ABI 3.
   Keep the Phase 2 Rust rules behind the `reference-rules` feature so the
   old replays and an equivalence test keep working.
2. **Script compiler (tools):** type-check against `retro32.d.ts` with the
   TypeScript compiler API, ban forbidden globals, bundle with esbuild,
   diagnostics with file, line, column and code, source maps.
3. **Script host (TypeScript):** the `retro32` module over the WASM bridge,
   global lockdown, behavior lifecycle, limits (API calls per step, callback
   time, message size), logs and source-mapped errors.
4. **Worker and ports:** Worker entry, `SimulationPort` with a local
   implementation for Node tests and a Worker implementation for browsers,
   validated protocol, watchdog with `terminate()` and restart.
5. **Isolated origin:** second origin in the dev server, runtime page,
   sandboxed iframe, CSP and Permissions-Policy, shell/runtime handshake.
6. **Port the games:** Coin Run and Gem Garden scripts, new replays, a test
   that compares scripts with the Rust reference rules step by step.
7. **Hot reload** at step boundaries inside the same Worker.
8. **Adversarial tests** in Node and in Chrome; fuzzing of the validators.
9. Documentation, review, report.

## Tests to run

- Rust unit tests per module and FFI tests for every new export, including
  hostile inputs (oversized requests, bad ids, NaN).
- Script compiler tests: valid scripts, type errors, banned globals, import
  rules, size limits.
- Script host tests in Node through the local port: lifecycle order,
  callbacks, API misuse, limits, determinism (same replay, same hash).
- Equivalence: Rust reference rules and TypeScript scripts produce the same
  world hash at every step of the replays.
- Browser tests (Chrome for Testing): both games play in the sandboxed
  iframe; headers present; adversarial scripts are contained; a network
  canary server records zero requests from scripts.
- `pnpm verify` stays green; the WASM size is reported with its new budget.

## Risks and limits to state in the report

- The Worker shares an origin with the runtime page (same host and port), so
  its isolation from the page's DOM relies on the Worker boundary and on the
  validated protocol, not on origin separation. Its own CSP and the global
  lockdown limit what it can do.
- Memory use of a Worker cannot be capped from JavaScript. The watchdog and
  the entity, message and variable caps bound it; hard limits need browser
  support that is not available (reported as not verified).
- A script that captures pre-lockdown intrinsics is mitigated by freezing
  them and by the CSP, not proven impossible.
- Hot reload is not deterministic: it is disabled in replay and test mode.
