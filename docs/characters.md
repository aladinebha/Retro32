# Characters

A character of a 2D game is a sprite sheet: see [In two dimensions](#in-two-dimensions). Everything before that is about 3D.

A 3D character is made of bones and simple shapes. Everything about it is in the project and can be changed: in the editor, by commands
([commands.md](commands.md): `character.*`, `skeleton.*`, `mesh.*`, `animation3D.*`), and it is played by scripts.

## In the editor

**Start with one that is there.** *Add* has a **Hero** (the player moves it; it brings a floor and lets the camera follow it), a **Person**, an **Animal** (a fox, or
with other colours a wolf or a dog) and a **Creature to build on** (a round thing with two eyes). Select it, and the Inspector shows its movements, its colours
(one for the shirt changes all of the shirt) and what can be built onto it.

**Build your own.** Select a bone and type the name of a new one under *Build on this bone*. `left arm`, `left leg`, `head`, `left ear` and `tail` go where bodies
have them; a leg lifts the body so that it stands. Another shape on a bone sits on its end: a hand, a hat, a nose. When the left side is right, press **Make the right
side like the left**.

**Animate it.** Press **Pose and animate**. Choose a movement or make a new one, go to a moment on the timeline, and drag an arm or a leg: that makes a key. A walk
needs one step: pose it, **Copy**, go to the middle, **Mirror**, go to the end, **Paste**. Space plays it, `,` and `.` go from key to key, the arrow keys turn the
selected limb. *How it repeats* says whether it goes round, there and back, once, or on to another movement. **Done** goes back to the scene.

A thing without bones moves the same way: select a door, press **Animate**.

## In scripts

```ts
this.entity.animation?.play('wave');            // false if there is no such movement
```

`scripts/walker.ts`, which comes with a character that the player moves, chooses between standing, walking, running, jumping and falling. It is a file of the
project: change it, or write another.

## In two dimensions

**Start with one that is there.** *Add* has a **Hero seen from the side** (it walks and jumps, and brings a floor) and a **Hero seen from above** (it walks to all
sides). The camera follows both.

**Draw your own.** Bring in a picture with all the poses side by side (*Assets*, *Add asset*, *Choose a picture*). The coloured paper is taken off and the frames are
found. In the sprite editor, pick the frames of a movement with **Several** and make a clip of them: `idle`, `walk`, `jump` and `fall` are the names that the game
looks for (`stand`, `run` and a few others are understood too). Then press **Use as hero**, and **Play**. A sheet without clips works as well: its frames are the walk.

What the button adds is one entity with a box as large as the figure, a `CharacterController2D` with speeds that suit its height, and `scripts/walker-2d.ts`, which shows the
clip that fits and turns the picture round. The names of the clips are settings of the script in the Inspector, and so is *Looks left*, for pictures that do. Seen from
above, the script plays `walk-up` and `walk-down` if the sheet has them. Agents do the same with the command `sprite.createHero`.

More about sheets, such as one picture in several colours and the frames before and after, is in [sprites.md](sprites.md).

## One arm waves, the legs walk

In the timeline of a movement, *Which part of the body moves* can name one bone. The movement then plays over the others, on that bone and what is below it. A script starts it with `play('wave')` and ends it with
`stop('wave')`; one that plays once ends by itself.

## Many figures, the same movements

Ten soldiers do not need thirty movements each. In the timeline, *More about this movement* has **Give it to every figure with this model**: the movement then belongs to the model, and the project has it once.
`animation3D.share` does it for all movements of a figure at once. A figure can still have movements of its own, and they go before those of the model.

A movement of the model is not changed by accident. Its timeline has a button **Change it for** this figure, which gives it a copy of its own; to change it for all of them, change that copy and give it to the model again
under a new name, or delete the old one first.

## What it is not for

The parts of a figure that is made here are stiff, and joints are hidden by round parts that overlap. A figure whose skin bends at the joints comes from Blender: see [models.md](models.md), which is also about saving
one that was made here as a file for Blender. A
person has 22 parts, and each is drawn on its own: ten people are cheap, hundreds are not.
