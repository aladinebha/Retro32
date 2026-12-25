# 0045: The page of a published game

- Status: accepted (milestone 3)
- Date: 2026-12-25

## Context

A game is to run where its maker puts it: in any folder of any website, in the frame of a shop for games, or from a file that a friend opens with a double-click. The games page of this
repository cannot do that. It needs an origin of its own for each game and headers that the server sends, and it has doors for tests and for the editor.

## Decision

1. **A package of its own, `player/`**, with a page that knows one game. It shares the runtime, the renderer and the script Worker with everything else, so a game is the same game
   everywhere. It holds no message of the editor, no door for tests, no source map and no new package.
2. **One plain Worker and no modules in the page.** Tried in Chrome: a page that was opened from a folder may not start a Worker from a module, but may start a plain one from a text it
   holds. The Worker makes an address of its own for each script. So both forms, files for a website and one single page, go one way.
3. **The page says itself what it may do**, in a `meta` element, because most websites set no headers: no code from elsewhere, no request to another address. The Worker has the
   same rules. This limits what a game does by mistake or through a script from someone else. It is not a promise to the player: whoever publishes a game can change the page, as with any website.
4. **Every address has the number of the build behind it.** A browser then never mixes files of two versions.
5. **Each published game has a key**, made by chance when it is published for the first time and kept in the project. Games on one website share the storage of the browser, and
   projects made from one template have the same id. The page touches only the entries under its key, tries first whether the browser keeps anything, and says so if not.
6. **A press starts the game, always.** A browser allows sound only then. The title page has one big button, "Play", or "Go on" when there is a saved game.
7. **A pause belongs to the page and not to the game**: the menu holds the steps and the sound. Leaving full screen or the window opens it.
8. **A sentence for everybody and the details folded away.** What went wrong, whose mistake it probably is and what helps; what the maker needs to know is one press further.
9. **Files are asked for up to four times**, with 1, 3 and 9 seconds between. A file that is not there is not asked for again. After 15 seconds the page says that it is slow.

## Consequences

- A game as one page is a third larger than its files, because everything in it is text.
- The files for a website do not run when they are opened from a folder. The page says so and names the other form.
- Only Chrome has been tried here (`pnpm player:check`). Firefox and Safari have rules of their own for pages from a folder.
- A game that several people changed by hand after publishing keeps its key, and with it the saved games of its players, for better or worse.
