# retro32 frame packet — format 5.1

The frame packet is the only input a renderer receives for drawing a frame.
The engine core writes it; the renderer validates it completely before any
GPU work and then draws its passes in order. Resources (atlases, textures,
meshes) travel on a separate resource channel and are referenced by ID.

| Implementation | Location |
|---|---|
| Writer (Rust, `no_std` + `alloc`) | `core/crates/frame-packet` |
| Reader + validator (TypeScript) | `protocol/src/frame-packet.ts` |
| Human-readable dumper | `protocol/src/dump.ts`, CLI `pnpm dump <file.bin>` |
| Shared test vectors | `protocol/test-vectors/*.bin` |

## Conventions

- All integers and floats are **little-endian**. Floats are IEEE-754 `f32`.
- Every section starts on a **4-byte boundary** and every length is a multiple of 4.
- Colours are `RGBA8` packed in a `u32` so that the bytes in memory are `r, g, b, a`
  (`r` is the least significant byte).
- Matrices are `f32[16]`, **column-major**.
- 3D clip space follows WebGPU: `z` in `[0, w]`. The WebGL2 backend remaps.
- 2D world space is in pixels with **y pointing down**.
- 3D world space is right-handed, **y up**, cameras look down **-z**.
- Every float in a packet must be finite. NaN or infinity rejects the packet.
- Reserved fields must be zero. A non-zero reserved field rejects the packet,
  which keeps those fields available for future minor versions.

## Layout

```
+-------------------------+  offset 0
| packet header (32 B)    |
+-------------------------+  offset 32
| pass descriptor 0 (32 B)|
| ...                     |
| pass descriptor N-1     |
+-------------------------+  offset 32 + 32*N
| payload of pass 0       |
| payload of pass 1       |
| ...                     |
+-------------------------+  offset total_length
```

Payloads must appear in pass order, must not overlap the descriptor table or
each other, and must exactly fill the rest of the packet (no trailing bytes).

### Packet header (32 bytes)

| Offset | Type | Field | Rules |
|---:|---|---|---|
| 0 | u32 | `magic` | `0x46323352` (`"R32F"`) |
| 4 | u16 | `version_major` | must be `5` |
| 6 | u16 | `version_minor` | any; readers accept newer minors |
| 8 | u32 | `frame` | frame number |
| 12 | u32 | `flags` | must be `0` in 3.x |
| 16 | u32 | `pass_count` | `<= 64` |
| 20 | u32 | `resource_generation` | informational in 2.0 |
| 24 | u32 | `total_length` | must equal the buffer length |
| 28 | u16 | `header_size` | must be `32` |
| 30 | u16 | `pass_desc_size` | must be `32` |

### Pass descriptor (32 bytes)

| Offset | Type | Field | Rules |
|---:|---|---|---|
| 0 | u16 | `kind` | see pass kinds |
| 2 | u16 | `flags` | bit 0 `CLEAR_COLOR`, bit 1 `CLEAR_DEPTH`, bit 2 `WINDOW`, bit 3 `SMOOTH`; others must be 0 |
| 4 | u32 | `target` | must be `0` (composite onto the main output) in 3.x |
| 8 | u16×4 | `viewport` x, y, w, h | must be all `0` (full output) in 3.x |
| 16 | u32 | `clear_rgba` | used when `CLEAR_COLOR` is set |
| 20 | u32 | reserved | `0` |
| 24 | u32 | `payload_offset` | from packet start, 4-aligned |
| 28 | u32 | `payload_length` | multiple of 4 |

### Pass kinds

| Value | Name | Status in 2.0 |
|---:|---|---|
| 1 | `PASS_2D_SPRITES` | implemented |
| 2 | `PASS_2D_TILEMAP` | reserved; renderer warns once and skips |
| 3 | `PASS_2D_LIGHTS` | implemented |
| 4 | `PASS_FINISH` | implemented |
| 16 | `PASS_3D_SCENE` | implemented |
| 17 | `PASS_3D_EFFECTS` | implemented; written by the host behind the scene, not by the core |
| 32 | `PASS_UI_OVERLAY` | reserved; renderer warns once and skips |
| 48 | `PASS_DEBUG` | reserved; renderer warns once and skips |

Unknown kinds reject the packet.

## Composition model

A pass that draws (sprites, 3D) has its own target and is laid over what the
passes before it have made, with premultiplied-alpha "over" blending. The
target is cleared to `clear_rgba` when `CLEAR_COLOR` is set and to transparent
black otherwise. Depth is always cleared at the start of a 3D pass because
targets do not persist between passes; `CLEAR_DEPTH` is accepted for forward
compatibility. A lights pass is multiplied with what is there, and a finish
pass replaces it.

**Where the picture is.** The first pass that has a size defines the
presentation rectangle: its size and display aspect give the largest rectangle
that fits the output. It uses an integer vertical scale whenever the output is
at least one frame tall, unless the host asks for a fitting picture or a pass
has `WINDOW`: then it is as large as fits. Later passes are stretched onto the
same rectangle, so the passes of a hybrid game share a resolution. The area
outside of it is black.

**How fine a pass is.** Without `WINDOW` the target is as large as the header
says (the 2D virtual resolution or the 3D internal resolution) and is upscaled
with nearest-neighbour sampling: the pixels of an old console. With `WINDOW`
the target is as large as the rectangle on the output, and the header says only
how much of the world is seen and how large a virtual pixel is. `SMOOTH`
filters atlases and textures, the latter with smaller copies of themselves that
the renderer makes when they are created.

**The intermediate picture.** When a packet has a finish pass, or the window is
larger than the renderer is asked to draw (`Renderer.quality.maxLines`, 1440
lines), the passes go into one picture first, which is then put on the output.
It is as large as the rectangle when a pass has `WINDOW` and as the largest pass
otherwise, so that the pixels of a palette or of grain are as coarse as those
that are drawn.

**What lies over a scene.** When that picture is shown more than 5 % larger than
it was drawn, the first `PASS_2D_SPRITES` with `WINDOW` after the last
`PASS_3D_SCENE` that has a sprite in it, and every pass after it, are drawn when
it has been enlarged, as fine as the output (`Renderer.quality.letterLines` at
most). A finish after them that is nothing but grain is done before them. A
`PASS_2D_SPRITES` without a sprite and without a clear colour is not drawn at
all.

`Renderer.quality` can also leave out shadows and glow, and leave out
antialiasing or do it with less work, on a device that is too slow for them. It
changes no packet and no game.

## `PASS_2D_SPRITES` payload

Header (32 bytes):

| Offset | Type | Field | Rules |
|---:|---|---|---|
| 0 | u16 | `virtual_width` | 1..4096 |
| 2 | u16 | `virtual_height` | 1..4096 |
| 4 | u16 | `display_aspect_num` | `0:0` = square pixels; otherwise both non-zero |
| 6 | u16 | `display_aspect_den` | |
| 8 | f32×2 | `camera` x, y | world point shown at the view centre |
| 16 | f32 | `zoom` | `> 0` |
| 20 | f32 | `rotation` | radians, camera roll |
| 24 | u32 | `sprite_count` | payload length must be `32 + 56 * sprite_count` |
| 28 | u32 | `flags` | bit 0 `PIXEL_SNAP` |

Sprite record (56 bytes):

| Offset | Type | Field | Notes |
|---:|---|---|---|
| 0 | u32 | `atlas_id` | must exist on the resource channel |
| 4 | u16×4 | `src` x, y, w, h | atlas pixels |
| 12 | f32×2 | `position` | world pixels; the pivot lands here |
| 20 | f32×2 | `scale` | negative values mirror |
| 28 | f32 | `rotation` | radians |
| 32 | f32×2 | `pivot` | source pixels from the rect's top-left |
| 40 | u32 | `tint` | RGBA8, multiplied with the texel |
| 44 | u16 | `layer` | |
| 46 | u16 | `order` | |
| 48 | u32 | `flags` | bit 0 `FLIP_X`, bit 1 `FLIP_Y`, bits 4–7 blend (`0` alpha, `1` additive) |
| 52 | u16 | `effect_id` | must be `0` in 2.0 |
| 54 | u16 | reserved | `0` |

Draw order is ascending `(layer, order, record index)`. Consecutive sprites
with the same atlas and blend mode are batched; batching never reorders.
With `PIXEL_SNAP`, each sprite's anchor is rounded to a whole virtual pixel
after the camera transform. `FLIP_X` / `FLIP_Y` mirror the sprite about the
vertical / horizontal axis through its pivot, exactly like negating
`scale.x` / `scale.y`. Sprites with an empty source rect, a zero scale or
that lie fully outside the view are skipped. When the renderer validates a
packet it also requires every source rectangle to lie inside its atlas.

View transform: `screen = R(-camera.rotation) · (world − camera) · zoom + (virtual_size / 2)`.

## `PASS_3D_SCENE` payload

Header (232 bytes):

| Offset | Type | Field | Rules |
|---:|---|---|---|
| 0 | f32×16 | `view` | world → view |
| 64 | f32×16 | `projection` | view → clip (WebGPU depth range) |
| 128 | u16 | `internal_width` | 1..4096 |
| 130 | u16 | `internal_height` | 1..4096 |
| 132 | u16×2 | `display_aspect` num, den | as for 2D |
| 136 | u32 | `fog_color` | RGBA8 |
| 140 | f32 | `fog_near` | view-space distance |
| 144 | f32 | `fog_far` | |
| 148 | u32 | `ambient` | the light in the shade that comes from above, RGBA8 (alpha ignored) |
| 152 | f32×3 | `light_dir` | direction the light travels, world space |
| 164 | u32 | `light_color` | RGBA8 (alpha ignored) |
| 168 | f32 | `snap_precision` | vertex snap grid in internal pixels, `0` = off, `>= 0` |
| 172 | f32 | `affine` | `0` perspective-correct … `1` fully affine |
| 176 | u8 | `color_bits` | bits per channel, `0` = off, `<= 8` |
| 177 | u8 | `dither` | `0` none, `1` 4×4 ordered (Bayer) |
| 178 | u16 | reserved | `0` |
| 180 | f32 | `dither_strength` | |
| 184 | u32 | `draw_count` | payload length must be `232 + 92 * draw_count + 48 * light_count + 48 * billboard_count + 48 * bone_count + 40 * trail_count` |
| 188 | u32 | `flags` | bit 0 `FOG`, bit 1 `LIGHTING`, bit 2 `PIXEL_LIGHT`, bit 3 `ANTIALIAS`, bit 4 `SOFT_SHADOW` |
| 192 | u32 | `light_count` | `<= 16` |
| 196 | u32 | `billboard_count` | |
| 200 | f32 | `shadow_strength` | how dark the shadow of the sun is, `0..1` |
| 204 | f32 | `shadow_distance` | metres in front of the camera; `> 0` when there is a shadow |
| 208 | u16 | `shadow_size` | pixels on a side of the picture that the sun takes, `<= 4096`; `0` = no shadow |
| 210 | u16 | `trail_count` | edges of all ribbons |
| 212 | u32 | `bone_count` | |
| 216 | f32 | `wet_height` | world height of the wet ground, metres |
| 220 | u8×4 | `wet` | each 0..255 for 0..1: strength (0 = the ground is dry), puddles, streaks, ripples |
| 224 | u32 | `ground` | the light in the shade that comes from below, RGBA8 (alpha ignored); as `ambient` when the shade is the same from all sides |
| 228 | f32 | `haze` | how much of the light the air shows, 0..1 |

The draws follow the header, then the lamps, the billboards, the bones and the edges of the trails.

Draw record (92 bytes):

| Offset | Type | Field | Notes |
|---:|---|---|---|
| 0 | u32 | `mesh_id` | must exist |
| 4 | u32 | `texture_id` | `0` = untextured (white); otherwise must exist |
| 8 | f32×16 | `model` | object → world |
| 72 | u32 | `tint` | RGBA8 |
| 76 | u32 | `flags` | bit 0 `UNLIT`, bit 1 `DOUBLE_SIDED`, bit 2 `BENT`, bit 3 `OTHER_SIDE`, bit 4 `WINDOW`, bit 5 `CLEAR`: the fog does not reach it; bits 6 and 7 say what the thing is made of: 0 solid, 1 `GLASS`, 2 `LIGHT`, 3 solid with a light along its edge (`EDGED`); bits 8–31 `REPEAT`: how many times the texture is repeated in a metre, 8.16 fixed point; 0 = the mesh's UVs. With `BENT` they are the number of the draw's first bone instead |
| 80 | u32 | `glow_id` | the texture that says what shines by itself, laid on like the other one; `0` = none |
| 84 | f32 | `glow` | how strongly, `>= 0` |
| 88 | u8×4 | `skin` | each 0..255 for 0..1: relief, gloss, metal, and sway; for what has bits 6 or 7 of `flags` the last one is how strong its edge is |

Lamp record (48 bytes):

| Offset | Type | Field | Notes |
|---:|---|---|---|
| 0 | f32×3 | `position` | world space |
| 12 | f32 | `range` | metres, `> 0`; nothing beyond it is lit |
| 16 | f32×3 | `direction` | where a cone looks |
| 28 | f32 | `cone` | cosine of half its angle; `-1` = to all sides |
| 32 | u32 | `color` | RGBA8 (alpha ignored) |
| 36 | f32 | `intensity` | `>= 0` |
| 40 | u32×2 | reserved | `0` |

Billboard record (48 bytes): a picture that always looks at the camera.

| Offset | Type | Field | Notes |
|---:|---|---|---|
| 0 | u32 | `atlas_id` | must exist |
| 4 | u16×4 | `src` x, y, w, h | atlas pixels |
| 12 | f32×3 | `position` | its middle, world space |
| 24 | f32×2 | `size` | metres |
| 32 | f32 | `rotation` | radians |
| 36 | u32 | `tint` | RGBA8, multiplied with the texel |
| 40 | u32 | `flags` | bits 4–7 blend, as for sprites |
| 44 | u32 | reserved | `0` |

Bone record (48 bytes): f32×12, the upper three rows of the matrix
that puts the bone into the world, row by row.

A draw with `BENT` takes as many bones as its mesh has, one after the other from
its first one, and they have to be there. Only a mesh with bones can be drawn so.

Trail edge record (40 bytes):

| Offset | Type | Field | Notes |
|---:|---|---|---|
| 0 | f32×3 | `from` | one end, world space |
| 12 | f32×3 | `to` | the other end |
| 24 | u32×2 | `color_from`, `color_to` | RGBA8 |
| 32 | u32 | `flags` | bit 0 `BEGINS` another ribbon (always set at the first edge), bit 1 `ADDITIVE` |
| 36 | u32 | reserved | `0` |

Every edge and the next one of the same ribbon are the sides of a square with these
colours. Ribbons are drawn after the billboards and like them.

Billboards are drawn after the meshes, in the order of the packet, tested
against their depth and not written to it. They are not lit; fog takes them away.

Shading (identical in WGSL and GLSL ES 3.00):

1. **Vertex snapping:** clip-space position is converted to internal-target
   pixels, rounded to multiples of `snap_precision`, and converted back.
   The grid is given in pixels of the internal resolution and stays as coarse in a larger target.
2. **Lighting** per vertex, or per pixel with `PIXEL_LIGHT`:
   `shade + lamps + light_color · max(n·l, 0) · sun`, with normals transformed by
   the inverse-transpose model matrix. `shade` is `mix(ground, ambient, n.y / 2 + 1/2)`. A lamp gives
   `color · intensity · max(n·l, 0) · (1 − (d / range)²)²`, and fades over the outer
   quarter of its cone. `sun` is 1 without a shadow. The sun takes an orthographic
   depth picture of the ball around the point half of `shadow_distance` in front of
   the camera; its pixels stay where they are in the world while the camera moves.
   One sample of it with a hard edge, four filtered ones with `SOFT_SHADOW`; shadows fade out
   towards the edge of the ball. Unlit meshes neither get nor throw a shadow.
3. **Affine texturing:** both perspective-correct UVs and `uv·w, w` are
   interpolated; the fragment uses `mix(perspective, (uv·w)/w, affine)`.
   This works without `noperspective`, which GLSL ES 3.00 lacks.
4. **Bending:** each corner of a mesh that bends names four bones with weights that
   add up to 1. Its place is the sum of `weight · bone · rest · position`, where `rest`
   is the matrix that came with the mesh and takes a point to where the bone sees it.
   `model` is not looked at. Normals go through the same sum without its translation,
   which is exact for bones that are as large in every direction.
5. **Textures in true size:** when `REPEAT` is not 0, the UVs of a vertex are its
   position in metres (object space plus a half, times the scale of the model matrix)
   times `REPEAT`, seen from the side that its normal points to most: a wall that is
   stretched shows more bricks, not longer ones, and begins with a whole one at a corner.
   **Surfaces:** with `PIXEL_LIGHT`, a draw with relief or gloss tilts its normal by the slope of the brightness of its
   texture, and gets lights of the sun and the lamps (GGX) and a little of the sky. It has neither in a mirrored picture.
   `sway` moves corners sideways, by their height above the origin of the mesh, also in the picture of the sun.
6. **Fog:** linear in view-space depth between `fog_near` and `fog_far`, clamped
   for each pixel, so that a floor that reaches from the camera into the fog
   disappears where the fog ends and not at its far corners. Draws with `CLEAR` have none. After it, `haze` adds a glow around the lamps and towards the sun.
7. **Quantisation and dithering:** `floor(c · (2^bits − 1) + 0.5 + d) / (2^bits − 1)`
   with `d = (bayer4 − 0.5) · dither_strength`, using a top-left pixel origin
   on both backends.
8. Texels with alpha below 0.5 are discarded (cut-out transparency).
   `GLASS` and `LIGHT` are drawn after everything that is solid, from far to near, tested against the depth and not written to it.
   Their alpha is that of the texel times that of `tint`. Light is added to what is behind it, and fog takes it away instead of colouring it.
   Neither throws a shadow, and a mirrored picture shows them in the same way.
   **Edges:** with `EDGED`, or with an edge of glass or light, a third power of `1 − n·v` of the colour of the shade is added where a surface
   turns away from the camera, and what shines by itself (`glow_id`) shines there and less in the middle, so that a script can make a figure flash.
9. **What shines:** the texel of `glow_id` times `glow` is added after the light and before
   the fog.
10. **Wet ground:** when `wet` has a strength, or there is a draw with `WINDOW`, the pass is first
   drawn as seen from below the ground, upside down, in half its size: once with everything that is
   not of the other side, and once with only that. Lit sides that look up (`n.y > 0.9`) within 0.3 m
   of `wet_height` mirror the first of these pictures, and draws with `WINDOW` the second.
   Noise in the world says where puddles are; between them thirteen samples above each
   other draw the picture out into streaks.

Depth test is `less` with back-face culling (counter-clockwise front faces)
unless `DOUBLE_SIDED` is set. `ANTIALIAS` draws the pass with four samples for
each pixel. The two backends do not put them at the same places, so smoothed
edges differ a little between them.

## `PASS_3D_EFFECTS` payload

Sparks and smoke of Effekseer effects ([ADR 0078](../docs/adr/0078-effects.md)). The script Worker puts this pass behind the others of a packet; there is one
at most. It is drawn as part of the `PASS_3D_SCENE` of the same packet: after its billboards and ribbons, tested against its depth and not written to it,
with its fog, and in what a wet ground shows. Its flags are 0.

| Offset | Type | Field | Constraint |
|---:|---|---|---|
| 0 | u32 | `quad_count` | within the budget |
| 4 | u32 | `draw_count` | `<= quad_count` |
| 8 | u32×2 | reserved | `0` |

Then the draws (16 bytes each), which come one after the other in the corners:

| Offset | Type | Field | Constraint |
|---:|---|---|---|
| 0 | u32 | `atlas_id` | `0` = none, white |
| 4 | u32 | `flags` | bit 0 `REPEAT` (the picture goes on beyond its edges), bits 4 to 7 the blend mode as in a sprite |
| 8 | u32 | `first_quad` | where the draw before it ends |
| 12 | u32 | `quad_count` | `> 0` |

Then four corners for each quad (24 bytes each), row by row: `f32×3` place in the world, `f32×2` place in the picture (0 to 1), `u32` colour (RGBA8).

## `PASS_2D_LIGHTS` payload

What has been drawn so far is multiplied by `ambient` plus all lights, at most 1
for each colour. It never makes anything brighter than it was drawn.

Header (32 bytes):

| Offset | Type | Field | Rules |
|---:|---|---|---|
| 0 | u16×2 | `virtual_width`, `virtual_height` | those of the sprites that are lit |
| 4 | u16×2 | `display_aspect` num, den | |
| 8 | f32×2 | `camera` x, y | |
| 16 | f32 | `zoom` | `> 0` |
| 20 | f32 | `rotation` | |
| 24 | u32 | `ambient` | RGBA8: what is left where no light is |
| 28 | u32 | `light_count` | `<= 256`; payload length must be `32 + 24 * light_count` |

Light record (24 bytes):

| Offset | Type | Field | Notes |
|---:|---|---|---|
| 0 | f32×2 | `position` | world pixels |
| 8 | f32 | `radius` | world pixels, `> 0` |
| 12 | u32 | `color` | RGBA8 |
| 16 | f32 | `intensity` | `>= 0`; the light is `color · intensity · (1 − (d / radius)²)²` |
| 20 | u32 | reserved | `0` |

## `PASS_FINISH` payload

Changes the whole picture so far, in this order: glow, vignette, bars, grain,
fade, palette. It has no size and no flags. A game has at most two: glow, vignette
and bars before what stands on the screen (texts stay clear), the rest at the end.

| Offset | Type | Field | Rules |
|---:|---|---|---|
| 0 | f32 | `glow` | `0..4` |
| 4 | f32 | `glow_threshold` | `0..1`: how bright a part must be |
| 8 | f32 | `glow_size` | `0..0.25` of the height of the picture |
| 12 | f32 | `grain` | `0..1` |
| 16 | f32 | `vignette` | `0..1` |
| 20 | f32 | `fade` | `0..1`: how far the picture has gone into `fade_color` |
| 24 | u32 | `fade_color` | RGBA8 |
| 28 | u32 | `seed` | another one for each picture, so that the grain moves |
| 32 | f32 | `palette_dither` | `0..4` |
| 36 | u8 | `palette_mode` | `1` by brightness, from the first colour to the last; `2` the most similar one |
| 37 | u8 | `palette_count` | `0`, or `2..32` |
| 38 | u16 | reserved | `0` |
| 40 | f32 | `bars` | `0..1`: how much of the height the black bars above and below take, both together (since 2.1) |
| 44 | u32 | reserved | `0` |
| 48 | u32×n | `palette` | RGBA8; payload length must be `48 + 4 * palette_count` |

## Renderer budgets

On top of the format limits above, `validatePacket` enforces budgets before
any allocation or GPU work (`DEFAULT_LIMITS` in `protocol/src/frame-packet.ts`,
overridable through `Renderer.create(canvas, { limits })`):

| Budget | Default |
|---|---:|
| packet size | 8 MiB |
| passes per packet | 16 (format limit 64) |
| sprites per pass | 65,536 (the engine writes at most 45,536 tiles and repeated pictures besides one sprite for each entity) |
| draws per pass | 4,096 |
| billboards per pass | 16,384 |
| bones per pass | 16,384 |
| pass target width or height | 4,096 (also the format limit) |
| pass target pixels | 8,847,360 (4,096 x 2,160) |
| sum of pass target pixels per packet | 35,389,440: four passes of that size, which are the 3D scene, the 2D world, its lights and what stands on the screen |

A project cannot ask for more: the engine's loader and `project-validate.ts` refuse a picture of more than 8,847,360 pixels, and
`tools/src/picture-sizes.test.ts` puts the largest pictures of every kind of game through this check.

Backends cache at most 4 pass targets and destroy the least recently used
one, so a stream of packets with changing resolutions cannot grow GPU memory
without bound. 2D targets have no depth buffer.

## Writer guarantees

The Rust writer refuses (`WriteError::Invalid`) any value the reader would
reject: non-finite floats, zero or oversized resolutions, half-zero display
aspects, zoom ≤ 0, unknown flags or blend modes, non-zero `target` or
`viewport`, `mesh_id` 0, `affine` outside `[0, 1]`, `color_bits` > 8, unknown
dither modes, negative snap, more than 64 passes, and lights, shadows,
billboards, effects or palettes outside of the rules above. Resource IDs, atlas
bounds, the number of bones of a mesh and renderer budgets are checked only by the renderer, because the
writer cannot know them.

## Resource channel (in-process API)

Resources are created through `Renderer.createAtlas / createTexture /
createMesh` and destroyed through the matching `destroy*` calls. Rules:

- IDs are per kind (`atlas`, `texture`, `mesh`), integers in `1..2^32−1`,
  chosen by the content owner.
- An ID is stable for the session and is **never silently reused**: creating
  an existing ID fails, and re-creating a destroyed ID fails until the session
  is reset.
- Images are RGBA8 with row 0 at the top, at most 4096×4096; mesh indices are
  range-checked at creation.
- Uploads are synchronous from the caller's point of view. An ID is only
  registered after its upload succeeded, so a failed upload leaves no ID
  behind and no packet can reference it.
- `Renderer.resetSession()` frees every GPU object and forgets all IDs.
- A packet that references a missing resource is rejected as a whole.

A serialised resource-update stream (for the isolated runtime in Phase 3) is
not specified yet; see `docs/backlog.md`.

## Versioning and compatibility

- **Major** changes break layout or meaning; readers reject other majors.
- **Minor** changes may only give meaning to reserved fields, flags or pass
  kinds that the reader before rejects or skips. A 5.0 reader accepts packets with a higher
  minor version but will still reject non-zero reserved fields, so writers
  must only use new features when the reader advertises them.
- **2.0** made the header of the 3D pass longer and added lamps, billboards, the
  lights and finish passes and the flags `WINDOW` and `SMOOTH`
  ([ADR 0049](../docs/adr/0049-the-second-version-of-the-picture-data.md)). A packet lives for
  one frame and is never stored with a game, so nothing has to be converted.
- **2.1** gave the finish pass the bars of cinematics.
- **2.2** gave the 3D pass bones and the flag `BENT`
  ([ADR 0055](../docs/adr/0055-bodies-that-bend.md)).
- **3.0** made the record of a draw longer for what shines by itself, and added wet ground, the other
  side and trails ([ADR 0061](../docs/adr/0061-wet-ground-and-the-other-side.md)).
- **4.0** made the header of the 3D pass longer for the light from below, and added draws without fog
  ([ADR 0062](../docs/adr/0062-skies-and-light-from-below.md)).
- **5.0** made the record of a draw four bytes longer for its surface, and the last reserved number of the 3D header
  became `haze` ([ADR 0063](../docs/adr/0063-surfaces-with-depth.md)).
- **5.1** gave bits 6 and 7 of the flags of a draw a meaning: things that can be seen through, and edges that
  catch the light ([ADR 0070](../docs/adr/0070-what-is-near-is-drawn-first.md)).
- Changing any layout requires: updating this document, the Rust writer, the
  TypeScript reader, re-blessing the vectors deliberately
  (`R32_BLESS=1 cargo test -p retro32-frame-packet`), and the TypeScript
  vector tests.

## Test vectors

| File | Contents |
|---|---|
| `empty.bin` | header only, frame 0 |
| `sprites-2d.bin` | one sprite pass, two sprites (flip, additive, tint, negative scale) |
| `scene-3d.bin` | one 3D pass, one draw |
| `hybrid.bin` | 3D pass followed by a 2D pass |
| `atmosphere.bin` | a lamp, a billboard and a shadow in 3D, lights over sprites, and a finish with a palette |
| `bones.bin` | a stiff mesh and one that bends with two bones |

The Rust tests fail if the writer's output drifts from these files. The
TypeScript reference encoder (`protocol/src/encode.ts`, tests and tools only)
must reproduce them byte for byte from the same inputs, and the reader must
decode them back to those inputs. The TypeScript tests also exercise every
rejection rule with a dedicated mutation of `hybrid.bin`
(47 cases) or `atmosphere.bin` (24 cases), plus
truncation with a patched `total_length`, unaligned buffers and random
corruption.
