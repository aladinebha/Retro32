# 0076: Ways through a scene: baked with Recast, found by the core

- Status: accepted
- Date: 2026-12-29

## Context

Whoever followed somebody in a 3D game walked straight at them and stopped at a wall, a parked tram or a table. Every game would have to write its own way round. Recast Navigation is the usual answer: it turns the
walls of a level into a surface to walk on, and its second half, Detour, finds ways over it.

## Decision

1. Recast makes the surface, in Node, when somebody asks for it (`retro32 navigation`). The result is a part of the scene: corners and flat pieces, as numbers in its file, with what it was made for and a sum of the
   colliders. It goes through the same checks as everything else in a project.
2. The core finds the ways: A* over the pieces, and then a string pulled tight through the edges between them. Not Detour, because a replay has to give the same result everywhere. The core holds its own mathematics
   (ADR 0007), has no crates, and a second WebAssembly in the script Worker would be 400 KB for every game.
3. A script asks with `physics.path3D(from, to)` and moves whoever it wants by itself. There is no component that steers.
4. What stands still counts: solid boxes and spheres without a controller and without the tag `moves`. Each box is filled with floors that are too low to stand between, so that its inside is no room.
5. Limits: 8,192 pieces, 16,384 corners and 6 corners for a piece in a scene; a search looks at 4,096 pieces at most; a way has at most 64 corners.

## Consequences

- When something is moved, the surface is out of date until the command runs again. `retro32 check` says so.
- The editor passes the surface on and does not show it yet.
- Ways do not go round people, and nobody jumps on them.
