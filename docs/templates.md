# Templates

A template is a small finished game that somebody starts from: it can be played at once, its main numbers are fields in the Inspector, and its
scripts are short and explain themselves. They are ordinary projects in `examples/<id>`, listed for the "New project" dialog in
`editor/src/examples.ts`.

The dialog shows a card for every game: a picture, what sort of game it is, and what to change first. A copy opens with a bar of **first steps** under the
top bar. Each is a small change with a button that goes to its place (a field of an entity, something in the scene, a movement of a 3D character, a sheet, the
text of a story, a quest on the map of the story, a character, a tile map), opens it,
and says what will happen. The bar stays until the person closes it. Which game a project was made from is kept in the browser, not in the project.

| Id | Game | What it shows |
| --- | --- | --- |
| `fox-dash` | An endless runner | Tiles that a script builds, parallax, a character that runs by itself, taps, day and night, trying again |
| `tin-garden` | A platformer | A character with walking, jumping and landing, two levels that are painted (ground, and signs for flowers, beetles, mushrooms and fountains), enemies, places to come back to, a gate that counts, a garden whose colours come back |
| `moon-under-the-hill` | An adventure seen from above | A character that walks in all directions, one button that talks, opens and strikes, somebody who tells what to do, things to find and keep, doors, two places with a way between them, a dark cave with fires to light, slimes, a king at the end; the map of a story with two chapters, an optional quest and two endings |
| `where-the-wind-sleeps` | A 3D explorer | An island of blocks with textures in true size, a hero with a cap and a scarf who walks up stairs and jumps higher with everybody who is found, eight breezes that follow in a row, somebody very large who wakes up, fog that draws back, sails that turn, a camera that looks from above when something is in the way, a talk with choices |
| `treasure-trail` | A board game for one to four people | A board that is painted as a tile map, turns, a die, computer players, cards with choices that are written as text, a camera that follows |
| `lantern-night` | A visual novel | A title, a story as plain text with choices that are remembered, faces and moving mouths, painted places, three endings that the title keeps count of, scenes that fade, a button that hurries through known lines |

## How one is made

- **The scripts are written by hand** in `examples/<id>/scripts`. What a person would like to change is a setting: `extends Behavior<{ /** … @min 1 @max 5 */ hearts?: number }>`.
  Every setting has an explanation and is in the scene, so the Inspector shows it (a test checks both).
- **The pictures are drawn by code** in `tools/src/templates/<id>-art.ts`, so where they come from is clear and they can be changed in one place.
- **The project is put together with commands** (`tools/src/templates/<id>.ts`), the same ones that agents use and that the editor runs for a person.

```sh
node tools/src/make-templates.ts fox-dash             # draws the pictures and builds the project
node tools/src/make-templates.ts --record fox-dash    # also plays the games that are kept, and writes them as replays and tests
node tools/src/retro32.ts test examples/fox-dash      # runs its tests and replays
```

A unit test builds every template again and compares it with what is in `examples/`, byte by byte.

## Games that are kept

Each template has at least one game from the beginning to an end, as a replay and as a test (`runs` in `tools/src/templates/<id>.ts`). A bot plays
it: a script of its own in `tools/src/templates/bots` that runs in a copy of the game, sees what a script can see, and says what to do next. The replay that comes
out is played with the real game, which knows nothing of the bot. Record again when a change of the rules or of the engine makes the old recording go another way.

A game can also be checked on its way: `player.check('the gate is open', […])` in `runs` makes the test stop at that moment and look. What goes wrong for a player
(gaps, thorns, the last heart) is better written by hand, with `until`, so that it can be read: see `examples/tin-garden/tests/a-clumsy-robot.test.json`.

## Saving

Five of them keep something. Moon Under the Hill saves when the mouse comes through a way and with everything that is found, Tin Garden at the second garden, Where the Wind Sleeps with
every breeze, and Lantern Night with `[save]` at the turns of its story; it also keeps for ever which endings were found. Fox Dash keeps only the best score. In each, the things of a
scene look at the variables when the scene begins: a chest that was opened stands open, and breezes that were found wait in the row. `tools/src/templates/saves.test.ts` lets bots play
from such a saved game to the end. More in [saving.md](saving.md).

## Painting what is in a level

Tin Garden has two tile maps: "Garden" is the ground, and "Things" holds signs of one tile for flowers, beetles, mushrooms and fountains. When the game
starts, the script `things.ts` hides that map and puts a prefab where each sign is. So a level is painted with one brush, and all beetles are changed in one
place, their prefab. The order of the signs in the picture is the order of the list in the script. Moon Under the Hill does the same with "Island" and "Things".

## Two endings

Moon Under the Hill ends in one of two ways, and nothing in its scripts decides which. The slimes count themselves in `slimes`, as they always did. The optional quest "Quiet nights" is done
when there are twelve, and each ending asks for it. The last page only looks which ending was reached. See the map in Story, and [progress.md](progress.md).

## One button for everything

In Moon Under the Hill the mouse talks, reads, opens and strikes with the same button, and what happens is decided by what stands in front of it. The scripts
do not know each other for that. They leave each other notes, which are game variables:

- `mouse.ts` looks for the nearest thing with the tag `thing` in front of the mouse and writes its number into `front`; when the button is pressed, into `used`.
  When there is none, it swings the needle.
- The script of the thing (`talk.ts`, `door.ts`, `chest.ts`, `brazier.ts`) waits until `used` is its own number, and does what it does.
- Whoever hurts writes its number into `hurtBy`, and the mouse decides what that means: a heart less, a moment in which nothing can hurt it, nothing at all.

So a new thing needs the tag `thing` and a script of a few lines, and nothing else has to be changed. What the mouse has found, and which doors are open, are
variables too. They stay when another scene begins, and in the text of the story they can be asked for: `[if key] -> has-key`.

## An island of blocks

Where the Wind Sleeps is one scene. `ISLAND` in `tools/src/templates/where-the-wind-sleeps.ts` lists its blocks from the beach to the top: from where to where each
goes, how high it is, and what it is made of. What a block is made of is two colours, one for its top and one for its foot; all of them have the same pale
picture of speckles, which keeps its size (`textureScale`). The hero, Ama, the breezes and the wind are made with the commands of the character editor
(`…-people.ts`), so **Pose and animate** opens every one of them.

The jump and the hill belong together. The hero jumps 1 m, and 0.15 m more with every breeze; the edges of the hill are 1.37 m and 1.67 m high and the pillar
1.97 m. So three breezes are enough for the first edge, five for the top, and the last one sits where only seven can carry somebody. Whoever changes "Jump"
or "Higher" in the script of the hero changes the way through the island. The game variable `found` is what everything listens to: the fog and the light
(`weather.ts`, on the sun), the sails (`mill.ts`), the jump (`hero.ts`), what Ama says (the story), and the wind (`wind.ts`).

## Adding one

1. Write the scripts, the art and the maker; add the template to `tools/src/templates/index.ts`.
2. Give it a game that is won (a run may have settings for the bot: `bot: { finds: 5 }`), and tests of what else matters (what happens to a player who does nothing, for example).
3. Describe it in `editor/src/examples.ts`, with two to four first steps, and choose the moment for its picture in `tools/src/make-gallery.ts`:
   `node tools/src/make-gallery.ts <id>` plays one of its saved games up to there (after `pnpm build:demo`) and writes `editor/gallery/<id>.png`. Unit tests check
   that the picture is there and that every step leads to something that exists; the group `gallery` of `pnpm editor:check` follows each of them in Chrome.
4. Add it to `GAMES` in `tools/src/editor-check-templates.ts`: it is then started from the "New project" dialog and played in Chrome, with the mouse and with
   a finger on a phone-sized screen. `node tools/src/editor-check.ts --only templates --game "<title>"` plays only that one.
