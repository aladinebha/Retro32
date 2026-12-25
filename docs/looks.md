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
| `output` | `pixels`, `window` | the pixels of the project, made larger; or as fine as the window (1,440 lines at most) |
| `lines` | 16 to 2160 | 3D: how many rows of pixels, for `pixels` |
| `textures` | `sharp`, `smooth` | 2D and 3D |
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

- **In 3D** lamps add to the sun. The eight nearest to the camera shine. They throw no shadows.
- **In 2D** a lamp can be seen where the scene is dark: set the `light` of the scene to a colour such as `#202840` for a night. Up to 256 shine at once.

**Add, Lamp** in the editor does both.

## Particles

`ParticleEmitter` lets go of small pictures that fly and vanish. Eight are ready: fire, smoke, sparks, magic, dust, snow, rain and leaves (**Add** in the editor, or `particles.add`), and every
number can be changed. At most 1,000 of one emitter and 4,000 in a scene. They are only to be seen: what must be hit is an entity.

## Between scenes

`"fade": { "seconds": 1, "color": "#000000" }` of the game or of a scene is how the game comes into a scene: the old one goes into the colour, and the new one comes out of it. The player cannot act
while the old one goes.

## In scripts

```ts
world.look.glow = 1.2; // also grain, vignette, fade, fadeColor
world.environment.light = 0x182040ff; // night falls in a 2D scene
this.entity.light!.intensity = 0.8 + rng.float() * 0.4; // a torch flickers
this.entity.burst(20); // sparks, from its ParticleEmitter
```

A scene begins again with what the project says. Numbers from `rng` belong to the game, so a torch that flickers with them is the same at every replay.

## How much it costs

It was timed only with programs, on a computer without a graphics card: there `modern` took about six times as long as `ps1`. That says little about a phone. Shadows, smooth edges and glow are the dearest parts, because the scene or the picture is
drawn again for them. A published game with the measuring page (`retro32 publish --measure`) times each look on your own device, also the modern one without these three.

## What is not there

Shadows of lamps, reflections, blur by distance or movement, the curved glass of an old television, and textures that say how rough or shiny something is.
