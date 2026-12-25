# 0038: The game decides what is heard, the page plays it

- Status: accepted; long files are played in pieces since [0043](0043-long-music-in-pieces.md)
- Date: 2026-12-24

## Context

The engine had no sound. The architecture document asks for Web Audio in the browser, commands and deterministic playback state in the core, music, volume groups, places in 3D and 2D,
and long music that is streamed "where practical". The product brief adds crossfades, loops, sounds that go with animations and dialogues, and says that audio belongs into the engine from
the beginning. Three things shape every answer: scripts run in a Worker that has no loudspeaker, a game must run the same without any page (tests, agents), and a browser starts no sound
before the player has pressed something.

## Decision

1. **The core keeps a list of what is heard.** `sound.rs` holds up to 32 voices with their place in the sound, their loudness and the side they come from, worked out anew in every step
   from the active camera. The page gets the whole list, and only when something in it has changed; it compares it with what is playing. There are no "start" and "stop" messages that can
   get lost, come twice or arrive after a pause.
2. **What is heard does not count in the state hash.** It follows the same steps and is the same in every run, but a game that gets a sound keeps its recorded games. Where scripts can read
   a sound (`playing`, `time`) and act on it, the difference shows in what they do. The random part of a pitch (`vary`) comes from the number of the voice and not from the game's random
   numbers, for the same reason.
3. **Sounds are assets of the kind `sound`.** Either a file (WAV, MP3, OGG) or a recipe: `builtin:tone` (up to eight layers of simple waves) and `builtin:tune` (instruments and tracks in
   notes). A recipe is a part of the project file, a few hundred bytes long, needs nobody's licence, and people and agents can change it like any other part. The page makes the sound from
   it. This is what consoles of that time did, and it lets the example games have sound without a single file.
4. **Files say how long they are** (`seconds`), because the core never sees them. The import measures it.
5. **Music and ambience are tracks**, one sound each, which go over into the next one. A scene names its music; the same music in the next scene goes on without a break.
6. **Sounds start without a script** where they can: `SoundSource` gives an entity a sound of its own and ties sounds to the events of its animations, a story has steps for sound and
   music, and a character can have a voice that is heard while the words are written.
7. **Limits**: 32 voices, four of one sound at a time and two in one step. When it is full, the oldest sound that would end by itself gives way; music and loops do not. A loop that is too
   far away to be heard takes no voice.

## Formats

| Format | Plays in | Use it for |
|---|---|---|
| Recipe | everywhere (it is made in the page) | effects, chip music, anything that should stay editable |
| WAV | everywhere | short effects: no delay, no loss, but 5 to 10 times as large |
| MP3 | everywhere | music and speech; a short gap at the seam of a loop, because the format pads its beginning and end |
| OGG (Vorbis, Opus) | Chrome, Edge, Firefox; Safari from 18.4 | music that loops without a gap |

## Consequences

- Sounds are decoded as a whole and kept in memory up to a limit (three minutes in stereo take about 46 MB). Files of 20 seconds or more no longer are ([0043](0043-long-music-in-pieces.md)).
- The list is worked out once for each step, so a sound can begin up to one step (17 ms) and one frame after what causes it.
- Safari before 18.4 cannot play OGG. The import says so.
