# 0071: Letters in the font of the computer

- Status: accepted
- Date: 2026-12-28

## Context

Texts of a game were written with `builtin:letters`, seven pixels high. That suits a game with coarse pixels. In a modern look, where everything else is as fine as the window, they look like a mistake.
Fonts have licences of their own, and the project does not take any in; a computer has fonts already.

## Decision

1. Three more built-in sheets of letters: `builtin:sans`, `builtin:sans-bold` (48 pixels) and `builtin:serif` (80 pixels), with 345 characters of European languages and a few signs. The page draws them
   when a game is loaded, with Arial, Times New Roman, or what the computer has in their place. No font file is part of the engine or of a game.
2. The core still lays texts out by itself, from the widths in the project. They are the widths of Arial and Times New Roman, to which several free fonts are made to measure. Where a computer has a
   font with other widths, each letter is drawn a little narrower or wider. So a line ends at the same word everywhere, and a test in one place says something about another.
3. They are ordinary atlases with a `font`: the same commands, the same `Text2D`, the same sprites. The project keeps the order of the characters, so new ones are only added behind the others.
4. A font may say how far its shadow lies (`font.shadow`), because one pixel cannot be seen on large letters. Left out, it is one, as before.
5. Without a browser (tests in Node) the small letters are enlarged. Golden pictures do not use these sheets, since they differ from one computer to the next.

## Consequences

- 5 MB of graphics memory for each of the two smaller sheets, 14 MB for the large one, and about 50 ms at the start on a desktop computer without a graphics card.
- Letters are not moved closer to each other in pairs, and scripts that join their letters or run from right to left are not there.
