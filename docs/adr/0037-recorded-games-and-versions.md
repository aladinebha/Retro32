# 0037: Recorded games stay valid; what changes the state hash gets a version first

- Status: accepted (milestone 1)
- Date: 2026-12-24

## Context

A recorded game holds the inputs and a hash of the state every 60 steps. The proposal asked for two things that exclude each other: that the clip an animation plays goes into
the hash by its id (today by its place in the list), and that every recorded game keeps its hashes.

## Decision

1. **Recorded games win.** The hash is computed as before, and the clip still counts by its place in the list.
2. **The next change of the hash brings a version.** A recorded game will then say which way of hashing it was made with (left out: this one), and the engine keeps the old way as long as
   recorded games use it. This has not been built, because nothing needs it yet.
3. **The script interface** follows the version of the project format: what version 1 allowed, version 2 allows after conversion. Taking something away from scripts needs a new
   version of the format and a conversion that finds the places.

## Consequences

- Putting a new clip before others in a sheet still changes the hash of games that use the later ones, although they look the same. The backlog has it.
