# retro32 frame packet — format 1.0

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
| 4 | u16 | `version_major` | must be `1` |
| 6 | u16 | `version_minor` | any; readers accept newer minors |
| 8 | u32 | `frame` | frame number |
| 12 | u32 | `flags` | must be `0` in 1.x |
| 16 | u32 | `pass_count` | `<= 64` |
| 20 | u32 | `resource_generation` | informational in 1.0 |
| 24 | u32 | `total_length` | must equal the buffer length |
| 28 | u16 | `header_size` | must be `32` |
| 30 | u16 | `pass_desc_size` | must be `32` |

### Pass descriptor (32 bytes)

| Offset | Type | Field | Rules |
|---:|---|---|---|
| 0 | u16 | `kind` | see pass kinds |
| 2 | u16 | `flags` | bit 0 `CLEAR_COLOR`, bit 1 `CLEAR_DEPTH`; others must be 0 |
| 4 | u32 | `target` | must be `0` (composite onto the main output) in 1.x |
| 8 | u16×4 | `viewport` x, y, w, h | must be all `0` (full output) in 1.x |
| 16 | u32 | `clear_rgba` | used when `CLEAR_COLOR` is set |
| 20 | u32 | reserved | `0` |
| 24 | u32 | `payload_offset` | from packet start, 4-aligned |
| 28 | u32 | `payload_length` | multiple of 4 |

### Pass kinds

| Value | Name | Status in 1.0 |
|---:|---|---|
| 1 | `PASS_2D_SPRITES` | implemented |
| 2 | `PASS_2D_TILEMAP` | reserved; renderer warns once and skips |
| 3 | `PASS_2D_EFFECTS` | reserved; renderer warns once and skips |
| 16 | `PASS_3D_SCENE` | implemented |
| 32 | `PASS_UI_OVERLAY` | reserved; renderer warns once and skips |
| 48 | `PASS_DEBUG` | reserved; renderer warns once and skips |

Unknown kinds reject the packet.

## Composition model

Each pass renders into its own low-resolution target (the 2D virtual
resolution or the 3D internal resolution). The target is cleared to
`clear_rgba` when `CLEAR_COLOR` is set and to transparent black otherwise.
Depth is always cleared at the start of a 3D pass because targets do not
persist between passes in 1.0; `CLEAR_DEPTH` is accepted for forward
compatibility.

After drawing, the target is upscaled with nearest-neighbour sampling and
composited onto the output with premultiplied-alpha "over" blending, in pass
order. The **first pass** defines the presentation rectangle: its resolution
and display aspect give the largest rectangle that fits the output, using an
integer vertical scale whenever the output is at least one frame tall, with
the width following the display aspect. Later passes are stretched onto that
same rectangle, so hybrid passes should share a resolution (the demo uses
320×224 for both layers). The area outside the rectangle is black.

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
| 52 | u16 | `effect_id` | must be `0` in 1.0 |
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

Header (192 bytes):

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
| 148 | u32 | `ambient` | RGBA8 (alpha ignored) |
| 152 | f32×3 | `light_dir` | direction the light travels, world space |
| 164 | u32 | `light_color` | RGBA8 (alpha ignored) |
| 168 | f32 | `snap_precision` | vertex snap grid in internal pixels, `0` = off, `>= 0` |
| 172 | f32 | `affine` | `0` perspective-correct … `1` fully affine |
| 176 | u8 | `color_bits` | bits per channel, `0` = off, `<= 8` |
| 177 | u8 | `dither` | `0` none, `1` 4×4 ordered (Bayer) |
| 178 | u16 | reserved | `0` |
| 180 | f32 | `dither_strength` | |
| 184 | u32 | `draw_count` | payload length must be `192 + 80 * draw_count` |
| 188 | u32 | `flags` | bit 0 `FOG`, bit 1 `LIGHTING` |

Draw record (80 bytes):

| Offset | Type | Field | Notes |
|---:|---|---|---|
| 0 | u32 | `mesh_id` | must exist |
| 4 | u32 | `texture_id` | `0` = untextured (white); otherwise must exist |
| 8 | f32×16 | `model` | object → world |
| 72 | u32 | `tint` | RGBA8 |
| 76 | u32 | `flags` | bit 0 `UNLIT`, bit 1 `DOUBLE_SIDED`, bits 8–31 `REPEAT`: how many times the texture is repeated in a metre, 8.16 fixed point; 0 = the mesh's UVs |

Shading (identical in WGSL and GLSL ES 3.00):

1. **Vertex snapping:** clip-space position is converted to internal-target
   pixels, rounded to multiples of `snap_precision`, and converted back.
2. **Gouraud lighting** per vertex: `ambient + light_color · max(n·l, 0)`,
   with normals transformed by the inverse-transpose model matrix.
3. **Affine texturing:** both perspective-correct UVs and `uv·w, w` are
   interpolated; the fragment uses `mix(perspective, (uv·w)/w, affine)`.
   This works without `noperspective`, which GLSL ES 3.00 lacks.
4. **Textures in true size:** when `REPEAT` is not 0, the UVs of a vertex are its
   position in metres (object space plus a half, times the scale of the model matrix)
   times `REPEAT`, seen from the side that its normal points to most: a wall that is
   stretched shows more bricks, not longer ones, and begins with a whole one at a corner.
5. **Fog:** linear in view-space depth between `fog_near` and `fog_far`, clamped
   for each pixel, so that a floor that reaches from the camera into the fog
   disappears where the fog ends and not at its far corners.
6. **Quantisation and dithering:** `floor(c · (2^bits − 1) + 0.5 + d) / (2^bits − 1)`
   with `d = (bayer4 − 0.5) · dither_strength`, using a top-left pixel origin
   on both backends.
7. Texels with alpha below 0.5 are discarded (cut-out transparency).
   Semi-transparency modes are not implemented in 1.0.

Depth test is `less` with back-face culling (counter-clockwise front faces)
unless `DOUBLE_SIDED` is set.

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
| pass target width or height | 4,096 (also the format limit) |
| pass target pixels | 8,847,360 (4,096 x 2,160) |
| sum of pass target pixels per packet | 26,542,080: three passes of that size, which are the 3D scene, the 2D world and what stands on the screen |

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
dither modes, negative snap and more than 64 passes. Resource IDs, atlas
bounds and renderer budgets are checked only by the renderer, because the
writer cannot know them.

## Resource channel (1.0, in-process API)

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
  kinds that 1.0 rejects or skips. A 1.0 reader accepts packets with a higher
  minor version but will still reject non-zero reserved fields, so writers
  must only use new features when the reader advertises them.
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

The Rust tests fail if the writer's output drifts from these files. The
TypeScript reference encoder (`protocol/src/encode.ts`, tests and tools only)
must reproduce them byte for byte from the same inputs, and the reader must
decode them back to those inputs. The TypeScript tests also exercise every
rejection rule with a dedicated mutation of `hybrid.bin` (47 cases), plus
truncation with a patched `total_length`, unaligned buffers and random
corruption.
