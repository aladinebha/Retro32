# 0052: Cinematics, and what skipping means

- Status: accepted (milestone 6)
- Date: 2026-12-25

## Context

The brief asks for cinematics as a part of the engine and not as scripts that wait and move things. They must be skippable, shown from any moment in an editor, and repeat exactly in a recorded game.
Games in which skipping leaves a door closed or a person in the wrong place are common, and the mistake is only found by whoever skips.

## Decision

1. **A cinematic is data of the project**, plays in one scene, and runs in the core in the same steps as the game. What it does is in the state hash as far as it is the world: places, what is seen,
   variables, what was said. The camera and the look are not, as everywhere else.
2. **There are two kinds of directions.** Curves (camera, movements, look) depend only on the time and are worked out for the moment that is shown. Acts (a clip starts, words appear, a variable is
   set) happen once, in their order.
3. **Skipping lets all acts that are left happen in one step**, together with the clocks of the clips between them, and then takes the curves at their end. So there is no list of what has to be put right
   after skipping, and no way for an author to forget something.
4. **Going to a moment is skipping to it from the beginning.** The editor shows any moment with the same code, so what it shows is what will be played.
5. **While one plays the game waits**: nobody is steered, `onUpdate` is not called, nothing is entered or left. Scripts still hear events, so they can add what the tracks cannot do.
6. **What it changes stays.** Only the camera goes back by itself. The other way, everything as it was before, would mean that a cinematic can never bring anybody anywhere.
7. **The first press asks, the second skips.** A player who presses a button because the dialogue before it was long does not lose the scene.

## Consequences

- One test compares the world after skipping at twelve moments with the world after watching. It needs no knowledge of what happens in the cinematic.
- An author has to bring back a light that was changed, with a last key. The guide says so.
- What a script does in its own time, such as a timer in `onUpdate`, stands still. What a script does when it hears an event is its own affair: if it draws random numbers or asks where things are, a
  skipped cinematic may give it other answers than a watched one.
- Showing a moment late in a long cinematic goes through all acts before it. For two minutes with every kind of track that took 0.32 ms on the computer that this was made on, so nothing is kept in between.
