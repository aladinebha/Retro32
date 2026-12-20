# Formats used by the runtime, replay and test commands

Everything here is plain JSON. A replay and a test are files in the project
folder; a person can read and edit them, and both are checked when written.

## Inputs

A game is advanced in **ticks** (fixed steps; 60 a second unless the project says
otherwise). Time is never wall-clock time: the same inputs from the same start
give the same game.

`runtime.step`, `test.write` steps and `replay` files describe inputs the same way:

```json
{ "ticks": 30, "move": [127, 0], "look": [0, 0], "buttons": ["jump"] }
```

- `move` and `look` are two whole numbers from -127 to 127 (x then y; right and up
  are positive). In 3D, `move` y positive walks towards -z.
- `buttons` names button actions of the project (`settings.input.actions`;
  `runtime.status` lists them).
- `sequence` is a list of such items run one after the other (at most 500 items);
  use it instead of `ticks` with inputs. A call may run at most 5,000,000 ticks.
- `until` (a list of conditions) stops the call as soon as all hold, checked every
  `every` ticks (default 10, so the game may run up to `every - 1` ticks past the
  moment it became true; use `every: 1` to stop on the tick); `stoppedBecause` says
  why a call ended: `ticks`, `condition`, `failure` (a script failed; the game stays
  readable) or `time` (`maxMs` reached; call again to go on).

## State

`runtime.state` returns the game status (the tick, the scene and the game variables as one
object, for example `{"tick": 453, "scene": "main", "won": true, "collected": 5}`), the game variables
(`vars`) and entities with their components, chosen by `ids`, `name`, `tag` or
`has`, narrowed with `fields`, paged with `limit` and `after`. The answer is capped
at 60,000 characters; what does not fit is named in `omitted`. It also returns the
trigger and animation events since a tick. `runtime.snapshot` keeps a named copy
(up to 8; optionally filtered) and `runtime.diff` compares two of them, or one with
the game now: status and variables that differ, entities that appeared or vanished,
and the values that changed (at most 200 entities and 20 values each).

The **state hash** (`hash`, 16 hexadecimal digits) covers entities, components and
game variables; `worldHash` covers entities and components only. Hashes are the same in
the native build, in WebAssembly in Node and in Chrome.

## Conditions

A condition is an object with one subject and, for most, one comparison (`equals`,
`notEquals`, `gt`, `gte`, `lt`, `lte`, or `approx` with `tolerance`):

| Subject | Example |
|---|---|
| a game variable | `{"var": "score", "gte": 3}`; `"path": "/x"` looks inside a list or object |
| a field of the game status | `{"status": "won", "equals": true}` |
| a value of one entity, picked by `id`, `name` or `tag` | `{"entity": {"name": "Hero"}, "component": "Transform2D", "path": "/position/0", "approx": 48, "tolerance": 0.5}` |
| an entity exists or not | `{"entity": {"tag": "boss"}, "exists": false}` |
| a count of entities (by `name`, `tag` or `has`) | `{"count": {"tag": "coin"}, "equals": 0}` |
| the tick | `{"tick": {"gte": 600}}` |
| events | `{"event": {"kind": "enter", "a": 2}, "since": 0, "atLeast": 1}` |
| the hashes | `{"hash": "0123456789abcdef"}`, `{"worldHash": "…"}` |
| a script failure | `{"failed": false}` |

An optional `message` is shown when a condition fails. `runtime.assert` checks a list
and reports each with what was found; a condition that does not hold is a result, not an error.

## Replay files (`replays/<name>.json`)

Saved by `replay.save` from the inputs given since `runtime.run`:

```json
{
  "description": "what it shows",
  "simulation": { "fixedStepHz": 60, "seed": 1 },
  "inputs": [{ "steps": 48, "move": [-112, 60] }, { "steps": 6 }],
  "hashes": [{ "step": 60, "hash": "…" }, { "step": 453, "hash": "…" }]
}
```

`inputs` are runs of equal inputs (each `steps` long). `hashes` hold the state hash every 60
steps and after the last step. `replay.play` starts a fresh game with that seed, gives it the
inputs and compares every hash; the first hash that differs shows that behaviour changed somewhere
between the step before it and that step. Only the steps that hold a hash are compared, so a
deviation that is gone again before the next hash is not seen (a denser mode is in the backlog).
`replay.save` refuses when the project or a script changed since the game started
(start the game again first).

## Test files (`tests/<name>.test.json`)

```json
{
  "description": "what it checks",
  "seed": 1,
  "steps": [
    { "name": "walk north", "ticks": 300, "move": [0, 127], "until": [{ "var": "hits", "gte": 1 }], "every": 1,
      "assert": [{ "var": "hits", "equals": 1 }] }
  ]
}
```

A test starts a fresh game (with the project's seed unless `seed` is given) and runs
its `steps` in order. A step holds inputs for some ticks (`ticks` with inputs, or a
`sequence`), may wait `until` conditions hold within those ticks (otherwise the test
fails), and then checks `assert`. A step without ticks only checks. The first condition
that does not hold fails the test, and the report gives the step, the tick, the
condition, what was found, the game status and the last log lines. At most 500 steps and
50 conditions in a list. The shape, the conditions and the button names are checked when
the file is written (`test.write`).
