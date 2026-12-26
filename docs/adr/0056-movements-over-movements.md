# 0056: A movement for one bone plays over the one of the whole body

- Status: accepted (milestone 7)
- Date: 2026-12-26

## Context

An arm should wave while the legs walk. Engines solve this with layers, masks and weights, which are a tool of their own to learn.

## Decision

A clip can say `over: "<bone>"`. Then it plays on that bone and what is below it, over whatever the whole body does, and `play(name)` starts it without ending the other. It comes and goes with the blend time of the
player. Up to four play at once; the later one wins where they meet. One that does not repeat ends by itself, others with `stop(name)`. Such a clip has no `next` and cannot be the first movement of a figure.

## Consequences

- One field in the timeline is all there is to learn, and scripts have one new method.
- Weights and adding one movement to another are not possible.
- Layers are part of the state only while one plays, so replays from before are still the same.
