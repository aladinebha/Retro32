//! retro32 frame packet, format version 2.0.
//!
//! The authoritative description lives in `protocol/frame-packet.md`. This
//! crate only *writes* packets; the TypeScript renderer reads and validates
//! them. Every multi-byte value is little-endian and every section starts on a
//! 4-byte boundary.
#![no_std]

extern crate alloc;

use alloc::vec::Vec;

/// `"R32F"` read as a little-endian `u32`.
pub const MAGIC: u32 = u32::from_le_bytes(*b"R32F");
pub const VERSION_MAJOR: u16 = 5;
pub const VERSION_MINOR: u16 = 1;

pub const HEADER_SIZE: usize = 32;
pub const PASS_DESC_SIZE: usize = 32;

pub const SPRITES_2D_HEADER_SIZE: usize = 32;
pub const SPRITE_RECORD_SIZE: usize = 56;
pub const SCENE_3D_HEADER_SIZE: usize = 232;
pub const DRAW_3D_RECORD_SIZE: usize = 92;
pub const LIGHT_3D_RECORD_SIZE: usize = 48;
pub const BILLBOARD_RECORD_SIZE: usize = 48;
pub const BONE_RECORD_SIZE: usize = 48;
pub const TRAIL_EDGE_RECORD_SIZE: usize = 40;
pub const LIGHTS_2D_HEADER_SIZE: usize = 32;
pub const LIGHT_2D_RECORD_SIZE: usize = 24;
pub const FINISH_HEADER_SIZE: usize = 48;

/// Format limits shared with the reader (`protocol/frame-packet.md`).
pub const MAX_PASSES: usize = 64;
pub const MAX_TARGET_DIMENSION: u16 = 4096;
/// Lights of one 3D pass besides the sun: a shader has a fixed number of places for them.
pub const MAX_LIGHTS_3D: usize = 16;
/// Lights of one 2D light pass.
pub const MAX_LIGHTS_2D: usize = 256;
pub const MAX_PALETTE: usize = 32;
pub const MAX_SHADOW_SIZE: u16 = 4096;

/// Render pass kinds. Values are part of the wire format.
#[repr(u16)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PassKind {
    Sprites2D = 1,
    Tilemap2D = 2,
    /// Darkens what has been drawn so far, except where lights are.
    Lights2D = 3,
    /// Changes the whole picture so far: glow, grain, colours, a fade.
    Finish = 4,
    Scene3D = 16,
    UiOverlay = 32,
    Debug = 48,
}

pub mod pass_flags {
    pub const CLEAR_COLOR: u16 = 1 << 0;
    pub const CLEAR_DEPTH: u16 = 1 << 1;
    /// The pass is drawn as large as it is shown, not as large as its header
    /// says; what its header says is the size in which its contents are given.
    pub const WINDOW: u16 = 1 << 2;
    /// Pictures are filtered when they are drawn larger or smaller.
    pub const SMOOTH: u16 = 1 << 3;
    pub const KNOWN: u16 = CLEAR_COLOR | CLEAR_DEPTH | WINDOW | SMOOTH;
}

pub mod sprites_flags {
    /// Snap sprite anchors to whole virtual pixels.
    pub const PIXEL_SNAP: u32 = 1 << 0;
    pub const KNOWN: u32 = PIXEL_SNAP;
}

pub mod sprite_flags {
    pub const FLIP_X: u32 = 1 << 0;
    pub const FLIP_Y: u32 = 1 << 1;
    pub const BLEND_SHIFT: u32 = 4;
    pub const BLEND_MASK: u32 = 0xF << BLEND_SHIFT;
    pub const BLEND_ALPHA: u32 = 0;
    pub const BLEND_ADDITIVE: u32 = 1 << BLEND_SHIFT;
    pub const KNOWN: u32 = FLIP_X | FLIP_Y | BLEND_MASK;
    /// Highest blend mode value that is defined.
    pub const MAX_BLEND: u32 = 1;
}

pub mod scene3d_flags {
    pub const FOG: u32 = 1 << 0;
    pub const LIGHTING: u32 = 1 << 1;
    /// Light is worked out for each pixel, not for each corner.
    pub const PIXEL_LIGHT: u32 = 1 << 2;
    /// The edges of things are smoothed.
    pub const ANTIALIAS: u32 = 1 << 3;
    /// Shadows have soft edges.
    pub const SOFT_SHADOW: u32 = 1 << 4;
    pub const KNOWN: u32 = FOG | LIGHTING | PIXEL_LIGHT | ANTIALIAS | SOFT_SHADOW;
}

pub mod draw3d_flags {
    pub const UNLIT: u32 = 1 << 0;
    pub const DOUBLE_SIDED: u32 = 1 << 1;
    /// The mesh bends with bones. Bits 8 to 31 are then the number of its first
    /// bone in the pass, and its own model matrix is not used.
    pub const BENT: u32 = 1 << 2;
    /// It belongs to the other side: it is only seen in a `WINDOW`.
    pub const OTHER_SIDE: u32 = 1 << 3;
    /// What it mirrors is the other side, and not what is around it.
    pub const WINDOW: u32 = 1 << 4;
    /// The fog of the scene does not reach it: a sky.
    pub const CLEAR: u32 = 1 << 5;
    /// It is laid over what is behind it, as much as its colour is solid.
    pub const GLASS: u32 = 1 << 6;
    /// It is added to what is behind it.
    pub const LIGHT: u32 = 1 << 7;
    /// It is solid, and the last number of its skin is not how the wind moves
    /// it but how bright the light along its edge is, as for the two above.
    pub const EDGED: u32 = GLASS | LIGHT;
    /// Bits 8 to 31: how many times the texture is repeated in a metre, a
    /// fixed-point number with 16 binary places. 0 leaves the texture
    /// coordinates to the mesh.
    pub const REPEAT_SHIFT: u32 = 8;

    /// The bits for a mesh whose bones begin at `first`.
    pub const fn bent(first: u32) -> u32 {
        BENT | (first << REPEAT_SHIFT)
    }

    /// The bits for a texture that covers `metres`.
    pub fn repeat(metres: f32) -> u32 {
        let most = u32::MAX >> REPEAT_SHIFT;
        ((65536.0 / metres + 0.5) as u32).clamp(1, most) << REPEAT_SHIFT
    }
}

pub mod trail_flags {
    /// The first edge of a ribbon.
    pub const BEGINS: u32 = 1 << 0;
    /// It is added to what is behind it, like light.
    pub const ADDITIVE: u32 = 1 << 1;
    pub const KNOWN: u32 = BEGINS | ADDITIVE;
}

/// Packs an RGBA colour so that bytes in memory are `r, g, b, a`.
pub const fn rgba(r: u8, g: u8, b: u8, a: u8) -> u32 {
    u32::from_le_bytes([r, g, b, a])
}

/// Column-major 4x4 matrix.
pub type Mat4 = [f32; 16];

pub const IDENTITY: Mat4 = [
    1.0, 0.0, 0.0, 0.0, //
    0.0, 1.0, 0.0, 0.0, //
    0.0, 0.0, 1.0, 0.0, //
    0.0, 0.0, 0.0, 1.0,
];

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PassDesc {
    pub kind: PassKind,
    pub flags: u16,
    /// 0 = composite onto the main output. Other targets are reserved.
    pub target: u32,
    /// Must be all zero (full output). Reserved for split views.
    pub viewport: [u16; 4],
    pub clear_rgba: u32,
}

impl PassDesc {
    pub const fn new(kind: PassKind) -> Self {
        Self {
            kind,
            flags: 0,
            target: 0,
            viewport: [0; 4],
            clear_rgba: 0,
        }
    }
    pub const fn clear(mut self, rgba: u32) -> Self {
        self.flags |= pass_flags::CLEAR_COLOR;
        self.clear_rgba = rgba;
        self
    }
    pub const fn clear_depth(mut self) -> Self {
        self.flags |= pass_flags::CLEAR_DEPTH;
        self
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sprites2DHeader {
    pub virtual_width: u16,
    pub virtual_height: u16,
    /// Display aspect ratio as `num:den`; `0:0` means square pixels.
    pub display_aspect: [u16; 2],
    /// World position shown at the centre of the view.
    pub camera: [f32; 2],
    pub zoom: f32,
    pub rotation: f32,
    pub flags: u32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sprite2D {
    pub atlas_id: u32,
    /// Source rectangle in atlas pixels: x, y, w, h.
    pub src: [u16; 4],
    pub position: [f32; 2],
    pub scale: [f32; 2],
    pub rotation: f32,
    /// Pivot in source pixels, relative to the source rectangle's top-left.
    pub pivot: [f32; 2],
    pub tint: u32,
    pub layer: u16,
    pub order: u16,
    pub flags: u32,
}

impl Sprite2D {
    pub const fn new(atlas_id: u32, src: [u16; 4], position: [f32; 2]) -> Self {
        Self {
            atlas_id,
            src,
            position,
            scale: [1.0, 1.0],
            rotation: 0.0,
            pivot: [0.0, 0.0],
            tint: rgba(255, 255, 255, 255),
            layer: 0,
            order: 0,
            flags: 0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Scene3DHeader {
    pub view: Mat4,
    pub projection: Mat4,
    pub internal_width: u16,
    pub internal_height: u16,
    pub display_aspect: [u16; 2],
    pub fog_color: u32,
    pub fog_near: f32,
    pub fog_far: f32,
    pub ambient: u32,
    /// Direction the light travels, in world space.
    pub light_dir: [f32; 3],
    pub light_color: u32,
    /// Vertex snap grid in internal-target pixels; 0 disables snapping.
    pub snap_precision: f32,
    /// 0 = perspective-correct texturing, 1 = fully affine.
    pub affine: f32,
    /// Bits per colour channel after quantization; 0 disables quantization.
    pub color_bits: u8,
    /// 0 = none, 1 = 4x4 ordered (Bayer).
    pub dither: u8,
    pub dither_strength: f32,
    pub flags: u32,
    /// How dark the shadow of the sun is, 0 to 1.
    pub shadow_strength: f32,
    /// How far from the camera shadows reach, in metres.
    pub shadow_distance: f32,
    /// Pixels on a side of the picture in which the sun looks for shadows; 0 = no shadows.
    pub shadow_size: u16,
    /// How high the wet ground lies, in metres. What is flat and near that
    /// height mirrors what stands on it.
    pub wet_height: f32,
    /// Each 0 to 255: how much it mirrors (0 = it is dry), how much of it are
    /// puddles, how far lights are drawn out, how uneven the water is.
    pub wet: [u8; 4],
    /// The light in the shade that comes from below; `ambient` is what comes
    /// from above. A side that looks sideways has half of each.
    pub ground: u32,
    /// How much of the light the air itself shows, 0 to 1: a glow around
    /// the lamps, and one towards the sun.
    pub haze: f32,
}

/// A light at a place in a 3D scene.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Light3D {
    pub position: [f32; 3],
    /// Where its light ends, in metres.
    pub range: f32,
    /// Where a lamp with a cone shines to; not used without a cone.
    pub direction: [f32; 3],
    /// Cosine of half the angle of the cone; -1 shines to all sides.
    pub cone: f32,
    pub color: u32,
    pub intensity: f32,
}

/// A picture in a 3D scene that always looks at the camera.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Billboard {
    pub atlas_id: u32,
    pub src: [u16; 4],
    pub position: [f32; 3],
    /// Width and height in metres.
    pub size: [f32; 2],
    pub rotation: f32,
    pub tint: u32,
    /// The blend mode, as in the flags of a sprite.
    pub flags: u32,
}

/// The size and the camera are those of the sprites that are lit.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Lights2DHeader {
    pub virtual_width: u16,
    pub virtual_height: u16,
    pub display_aspect: [u16; 2],
    pub camera: [f32; 2],
    pub zoom: f32,
    pub rotation: f32,
    /// What is left of the picture where no light is.
    pub ambient: u32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Light2D {
    pub position: [f32; 2],
    pub radius: f32,
    pub color: u32,
    pub intensity: f32,
}

/// How a picture is given the colours of a palette.
#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PaletteMode {
    /// From the first colour for black to the last one for white.
    Brightness = 1,
    /// The colour that is most like it.
    Nearest = 2,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FinishHeader {
    pub glow: f32,
    /// How bright something must be to glow, 0 to 1.
    pub glow_threshold: f32,
    /// How far the glow reaches, as a part of the height of the picture.
    pub glow_size: f32,
    pub grain: f32,
    pub vignette: f32,
    pub fade: f32,
    pub fade_color: u32,
    /// Another number for each picture, so that the grain moves.
    pub seed: u32,
    pub palette_dither: f32,
    pub palette_mode: PaletteMode,
    /// How much of the height the bars above and below take, both together.
    pub bars: f32,
}

impl Default for FinishHeader {
    fn default() -> Self {
        Self {
            glow: 0.0,
            glow_threshold: 0.7,
            glow_size: 0.05,
            grain: 0.0,
            vignette: 0.0,
            fade: 0.0,
            fade_color: rgba(0, 0, 0, 255),
            seed: 0,
            palette_dither: 0.0,
            palette_mode: PaletteMode::Brightness,
            bars: 0.0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Draw3D {
    pub mesh_id: u32,
    /// 0 = untextured (white).
    pub texture_id: u32,
    pub model: Mat4,
    pub tint: u32,
    pub flags: u32,
    /// The texture that says what shines by itself; 0 = nothing does.
    pub glow_id: u32,
    pub glow: f32,
    /// Each 0 to 255: how deep the picture of the surface is, how smooth it
    /// is, how much of it is metal, how far the wind moves it.
    pub skin: [u8; 4],
}

/// One edge of a ribbon that something leaves behind it. It goes on to the
/// next one, unless that one begins another ribbon.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TrailEdge {
    pub from: [f32; 3],
    pub to: [f32; 3],
    /// RGBA8 at the two ends of the edge.
    pub color_from: u32,
    pub color_to: u32,
    /// The bits of [`trail_flags`].
    pub flags: u32,
}

/// What there is in a 3D pass.
#[derive(Clone, Copy, Debug, Default)]
pub struct Things3D<'a> {
    pub draws: &'a [Draw3D],
    pub lights: &'a [Light3D],
    /// From the farthest to the nearest.
    pub billboards: &'a [Billboard],
    pub bones: &'a [BoneRows],
    pub trails: &'a [TrailEdge],
}

/// Where a bone is in the world: the upper three rows of its matrix, row by row.
pub type BoneRows = [f32; 12];

/// Reusable packet writer. Call [`PacketWriter::begin`], add passes, then
/// [`PacketWriter::finish`]. Internal buffers are reused across frames.
#[derive(Default)]
pub struct PacketWriter {
    passes: Vec<(PassDesc, usize, usize)>,
    payload: Vec<u8>,
    out: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WriteError {
    /// The packet would exceed `u32::MAX` bytes or a count would overflow.
    TooLarge,
    /// A value the reader would reject (the message names the field).
    Invalid(&'static str),
}

fn check(ok: bool, what: &'static str) -> Result<(), WriteError> {
    if ok {
        Ok(())
    } else {
        Err(WriteError::Invalid(what))
    }
}

fn finite(values: &[f32], what: &'static str) -> Result<(), WriteError> {
    check(values.iter().all(|v| v.is_finite()), what)
}

fn check_desc(desc: &PassDesc) -> Result<(), WriteError> {
    check(desc.flags & !pass_flags::KNOWN == 0, "pass flags")?;
    check(desc.target == 0, "pass target (reserved)")?;
    check(desc.viewport == [0; 4], "pass viewport (reserved)")
}

fn check_dims(w: u16, h: u16, what: &'static str) -> Result<(), WriteError> {
    check(
        w > 0 && h > 0 && w <= MAX_TARGET_DIMENSION && h <= MAX_TARGET_DIMENSION,
        what,
    )
}

fn check_aspect(a: [u16; 2]) -> Result<(), WriteError> {
    check((a[0] == 0) == (a[1] == 0), "display aspect")
}

fn check_sprites(h: &Sprites2DHeader, sprites: &[Sprite2D]) -> Result<(), WriteError> {
    check_dims(h.virtual_width, h.virtual_height, "virtual resolution")?;
    check_aspect(h.display_aspect)?;
    finite(&[h.camera[0], h.camera[1], h.zoom, h.rotation], "camera")?;
    check(h.zoom > 0.0, "zoom")?;
    check(h.flags & !sprites_flags::KNOWN == 0, "sprites flags")?;
    for s in sprites {
        finite(
            &[
                s.position[0],
                s.position[1],
                s.scale[0],
                s.scale[1],
                s.rotation,
                s.pivot[0],
                s.pivot[1],
            ],
            "sprite transform",
        )?;
        check(s.flags & !sprite_flags::KNOWN == 0, "sprite flags")?;
        check(
            (s.flags & sprite_flags::BLEND_MASK) >> sprite_flags::BLEND_SHIFT
                <= sprite_flags::MAX_BLEND,
            "sprite blend mode",
        )?;
    }
    Ok(())
}

fn check_scene(h: &Scene3DHeader, draws: &[Draw3D]) -> Result<(), WriteError> {
    finite(&h.view, "view matrix")?;
    finite(&h.projection, "projection matrix")?;
    check_dims(h.internal_width, h.internal_height, "internal resolution")?;
    check_aspect(h.display_aspect)?;
    finite(
        &[
            h.fog_near,
            h.fog_far,
            h.light_dir[0],
            h.light_dir[1],
            h.light_dir[2],
            h.snap_precision,
            h.affine,
            h.dither_strength,
        ],
        "scene parameters",
    )?;
    check(h.snap_precision >= 0.0, "snap precision")?;
    check((0.0..=1.0).contains(&h.affine), "affine")?;
    check(h.color_bits <= 8, "color bits")?;
    check(h.dither <= 1, "dither mode")?;
    check(h.flags & !scene3d_flags::KNOWN == 0, "scene flags")?;
    finite(&[h.shadow_strength, h.shadow_distance], "shadow")?;
    check((0.0..=1.0).contains(&h.shadow_strength), "shadow strength")?;
    check(h.shadow_size <= MAX_SHADOW_SIZE, "shadow size")?;
    check(
        h.shadow_size == 0 || h.shadow_distance > 0.0,
        "shadow distance",
    )?;
    finite(&[h.wet_height], "wet ground")?;
    check((0.0..=1.0).contains(&h.haze), "haze")?;
    for d in draws {
        check(d.mesh_id != 0, "draw mesh id")?;
        finite(&d.model, "model matrix")?;
        check(d.glow.is_finite() && d.glow >= 0.0, "glow")?;
    }
    Ok(())
}

fn check_lights(lights: &[Light3D]) -> Result<(), WriteError> {
    check(lights.len() <= MAX_LIGHTS_3D, "light count")?;
    for l in lights {
        finite(&l.position, "light position")?;
        finite(&l.direction, "light direction")?;
        finite(&[l.range, l.cone, l.intensity], "light")?;
        check(l.range > 0.0, "light range")?;
        check((-1.0..=1.0).contains(&l.cone), "light cone")?;
        check(l.intensity >= 0.0, "light intensity")?;
    }
    Ok(())
}

fn check_billboards(billboards: &[Billboard]) -> Result<(), WriteError> {
    for b in billboards {
        finite(&b.position, "billboard position")?;
        finite(&[b.size[0], b.size[1], b.rotation], "billboard")?;
        check(b.flags & !sprite_flags::BLEND_MASK == 0, "billboard flags")?;
        check(
            (b.flags & sprite_flags::BLEND_MASK) >> sprite_flags::BLEND_SHIFT
                <= sprite_flags::MAX_BLEND,
            "billboard blend mode",
        )?;
    }
    Ok(())
}

fn check_finish(h: &FinishHeader, palette: &[u32]) -> Result<(), WriteError> {
    let parts = [h.glow_threshold, h.grain, h.vignette, h.fade, h.bars];
    finite(&parts, "finish")?;
    finite(&[h.glow, h.glow_size, h.palette_dither], "finish")?;
    check(parts.iter().all(|v| (0.0..=1.0).contains(v)), "finish")?;
    check((0.0..=4.0).contains(&h.glow), "glow")?;
    check((0.0..=0.25).contains(&h.glow_size), "glow size")?;
    check((0.0..=4.0).contains(&h.palette_dither), "palette dither")?;
    check(
        palette.len() != 1 && palette.len() <= MAX_PALETTE,
        "palette size",
    )
}

fn put_u16(buf: &mut Vec<u8>, v: u16) {
    buf.extend_from_slice(&v.to_le_bytes());
}
fn put_u32(buf: &mut Vec<u8>, v: u32) {
    buf.extend_from_slice(&v.to_le_bytes());
}
fn put_f32(buf: &mut Vec<u8>, v: f32) {
    buf.extend_from_slice(&v.to_le_bytes());
}
fn put_mat4(buf: &mut Vec<u8>, m: &Mat4) {
    for v in m {
        put_f32(buf, *v);
    }
}

impl PacketWriter {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn begin(&mut self) {
        self.passes.clear();
        self.payload.clear();
    }

    fn push_pass(&mut self, desc: PassDesc, start: usize) {
        let len = self.payload.len() - start;
        self.passes.push((desc, start, len));
    }

    pub fn sprites_2d(
        &mut self,
        desc: PassDesc,
        header: &Sprites2DHeader,
        sprites: &[Sprite2D],
    ) -> Result<(), WriteError> {
        check_desc(&desc)?;
        check_sprites(header, sprites)?;
        check(self.passes.len() < MAX_PASSES, "pass count")?;
        let count = u32::try_from(sprites.len()).map_err(|_| WriteError::TooLarge)?;
        let start = self.payload.len();
        let b = &mut self.payload;
        b.reserve(SPRITES_2D_HEADER_SIZE + sprites.len() * SPRITE_RECORD_SIZE);
        put_u16(b, header.virtual_width);
        put_u16(b, header.virtual_height);
        put_u16(b, header.display_aspect[0]);
        put_u16(b, header.display_aspect[1]);
        put_f32(b, header.camera[0]);
        put_f32(b, header.camera[1]);
        put_f32(b, header.zoom);
        put_f32(b, header.rotation);
        put_u32(b, count);
        put_u32(b, header.flags);
        for s in sprites {
            put_u32(b, s.atlas_id);
            for v in s.src {
                put_u16(b, v);
            }
            put_f32(b, s.position[0]);
            put_f32(b, s.position[1]);
            put_f32(b, s.scale[0]);
            put_f32(b, s.scale[1]);
            put_f32(b, s.rotation);
            put_f32(b, s.pivot[0]);
            put_f32(b, s.pivot[1]);
            put_u32(b, s.tint);
            put_u16(b, s.layer);
            put_u16(b, s.order);
            put_u32(b, s.flags);
            put_u16(b, 0); // effect id: none (the only value there is)
            put_u16(b, 0); // reserved
        }
        self.push_pass(desc, start);
        Ok(())
    }

    pub fn scene_3d(
        &mut self,
        desc: PassDesc,
        header: &Scene3DHeader,
        things: &Things3D,
    ) -> Result<(), WriteError> {
        let &Things3D {
            draws,
            lights,
            billboards,
            bones,
            trails,
        } = things;
        check_desc(&desc)?;
        check_scene(header, draws)?;
        for t in trails {
            finite(&t.from, "trail")?;
            finite(&t.to, "trail")?;
            check(t.flags & !trail_flags::KNOWN == 0, "trail flags")?;
        }
        let edges = u16::try_from(trails.len()).map_err(|_| WriteError::TooLarge)?;
        for d in draws.iter().filter(|d| d.flags & draw3d_flags::BENT != 0) {
            let first = d.flags >> draw3d_flags::REPEAT_SHIFT;
            check((first as usize) < bones.len(), "first bone")?;
        }
        for b in bones {
            finite(b, "bone")?;
        }
        check_lights(lights)?;
        check_billboards(billboards)?;
        let boards = u32::try_from(billboards.len()).map_err(|_| WriteError::TooLarge)?;
        check(self.passes.len() < MAX_PASSES, "pass count")?;
        let count = u32::try_from(draws.len()).map_err(|_| WriteError::TooLarge)?;
        let start = self.payload.len();
        let b = &mut self.payload;
        b.reserve(
            SCENE_3D_HEADER_SIZE
                + draws.len() * DRAW_3D_RECORD_SIZE
                + lights.len() * LIGHT_3D_RECORD_SIZE
                + billboards.len() * BILLBOARD_RECORD_SIZE
                + bones.len() * BONE_RECORD_SIZE
                + trails.len() * TRAIL_EDGE_RECORD_SIZE,
        );
        put_mat4(b, &header.view);
        put_mat4(b, &header.projection);
        put_u16(b, header.internal_width);
        put_u16(b, header.internal_height);
        put_u16(b, header.display_aspect[0]);
        put_u16(b, header.display_aspect[1]);
        put_u32(b, header.fog_color);
        put_f32(b, header.fog_near);
        put_f32(b, header.fog_far);
        put_u32(b, header.ambient);
        for v in header.light_dir {
            put_f32(b, v);
        }
        put_u32(b, header.light_color);
        put_f32(b, header.snap_precision);
        put_f32(b, header.affine);
        b.extend_from_slice(&[header.color_bits, header.dither, 0, 0]);
        put_f32(b, header.dither_strength);
        put_u32(b, count);
        put_u32(b, header.flags);
        put_u32(b, lights.len() as u32);
        put_u32(b, boards);
        put_f32(b, header.shadow_strength);
        put_f32(b, header.shadow_distance);
        put_u16(b, header.shadow_size);
        put_u16(b, edges);
        put_u32(
            b,
            u32::try_from(bones.len()).map_err(|_| WriteError::TooLarge)?,
        );
        put_f32(b, header.wet_height);
        b.extend_from_slice(&header.wet);
        put_u32(b, header.ground);
        put_f32(b, header.haze);
        for d in draws {
            put_u32(b, d.mesh_id);
            put_u32(b, d.texture_id);
            put_mat4(b, &d.model);
            put_u32(b, d.tint);
            put_u32(b, d.flags);
            put_u32(b, d.glow_id);
            put_f32(b, d.glow);
            b.extend_from_slice(&d.skin);
        }
        for l in lights {
            for v in l.position {
                put_f32(b, v);
            }
            put_f32(b, l.range);
            for v in l.direction {
                put_f32(b, v);
            }
            put_f32(b, l.cone);
            put_u32(b, l.color);
            put_f32(b, l.intensity);
            put_u32(b, 0); // reserved
            put_u32(b, 0); // reserved
        }
        for p in billboards {
            put_u32(b, p.atlas_id);
            for v in p.src {
                put_u16(b, v);
            }
            for v in p.position {
                put_f32(b, v);
            }
            put_f32(b, p.size[0]);
            put_f32(b, p.size[1]);
            put_f32(b, p.rotation);
            put_u32(b, p.tint);
            put_u32(b, p.flags);
            put_u32(b, 0); // reserved
        }
        for v in bones.iter().flatten() {
            put_f32(b, *v);
        }
        for t in trails {
            for v in t.from.iter().chain(&t.to) {
                put_f32(b, *v);
            }
            put_u32(b, t.color_from);
            put_u32(b, t.color_to);
            put_u32(b, t.flags);
            put_u32(b, 0); // reserved
        }
        self.push_pass(desc, start);
        Ok(())
    }

    pub fn lights_2d(
        &mut self,
        desc: PassDesc,
        header: &Lights2DHeader,
        lights: &[Light2D],
    ) -> Result<(), WriteError> {
        check_desc(&desc)?;
        check_dims(
            header.virtual_width,
            header.virtual_height,
            "virtual resolution",
        )?;
        check_aspect(header.display_aspect)?;
        let [x, y] = header.camera;
        finite(&[x, y, header.zoom, header.rotation], "camera")?;
        check(header.zoom > 0.0, "zoom")?;
        check(lights.len() <= MAX_LIGHTS_2D, "light count")?;
        for l in lights {
            finite(&l.position, "light position")?;
            finite(&[l.radius, l.intensity], "light")?;
            check(l.radius > 0.0, "light radius")?;
            check(l.intensity >= 0.0, "light intensity")?;
        }
        check(self.passes.len() < MAX_PASSES, "pass count")?;
        let start = self.payload.len();
        let b = &mut self.payload;
        put_u16(b, header.virtual_width);
        put_u16(b, header.virtual_height);
        put_u16(b, header.display_aspect[0]);
        put_u16(b, header.display_aspect[1]);
        put_f32(b, x);
        put_f32(b, y);
        put_f32(b, header.zoom);
        put_f32(b, header.rotation);
        put_u32(b, header.ambient);
        put_u32(b, lights.len() as u32);
        for l in lights {
            put_f32(b, l.position[0]);
            put_f32(b, l.position[1]);
            put_f32(b, l.radius);
            put_u32(b, l.color);
            put_f32(b, l.intensity);
            put_u32(b, 0); // reserved
        }
        self.push_pass(desc, start);
        Ok(())
    }

    /// `palette` is empty, or has 2 to 32 colours.
    pub fn picture_finish(
        &mut self,
        header: &FinishHeader,
        palette: &[u32],
    ) -> Result<(), WriteError> {
        check_finish(header, palette)?;
        check(self.passes.len() < MAX_PASSES, "pass count")?;
        let start = self.payload.len();
        let b = &mut self.payload;
        put_f32(b, header.glow);
        put_f32(b, header.glow_threshold);
        put_f32(b, header.glow_size);
        put_f32(b, header.grain);
        put_f32(b, header.vignette);
        put_f32(b, header.fade);
        put_u32(b, header.fade_color);
        put_u32(b, header.seed);
        put_f32(b, header.palette_dither);
        b.extend_from_slice(&[header.palette_mode as u8, palette.len() as u8, 0, 0]);
        put_f32(b, header.bars);
        put_u32(b, 0); // reserved
        for c in palette {
            put_u32(b, *c);
        }
        self.push_pass(PassDesc::new(PassKind::Finish), start);
        Ok(())
    }

    /// Assembles the packet. The returned slice stays valid until the next
    /// call that mutates the writer.
    pub fn finish(
        &mut self,
        frame: u32,
        flags: u32,
        resource_generation: u32,
    ) -> Result<&[u8], WriteError> {
        let pass_count = u32::try_from(self.passes.len()).map_err(|_| WriteError::TooLarge)?;
        let table = HEADER_SIZE + self.passes.len() * PASS_DESC_SIZE;
        let total = table + self.payload.len();
        let total32 = u32::try_from(total).map_err(|_| WriteError::TooLarge)?;
        let o = &mut self.out;
        o.clear();
        o.reserve(total);
        put_u32(o, MAGIC);
        put_u16(o, VERSION_MAJOR);
        put_u16(o, VERSION_MINOR);
        put_u32(o, frame);
        put_u32(o, flags);
        put_u32(o, pass_count);
        put_u32(o, resource_generation);
        put_u32(o, total32);
        put_u16(o, HEADER_SIZE as u16);
        put_u16(o, PASS_DESC_SIZE as u16);
        for (desc, start, len) in &self.passes {
            // Payload sections are multiples of 4 bytes, so offsets stay aligned.
            let offset = u32::try_from(table + start).map_err(|_| WriteError::TooLarge)?;
            let len = u32::try_from(*len).map_err(|_| WriteError::TooLarge)?;
            put_u16(o, desc.kind as u16);
            put_u16(o, desc.flags);
            put_u32(o, desc.target);
            for v in desc.viewport {
                put_u16(o, v);
            }
            put_u32(o, desc.clear_rgba);
            put_u32(o, 0); // reserved
            put_u32(o, offset);
            put_u32(o, len);
        }
        o.extend_from_slice(&self.payload);
        Ok(&self.out)
    }
}

#[cfg(test)]
mod tests;
