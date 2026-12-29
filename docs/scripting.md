# Writing gameplay scripts

Gameplay scripts are TypeScript files that attach behaviors to entities. They
run inside the game's isolated Worker, one fixed step at a time, and can only
change the game through the `retro32` module. The full, typed API is
[`protocol/scripting/retro32.d.ts`](../protocol/scripting/retro32.d.ts) (contract
version 1); two real scripts are in
[`examples/coin-run/scripts`](../examples/coin-run/scripts) and
[`examples/gem-garden/scripts`](../examples/gem-garden/scripts). Why scripts run
the way they do is in [ADR 0008](adr/0008-scripts-in-a-worker-on-an-isolated-origin.md)
and [`security-model.md`](security-model.md).

## A script

```ts
import { Behavior, type Entity, input, vars, world } from 'retro32';

export default class Player extends Behavior {
  onStart(): void {
    vars.set('collected', 0);
  }

  onTriggerEnter(other: Entity): void {
    if (other.hasTag('coin')) {
      vars.set('collected', (vars.get('collected') as number) + 1);
      other.destroy();
    }
  }

  onUpdate(dt: number): void {
    if (input.pressed('jump')) this.entity.playSprite('jump');
  }
}
```

- The default export is a class that extends `Behavior`. The engine creates one
  instance for every entity that has the script attached, sets `this.entity`
  and `this.props`, and calls the callbacks you define.
- A script file imports from `"retro32"` and from other scripts of the project
  ([below](#code-that-several-scripts-share)), and from nothing else.
- The API can be used only while the engine is calling your code (inside a
  callback or something it calls), never while the file loads and never from a
  promise or a later callback. Asynchronous code is refused by the compiler.

## Wiring a script into a project

A script is an asset of kind `script`, and an entity runs it through a `Script`
component. Things a script spawns come from `prefabs`, which are entities
declared once at the top of the project file.

```json
{
  "assets": [{ "id": "player-script", "kind": "script", "source": "scripts/player.ts" }],
  "prefabs": [{ "id": "sparkle", "name": "Sparkle", "components": { "Transform2D": {}, "Script": { "script": "sparkle-script" } } }],
  "scenes": [{ "id": "level-1", "entities": [
    { "id": 2, "name": "Player", "components": { "Transform2D": {}, "Script": { "script": "player-script", "props": { "speed": 3 } } } }
  ] }]
}
```

`props` (numbers, booleans, strings and flat arrays of them, at most 2,048
bytes of JSON) arrive as `this.props`. `pnpm validate:projects` checks that
every `Script.script` names a script asset. A prefab id that a script passes to
`world.spawn` is only checked when it runs (an unknown one throws an `api`
error naming it).

## Code that several scripts share

A file in `scripts/` that exports functions, constants, types or classes can be
used by the others:

```ts
// scripts/moves.ts
import { type Controller2DAccess, math } from 'retro32';

export const NEAR = 32;

export function stop(body: Controller2DAccess): void {
  body.velocityX = 0;
  body.velocityY = 0;
}
```

```ts
// scripts/slime.ts, or scripts/foes/king.ts with '../moves'
import { NEAR, stop } from './moves';
```

- A script that is only for others has no default export. It needs no asset,
  and nothing in a scene can run it. In the editor, **Shared** beside **New
  script** makes one. While you type in another script, the names that it
  exports are offered, and choosing one writes the import.
- **Every script that imports it has its own copy.** What one script writes into
  a list or an object of the shared file, the others do not see, and it is gone
  with a hot reload and in a saved game. Keep what the game remembers in `vars`.
  A `let` at the top of a shared file is refused (`RETRO32-1010`), because it
  would look like something they share.
- Two scripts cannot import each other in a circle. Put what both need into a
  third one. An `import type` does not count.
- A class can be shared, too: `export abstract class Foe extends Behavior` in
  one file, and `export default class Slime extends Foe` in another. The
  Inspector shows the settings of both.
- When a change in a shared file breaks a script that uses it, the list of
  problems says which one and where, and a press goes there. A script that
  others import from cannot be deleted.
- An error while the game runs names the line in the shared file, and the line
  in the script that called it.

`examples/moon-under-the-hill/scripts/moves.ts` is one: the mouse, the slimes
and their king take from it how to go somewhere and how to stop. Why it works
this way is in [ADR 0060](adr/0060-scripts-that-share-code.md).

## Callbacks and their order

In one fixed step (`time.dt` seconds) the engine moves characters, advances
animation, updates transforms and finds trigger overlaps; then your scripts run;
then the engine settles the world again. Inside the script phase:

1. Events, in the order the engine reports them: what happened in dialogues
   (`onDialogueEvent` and `onDialogueEnd`, which every script gets) and in
   cinematics (`onCinematicEvent` and `onCinematicEnd`, the same), animation
   events (by entity), then `onTriggerEnter` and `onTriggerExit` (by entity
   pair).
2. `onUpdate` for every behavior, ordered by entity number. While a cinematic
   plays, no `onUpdate` is called: the scene stands still for it.

`onStart` runs once per behavior before its first `onUpdate`; a spawned
entity's `onStart` runs when the spawning callback returns. `onDestroy` runs
when its entity is destroyed or its scene is left. Entities you `destroy()` go
away when the current callback returns.

Scripts must not depend on anything else for order. Keep state that matters
for replays in `vars` or on entities, not only in class fields: fields are
re-created by a hot reload and by a restart.

## What a script can use

| Name | What it is |
|---|---|
| `world` | `find(name)`, `withTag(tag)`, `get(id)`, `spawn(prefab, { x, y, z, name, parent })`, `loadScene(id, at?)` (`at` is the name of a thing at which the player comes in, like the door of a cave), `reloadScene()`, `shake(strength, seconds?)` (the picture trembles: 3 pixels in 2D, 0.1 metres in 3D is a hit), `pace(rate, seconds?)` (how fast everything goes for a while: 0.25 is slow motion with pictures between the steps, 1 goes on as before; the seconds are those of the clock on the wall, at most 10), `newGame()` (the first scene, the variables as at the start, and no chapter done), `nextGame()` (the same, or on a website the published game that follows), `scene`, `entered` (the name of that thing, or an empty text) |
| `world.environment` | The sky and the fog, for weather and evenings: `clearColor`, `fogColor` (0xRRGGBBAA), `fogNear`, `fogFar` (metres from the camera), `light` (what is left of a 2D scene where no lamp shines), and `wetness` (how wet the ground of a 3D scene is, 0 to 1). A scene begins with what the project says |
| `world.look` | What is done to the whole picture: `glow`, `grain`, `vignette`, `fade`, `fadeColor`. It changes only how things look. See [looks.md](looks.md) |
| `Entity` | `transform2D`, `transform3D`, `sprite`, `tilemap2D`, `parallax2D`, `text2D`, `dialogue`, `mesh`, `animation`, `controller2D`, `controller3D`, `camera2D`, `camera3D`, `light` (also `range` and `intensity` of a lamp), `particles` (`playing`, `rate`), `trail` (`playing`) (each `undefined` if the entity lacks it), `find(name)` (the nearest one below it: a bone, a part), `playSprite`, `playAnimation`, `teleport`, `burst(count)` (particles at once), `destroy`, `hasTag`, `parent`, `tags`, `name`, `alive` |
| `sprite` of an entity | `frame`, `flipX`, `flipY`, `tint`, `visible`, `layer`, `order`, and `palette`: the name of a palette of its sheet, or `''` for the colours of the picture ([sprites.md](sprites.md)) |
| `tilemap2D` of an entity | `get(column, row)`, `set(column, row, tile)` (-1 is empty), `cellAt(x, y)`, `centerOf(column, row)`, `cellWidth`, `cellHeight`, `solid`, `visible`, `tint`, `palette`. A board game can keep its board here; a digger can remove the floor |
| `parallax2D` of an entity | `factorX`, `factorY`, `scrollX`, `scrollY`: how the layer follows the camera and moves by itself |
| `text2D` of an entity | `text`, `length` (characters in the text as it is laid out), `shown` (how many have appeared), `done`, `finish()` (show the rest at once), `speed` (characters a second; 0 shows all), `width` (wraps at it; 0 does not wrap), `layer`, `order`, `tint`, `shadow`, `visible`. `{coins}` in a text shows the game variable `coins`, `{coins:3}` with at least three digits |
| `dialogue` of an entity | What its `DialoguePlayer` does: `playing`, `moment` (`line`, `choice`, `wait` …), `dialogue`, `passage`, `who`, `line`, `choices`, `selected`; `play(dialogue?, passage?)`, `stop()`, `next()` (what a press does), `choose(index)`, `freeze` (whether the game gets no input meanwhile; a press on something with the tag `button` always belongs to the game). Stories and scripts share the game variables: `[set has_key]` in a story is `vars.get('has_key')` in a script |
| `animation` of an entity | The movements of its `AnimationPlayer`, which may turn all the bones below it: `play(clip)` (goes on if that clip is on already, so it can be called in every step; a clip that is made for one bone plays over the one of the whole body), `stop(clip)` (ends one that plays over the others), `clip`, `playing`, `time`, `speed` (1 is as the clip was made), `blend` (seconds in which one movement turns into the next) |
| `input` | `down(action)`, `pressed(action)`, `released(action)`, `axis('move' or 'look')`. See [Looking around with the mouse](#looking-around-with-the-mouse) |
| `input.pointer` | The mouse or a finger, for projects with `"pointer": true` in `settings.input` or on an action: `x`, `y` (pixels of the picture), `worldX`, `worldY` (where that is in the 2D level), `here`, `down`, `pressed`, `released`, `over(entity)` (a sprite, text, tile map or the box of a trigger or collider) |
| `input.device` | What the player used last: `'keyboard'` (with the mouse), `'gamepad'` or `'touch'`. For hints that name the right button: `` hint.text = `Jump: ${{ keyboard: 'Space', gamepad: 'A', touch: 'the button Jump' }[input.device]}` ``. Set it in every step, because somebody may take the gamepad in the middle of a game. Tests and recorded games hold it as `"device": "gamepad"` |
| `time` | `tick`, `dt`, `seconds`, `stepHz` |
| `rng` | `float()`, `int(limit)`, `range(min, max)`, `chance(p)`, `pick(items)`; from the game's seed, so a game has the same luck each time it is opened until `stir(value)` mixes a number in, for example `rng.stir(time.tick)` when the player presses Start |
| `math` | `PI`, `TAU`, `sin`, `cos`, `tan`, `atan2`, `sqrt`, `clamp`, `lerp` |
| `audio` | `play(sound, { at, near, far, volume, pitch, loop, fade })`, `stop(sound?, fade?)`, `playing(sound)`, `music(sound)` and `ambience(sound)` (go over into the next one; `undefined` ends them), `volume(group, value, fade)`, `echo(seconds, amount)`. More in [sound.md](sound.md) |
| `sound` of an entity | What its `SoundSource` plays: `playing`, `volume`, `pitch` |
| `physics` | `raycast2D(origin, direction, options)`, `raycast3D(...)`, `blast(at, radius, speed, lift?)` and `knocks()` for [loose things](#loose-things), `path3D(from, to)`: the shortest way for somebody who walks, round everything that stands still: `{ points, reaches }`. More under [Ways through a scene](#ways-through-a-scene) |
| `vars` | `get`, `set`, `delete`: the variables that the project declares (numbers, yes or no, text of up to 128 characters, lists of up to 16 numbers); part of the state hash and of the game status. See [Variables](#variables) |
| `saves` | `save(point?)`, `load()`, `exists`, `forget()`: the saved game holds the scene, a thing at which the player comes in, and the variables. More in [saving.md](saving.md) |
| `cinematics` | `play(id)` (from the next step; false when it belongs to another scene), `skip()`, `playing` (`id`, `time`, `seconds`, or `undefined`). See [cinematics.md](cinematics.md) |
| `texts` | `get(name, values?)`: a text of the project in the language of the player, with `{n}` and `{n:3}` replaced by the values that are given. What it returns is for showing, not for deciding: it differs from player to player. See [languages.md](languages.md) |
| `log` | `info`, `warn`, `error`: lines in the runtime log |

### Looking around with the mouse

A game in the third or first person says so for the action `look`, and may use the buttons of the mouse like keys:

```json
"input": { "actions": {
  "move": {}, "look": { "mouse": true },
  "hit": { "mouse": ["Left"], "keys": ["KeyJ"], "gamepad": ["X"] },
  "next": { "mouse": ["WheelUp", "WheelDown"], "gamepad": ["RightStick"] }
} }
```

A click on the picture gives the mouse to the game, and Escape gives it back; the page of a published game then shows its menu. On a phone, a finger that is drawn over the right half of the
picture turns the view, and there is room for eight buttons instead of three. The names are `Left`, `Middle`, `Right`, `Back`, `Forward`, `WheelUp` and `WheelDown`; a notch of the wheel is
pressed for one step.

A mouse says how far to turn and not how fast. So with `mouse: true` the axis `look` is the turn of this step, as a part of 12 degrees, and a stick or a key that is held all the way gives a
quarter of that (180 degrees in a second):

```ts
const look = input.axis('look');
this.yaw -= look.x * 12;
this.pitch = math.clamp(this.pitch + look.y * 12, -60, 40);
```

What a quick hand moves in one step beyond 12 degrees goes to the next steps, and nothing is lost to rounding. How fast the mouse turns, and whether up is down, is set by the player in the
list of keys of a published game, so a script needs no setting for it.

### Loose things

An entity with a `Body3D` falls, rolls, and gives way to whoever walks: a chair, a barrel, a splinter. [Jolt Physics](https://github.com/jrouwe/JoltPhysics) moves it.

```json
"components": {
  "Transform3D": { "position": [2, 0, -4] },
  "MeshRenderer": { "mesh": "chair" },
  "Body3D": { "shape": "box", "size": [0.5, 0.9, 0.5], "offset": [0, 0.45, 0], "mass": 4 }
}
```

It lies still until something touches it (`asleep: false` lets it fall at once). Nobody is stopped by it, and no ray and no camera either, so it can never close a way.

- `entity.body3D?.push({ x, y, z }, spin?)` makes it faster, in metres a second, whatever it weighs. This works on something that `world.spawn` has just made: a bottle that breaks is one thing that vanishes and ten that fly.
- `physics.blast(at, radius, speed, lift?)` throws everything loose around a point: a blow, an explosion.
- `physics.knocks()` are the loose things that were hit in the last step and how hard, for the noise that they make.
- What is loose has no parent and no `Collider3D`. At most 1,024 are in a scene; take splinters away after a while.
- The game becomes 0.94 MB larger to download, once.

### Effects

A hit, sparks, smoke, magic: [Effekseer](https://effekseer.github.io) is a free editor for them. Export one from it as `.efk` (version 1.7 or older) and take it into the project:

```sh
retro32 effect my-game effects/hit.efk
```

That makes an asset `hit` of the kind `effect`, and an atlas for every picture that it uses. A script plays it:

```ts
world.effect('hit', { x, y, z }, { size: 1.2, color: '#ffd8a8' });
const fire = world.effect('fire', torch, { yaw: math.PI / 2 });
fire.move(torch);   // it goes along
fire.end();         // nothing new comes out of it, and what is there burns down
fire.stop();        // all of it is gone at once
```

- One unit in Effekseer is one metre, and one of its frames a sixtieth of a second.
- `yaw`, `pitch` and `roll` are in radians, as everywhere in scripts, and `speed` makes it faster or slower.
- An effect without an end plays until a script ends it. If the oldest one had to make room, its `exists` is `false`: rain that shall go on is then started again.
- Sprites, rings, ribbons and tracks are played, with force fields and animated pictures. Models, sounds, materials and distortion are not; `retro32 effect` says so.
- At most 128 effects play at once, with 6,000 sparks; then the oldest makes room. They belong to 3D scenes and end with the scene.
- They are only to be seen: nothing touches them. The game becomes 0.52 MB larger to download, once.

### Ways through a scene

`physics.path3D(from, to)` needs a surface to walk on. `retro32 navigation <folder> --scene <id>` makes it with [Recast](https://github.com/recastnavigation/recastnavigation) out of the colliders of a 3D scene and
writes it into the scene. `--radius`, `--height` and `--step` say who walks there (0.35, 1.8 and 0.35 m when they are left out), and `--area x,z,x,z` takes only a part of a large place. Without `--scene` the
command does it again for every scene that has a surface, as it was asked for the last time; `retro32 check` says when something has been moved since.

- Not part of it: triggers, whoever has a `CharacterController3D`, and what has the tag `moves` (a tram, a door that a script opens).
- The way goes from corner to corner. Walk towards `points[1]`, and on to the next one when you are near it.
- Look for a way a few times a second and not in every step: a search costs far more than a ray.
- `reaches` is `false` when there is no way; then it ends as near as one can come. Jumps are not part of a way.

## Variables

What the game remembers is declared in the project, by name, with a type and,
if wanted, a value at the start and a sentence that says what it is for:

```json
"variables": [
  { "id": "coins", "type": "int", "start": 0, "min": 0, "max": 99 },
  { "id": "has_key", "type": "bool", "start": false, "label": "The key from the well" },
  { "begins": "met_", "type": "bool" }
]
```

Types are `int`, `number`, `bool`, `text`, `list` and `any`. A number stays
between `min` and `max`. `begins` declares a family: every name that begins
like this, for scripts that put names together. `keep` says what becomes of it
when the game ends: `saved` is a part of the saved game (so it is when nothing
is said), `always` stays in a new game too, like a best score, and `never` is
kept by nothing. The Variables list in the
editor writes the declarations, and so do the commands `variable.set`,
`variable.rename` and `variable.delete`; renaming one changes the dialogues and
the scripts that use it. A project may declare up to 4,096.

A script that names a variable nobody has declared does not compile
(`RETRO32-1009`), and the message names the line and the nearest declared name.
A name that the script puts together while the game runs is looked at then: the
script stops with the name in its error. A value of another type is refused the
same way.

`Entity` objects are handles. Hold on to the entity, not to numbers you read
from it, and check `alive` before using one you kept across steps.

## What scripts cannot do

There is no clock, no unseeded randomness, no network, no storage and no DOM;
the same inputs must always give the same game. The compiler refuses these with
a stable code and says what to use instead:

| Code | Refused | Use instead |
|---|---|---|
| `RETRO32-1001` | `Date`, `performance`, `Intl`, `eval`, `Function`, `Promise`, `fetch`, `XMLHttpRequest`, `WebSocket`, `localStorage`, `indexedDB`, `crypto`, `navigator`, `setTimeout`, `window`, `document`, `Worker`, `postMessage` and the other browser names | `time.tick`, `time.seconds`, `vars`, `rng`, an `onUpdate` that does the work |
| `RETRO32-1002` | `Math.random`, `Math.sin`, `cos`, `tan`, `atan2`, `sqrt` and the other `Math` functions whose results differ between engines (`pow`, `exp`, `log`, `hypot`, ...) | `rng.float()`, `math.sin`, `math.sqrt`, multiplication |
| `RETRO32-1003` | An import of something that is neither `"retro32"` nor a script of the project, or scripts that import each other in a circle | `import { … } from './name'` |
| `RETRO32-1004` | The `**` operator (it maps to `Math.pow`) | multiply |
| `RETRO32-1005` | Top-level `await` | |
| `RETRO32-1006` | `import()` | |
| `RETRO32-1007` | `async` functions of any kind (callbacks, helpers, arrows): nothing in the engine is asynchronous, and what follows an `await` would run after the frame, at a time that differs from run to run | do the work in the callback |
| `RETRO32-1008` | No default export that is a class extending `Behavior`, in a file that is not code for others either | |
| `RETRO32-1009` | `vars.get`, `vars.set` or `vars.delete` with a name that the project does not declare | declare it (the message offers it in the editor), or the name it was meant to be |
| `RETRO32-1010` | `let` or `var` at the top of a script that others import: each of them has its own copy | `vars`, or a `const` |
| `RETRO32-1020` | A file over 256 KiB, a compiled script (with all that it imports) over 512 KiB, or all scripts over 2 MiB, or more than 256 scripts | |
| `RETRO32-1021` | A script path that does not look like `scripts/name.ts` (lower-case letters, digits, `-` and `_`), or an asset id that is not lower-case letters, digits, `-` and `_` (at most 64 characters): the id becomes a file name and a URL | |
| `RETRO32-1030` | The bundler failed | read the message |
| `RETRO32-1040` | The editor's checker could not run (its Worker failed or did not answer), so the script was saved without being checked | change the script again, or reload the page |

Type errors keep the TypeScript code (for example `TS2304`) and appear in the
same `file:line:column` form. The compiler's checks are advice given early;
the Worker removes the same things at run time, so a script that gets past the
compiler still finds them gone. Two exceptions, which only a script that was
not compiled by this compiler can use: promises (the Worker's own code needs
them) and `import()` of other compiled files of the runtime origin (its
policy allows everything under `/game/`). Neither can change the world, since
the API refuses calls outside a callback, but a promise reaction runs after the
frame's steps, and a frame has a different number of steps from run to run, so
**a game that relies on one is not deterministic** and its replays will not
match. See "What is not enforced" in the [security model](security-model.md).

Freezing the language has one side effect: assigning to a property that an
object inherits (`obj.toString = f`) throws. Define methods in classes or
object literals instead.

## Limits

| Limit | Value |
|---|---|
| Engine calls in one step | 20,000 |
| Time of one step's callbacks | 250 ms (checked between callbacks) |
| The page waits for the Worker | 1.5 s per frame, 10 s while loading |
| Live entities | 20,000 (`world.spawn` returns `undefined` beyond it and logs a warning) |
| Spawns in one step | 1,000 (same) |
| Game variables | 4,096 declared ones; names like identifiers of up to 32 characters (not `tick` or `scene`) |
| Log lines | 200 a second, 500 characters each |

A script that goes over a limit or throws stops the game with its position, as
`file:line:column`, the callback and the entity: for example
`limit error at scripts/adv-call-flood.ts:3:93 in onUpdate (entity 2)`.

## Trying a script

- `pnpm build` compiles every project's scripts into `dist/runtime/game/<id>/`
  and `pnpm serve` serves the games page at `http://127.0.0.1:8032/play.html`
  (and the runtime on `http://localhost:8033`).
- **Hot reload:** edit the script, run `pnpm build:scripts`, then choose
  **Reload scripts** on the page. Entities, variables and the world are kept;
  the old behaviors get `onDestroy`, new ones are created and get `onStart`
  (their fields start from scratch). The page marks the run as changed, because it can no longer be
  replayed from its inputs. A script that does not load changes nothing; one
  that fails while running stops the game with a position; fix it and reload
  again.
- **Tests:** `tools/src/script-test-kit.ts` builds a small project with
  scripts and runs it in Node through the same host and core that the Worker
  uses (see `tools/src/scripts-host.test.ts` for examples). Replays
  (`tests/replays/*.json`) record the state hash every 60 steps; the scripted
  hashes are in each file's `scripted` section, and `pnpm replay:wasm` checks
  them.

## Determinism rules of thumb

- Take every number from `time`, `input`, `rng` and the entities. Do not keep
  the only copy of something that matters in a class field.
- Do not use `Promise` or `async`: the compiler refuses them, and a promise
  reaction runs after the frame's steps, at a point that differs from run to run.
- Do not rely on object key order of anything but your own literals, or on the
  order of `world.withTag` beyond what it documents (it is by entity number).
- Hot reload and `Reload scripts` never happen in tests or replays; a game
  that was hot-reloaded cannot be replayed from its inputs.
