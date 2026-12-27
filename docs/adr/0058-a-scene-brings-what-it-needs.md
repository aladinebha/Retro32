# 0058: A scene brings what it needs, and what is far away is let go

- Status: accepted (milestone 8)
- Date: 2026-12-27

## Context

A page unpacked every picture of the whole game before it began, and kept them all. A game of ten hours would never start on a phone.

## Decision

1. **What a scene needs is found by reading.** `SceneMap` follows every name from a scene through its prefabs, dialogues, characters, cinematics and the quoted words of its scripts. Nobody has to keep a list. It finds a little too
   much and hardly ever too little.
2. **That is only an advice.** The renderer knows what a picture is made of. When something is missing it draws nothing and says what, and that is fetched. So a wrong guess costs a moment and never a wrong picture.
3. **The page decides, the core does not know.** The core has no notion of loading, so replays and hashes are the same whatever arrived when.
4. **Room, not counting.** 64 MB for what comes next, the nearest scenes first. What is furthest away goes first, and nothing that was drawn in the last five seconds.
5. **Long work is done in portions of 5 ms**, so that unpacking a picture does not stop the game.
6. **The project stays whole in the core.** Loading scenes separately was to be built only if the measurement asked for it. It did not.

## Consequences

- A name that a script puts together while it runs is not found before it is drawn.
- When the browser takes the graphics away, the files of what is there are still at hand; the rest is fetched again.
- A project may have 4,096 files and an archive 6,000 entries. This replaces the 600 and 2,000 of ADR 0018, whose other limits stay.
