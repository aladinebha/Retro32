# 0079: A game may begin with a lighter picture

- Status: accepted
- Date: 2026-12-29

## Context

A published game begins with the picture for its kind of device and takes less when that is too slow (ADR 0070). For a game that is much for most computers this means that a player first sees it stutter. On a laptop
whose built-in graphics drew the page, the first large game took about 35 ms of the graphics processor for a picture, at the lightest setting that there was.

## Decision

1. There is a picture below `light`: `low`. It has 600 lines at most, edges are not smoothed, wet ground has no reflection, and 6 lamps shine at once.
2. In `low`, things with a `range` of up to 100 m change to their simple version, or go, at 0.4 times that distance. Between 100 m and 200 m this fades out, and longer ranges stay as they are: those are the houses of a
   street, where the change would be seen. The page tells the core with `near` when it asks for a packet. It is no part of the game: not in the state hash, not in a saved game, and scripts cannot see it.
3. `publish.picture` in `project.json` names the picture that a game begins with. The title page says that it can be better, until the player has chosen one. What the player chose counts from then on.
4. "As good as it runs well here" is a choice of its own, and what a game without `publish.picture` begins with.

## Consequences

- With a strong graphics card the first picture is worse than it could be. That is why the note is on the title page, before the game begins.
- Two players can see a far thing at different distances. Nothing in a game can depend on it.
