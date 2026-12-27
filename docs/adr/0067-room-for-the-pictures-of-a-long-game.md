# 0067: Room for the pictures of a long game

- Status: accepted
- Date: 2026-12-27
- Changes the limit of [ADR 0033](0033-pictures-are-stored-by-what-they-hold.md)

## Context

The pictures of a project may have 33.6 million pixels together. The number was chosen when all of them were on the graphics card at the same time. Since milestone 8 a scene brings only what it needs and lets go of
the rest, and one scene has a limit of its own: 192 MiB. Three places of one game, each within that limit, had 56.8 million pixels together and could not be one project.

## Decision

1. A project may have 67.1 million pixels in its pictures, twice as many as before.
2. What a program keeps unpacked for the next question stays at 33.6 million pixels (128 MiB), as before.
3. The limits of one picture (2,048 on a side, 17 MiB) and of all files (256 MiB) stay.

## Consequences

- Projects that were valid stay valid. One that uses the new room does not open in an older version, which says why.
- The editor unpacks the pictures of a project that is open, so a project that fills the new limit takes up to 256 MiB there. It was not tried on a phone.
- A hostile file can make a program count twice as much as before, and still nothing is unpacked before it is counted.
