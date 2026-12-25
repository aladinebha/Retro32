# 0051: Looks, lamps and particles

- Status: accepted (milestone 5)
- Date: 2026-12-25

## Context

The brief asks for scenes that look like a Game Boy, like a PS1 or modern, by choice. The marks of a PS1 (corners that jump, textures that swim, few colours) were on in every 3D project,
and could only be changed for a whole game.

## Decision

1. **A look is a list of parts, and a preset is a name for a set of them.** A project says how it looks, and a scene may say something else. Every part can be changed alone, on top of a preset.
   The presets are `modern`, `ps1` and `game-boy`.
2. **What nobody says stays as it was**: the parts of old hardware come from `render3d`, and everything new is off. So no game from before looks different.
3. **It never changes how a game plays.** Looks, particles and fades are not in the state hash. A script can read and set some of them, and a replay gives the same hashes with any look.
   The one exception is time: while a scene fades out, the player cannot act, and that is the same at every replay.
4. **A lamp is a component of an entity**, so it moves, is copied and is made by scripts like everything else. In 2D it shines where the scene is darker than white; in 3D it adds to the sun.
5. **Only the sun throws shadows**, from things within `shadowDistance` of the camera. One lamp with shadows to all sides would need the scene to be drawn six more times.
6. **Particles have their own random numbers and are never met by anything.** What must be hit is an entity.
7. **Both graphics systems have all of it.** Test pictures of two scenes, 28 looks in all, are held against each other. The two do not put the samples of smoothed edges at the same places, so
   there the comparison allows a small difference along edges.

## Consequences

- One scene can be shown in three looks, and the rest of the project is the same to the byte.
- Few colours make things hard to tell apart. The Game Boy look goes by brightness, so red on green of the same brightness is lost. Whoever uses it should look at every scene.
- No screen effects of an old television (curved glass, lines), no motion blur, no depth of field and no shadows of lamps. They can be added to the finish or as passes when a game needs them.
