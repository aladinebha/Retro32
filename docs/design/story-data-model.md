# Design: story, dialogue, storyboard and cutscene data

- **Status:** a design of Phase 2. Dialogues were built in Phase 6 in another
  form ([ADR 0027](../adr/0027-dialogues.md)); chapters, the storyboard and cutscenes
  are not implemented. The proposal of 2026-12-24 for the direction of the
  product replaces this document if the person approves it.
- **Date:** 2026-12-19

## Goals

1. A game's story can be planned as chapters and scenes, sketched as a
   storyboard and played back before final art exists.
2. Dialogue (lines, choices, conditions, effects) and small cutscenes are
   data the engine plays directly, deterministically, from the fixed-step
   clock, so they replay and test headlessly like the rest of a game.
3. Every piece is versioned, schema-validated project JSON with stable IDs,
   editable through the same typed commands by a person (editor) or an
   external agent (command API, MCP).

Non-goals for the first version: voice acting, lip sync, branching
cinematics with physics, a general programming language for writers.

## Decision: dialogue format

| Option | Licence | Pros | Cons |
|---|---|---|---|
| Ink (inkle) | MIT | Mature writer-friendly language; JS runtime exists | Ink is a programming language with its own runtime state, which would sit outside the engine's state hash; adds roughly a JS runtime of its own; logic in text files cannot be edited as structured data by commands |
| Yarn Spinner | MIT | Popular, readable node syntax | Reference implementation is C#; JS ports are less maintained; same runtime-state issue |
| Small retro32 format (chosen) | ours | Structured JSON validated by the project schema; runs in the Rust core, so it is part of the state hash and replays; every node, line and choice has an ID that commands can address | We write the editor tooling; writers do not get a text syntax at first |

The canonical stored form is JSON. A plain-text authoring syntax (one line
per dialogue line, `->` for choices, in the spirit of Yarn) is a candidate
for the editor phase as an import/export convenience, implemented by us; it
would never be the stored form. No third-party format or parser is adopted,
so no licence review is needed now.

Conditions and effects are data, not code: a closed set of operators on
declared story variables. Anything richer goes through gameplay scripts in
the sandboxed Worker (Phase 3), which can read and set the same variables
through the API.

## Data model

All of this lives under a new top-level `story` object in `project.json`
(schema version 1, additive), or in `story/*.json` files once the project is
split into several files (section 23 layout). IDs follow the existing pattern
`^[a-z][a-z0-9-]{0,63}$` and are unique within their kind.

```jsonc
"story": {
  "variables": [
    { "id": "has-key", "type": "bool", "default": false },
    { "id": "coins", "type": "int", "default": 0, "min": 0, "max": 999 },
    { "id": "mood", "type": "enum", "values": ["calm", "angry"], "default": "calm" }
  ],
  "chapters": [
    {
      "id": "ch1", "title": "The Garden",
      "entry": "intro",
      "sequences": [
        { "id": "intro", "scene": "garden", "cutscene": "intro-pan", "dialogue": "elder-hello",
          "next": [ { "to": "explore" } ] },
        { "id": "explore", "scene": "garden",
          "next": [ { "to": "gate", "when": { "var": "has-key", "eq": true } } ] },
        { "id": "gate", "scene": "gate", "next": [ { "to": "ch2/start" } ] }
      ]
    }
  ],
  "dialogues": [ /* see below */ ],
  "cutscenes": [ /* see below */ ],
  "storyboards": [ /* see below */ ],
  "strings": { "en": { "elder.hello": "Welcome, traveller." } }
}
```

### Chapters and flow

- A **chapter** groups **sequences** (story scenes). A sequence names the
  engine scene it plays in (`scene`, an existing scene ID) and optionally a
  cutscene to run on entry and a dialogue to open.
- `next` lists outgoing edges in priority order; the first edge whose `when`
  holds is taken when the sequence ends (its cutscene and dialogue finished,
  or a script calls `story.finishSequence()`). An edge without `when`
  always holds. `to` may point into another chapter as `chapter/sequence`.
- The flow view in the editor is a graph of sequences and edges; branches
  and merges are just edges.

### Dialogue

```jsonc
{
  "id": "elder-hello",
  "speakers": { "elder": { "name": "elder.name", "portrait": { "atlas": "faces", "frame": 2 } } },
  "start": "n1",
  "nodes": [
    { "id": "n1", "speaker": "elder", "text": "elder.hello", "next": "n2" },
    { "id": "n2", "speaker": "elder", "text": "elder.ask",
      "choices": [
        { "id": "c1", "text": "player.yes", "next": "n3", "effects": [ { "set": "mood", "value": "calm" } ] },
        { "id": "c2", "text": "player.no", "next": "n4", "when": { "var": "coins", "gte": 5 } }
      ] },
    { "id": "n3", "speaker": "elder", "text": "elder.thanks", "event": "give-key",
      "effects": [ { "set": "has-key", "value": true } ] },
    { "id": "n4", "speaker": "elder", "text": "elder.later" }
  ]
}
```

- A node shows one line (`text` is a string key; inline text is allowed for
  prototypes) and then either follows `next`, offers `choices`, or ends.
- `when` uses a closed operator set: `eq`, `ne`, `lt`, `lte`, `gt`, `gte` on
  one variable, combined with `all`, `any`, `not`. `effects` use `set`,
  `add` (ints, clamped to the declared range) and `toggle` (bools).
- `event` emits a named event that gameplay rules or scripts receive in the
  same step, in the documented event order (sorted, deterministic).
- Advancing and choosing are inputs: the `confirm` action advances, `move`
  selects a choice, or a command (`dialogue.choose`) selects one by ID. The
  core never reads the wall clock; text reveal speed is in characters per
  step.

### Cutscenes (timeline)

```jsonc
{
  "id": "intro-pan", "duration": 4.0, "skippable": true,
  "tracks": [
    { "target": 1, "property": "position", "keys": [[0, [0, 5, 14]], [4, [0, 3, 8]]], "ease": "linear" },
    { "target": 2, "property": "clip", "keys": [[0, "idle"], [2.5, "wave"]] }
  ],
  "events": [ { "time": 1.0, "type": "dialogue", "dialogue": "elder-hello" }, { "time": 3.5, "type": "emit", "name": "pan-done" } ]
}
```

- Tracks reuse the Phase 2 animation clock semantics (`AnimationPlayer`):
  times in seconds converted to fixed steps, keys interpolated linearly or
  held, values as offsets or absolute values per property kind. New
  property kinds: camera follow/target, sprite clip, visibility, text box.
- A running cutscene can lock player control (controllers `enabled = false`)
  and restores it on end or skip.

### Storyboards

```jsonc
{
  "id": "ch1-board", "sequence": "intro",
  "panels": [
    { "id": "p1", "image": { "atlas": "sketches", "frame": 0 }, "caption": "Hero arrives at dusk",
      "camera": { "position": [0, 5, 14], "lookAt": [0, 1, 0] }, "duration": 2.0, "notes": "slow push-in" },
    { "id": "p2", "image": { "atlas": "sketches", "frame": 1 }, "dialogue": "elder-hello/n1", "duration": 3.0 }
  ]
}
```

- A panel is a shot: a still image (sketch atlas frame or placeholder
  sprite), an optional camera, caption, notes, duration and an optional
  dialogue node.
- The storyboard plays as an automatic slideshow cutscene, so a chapter is
  playable before its scene is built. "Convert to cutscene" turns panel
  cameras and durations into timeline keys in the editor.

## Engine and determinism

- Story state (current chapter and sequence, dialogue node, cutscene time,
  variables, a seeded choice of random lines if any) is part of the
  simulation state and of `Engine::state_hash`.
- Story systems run inside `Engine::step` after game rules and before
  cameras, so a cutscene's camera keys win over follow cameras in that step.
- Saves are the story state plus the world state; replays work unchanged.

## Commands (Phase 4)

Examples of typed commands the editor and agents share:
`story.chapter.create`, `story.sequence.link`, `dialogue.node.add`,
`dialogue.choice.add`, `cutscene.key.set`, `storyboard.panel.add`,
`story.variable.declare`, `story.play` (start at a sequence, for testing),
`dialogue.choose`. Each validates against the schema and returns the
affected IDs.

## Validation rules (schema and semantic checks)

- Every reference resolves: scenes, sequences (including `chapter/sequence`),
  dialogues and nodes, cutscenes, entity IDs in tracks, atlases and frames,
  string keys in at least the default locale.
- Variables are declared before use; `set` values match the variable type;
  ints stay within `min`/`max`.
- Every dialogue node is reachable from `start`; choice IDs are unique within
  a node; at least one sequence in each chapter is reachable from `entry`.
- Cutscene key times increase and lie within `duration`.

## Open questions

- Localisation format beyond flat string tables (plural rules, variables in
  lines).
- Whether storyboard sketches need a simple in-editor drawing tool or only
  image import (asset pipeline phase).
- Text box rendering: a `UI_OVERLAY` pass (specified, not implemented) or
  HUD sprites with the bitmap font, as the sample games do today.
