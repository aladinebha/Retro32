# Cinematics: scenes that play by themselves

A cinematic belongs to one scene and directs what is in it: the camera, who moves, what is said and heard, what is seen, the light, and what the game is told. While one plays, the game waits:
nobody steers, and the scripts of the scene do not run in every step. Why it is built this way: [ADR 0052](adr/0052-cinematics-and-skipping.md); the timeline:
[ADR 0053](adr/0053-one-timeline.md).

Two of the games that you can start from have one: in *Moon Under the Hill* the toad tells how the moon fell, and in *Where the Wind Sleeps* Ama shows where the wind has gone.

## Making one

**Animate**, then **New cinematic**. The picture shows the scene as the player sees it, and below it stands the timeline.

1. **Add a track** for what shall happen. The first one is mostly the camera.
2. Press the ruler where it shall happen, or go there with the arrow keys.
3. For a camera or somebody who moves, drag in the picture: that writes down the place at this moment. The wheel, or two fingers, go nearer. For everything else there is a button that adds a line, a
   sound or a change.
4. What is chosen has its exact numbers and words on the right. On the timeline it can be moved, and lines can be made longer at their end.

Space plays and stops. The comma and the full stop go to what comes before and after, Alt with an arrow key moves what is chosen by one step, and Delete takes it away. **In the game** plays the game from
this cinematic.

## Letting it play

- When the scene begins: **Plays when the scene begins** (`opens`). With **Only once** it needs a variable that is true or false, and it is set at the end.
- In a dialogue: `[cinematic the-moon-falls]`. The dialogue goes on after it.
- In a script: `cinematics.play('the-moon-falls')`.

## The tracks

| Track | What is on it |
|---|---|
| Camera | Shots, one after the other. A shot begins with a cut, or goes over from the one before in some seconds (`blend`). Its keys are places on its path. It can shake, lean to one side, and be seen from a thing that moves (`follow`). `back` is how long the picture takes to go back to the camera of the game. In a 2D + 3D game each view has its own camera track |
| Something moves | Places, turns and sizes of one thing |
| Somebody plays a clip | The movements of a character, or the clips of a sheet |
| Words | Lines on a text of the scene. The first time a text for subtitles is made. Somebody can say them (`who`), and the name can stand on a text of its own (`speaker`) |
| Sound and music | Sounds, from somewhere or everywhere, and another music or ambience. Without a sound, music goes silent |
| Something appears | A thing is seen, or it is not |
| Light and look | Fade, glow, grain, dark corners, fog, and the colours of the light, the background and the fade |
| Events | Scripts are told something, a variable is set, or something is added to it |

A project can have 64 cinematics of up to ten minutes, each with 32 tracks of up to 500 parts.

## Skipping

The first press only shows what was chosen as **Says how to skip**; a second press within three seconds skips. Whoever skips goes on in the same world as whoever has watched: every variable is set,
every event is told, and everybody stands where the cinematic leaves them. **Can be skipped** can be taken away.

## What stays after it

What a cinematic changes stays as it is at its end: who stands where, what is seen, the light and the look. Only the camera goes back to the one of the game. So a cinematic that makes it night has a
last key that makes it day again, and a thing that is only there for the cinematic is made unseen on its last moments.

## For scripts and agents

Every script can hear what happens, also when somebody skips: then everything comes at once, in its order.

```ts
onCinematicEvent(name: string, cinematic: string) { /* an event on a track */ }
onCinematicEnd(cinematic: string) { /* watched or skipped */ }
```

`cinematics.playing` tells which one plays and where it is, and `cinematics.skip()` ends it. Agents use `cinematic.create`, `cinematic.setTrack` (a whole track at once), `cinematic.update`,
`cinematic.get`, `cinematic.list`, `cinematic.removeTrack` and `cinematic.delete` ([commands.md](commands.md)):

```json
{ "id": "the-moon-falls",
  "track": { "id": "camera", "type": "camera", "back": 0.6,
    "shots": [
      { "time": 0, "keys": [{ "time": 0, "centre": [336, 110], "zoom": 1 }, { "time": 2.4, "centre": [336, 46] }] },
      { "time": 2.8, "shake": { "strength": 4 }, "keys": [{ "time": 0, "centre": [336, 46], "zoom": 1 }] }
    ] } }
```

All times are seconds from the beginning of the cinematic; only those of a camera's keys count from their shot.

## Not there yet

A cinematic inside another one, playing slower or faster, a choice of the player for how large subtitles are, subtitles in several languages, and paths that are drawn in the picture.
