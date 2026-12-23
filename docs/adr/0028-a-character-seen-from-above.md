# 0028: A character that is seen from above

- Status: accepted
- Date: 2026-12-23

## Context

`CharacterController2D` was made for games that are seen from the side: gravity, a floor, a jump. Adventures, puzzles and many arcade games are
seen from above. A script could do it with `gravity: 0`, `acceleration: 0` and both velocities set by hand in every step, but then somebody who does not
write code has no such character, and every game has to find out again that two keys at once must not be faster than one.

## Decision

The component gets a field `view`: `"side"`, as before and what a component without the field means, or `"top"`. From above

- the stick is a direction: the velocity goes towards `stick * speed` with `acceleration`, the same in every direction, and never faster than `speed`;
- there is no gravity, no ground and no jump, whatever the other fields say;
- walls and solid tiles stop it like before, one axis after the other, so it slides along them;
- **it slips around corners**: a character that walks straight at an edge, and would be past it if it were up to 6 pixels further to the side, is moved there
  at its own speed. Doors and paths that are one tile wide can be walked through without aiming.

An enemy is the same component with `enabled = false`, set by its script: it does not listen to the stick, moves with the velocity that the script gives it,
is slowed down by `acceleration`, and is stopped by walls.

The state hash has one more value for such a character only, so the recordings of all games that were there before still match.

## Consequences

- The fields for falling and jumping stay visible in the Inspector when the view is from above; their descriptions say that they are for the other one.
- Characters stop at each other like at walls (a solid collider is a solid collider). A character that should walk through others needs another collision layer.
- There is no diagonal slipping along slopes, because there are no slopes.
