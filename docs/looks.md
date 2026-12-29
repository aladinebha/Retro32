# Looks: how a scene looks

One scene can look like a Game Boy, like a PS1, or modern. That is a choice of the game, and each scene can make another one. Nothing in the scene has to be changed for it, and nothing in the
game plays differently. Why it is built this way: [ADR 0051](adr/0051-looks-lamps-and-particles.md); how fine pictures are: [ADR 0050](adr/0050-how-fine-a-picture-is-drawn.md).

## Three looks to start from

| Look | What it does |
|---|---|
| `modern` | as fine as the window, smooth textures, light on every pixel, soft shadows, smooth edges |
| `ps1` | coarse pixels, textures that swim, corners that jump, few colours in a pattern |
| `game-boy` | coarse pixels in four greens |

New projects begin with `modern`; in a 2D game the pixels of pictures stay sharp in it. Projects from before say nothing about looks and stay as they were.

In the editor, select nothing or a scene: the Inspector has **Look** for the game and for the scene, and below it every part. **Game look** over the scene view switches between how the game will
look and a plain view. Agents use `look.list` and `look.set`:

```json
{ "scene": "attic", "look": { "preset": "modern", "grain": 0.15, "vignette": 0.4 } }
```

## The parts

A part that is given beside a preset is changed after it. A scene that says something about its look says only what is different from the game.

| Part | Values | For |
|---|---|---|
| `output` | `pixels`, `window` | the pixels of the project, made larger; or as fine as the window, with as many lines as the player's computer draws in time (600 to 2,160) |
| `lines` | 16 to 2160 | 3D: how many rows of pixels, for `pixels` |
| `textures` | `sharp`, `smooth` | 2D and 3D. Smooth ones also stay clear where they are seen aslant, as a street is that runs away from the camera |
| `antialias` | yes, no | 3D: edges without steps |
| `lighting` | `vertex`, `pixel`, `unlit` | 3D |
| `shadows`, `shadowDistance` | `off`, `hard`, `soft`; metres | 3D: shadows of the sun. A smaller distance is finer |
| `fog` | yes, no | 3D: the fog of the scene |
| `vertexSnap`, `affine`, `colorBits`, `dither`, `ditherStrength` | numbers, 0 is off | 3D: the marks of old consoles |
| `palette` | 2 to 32 colours, or none | the only colours of the picture, by brightness or the most similar ones |
| `glow`, `glowThreshold`, `glowSize` | 0 to 4, 0 to 1, 0 to 0.25 | bright parts shine over what is around them |
| `grain`, `vignette` | 0 to 1 | film grain, dark corners |

Glow and dark corners do not touch what stands on the screen, so texts stay clear. Grain, palettes and fades are for the whole picture.

## Lamps

An entity with `Light` and `"kind": "lamp"` shines from where it is. It has a `range`, a `color`, an `intensity`, and in 3D a `cone` for a torch.

- **In 3D** lamps add to the sun. The sixteen nearest to the camera shine, and eight on a phone; the last of them shine less, so a long street of lamps ends softly. What stands in the way of a lamp throws a shadow, up to nine metres long, when it is in the picture itself (not in the quality `light`).
- **In 2D** a lamp can be seen where the scene is dark: set the `light` of the scene to a colour such as `#202840` for a night. Up to 256 shine at once.

**Add, Lamp** in the editor does both.

## The shade, and the sky

The sun has two colours: `color` for what it shines on, and `ambient` for the shade. With a third one, `ground`, the shade is no longer the same from all sides: what looks up has `ambient`, the colour of
the sky, what looks down has `ground`, the light that a street throws back, and a wall has half of both. An evening with a blue sky over a warm street, for example:

```json
"Light": { "direction": [0.2, -0.3, -1], "color": "#ffb070", "ambient": "#5a6a80", "ground": "#6a4a38" }
```

Balconies, arches and faces get their form from it, also where no lamp is. Left out, everything is as it was.

A sky is a large ball around the scene with a picture on its inside: `"unlit": true`, and `"fog": false`, so that the fog of the scene does not reach it. Houses then fade into the fog and still stand
in front of the clouds.

## Surfaces, wind, and light in the air

A `MeshRenderer` says what its surface is like, each with a number from 0 to 1:

| Field | What it does | For example |
|---|---|---|
| `relief` | the dark parts of the texture lie lower, and light shows it | paving 0.8, a carved wall 0.6 |
| `gloss` | lamps, the sun and the sky leave lights on it | plaster 0.2, wet stone 0.5, paint 0.8 |
| `metal` | those lights have the colour of the thing | iron 0.6, bronze 0.8 |
| `sway` | the wind moves it, more the higher a part is | trees 0.5, flags 1 |
| `edge` | a thin light runs along its edge | a figure in a dark place 0.4 |

All but `sway` need `lighting: pixel`. They use the texture that is there, so nothing else has to be drawn or loaded. A wet ground also stands in the low parts of a picture with relief.

### A fine picture over a large one

A picture that covers a whole house is blurred for whoever stands in front of its wall. A texture can therefore have another one laid over it, its `detail`:

```json
{ "id": "house", "kind": "texture", "source": "assets/house.png", "detail": { "texture": "plaster", "size": 1.2, "strength": 0.7 } }
```

`size` is how many metres the fine one covers, on every side of a thing, and `strength` how much of it is seen (0 to 1). It makes the texture brighter and darker and does not change its colour, and from far
away nothing is seen of it. A surface with `relief` gets the depth of the fine picture too. One small picture of plaster is enough for all houses. Good ones are grey, repeat without an edge, and have no
large marks: plaster 1 to 2 metres, cut stone 1.5 to 3, concrete 1.5, wood 1. One with joints puts them on everything that the texture is on, also on a door.

In the editor it is under **Close up** of a texture; agents use `asset.update` with `detail`, and `"detail": false` takes it away. It is not drawn in the quality *low*.

Of a thing with an `edge`, what shines by itself (`glow`) shines there and hardly in its middle. A script that raises `glowStrength` for a moment makes a figure flash, and the player sees that a blow
is coming.

`blend` says that a thing can be seen through:

| `blend` | What it does | For example |
|---|---|---|
| `"glass"` | it lies over what is behind it, as much as its `tint` and its texture are solid | a window, a wall of water, a ghost |
| `"light"` | it is added to what is behind it, and never makes anything darker | a beam, a magic circle, a warning on the ground |

Such things are drawn after everything else, the far ones first. They throw no shadow, and one that lies inside another one cannot be put in order, so keep them simple. What the wind moves cannot
have an edge or be seen through.

`haze` in the environment of a 3D scene is light that hangs in the air: a glow around the lamps, and towards the sun. Where the sun throws shadows, its rays are seen between them.

Surfaces with `relief` also get darker corners and shade where things touch. A published 3D game finds out by itself how much the computer draws in time: when pictures come too slowly it takes
fewer lines, then leaves the fine work out, and it tries for more again when there is room. Nothing changes in the game itself. A player can also choose under **Picture**: *Light, for phones*, *Normal* or
*Top, for a strong graphics card*, and then it stays so. A `runtime.screenshot` is always drawn with *Top*.

A scene with fewer lines than the window is enlarged along its edges, so they stay lines and do not become stairs. Texts, bars and buttons are drawn over it afterwards, as fine as the window is: with `output: window` they look
the same in every quality. Grain lies under them then ([ADR 0083](adr/0083-few-lines-shown-well.md)).

## Particles

`ParticleEmitter` lets go of small pictures that fly and vanish. Eight are ready: fire, smoke, sparks, magic, dust, snow, rain and leaves (**Add** in the editor, or `particles.add`), and every
number can be changed. At most 1,000 of one emitter and 4,000 in a scene. They are only to be seen: what must be hit is an entity.

## After the rain

A 3D scene can have a wet ground (`environment.wet`, **Wet ground** in the Inspector, or `look.set` with `wet`). It is darker and mirrors what stands on it: clearly in puddles, and on the stones
between them drawn out into streaks, as lamps in a wet street are.

```json
{ "scene": "avenue", "wet": { "height": 0, "strength": 0.7, "puddles": 0.4, "streaks": 0.5, "ripples": 0.2 } }
```

Everything that looks up and lies within 0.3 m of `height` is wet, so a scene has one wet level and no wet stairs. Puddles are where a pattern in the world says; what covers how much of the
ground is `puddles`. Dark joints in the texture of the ground mirror less than its stones.

### Another place in a puddle

A flat mesh with `"otherSide": "window"` lies on the ground, a centimetre above it so that the two do not fight, and shows another place where a puddle would show this one. Things with
`"otherSide": "part"` are that place: they stand where they are, in the same scene, and are seen in windows and nowhere else. Put an old wall where the new house is, and the puddle has a memory.
A texture of the window that fades out at its edges (between half and fully solid) makes the edge of the puddle soft.
In the editor, switch **Game look** off to see and move the things of the other side; with it on they are only in the puddle, as in the game.

## What shines by itself

`glow` of a `MeshRenderer` is a second texture, laid on like the first one, that says what shines: lit windows, a screen, embers. Black shines not at all. It is as bright at night as by day, and lights
nothing around it; a lamp in front of it does that. With `glowStrength` above 1.5 or so the `glow` of the look goes round it.

## Trails

`Trail` leaves a ribbon behind a line of the entity, from `from` to `to`: put it on a blade, with its two ends, and a blow is seen. It lasts `seconds`, is brightest at `to` and at the newest
end, and adds light unless `blend` is `alpha`. `playing` switches it on and off, so that only a blow has one.

## Between scenes

`"fade": { "seconds": 1, "color": "#000000" }` of the game or of a scene is how the game comes into a scene: the old one goes into the colour, and the new one comes out of it. The player cannot act
while the old one goes.

## In scripts

```ts
world.look.glow = 1.2; // also grain, vignette, fade, fadeColor
world.environment.light = 0x182040ff; // night falls in a 2D scene
this.entity.light!.intensity = 0.8 + rng.float() * 0.4; // a torch flickers
this.entity.burst(20); // sparks, from its ParticleEmitter
world.environment.wetness = 0.5; // it begins to rain in a 3D scene
this.entity.mesh!.glowStrength = 0; // the light in the windows goes out
blade.trail!.playing = true; // for as long as the blow lasts
sun.light!.ground = 0x602010ff; // something under the street begins to burn
```

A scene begins again with what the project says. Numbers from `rng` belong to the game, so a torch that flickers with them is the same at every replay.

## Near and far away

`"range": [0, 40]` in a `MeshRenderer` draws a thing only within 40 metres of the camera. Two things in the same place, a tree with all its leaves for `[0, 40]` and a simple one for `[40, 300]`, are one tree that is cheap from far
away; cups on a table with `[0, 25]` are left out where nobody could see them. The change is not faded, so choose a distance at which both look alike.

## How much it costs

It was timed only with programs, on a computer without a graphics card: there `modern` took about six times as long as `ps1`. That says little about a phone. Shadows, smooth edges and glow are the dearest parts, because the scene or the picture is
drawn again for them. A wet ground draws the scene once more in half its size, and a window to the other side draws that side too. A published game with the measuring page (`retro32 publish --measure`) times each look on your own device, also the modern one without these three.

## What is not there

Shadows of lamps from things that are not in the picture, mirrors that are not a flat ground, blur by distance or movement, the curved glass of an old television, and textures that say how rough or shiny something is.
