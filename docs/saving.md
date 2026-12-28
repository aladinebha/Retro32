# Saved games

A game saves when you tell it to. What is saved is **the scene, a named thing in it, the variables and the place in a dialogue**, never a copy of everything that stands around
([why](adr/0042-saved-games.md)). Going on works like coming through a door: the scene begins, and the player stands at the thing.

## Three ways to save

- **A thing.** Add **Save point** to a scene. When the player comes to it, the game is saved, and whoever goes on later begins there. Its script is a few lines long; change it to play a
  sound or to fill the hearts.
- **A dialogue.** `[save]` in a line of its own. The game goes on with the next line, with the same places and people on the screen. `[save at Old lantern]` also says where the player
  stands. Do not put it between a question and its answers.
- **A script.** `saves.save()` saves where the player came into this scene, and `saves.save('Old lantern')` at a thing.

The player is the thing with the tag `player`, or the only one with a character controller. The thing at which they come in has to stand in the scene in the editor: what a script has
spawned is not there yet when a scene begins.

## What is kept

Every variable says what becomes of it when the game ends. The Variables list in **Story** has a choice below each one:

| Choice | In the project | What it is for |
|---|---|---|
| Kept in the saved game | nothing, or `"keep": "saved"` | almost everything: hearts, keys, which doors are open |
| Stays in a new game too | `"keep": "always"` | a best score, the endings that were found |
| Not kept | `"keep": "never"` | something that is only for this moment |

A variable that always stays needs no `save`: it is kept as soon as it changes (at most once a second).

**What is not kept:** the fields of a script, where things have moved to, and which enemies are gone. A scene has to be built from its variables when it begins. This is how a chest stays
open:

```ts
onStart(): void {
  if (vars.get('chest_open') === true) this.open();
}
```

If you change two variables that belong together in different steps, save after the second one. In Moon Under the Hill the chest opens first and its heart is taken a step later, so the
heart saves and not the chest.

## Trying it

Play the game in the editor and save. A button with a bookmark appears beside Restart: **Go on** begins from what was saved, and **Forget it and start again** is what somebody sees who has
never played it. Restart begins a new game, with the variables that always stay. **Play from the saved game** is also in "Find or do" (Ctrl+K). The editor keeps this until you close
the project; it is not a part of the project.

Agents have the same: `runtime.run` with `goOn` begins where the last game was saved, and `runtime.saved` shows all that it kept, the *record*. A recorded game that began this way holds
the record in its file (`save` in `replays/<name>.json`), so a mistake far into a game is played again without everything before it. A test can have one too, to begin in the third chapter.

## When you change a game that people already play

- New variables have their start value. Variables that are gone are left out.
- When the thing at which the player should come in is gone, they stand where the scene has them.
- When the scene is gone, or renamed, the saved game cannot be used. The player gets a sentence that says so, and what always stays is not lost.
- A dialogue goes on behind the same `[save]` of the same passage: the first, the second and so on. When the passage has fewer of them now, it goes on behind the last one. When the
  passage is gone, the saved game cannot be used, as with a scene.

## For scripts

| Name | What it does |
|---|---|
| `saves.save(point?)` | Saves when this step ends |
| `saves.load()` | Goes back to the saved game when this step ends; `false` when there is none |
| `saves.exists` | Whether there is a saved game |
| `saves.forget()` | Forgets it, for example when the story is over. What always stays is not touched |
| `world.nextGame()` | The game is over, and the published page goes on with [the one that follows](publishing.md#several-games-one-after-the-other). Where nothing follows, it is `world.newGame()` |
| `world.newGame()` | Begins a new game when this step ends: the first scene, and every variable as at the start. What always stays is not touched, and the saved game stays until it is forgotten or saved over |
| `world.entered` | The name of the thing at which the player came into this scene, or an empty text |
| `world.loadScene(id, at)` | Another scene, in which the player comes in at a thing |

## Limits

A saved game may be 256 KiB. A thousand variables with numbers take about 19 KiB, and all 4,096 that a project may declare, with the longest names, 156 KiB. A game that wants to save
more (texts and lists are longer) says so in the console and keeps the last one.
