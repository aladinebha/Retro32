# 0069: Looking around with the mouse

- Status: accepted
- Date: 2026-12-28

## Context

Games in the third or first person are played with one hand on the mouse. Until now the engine had a mouse that points at things (ADR 0026), and `look` came from a stick or from keys, so on a
computer the view turned like a tank, or not at all. Records of a game must stay exact: what a player does is written down as small whole numbers for each step.

## Decision

1. A project asks for it: `"mouse": true` for the action `look`, and names of mouse buttons for button actions. Nothing changes for games that do not.
2. The browser's own way is used (Pointer Lock): a click gives the mouse to the game, Escape takes it back. The click that gives it is not a press in the game. Where a browser refuses, the mouse turns
   the view for as long as it is over the picture.
3. `look` stays the same two whole numbers from -127 to 127, so records, tests and the script Worker need nothing new. In such a game they say how far to turn in this step, as a part of 12 degrees. The
   mapper keeps what one step cannot carry and what the rounding leaves, and gives it to the next steps, so the view turns exactly as far as the hand moved.
4. A stick or a key that is held all the way gives a quarter of it, 180 degrees in a second, so one line in a script serves the mouse, a stick, keys and a finger.
5. How fast it turns, and whether up is down, belongs to the player and not to the game: the page of a published game has both in its list of keys, and keeps them.
6. On a phone, a finger drawn over the right half of the picture turns the view, and such a game may show eight buttons, laid around the thumb.
7. In the editor, only the frame of a game that asks for the mouse may take it (`allow-pointer-lock`).

## Consequences

- The mouse is read without the speed that the system adds, where the browser can do that.
- A step of 12 degrees is 720 degrees in a second. Faster flicks arrive a few steps later, and never more than 36 degrees of them.
- The sample games' page (`demo/play.html`) does not give its frame the mouse; no sample game asks for it.
