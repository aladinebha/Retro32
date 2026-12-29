# 0072: The size of a project is what the engine gets

- Status: accepted
- Date: 2026-12-28

## Context

The engine loads at most 16 MiB of project. The commands refused a change when the *formatted* project was larger than that: at that time the whole project was one formatted file, and the engine read it.
Since then every scene, dialogue and cinematic has a file of its own (ADR 0032), and every host puts them together and gives the engine compact JSON. The formatted text of the whole
is written nowhere any more, except for the examples of this repository.

The movements of figures made the difference felt. A key of a movement is twelve characters of JSON and about forty in a file with one key on a line. A game with four places and a dozen figures was
refused as "29.8 MB", and the engine would have got 10.5.

## Decision

1. The size that is checked is the size of `JSON.stringify(project)` in bytes. It is worked out without writing the text, and remembered for parts that did not change, as before.
2. The number of values (2,100,000) stays as it is. It is what limits the memory, and it does not depend on the form of the text.
3. An example that would be too long as one formatted file is written as one line. None is today.

## Consequences

- Projects can hold about three times as many movements as before. Nothing that was allowed is refused now.
- A story of many small steps is limited by the number of its values and no longer by its indents.
- Movements that several figures share are still kept once for each of them. Sharing them is the next step if games grow further.
