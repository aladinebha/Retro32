# 0039: One place for colours, type and sizes, and one for small controls

- Status: accepted
- Date: 2026-12-24

## Context

The editor grew over two phases, and each part brought its own greys, sizes of letters and gaps. The approved prototype has one look: grey tools with a trace of blue around a loud game,
and one filled berry button on a screen. A look that is only agreed on is lost again with the next ten features.

## Decision

1. **`editor/src/ui/tokens.css` holds every colour, size of letters, space, corner and time.** Everything else names one of them.
2. **A test keeps it so.** `ui/tokens.test.ts` fails on a colour, a font, a size of letters, a space, a corner or a time that is written anywhere else, on a token that does not exist, and
   on a pair of letter and surface with a contrast under 4.5:1 (3:1 for the edge of a field). What is drawn on a canvas takes its colours from `ui/ink.ts`, and the test holds the two
   against each other.
3. **Two heights, not two layouts.** A row is 30 pixels high for a mouse and 44 for a finger; small signs in a row are 24 and 44. A touch screen or a page narrower than 900 pixels gets the larger ones.
4. **The letters are those of the computer** (`system-ui`). The prototype used Geist, whose licence (OFL) is not on the project's list; the person decided against an exception.
5. **An edge for fields, not for buttons.** A field has an edge of 3:1, because nothing else shows where it is. A button is known by its words or its sign.

## Consequences

- The same page looks a little different on Windows, macOS and Linux, and a name can be cut off on one that fits on another.
- A light theme is a second set of values for the same names. There is none yet.
- The colours that a new game begins with are not tokens; they belong to the game. The test knows them by name.
