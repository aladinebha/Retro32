# 0041: Everything a person can do is one list

- Status: accepted
- Date: 2026-12-24

## Context

Menus, buttons and the keyboard each had their own idea of what can be done, when, and under which name. A search over actions would have been a fourth.

## Decision

1. **`editor/src/actions.ts` is the list.** An action has a lasting id, a name, a place, keys, words that somebody may look for, a condition and what it does. The menus name ids; the
   keyboard and the search read the list.
2. **Ctrl+K opens one field, "Find or do".** It finds actions, scenes, things, assets, prefabs, dialogues with their lines, characters and scripts (`finder.ts`), whatever the accents
   and the order of the words. On the start page it finds games.
3. **Keys with Ctrl or Alt work everywhere; single letters belong to the scene view**, which has them while it has the keyboard. In a field for text the keys of text win.
4. **A test reads the list**: no two actions have the same id, and no two the same keys at the same time.
5. **An action does not change the project by itself.** It goes through the same commands as before, so undo, authors and dry runs hold for it.

## Consequences

- A new tool is found, listed among the keys and put into a menu by one entry.
- Drags are not in the list. Each has an entry or a field that does the same without dragging.
- Keys cannot be changed by the person yet. The list is the place for it.
