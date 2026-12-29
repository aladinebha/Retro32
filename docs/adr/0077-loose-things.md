# 0077: Loose things: Jolt Physics beside the core

- Status: accepted
- Date: 2026-12-29

## Context

Everything in a 3D scene was solid, or a character, or only to be seen. A chair could not fall over, and nothing could break into pieces that lie about. Boxes that tumble, stack and come to rest need a real physics
engine. Jolt Physics is one (MIT), and its authors compile it to WebAssembly.

## Decision

1. A new component, `Body3D`, says what is loose: its shape, weight, friction and bounce. The core keeps it and where it is; it does not move it.
2. Jolt runs in the script Worker, as a second WebAssembly beside the core. In every step, after the scripts, it asks the core who walks where and what has come, moved or gone (`bodies`), makes one step, and says where
   the loose things are now (`bodiesSet`). The core draws them and puts them into the state hash like everything else.
3. It is single-threaded and hears of everything in the order of the ids, so a replay gives the same result.
4. Who walks is moved by the core as before. For Jolt they are pillars that push. No loose thing ever stops a character, an enemy, a ray or the camera: a chair that falls into a door must not end a game.
5. Only games with a `Body3D` in them load it: `jolt.js` holds the WebAssembly too, and is 3.6 MB, 0.94 MB when it is sent compressed. The Worker imports it before the lockdown, and scripts cannot reach it; they have
   `entity.body3D` and `physics.blast` and `physics.knocks`.
6. A loose thing has no parent, no `Collider3D` and no controller. There can be 1,024 in a scene.

## Consequences

- Solid things count for Jolt where they were put by the scene, a script or `teleport`. One that hangs from something that moves, or that a keyframe animation moves, stays for Jolt where it was at the start.
- Where a loose thing is going is not part of a saved game. When a scene is entered again, everything stands where the project put it, like other things.
- The files of Jolt come from its npm package without a change, apart from a clock that always says 0.
