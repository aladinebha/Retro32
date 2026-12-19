# ADR 0007: The core parses and validates project JSON itself

- **Status:** accepted (part of the Phase 2 plan the person approved on 2026-12-19; open to revision at review)
- **Date:** 2026-12-19
- **Deciders:** implementing agent, within the approved plan

## Context

The engine must build its world from a project file (section 23). The
project format is JSON, versioned and described by a JSON Schema that the
TypeScript tools already enforce. The core must not trust its host: in
Phase 3 the runtime is isolated and an editor or an external agent can send
any bytes. The plan's FFI contract is "load a project from JSON bytes".

## Decision

- `core/crates/engine/src/json.rs` is a small strict JSON parser (RFC 8259
  syntax, duplicate keys rejected, nesting and size limits).
- `core/crates/engine/src/project.rs` loads the parsed value into typed
  definitions and rejects anything the engine cannot run, with a JSON-pointer
  path and a reason (for example
  `/scenes/0/entities/3/components/SpriteRenderer/frame: must be between 0 and 3`).
- The TypeScript validator (`tools/src/project-validate.ts`: Ajv with the
  schema plus semantic checks) stays the authoring-time check. A parity test
  (`core/crates/engine/tests/parity.rs`) requires both to accept every
  example and to reject the same 28 invalid fixtures, each for its own
  reason.

## Alternatives considered

| Option | Pros | Cons |
|---|---|---|
| `serde` + `serde_json` | Standard, fast to write | Adds about as much code as the custom loader or more; error paths need extra work; `std`-leaning |
| Host converts JSON to a binary format | Smallest core | Two loaders to keep in step; the core would trust whatever the host sends |
| Host validates, core trusts | Simplest | Unsafe once untrusted hosts (editor, agents) exist |
| Own parser and loader (chosen) | No dependencies; exact error paths; the core defends itself | Code size; two validators to keep in parity |

## Consequences

- WASM size grew from 34,809 B (12.7 KiB Brotli, Phase 1) to 266,553 B
  (83.4 KiB Brotli) at the end of Phase 2. Of the 232,329 B of code, the
  project loader is about 76 KB (its two largest functions are
  `project::load_components` 29,767 B and `project::load_value`
  29,366 B) and float formatting about 18 KB; read-only data (mostly
  messages) is 30,539 B (per-function sizes from an unstripped build,
  2026-12-19). The budget is 500 KB Brotli (section 26), so this fits, and
  the backlog lists ways to shrink it.
- Library code is the main size risk: the review fixes briefly added 46 KB
  of standard-library sort instantiations and 17 KB of B-tree code. The
  engine now sorts with its own heapsort (`sort.rs`, about 3 KB for all
  uses) and uses sorted vectors instead of B-tree maps and sets.
- Rules are written twice (Rust and TypeScript). The parity test makes drift
  visible; a later phase could generate one from the other.

## Verification

- `cargo test -p retro32-engine` (parity and loader tests) and
  `pnpm validate:projects`.
- Size tracked by `pnpm size` in every phase report.
