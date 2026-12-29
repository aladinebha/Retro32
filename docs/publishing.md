# Giving a game to others

**In the editor:** press the name of the game, then **Publish the game**. The engine plays the game by itself first: without touching anything, pressing things by chance, and the games you
have recorded. It says what it found. Then choose one of its pictures for the title page, write who made the game and what it is about, and take what you need:

| Button | What you get | For |
|---|---|---|
| ZIP for a website | all files of the game, with `index.html` | itch.io, or a folder of any website |
| One file for a friend | the whole game as one page | a friend who opens it with a double-click, on a computer |
| The picture alone | a PNG of 630 × 500 pixels | the cover on itch.io |

Nothing is sent anywhere. The browser saves a file, and you decide where it goes.

**On the command line:**

```
retro32 publish my-game --zip my-game.zip --page my-game.html --cover cover.png --by "Mia" --about "A moon fell asleep in a hill."
```

It exits with 1 when the game is broken, and writes nothing then unless you add `--anyway`. `--json` gives the findings for a program.

**To measure how it runs** on a phone or an old laptop, add `--measure measure.html`. That page is the same game with something that watches it. Play it for a minute; then it shows when the
game was ready, pictures a second, the time from a press to its picture, and whether there was sound, as text to copy. It is a page of its own, and nothing of it is in the other files.
After the first minute a button times the next look (modern, modern without shadows, glow and smooth edges, PS1, Game Boy), 20 seconds each, and adds it to the text. See [looks.md](looks.md).

**To try it on a phone** before it goes anywhere: unpack the ZIP, run `node tools/src/phone.ts <folder>` on the computer, and open the address that it names on a phone in the same Wi-Fi.
Everybody in that network can open the folder while it runs.

**Large surfaces of models are packed smaller** when the game is published, with hardly a difference to the eye, so that it loads faster. Your project keeps the exact pictures. Sheets of sprites and
pictures with few colours always stay exact. To keep every pixel, use the switch in the window or `--exact-pictures`. Published from Safari, all pictures stay as they are.

## What a published game does

- It shows a title page with your picture, and one button. It says how far loading is, and what one can do when something goes wrong.
- It keeps the saved game in the player's browser under a key of its own. The key is in your project, so a new version finds the saved games of the old one.
- It has settings for the sound, a list of the keys, full screen, and a menu on Escape.
- A game that looks around with the mouse gets it when the player presses Play, and the menu comes when Escape takes it back. How fast the view turns, and whether up is down, is set in the list
  of keys.
- It asks nothing from other websites, and has no source maps. Its scripts can be read by whoever looks, as with any website.

## Several games one after the other

A long story can be several games on one website, each in a folder of its own. Say in `publish` of the `project.json` which one follows:

```json
"publish": { "key": "…", "next": "../chapter-2/" }
```

and call `world.nextGame()` in the script that ends the game. Then:

- The page goes on with the next game by itself, in full screen if it was, and with the settings that the player made. The address in the browser becomes that of the next game.
- The title page of a game that somebody has finished offers to go on. That leads to the first game that is not finished yet.
- Every game keeps its own saved game, and still has an address of its own.
- In the editor, in tests and in a game that is one single file nothing follows: `world.nextGame()` begins a new game there.

Publish all of them with the same version of the engine. If one was made with another, the page of that one is opened instead, and the player presses Play there. Variables are not carried
over from one game to the next. The Publish window of the editor does not show `next` yet; it leaves it as it is.

## How good the picture is at first

A player gets the best picture that runs well on their device: the page watches how long the pictures take, and draws less when that is too long. A game that is much for most computers can begin with less instead:

```json
"publish": { "key": "…", "picture": "low" }
```

| Picture | Lines at most | What it has |
|---|---|---|
| `low` | 600 | For a computer whose graphics are a part of its processor. Shadows of the sun and glow; edges are not smoothed, a wet ground shows no reflection, at most 6 lamps shine at once, and things with a `range` change to the simple version at 0.4 times the distance (from 100 m on less, from 200 m on not at all) |
| `light` | 1,080 | What a phone gets: reflections in 360 lines, 8 lamps |
| `full` | 1,440 | Rays of light in the air, shade where things touch, shadows of lamps, 16 lamps |
| `top` | 2,160 | The same, finer: for a strong graphics card |

The title page then says that the picture is set low and can be better, until the player has chosen one under Picture. From `low` the page still goes down to fewer lines when that is too much, and never up by itself; "As good as it runs well
here" is one of the choices. The Publish window of the editor does not show `picture` yet; it leaves it as it is.

## Good to know

- Unpack the ZIP on a website. Opened from a folder on a computer, browsers do not let a page read its files; take the single file for that.
- Phones mostly do not open a page that is a file. Give them the address of a website.
- Limits of itch.io: 1,000 files, 500 MB in all, 200 MB for one file. The last look says so when a game is over them.
- A copy of a project has the key of the first one. If you publish both on the same website, remove `publish` from the `project.json` of one.
- Tried in Chrome only so far.

How it works: [ADR 0068](adr/0068-games-that-follow-each-other.md), [ADR 0045](adr/0045-the-page-of-a-published-game.md), [ADR 0046](adr/0046-the-engine-plays-a-game-before-it-is-published.md).
