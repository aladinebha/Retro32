# ADR 0005: In-house entity/component storage with sorted stores

- **Status:** accepted (part of the Phase 2 plan the person approved on 2026-12-19; open to revision at review)
- **Date:** 2026-12-19
- **Deciders:** implementing agent, within the approved plan

## Context

Phase 2 needs an ECS (master prompt section 29) for the scene model and the
fixed-step systems. Requirements that matter more than raw throughput at
this stage:

- deterministic iteration order, so systems, events and the state hash give
  the same result on every run and on native and WebAssembly builds;
- stable entity IDs: authored ones from project files, spawned ones that
  never repeat within a session;
- `no_std` + `alloc` and no third-party code in the shipped WASM (section 8,
  dependency policy; size budget in section 26);
- small enough to read and change while the component set is still moving.

## Decision

`core/crates/engine/src/ecs.rs` stores each component type in a
`Store<T>`: a vector of entity IDs kept sorted plus a parallel vector of
values. Lookups are binary searches; iteration is in ascending ID order;
insertion replaces an existing value. Systems are plain `impl World` methods
called in a fixed order by `Engine::step`. Entities are `u32` IDs; the
world tracks the live set and the next spawn ID (above every authored ID).

## Alternatives considered

| Option | Pros | Cons |
|---|---|---|
| `bevy_ecs` | Mature, archetypes, queries, change detection, parallel scheduling | Large dependency tree and binary size; scheduling and iteration order need care for determinism; requires `std` |
| `hecs` | Small, archetype-based, fast iteration | Iteration order follows archetype layout, not IDs; entity IDs are generational handles, not authored IDs; extra mapping layer |
| `specs` / `legion` | Proven designs | Unmaintained or heavy; same ID and order issues |
| Sorted stores (chosen) | Deterministic ID order for free; authored IDs used directly; no dependencies; about 140 lines | O(log n) lookup, O(n) insert/remove in the middle; no archetype iteration speed; joins are manual |

## Consequences

- The state hash and trigger events are deterministic without extra sorting:
  every store is already in ID order.
- Per-step cost is fine for the sample games (hundreds of entities):
  measured 0.013–0.037 ms per step in WebAssembly in headless Chrome
  (`pnpm bench`, 2026-12-19). Thousands of entities with frequent spawning
  would need a different layout (sparse set with a dense array, or
  archetypes) behind the same `World` API.
- Systems that need two components join by walking stores; there is no query
  language. This is acceptable while systems live in the engine crate.

## Verification

- Unit tests in `ecs.rs`; world tests for spawn/despawn ID rules and
  hierarchy (`core/crates/engine/tests/world.rs`).
- Replays: identical inputs give identical state hashes on native and WASM
  builds (`cargo test`, `pnpm replay:wasm`, `pnpm golden`).
- Revisit when a scene needs more than about 2,000 entities or when the
  scripting phase needs component queries.
