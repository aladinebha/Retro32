# Sound

A game made with retro32 has effects, music, ambience, voices and interface sounds. The game decides what is heard, in fixed steps like everything else, and
the page plays it. So tests and agents can ask what is heard although they have no loudspeaker. Why it is built this way: [ADR 0038](adr/0038-the-game-decides-what-is-heard.md);
long music: [ADR 0043](adr/0043-long-music-in-pieces.md).

## Where sounds come from

- **From the engine**: 34 sounds, tunes and ambiences (`sound.presets`; in the editor: Assets, **Add sound**). They are recipes of simple waves and notes, not
  recordings. A recipe is a part of the project, a few hundred bytes long, belongs to nobody else, and can be changed.
- **From your files**: WAV, MP3 and OGG, by dropping them on the editor, with **Choose a sound file**, or with `sound.import`. The editor also takes M4A and FLAC and turns
  them into WAV. Use what you are allowed to use: nothing checks licences for you.

| Format | Good for | Mind |
|---|---|---|
| Recipe | effects, chip music, whatever should stay editable | |
| WAV | short effects | 5 to 10 times as large |
| MP3 | music and speech | loops without a gap if the program that made it has noted the silence at both ends, as LAME does and most programs that use it |
| OGG | music that loops without a gap | Safari before 18.4 cannot play it |

A file has at most 8 MB and 10 minutes. For music, 128 kbit a second is plenty: three minutes are 3 MB then.

## Long music

A file of 20 seconds or more is played while it loads. It is unpacked a few seconds at a time, so a song takes a few megabytes of memory and not 15 for every minute. Nothing has to be set
for that.

- The music and ambience of the first scene are loaded first. Other music is loaded when the game wants it, and begins with its first note, a moment later.
- If the connection is too slow for the music, it waits and goes on where it stopped.
- Loops that begin in the same moment stay together. So one music can have layers: start all of them at once and change how loud each one is.

## How sounds get into a game

| Without a script | |
|---|---|
| Music, ambience and echo of a scene | the scene in the Inspector, or `scene.update` with `sound`. The same music in the next scene goes on without a break |
| A thing that makes a sound: a fire, a fountain | the component `SoundSource`; it gets softer with distance and comes from its side |
| A step, a blow | `SoundSource.on` ties a sound to an event of an animation: `{ "step": "step" }` |
| A story | the steps `[sound bell]` and `[music calm 3]`; a character with a `voice` is heard while the words are written |

With a script:

```ts
audio.play('slash', { at: this.entity });
audio.music('battle', { fade: 0.5 }); // the old music goes, the new one comes
audio.volume('music', 0.4, 1); // softer, within a second
audio.echo(2.4, 0.35); // a cave
```

Five groups (`effects`, `music`, `ambience`, `voice`, `interface`) have a loudness each, for a menu of the game. The player's own volume is the page's and the game
cannot change it.

## Limits

32 sounds at once, four of the same one, two of the same one in one step. When it is full, the oldest one that would end by itself gives way. All sounds that are ready may take 64 MB of
memory together; what was used longest ago is forgotten then, and made or loaded again when it is wanted.

## Testing

```json
{ "event": { "kind": "sound", "b": "hurt" } }
```

asks in a test file whether the sound began; `runtime.state` with `sounds: true` tells what is heard now. Sounds do not count in the state hash, so a game that gets sounds
keeps its recorded games. `tools/src/example-sounds.test.ts` listens to every recorded game of the examples; `pnpm sound:check` plays sounds in Chrome and measures them.

## What is not there yet

There is no recorded speech tied to the lines of a dialogue, no
view of a tune's notes in the editor, and no effects for one group other than its loudness. Only Chrome has been tried. The recipes were measured (pitch, length, loudness, seams of
loops); whether they are nice to hear is for people to say.
