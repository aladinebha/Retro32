# 0078: Effects made with Effekseer

- Status: accepted
- Date: 2026-12-29

## Context

`ParticleEmitter` throws one kind of picture from one place. A blow that lands is a flash, a ring, sparks that slow down and smoke that stays, each at its own time. Effekseer (MIT) has an editor for that, which people
know, and a runtime that has done it in games for years. Its web runtime draws by itself with WebGL; this engine draws with WebGPU too, puts out fog, and mirrors things in wet ground.

## Decision

1. Effekseer works out where the sparks are, and the engine draws them. Its runtime runs in the script Worker, unchanged, with a drawing context that draws nothing and notes down what it is told: corners, colours, the
   picture, and how it is mixed.
2. The notes are a new pass of the frame packet, `PASS_3D_EFFECTS`, which the Worker puts behind the packet of the core. The renderer adds them to the billboards that it has, so depth, fog, wet ground and both graphics
   systems are the same for all.
3. An effect is an asset with the exported file in it, and the names of atlases that take the place of its pictures. `retro32 effect` makes it. The project of Effekseer stays the source, outside the engine.
4. `world.effect` plays it. Effects are not in the state hash and not in a saved game: nothing in a game can depend on them. The numbers that they draw by chance follow from the order in which they are played, so the
   same game shows the same sparks.
5. Only games with an effect in them load it: `effekseer.js` holds the WebAssembly too, and is 1.7 MB, 0.52 MB when it is sent compressed. The Worker imports it before the lockdown, and scripts cannot reach it.

## Consequences

- Files of Effekseer 1.8 cannot be read: the runtime is of 1.7.
- Models, sounds, materials and distortion are refused when the project starts, by name, instead of being left out in silence.
- An effect is mixed as a whole with the other billboards, by how far away each of its parts is.
