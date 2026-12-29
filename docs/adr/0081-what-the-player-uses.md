# 0081: A game knows what the player uses

- Status: accepted
- Date: 2026-12-29

## Context

A game tells its player what to press: "Jump: Space or A". With a keyboard, a mouse, a gamepad and a screen that is touched, such a line names four things, and three of them are not there. Scripts could not know which one is, because
a step's input holds actions and not where they came from. That is on purpose: a recorded game has to play the same everywhere.

## Decision

1. A step's input may say what the player used last: `keyboard` (with the mouse), `gamepad` or `touch`. The page finds it out, and it travels and is recorded like the rest of the input. Scripts read it as `input.device`.
2. It changes when something is really used: a key or button that means something in this game, a stick beyond its middle, a finger on the stick or a button on the screen, a press on the picture. A mouse that is moved has to go 60
   pixels, so that a table that shakes does not change the hints of somebody with a gamepad.
3. Before anything was used it is `touch` where the first thing that points is a finger, and `keyboard` elsewhere.
4. What is not said is the keyboard. So recorded games and tests from before are the same as they were, and a recording names only the other two.
5. The core does not know it. It is not in the state hash. What a script makes of it is, like everything that scripts do, and a recording plays it again.
6. The names of the keys stay with the game. Which words it uses, and in which language, is part of how it speaks.
7. `retro32 check` says when the settings name a key or a button that no keyboard and no gamepad has. The action works with its other keys, so it is a note and no problem. Until now only publishing said it.

## Consequences

- A test can hold `"device": "gamepad"` and look at what the game writes.
- Somebody who plays with a stick in one hand and the mouse in the other sees the hints change. They follow what was used last, and there is no better answer.
- A pen is a finger here.
