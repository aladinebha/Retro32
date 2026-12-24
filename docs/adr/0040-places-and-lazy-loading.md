# 0040: Five places in a project, each loaded when it is opened

- Status: accepted
- Date: 2026-12-24

## Context

The old editor had one screen with tabs in the left panel; stories, scripts and sprite sheets lay over the scene as sheets. It loaded 245.7 KB of JavaScript before the list of projects,
of a budget of 250 KB. The proposal asks for five places, at most 90 KB for the first screen and 450 KB for an open project.

## Decision

1. **Five places: Story, Scene, Animate, Code, Play.** One is open at a time and all work on the same project. `places/places.ts` is the list. Play is reached with the Play button; the
   other four are buttons at the top (at the bottom on a phone).
2. **A place has a list on the left, its work in the middle and, in most, a panel on the right.** Assets and the console are a drawer at the bottom. Every place keeps its own drawer, and
   only one is open, because two of them left no room for the work.
3. **A project remembers where a person was**: place, scene, selected thing, open dialogue, script and sheet, and the camera of every scene. This is kept in the browser
   (`places/place-keep.ts`), not in the project: it is about a person, not about the game, and is no change to save.
4. **The first screen is the start page and nothing else.** The editor of a project (`open-project.ts`) is loaded after it, in the background; the 2D and 3D views, the text editor, the
   sheet editor, the timeline, the sound panel and the compiler come when they are first needed. Modules of the first screen import single files and never the index of a package, which
   would bring all of it.
5. **`pnpm size` fails** when the start page, a 2D project, a 3D project or a place is larger than its budget.

## Consequences

- The budget for the text editor (CodeMirror) is 150 KB and not the 60 KB that the proposal wanted for each place. It serves both Story and Code and is loaded once.
- The scene view stays alive behind the other places, hidden, so that going back takes no loading.
- Whoever adds an import to the start page sees it in the size check, not in a review.
