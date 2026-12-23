# 3D characters

A character is made of bones and simple shapes. Everything about it is in the project and can be changed: in the editor, by commands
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

## What it is not for

Parts are stiff: there is no skin that bends at the joints, so joints are hidden by round parts that overlap. Models made in other programs cannot be imported yet. A
person has 22 parts, and each is drawn on its own: ten people are cheap, hundreds are not.
