# 0053: One timeline for everything that has a time

- Status: accepted (milestone 6)
- Date: 2026-12-25

## Context

The editor for characters had a timeline of its own, and sprite sheets had a list of frames with numbers. Cinematics need a much larger one. Three timelines would mean three ways to move a key, and three
places to repair for fingers, the keyboard and screen readers.

## Decision

1. **`Lanes` is one component** (`editor/src/lanes.tsx`) that knows nothing of what it shows. It gets a length, a moment and lanes with marks and spans, and it says what a person did: went to a time, chose,
   moved, made longer, or pressed a key. Its arithmetic is in `lanes-model.ts` and is tested without a page.
2. **It took the place of the timeline for characters first**, so it was proven by the checks that were there, and only then carried cinematics. Sprite sheets came third.
3. **The ruler is the one thing that takes the keyboard.** The same keys work in all three editors.
4. **Nothing is written while a hand moves.** The picture follows at once, and one command is sent when the hand lets go, so one drag is one undo.

## Consequences

- A clip of a sheet can be seen in its time and changed there: a frame that stands longer is wider.
- A long cinematic has hundreds of marks, and all of them are elements of the page. Two minutes with 631 marks follow the hand within 6 ms; for ten minutes with 32 full tracks nobody has measured it.
- Several marks cannot be chosen and moved together yet.
