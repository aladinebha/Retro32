# Runtime messages

The messages that cross the three boundaries of the isolated runtime
([ADR 0008](../docs/adr/0008-scripts-in-a-worker-on-an-isolated-origin.md)):

```
shell page (origin A)  <-- postMessage -->  runtime page (origin B, sandboxed iframe)
                                              <-- postMessage -->  script Worker (origin B)
```

The code in `scripting/src/messages.ts` is the definition; this file explains
it, and `scripting/src/messages.test.ts` fails when a message type or field
exists in one and not in the other. Every receiver treats its sender as
untrusted:

- A message is a plain object (a prototype of `Object.prototype` or `null`) with
  a string `type` and exactly the fields listed here. An unknown type, a
  missing required field, an extra field, a wrong type, a number out of range,
  a non-finite number, a string or array over its limit or a buffer over its
  limit makes the message invalid. Only the declared fields are read.
- An invalid message is dropped and counted. A sender that goes on sending them
  is cut off (below).
- The shell and the runtime page also check who sent the message
  (`event.source`, `event.origin`) before they look at it. Text from the other
  side is shown as text, never as markup.
- `seq` ties an answer to the request that asked for it. An answer nobody asked
  for, or a second answer, is a stray message.

| Boundary | Receiver's check | Cut-off |
|---|---|---|
| Page to Worker | The Worker validates; a message that fails is answered with an `error` (`seq` 0) | The page reports that error and stops the game |
| Worker to page | `WorkerPort` validates; limits: 600 unrequested messages a second, 3 stray answers | The Worker is terminated and the game reports a `worker` error |
| Shell to runtime page | The runtime page validates and ignores what fails; commands run one at a time (at most 32 waiting) | none (the shell is the trusted party) |
| Runtime page to shell | The shell validates; limits: 20 invalid messages, 600 messages a second | The frame is removed and the shell says so |

## Page to Worker (`toWorker`)

### `toWorker.init`

First message. Loads the core and the scripts; answered by `ready`.

| Field | Meaning |
|---|---|
| `type` | `"init"` |
| `wasm` | The core's WebAssembly bytes, an `ArrayBuffer` of at most 16 MiB, transferred |
| `project` | The project JSON text, at most 16 MiB |
| `scripts` | Up to 256 compiled scripts: `id` (at most 64 characters), `url` (at most 300; the Worker's policy lets it import only from `/game/` on the runtime origin) or `code` (the compiled script itself, at most 512 KiB, for a published game, whose Worker makes an address of its own for it) and optionally `map` (source map JSON text, at most 2 MiB) |
| `limits` | Optional overrides for tests: `watchdogMs`, `stepBudgetMs`, `callsPerStep` |
| `record` | Optional: what the game kept when it ended last (the `record` of a `frame`), at most 262,144 characters. The core reads it like the file of a stranger, and `ready` says what came of it |
| `begin` | Optional: `"new"` begins the game from the start (the default), `"saved"` where it was saved, and `"wait"` not before a `begin` message: everything is ready then, and the scripts are loaded |
| `jolt` | Optional: Jolt Physics, for a game with loose things: `url`, an address on the runtime origin (`/jolt.js`), or `code`, its text (at most 8,388,608 characters). The Worker imports it before the lockdown |
| `effekseer` | Optional: Effekseer, for a game with effects: `url`, an address on the runtime origin (`/effekseer.js`), or `code`, its text (at most 4,194,304 characters). The Worker imports it before the lockdown |
| `goesOver` | Optional: `true` when another game follows this one. The frame in which a script calls `world.nextGame()` then ends with that step, so that nothing of a new game happens |

### `toWorker.begin`

Begins a game that waits; answered by `begun`. A game begins once: to begin again, a new Worker is started.

| Field | Meaning |
|---|---|
| `type` | `"begin"` |
| `seq` | Request number |
| `goOn` | `true` to go on where it was saved, if it was; `false` to begin from the start |

### `toWorker.frame`

Runs fixed steps and optionally builds a packet; answered by `frame`.

| Field | Meaning |
|---|---|
| `type` | `"frame"` |
| `seq` | Request number, 1 to 2^31 - 1 |
| `inputs` | Eight integers per step (buttons mask, move x and y, look x and y, pointer x and y in picture pixels, pointer state: 0 gone, 1 there, 2 pressed), at most 16 steps |
| `alpha` | Interpolation factor 0 to 1 for the packet; absent means no packet is wanted |
| `near` | Fine things are drawn only from so many times as far as the game says, above 0 to 1; absent means 1 |

### `toWorker.query`

| Field | Meaning |
|---|---|
| `type` | `"query"` |
| `seq` | Request number |
| `what` | `"hash"`, `"worldHash"` or `"status"` |

### `toWorker.inspect`

Asks what the world looks like, between frames, without changing anything. The page that sends it is the host
(the runner of the command layer, a test); scripts cannot send it. The answer is an `answer` whose `value` is a
JSON object of at most 60,000 characters: the entities that the core lists
(`core/crates/engine/src/inspect.rs`), the state hashes, the size of the core's memory, and, if asked for and
if they fit, the game status, the game variables, what is heard and the recent trigger, animation, dialogue and sound events (what does not fit is
named in `omitted`). A question that cannot be answered is answered with an `error` that does not stop the game.

| Field | Meaning |
|---|---|
| `type` | `"inspect"` |
| `seq` | Request number |
| `query` | Object with only these optional members: `entities` (`false` leaves the entities out), `ids` (at most 64 entity ids), `name`, `tag`, `has` (a component name), `fields` (component names to write; `[]` writes none), `after` (continue after this entity id), `limit` (1 to 500), `vars`, `status`, `sounds` (what is heard), `events` (`since` tick and `limit` 1 to 200) |

### `toWorker.reload`

Loads new compiled scripts into the running game between steps (hot reload).

| Field | Meaning |
|---|---|
| `type` | `"reload"` |
| `seq` | Request number |
| `scripts` | As in `init` |

### `toWorker.shutdown`

| Field | Meaning |
|---|---|
| `type` | `"shutdown"` |

## Worker to page (`fromWorker`)

### `fromWorker.ready`

| Field | Meaning |
|---|---|
| `type` | `"ready"` |
| `stepHz` | Fixed steps per second, 1 to 1000 |
| `maxSteps` | Steps one frame may run, 1 to 100 |
| `abi` | The core's ABI version |
| `packetVersion` | Frame packet version text |
| `scripts` | How many scripts were loaded |
| `warnings` | Up to 50 messages of at most 500 characters |
| `record` | Only when `init` had a `record`: `saved` (`null`, or the `scene`, the `point`, which is the name of the thing at which the player comes in, and the `steps` that were played), `problem` (`null`, or an `id`, one of `damaged`, `newer`, `foreign` and `gone`, and a `message` for people) and `notes` (at most 20 sentences about what was in it and is not in the game any more) |

### `fromWorker.begun`

| Field | Meaning |
|---|---|
| `type` | `"begun"` |
| `seq` | The request this answers |
| `goesOn` | `true` when the game goes on where it was saved |

### `fromWorker.frame`

| Field | Meaning |
|---|---|
| `type` | `"frame"` |
| `seq` | The request this answers |
| `tick` | The core's tick after the steps |
| `stepMs` | Time the steps took, in the Worker |
| `packetMs` | Time the packet took |
| `packet` | Optional frame packet bytes, an `ArrayBuffer` of at most 8 MiB, transferred |
| `scene` | Optional: the scene that the game is in, when it came there since the last frame. The page gets the pictures and sounds ready that the scenes after it need |
| `heard` | Optional: what is heard now, when that has changed since the last frame. At most 226 numbers: seconds and amount of the echo, then seven for each sound that plays (its number, the sound's position in the project's assets plus one, seconds played, loudness, side from -1 to 1, pitch, and 1 if it loops plus 2 if it is heard in the echo) |
| `record` | Optional: what is to be kept when the game ends, when that has changed (the saved game, and the variables that are always kept), at most 262,144 characters. Whoever shows the game stores it and hands it in the next time |
| `pace` | Optional: how fast the game wants to go, 0.02 to 4, while a script has asked for another speed than usual with `world.pace()`. Whoever shows the game takes its steps so much further apart, and draws pictures between them |
| `finished` | Optional: `true` when a script has called `world.nextGame()`: the game is over, and the player wants the one that follows |
| `logs` | Up to 100 lines: `level` (`info`, `warn`, `error`), `text` and the `tick` of the step in which the line was written |
| `droppedLogs` | Lines that were left out because of the log limits |

### `fromWorker.answer`

| Field | Meaning |
|---|---|
| `type` | `"answer"` |
| `seq` | The request this answers |
| `value` | Text, at most 64 KiB (the answer to a `query` or an `inspect`) |

### `fromWorker.reloaded`

| Field | Meaning |
|---|---|
| `type` | `"reloaded"` |
| `seq` | The request this answers |
| `scripts` | How many scripts are loaded now |

### `fromWorker.error`

| Field | Meaning |
|---|---|
| `type` | `"error"` |
| `seq` | The request that failed, or 0 for an error nobody asked about |
| `diagnostic` | `kind` (`script`, `api`, `limit`, `load`, `timeout`, `worker`), `message` (at most 2000 characters) and optionally `script`, `file`, `line`, `column`, `callback`, `entity`, `stack` (at most 4000) |

### `fromWorker.log`

Log lines that were not produced by a request (for example while loading).

| Field | Meaning |
|---|---|
| `type` | `"log"` |
| `logs` | As in `frame` |
| `droppedLogs` | As in `frame` |

## Shell to runtime page (`toRuntime`)

The commands of the play page. They are queued and run one after the other.

### `toRuntime.load`

| Field | Meaning |
|---|---|
| `type` | `"load"` |
| `game` | A game id of at most 64 characters (the page accepts lower-case letters, digits and `-`) |
| `record` | Optional: what the game kept when it ended last, as in `toWorker.init` |
| `goOn` | Optional: `true` to go on where it was saved; otherwise the game begins from the start |

### `toRuntime.putGame`

Hands over a game that is not on the server: the project the editor is editing, with its scripts compiled in the
editor's page. The runtime page keeps it (one such game at a time; a new one replaces the old) in a cache of its own
origin that only its service worker reads, and answers with `gamePut`. `load` then plays it like any other game.

| Field | Meaning |
|---|---|
| `type` | `"putGame"` |
| `game` | The game's id: `edit-` and a name of lower-case letters, digits and `-`, 64 characters at most in all |
| `project` | The project file's text, at most 16 MiB |
| `scripts` | At most 256 scripts. Each has `id` (letters, digits, `-` and `_`, at most 64 characters; no two alike), `code` (the compiled module, at most 262,144 bytes, and 1,048,576 bytes in all) and, optionally, `map` (the source map's text, at most 2,097,152 characters, and 8,388,608 in all) |
| `pictures` | Optional: at most 600 picture files that the project's assets name. Each has `source` (the path the asset names: lower-case names under `assets/`, ending in `.png`, at most 128 characters; no two alike) and `data` (the bytes of the PNG file, a `Uint8Array` of at most 17 MiB) |
| `sounds` | Optional: at most 600 sound files, in the same way: `source` (ending in `.wav`, `.mp3` or `.ogg`) and `data` (at most 8 MiB). Pictures and sounds together have at most 256 MiB |

### `toRuntime.pause`

| Field | Meaning |
|---|---|
| `type` | `"pause"` |
| `paused` | `true` or `false` |

### `toRuntime.step`

Runs one fixed step (and pauses first).

| Field | Meaning |
|---|---|
| `type` | `"step"` |

### `toRuntime.speed`

| Field | Meaning |
|---|---|
| `type` | `"speed"` |
| `value` | Time scale, 0.1 to 8 |

### `toRuntime.volume`

How loud the game is for the person who plays. It holds for the games that are loaded later, too.

| Field | Meaning |
|---|---|
| `type` | `"volume"` |
| `value` | 0 (silent) to 1 |

### `toRuntime.restart`

Opens the game that was last asked for again, in a new Worker, in the way in which it was asked for: a game that went on where it was saved
goes on where it was saved last.

| Field | Meaning |
|---|---|
| `type` | `"restart"` |

### `toRuntime.hotReload`

Loads the current compiled scripts into the running game; marks the run as changed.

| Field | Meaning |
|---|---|
| `type` | `"hotReload"` |

### `toRuntime.dump`

| Field | Meaning |
|---|---|
| `type` | `"dump"` |

### `toRuntime.tryOut`

Plays a game that was handed over by itself, as fast as it goes and without sound, each play in a new game and a new Worker. Every play is answered with `played`, and all together with `tried`.

| Field | Meaning |
|---|---|
| `type` | `"tryOut"` |
| `game` | The id that `putGame` named |
| `plays` | At most 8 plays. Each has `name` (at most 128 characters), optionally `save` (what was kept before: the play goes on from there), `holds` (at most 20,000 parts, each with `steps`, `buttons`, `move`, `look` and optionally `pointer`, as in an input of the Worker) and `marks` (at most 32 steps after which the state and a picture are taken) |

## Runtime page to shell (`fromRuntime`)

### `fromRuntime.ready`

| Field | Meaning |
|---|---|
| `type` | `"ready"` |
| `backend` | `webgpu` or `webgl2` (text, at most 64 characters) |
| `diagnostics` | Renderer diagnostics text, at most 8000 characters |

### `fromRuntime.loaded`

| Field | Meaning |
|---|---|
| `type` | `"loaded"` |
| `game` | The game id |
| `name` | The project's name, at most 200 characters |
| `scripts` | How many scripts run |
| `controls` | A description of the controls, at most 1000 characters |
| `abi` | The core's ABI version |
| `packetVersion` | Frame packet version text |
| `record` | What came of the `record` of `load`, as in `fromWorker.ready` |

### `fromRuntime.record`

What is to be kept when the game ends has changed. The shell stores it, and hands it in with the next `load` of this game.

| Field | Meaning |
|---|---|
| `type` | `"record"` |
| `game` | The game id |
| `record` | The text, as in `fromWorker.frame` |

### `fromRuntime.gamePut`

The answer to `putGame`.

| Field | Meaning |
|---|---|
| `type` | `"gamePut"` |
| `game` | The id that was sent |
| `ok` | `true` when the game is stored and can be loaded; `false` when it could not be (too large, no service worker in this browser, the cache refused it) |
| `message` | Why not, in a sentence (empty when `ok`) |

### `fromRuntime.stats`

Sent a few times a second while a game runs. It doubles as the heartbeat: the
shell reports a frame that has been silent for five seconds (twenty while the
frame, or a game it was asked to load, is still loading). The shell draws what it
receives at most ten times a second.

| Field | Meaning |
|---|---|
| `type` | `"stats"` |
| `stats` | `tick`, `hash`, `paused`, `tainted` (scripts were hot-reloaded), `fps`, `droppedMs`, `steps`, `packetBytes`, `stepMs`, `packetMs`, `renderMs`, `passes`, `sprites`, `draws3d`, `speed`, `canvas`, `status` (the game's status text, at most 4,096 characters) |

### `fromRuntime.logs`

Log lines in batches of at most 100, at most ten batches a second.

| Field | Meaning |
|---|---|
| `type` | `"logs"` |
| `logs` | Up to 100 lines |
| `droppedLogs` | Lines left out |

### `fromRuntime.error`

| Field | Meaning |
|---|---|
| `type` | `"error"` |
| `diagnostic` | As in `fromWorker.error` |
| `terminated` | `true` when the Worker was ended, so only a restart helps; `false` when a reload of the scripts may |

### `fromRuntime.paused`

| Field | Meaning |
|---|---|
| `type` | `"paused"` |
| `paused` | `true` or `false` |

### `fromRuntime.dump`

The answer to `toRuntime.dump`. The shell drops one it did not ask for.

| Field | Meaning |
|---|---|
| `type` | `"dump"` |
| `text` | A text dump of the last frame packet, at most 200,000 characters |

### `fromRuntime.played`

| Field | Meaning |
|---|---|
| `type` | `"played"` |
| `game` | The id of the game |
| `name` | The name of the play |
| `steps` | How many steps ran |
| `marks` | At most 32, each with `step`, `hash` (the state's hash) and `picture` (a PNG file in the game's own pixels, at most 8 MiB) |
| `failure` | Optional: the diagnostic of what ended the game |

### `fromRuntime.tried`

| Field | Meaning |
|---|---|
| `type` | `"tried"` |
| `game` | The id of the game |
| `ok` | `true` when every play was tried |
| `message` | Why not, at most 2000 characters |

### `fromRuntime.reloaded`

| Field | Meaning |
|---|---|
| `type` | `"reloaded"` |
| `scripts` | How many scripts are loaded now |
| `ok` | `true` when the new scripts were loaded |
| `message` | Why not, at most 2000 characters |
