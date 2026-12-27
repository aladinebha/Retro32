//! Deterministic Phase 1 demo scenes. Everything is a pure function of the
//! frame number and the configured style, so frames are reproducible for
//! golden-image tests.
use crate::math;
use retro32_frame_packet::*;
use std::vec::Vec;

pub const MODE_2D: u32 = 0;
pub const MODE_3D: u32 = 1;
pub const MODE_HYBRID: u32 = 2;

/// Resource IDs used by the demo. The TypeScript demo creates matching
/// resources through the renderer's resource table.
pub mod ids {
    pub const ATLAS_HERO: u32 = 1;
    pub const ATLAS_TILES: u32 = 2;
    pub const MESH_CUBE: u32 = 1;
    pub const MESH_PLANE: u32 = 2;
    pub const TEX_CRATE: u32 = 1;
    pub const TEX_CHECKER: u32 = 2;
}

pub const TILE_GROUND_TOP: u32 = 0;
pub const TILE_GROUND_FILL: u32 = 1;
pub const TILE_HILL: u32 = 2;
pub const TILE_SPARKLE: u32 = 3;

const MAX_ATLASES: usize = 16;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Grid {
    origin: [u32; 2],
    cell: [u32; 2],
    columns: u32,
    frames: u32,
}

impl Grid {
    /// Builds a grid only if every frame's rectangle fits the packet's `u16`
    /// fields, using checked arithmetic throughout.
    fn new(origin: [u32; 2], cell: [u32; 2], columns: u32, frames: u32) -> Option<Self> {
        if cell[0] == 0 || cell[1] == 0 || columns == 0 || frames == 0 {
            return None;
        }
        let cols_used = columns.min(frames);
        let rows = frames.div_ceil(columns);
        let max_x = origin[0].checked_add(cols_used.checked_mul(cell[0])?)?;
        let max_y = origin[1].checked_add(rows.checked_mul(cell[1])?)?;
        if max_x > u32::from(u16::MAX) || max_y > u32::from(u16::MAX) {
            return None;
        }
        Some(Grid {
            origin,
            cell,
            columns,
            frames,
        })
    }

    fn rect(&self, index: u32) -> Option<[u16; 4]> {
        if index >= self.frames {
            return None;
        }
        // Cannot overflow: `new` bounded the extent of every frame.
        let x = self.origin[0] + (index % self.columns) * self.cell[0];
        let y = self.origin[1] + (index / self.columns) * self.cell[1];
        Some([
            u16::try_from(x).ok()?,
            u16::try_from(y).ok()?,
            u16::try_from(self.cell[0]).ok()?,
            u16::try_from(self.cell[1]).ok()?,
        ])
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Style3D {
    pub snap: f32,
    pub affine: f32,
    pub color_bits: u8,
    pub dither: u8,
    pub dither_strength: f32,
    pub fog: bool,
    pub lighting: bool,
    /// Internal render resolution for the standalone 3D scene.
    pub internal: [u16; 2],
}

fn finite_or_zero(v: f32) -> f32 {
    if v.is_finite() { v } else { 0.0 }
}

impl Style3D {
    /// The `authentic-3d-retro` preset values used by the demo by default.
    pub const AUTHENTIC: Style3D = Style3D {
        snap: 1.0,
        affine: 1.0,
        color_bits: 5,
        dither: 1,
        dither_strength: 1.0,
        fog: true,
        lighting: true,
        internal: [320, 240],
    };

    /// Returns a copy with the rasterisation parameters replaced; out-of-range
    /// values are clamped and non-finite values become 0.
    pub fn with_raster(
        self,
        snap: f32,
        affine: f32,
        color_bits: u32,
        dither: u32,
        dither_strength: f32,
    ) -> Self {
        Style3D {
            snap: finite_or_zero(snap).clamp(0.0, 16.0),
            affine: finite_or_zero(affine).clamp(0.0, 1.0),
            color_bits: color_bits.min(8) as u8,
            dither: u8::from(dither == 1),
            dither_strength: finite_or_zero(dither_strength).clamp(0.0, 4.0),
            ..self
        }
    }

    /// Returns a copy with scene-level settings replaced; the internal
    /// resolution is clamped to 16..=1024.
    pub fn with_scene(self, fog: bool, lighting: bool, width: u32, height: u32) -> Self {
        let dim = |v: u32| v.clamp(16, 1024) as u16;
        Style3D {
            fog,
            lighting,
            internal: [dim(width), dim(height)],
            ..self
        }
    }
}

pub struct DemoState {
    writer: PacketWriter,
    packet: Vec<u8>,
    grids: [Option<Grid>; MAX_ATLASES],
    style: Style3D,
    sprites: Vec<Sprite2D>,
    draws: Vec<Draw3D>,
}

impl Default for DemoState {
    fn default() -> Self {
        Self::new()
    }
}

impl DemoState {
    pub fn new() -> Self {
        Self {
            writer: PacketWriter::new(),
            packet: Vec::new(),
            grids: [None; MAX_ATLASES],
            style: Style3D::AUTHENTIC,
            sprites: Vec::with_capacity(128),
            draws: Vec::with_capacity(16),
        }
    }

    pub fn packet(&self) -> &[u8] {
        &self.packet
    }

    #[allow(clippy::too_many_arguments)]
    pub fn set_atlas_grid(
        &mut self,
        atlas: u32,
        ox: u32,
        oy: u32,
        cw: u32,
        ch: u32,
        columns: u32,
        frames: u32,
    ) -> i32 {
        let Some(slot) = self.grids.get_mut(atlas as usize) else {
            return -1;
        };
        match Grid::new([ox, oy], [cw, ch], columns, frames) {
            Some(grid) => {
                *slot = Some(grid);
                0
            }
            None => -1,
        }
    }

    pub fn style(&self) -> Style3D {
        self.style
    }

    pub fn set_style(&mut self, style: Style3D) -> i32 {
        self.style = style;
        0
    }

    fn rect(&self, atlas: u32, index: u32) -> [u16; 4] {
        self.grids
            .get(atlas as usize)
            .copied()
            .flatten()
            .and_then(|g| g.rect(index))
            .unwrap_or([0, 0, 0, 0])
    }

    /// Returns the packet length, or 0 on failure.
    pub fn build(&mut self, mode: u32, frame: u32) -> u32 {
        self.writer.begin();
        let ok = match mode {
            MODE_2D => self.scene_2d(frame, false),
            MODE_3D => self.scene_3d(frame, self.style.internal[0], self.style.internal[1]),
            MODE_HYBRID => self.scene_3d(frame, 320, 224) && self.scene_2d(frame, true),
            _ => false,
        };
        if !ok {
            self.packet.clear();
            return 0;
        }
        match self.writer.finish(frame, 0, 1) {
            Ok(bytes) => {
                self.packet.clear();
                self.packet.extend_from_slice(bytes);
                u32::try_from(self.packet.len()).unwrap_or(0)
            }
            Err(_) => 0,
        }
    }

    fn hero_x(frame: u32) -> (f32, bool) {
        const SPAN: u32 = 448;
        let p = frame % (SPAN * 2);
        if p < SPAN {
            (48.0 + p as f32, false)
        } else {
            (48.0 + (SPAN * 2 - p) as f32, true)
        }
    }

    fn scene_2d(&mut self, frame: u32, overlay: bool) -> bool {
        const VW: f32 = 320.0;
        const GROUND_Y: f32 = 192.0;
        let (hero_x, facing_left) = Self::hero_x(frame);
        let cam_x = if overlay {
            160.0
        } else {
            hero_x.clamp(160.0, 384.0)
        };
        let cam = [cam_x, 112.0];
        let left = cam_x - VW / 2.0;
        self.sprites.clear();
        let hill = self.rect(ids::ATLAS_TILES, TILE_HILL);
        let top = self.rect(ids::ATLAS_TILES, TILE_GROUND_TOP);
        let fill = self.rect(ids::ATLAS_TILES, TILE_GROUND_FILL);
        let sparkle = self.rect(ids::ATLAS_TILES, TILE_SPARKLE);

        if !overlay {
            // Far hills: half-speed parallax, expressed in world space.
            let shift = (cam_x * 0.5) % 16.0;
            for i in 0..22u16 {
                let sx = f32::from(i) * 16.0 - shift;
                let mut s = Sprite2D::new(ids::ATLAS_TILES, hill, [left + sx, GROUND_Y - 16.0]);
                s.layer = 0;
                s.order = i;
                s.tint = rgba(150, 130, 210, 255);
                self.sprites.push(s);
            }
            // Ground: two rows scrolling at full speed.
            let first = (left / 16.0).floor() as i32;
            for (row, rect) in [(0u16, top), (1, fill), (2, fill)] {
                for c in 0..22i32 {
                    let x = (first + c) as f32 * 16.0;
                    let mut s = Sprite2D::new(
                        ids::ATLAS_TILES,
                        rect,
                        [x, GROUND_Y + f32::from(row) * 16.0],
                    );
                    s.layer = 1;
                    s.order = row * 32 + c as u16;
                    self.sprites.push(s);
                }
            }
        }

        // Hero: 4-frame walk cycle at 8 ticks per frame.
        let anim = (frame / 8) % 4;
        let hx = if overlay {
            160.0 + (hero_x - 272.0) * 0.25
        } else {
            hero_x
        };
        let mut hero = Sprite2D::new(
            ids::ATLAS_HERO,
            self.rect(ids::ATLAS_HERO, anim),
            [hx, GROUND_Y],
        );
        hero.pivot = [16.0, 32.0];
        hero.layer = 2;
        if facing_left {
            hero.flags |= sprite_flags::FLIP_X;
        }
        if overlay {
            hero.scale = [2.0, 2.0];
        }
        self.sprites.push(hero);

        // Additive sparkles orbiting the hero, rotated and tinted.
        for i in 0..3u16 {
            let a = frame as f32 * 0.05 + f32::from(i) * 2.094;
            let mut s = Sprite2D::new(
                ids::ATLAS_TILES,
                sparkle,
                [hx + a.cos() * 22.0, GROUND_Y - 20.0 + a.sin() * 10.0],
            );
            s.pivot = [8.0, 8.0];
            s.rotation = a;
            s.layer = 3;
            s.order = i;
            s.flags = sprite_flags::BLEND_ADDITIVE;
            s.tint = [
                rgba(255, 220, 90, 255),
                rgba(90, 220, 255, 255),
                rgba(255, 110, 200, 255),
            ][usize::from(i)];
            self.sprites.push(s);
        }

        let header = Sprites2DHeader {
            virtual_width: 320,
            virtual_height: 224,
            display_aspect: [4, 3],
            camera: cam,
            zoom: 1.0,
            rotation: 0.0,
            flags: sprites_flags::PIXEL_SNAP,
        };
        let desc = if overlay {
            PassDesc::new(PassKind::Sprites2D)
        } else {
            PassDesc::new(PassKind::Sprites2D).clear(rgba(28, 24, 64, 255))
        };
        self.writer.sprites_2d(desc, &header, &self.sprites).is_ok()
    }

    fn scene_3d(&mut self, frame: u32, w: u16, h: u16) -> bool {
        let t = frame as f32;
        let orbit = t * 0.006;
        let eye = [orbit.sin() * 6.5, 2.6, orbit.cos() * 6.5];
        let view = math::look_at(eye, [0.0, 0.8, 0.0], [0.0, 1.0, 0.0]);
        let projection = math::perspective(1.0, 4.0 / 3.0, 0.1, 50.0);
        self.draws.clear();
        let white = rgba(255, 255, 255, 255);
        self.draws.push(Draw3D {
            mesh_id: ids::MESH_PLANE,
            texture_id: ids::TEX_CHECKER,
            model: math::scale(40.0, 1.0, 40.0),
            tint: white,
            flags: 0,
            glow_id: 0,
            glow: 0.0,
            skin: [0; 4],
        });
        let spin = math::mul(&math::rotation_y(t * 0.02), &math::rotation_x(t * 0.013));
        let cube = math::mul(
            &math::translation(0.0, 1.2, 0.0),
            &math::mul(&spin, &math::scale(1.4, 1.4, 1.4)),
        );
        self.draws.push(Draw3D {
            mesh_id: ids::MESH_CUBE,
            texture_id: ids::TEX_CRATE,
            model: cube,
            tint: white,
            flags: 0,
            glow_id: 0,
            glow: 0.0,
            skin: [0; 4],
        });
        for i in 0..8u8 {
            let a = f32::from(i) * std::f32::consts::FRAC_PI_4;
            let m = math::mul(
                &math::translation(a.sin() * 7.0, 1.5, a.cos() * 7.0),
                &math::scale(0.7, 3.0, 0.7),
            );
            let tint = [rgba(255, 200, 200, 255), rgba(200, 220, 255, 255)][usize::from(i % 2)];
            self.draws.push(Draw3D {
                mesh_id: ids::MESH_CUBE,
                texture_id: ids::TEX_CRATE,
                model: m,
                tint,
                flags: 0,
                glow_id: 0,
                glow: 0.0,
                skin: [0; 4],
            });
        }
        let st = self.style;
        let fog_color = rgba(48, 36, 72, 255);
        let header = Scene3DHeader {
            view,
            projection,
            internal_width: w,
            internal_height: h,
            display_aspect: [4, 3],
            fog_color,
            fog_near: 5.0,
            fog_far: 18.0,
            ambient: rgba(80, 76, 96, 255),
            light_dir: [-0.40, -0.85, -0.35],
            light_color: rgba(255, 236, 210, 255),
            snap_precision: st.snap,
            affine: st.affine,
            color_bits: st.color_bits,
            dither: st.dither,
            dither_strength: st.dither_strength,
            flags: if st.lighting {
                scene3d_flags::LIGHTING
            } else {
                0
            } | if st.fog { scene3d_flags::FOG } else { 0 },
            shadow_strength: 0.0,
            shadow_distance: 0.0,
            shadow_size: 0,
            wet_height: 0.0,
            wet: [0; 4],
            ground: rgba(80, 76, 96, 255),
            haze: 0.0,
        };
        let desc = PassDesc::new(PassKind::Scene3D)
            .clear(fog_color)
            .clear_depth();
        self.writer
            .scene_3d(
                desc,
                &header,
                &Things3D {
                    draws: &self.draws,
                    ..Things3D::default()
                },
            )
            .is_ok()
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]
    use super::*;

    fn configured() -> DemoState {
        let mut s = DemoState::new();
        assert_eq!(s.set_atlas_grid(ids::ATLAS_HERO, 0, 0, 32, 32, 4, 4), 0);
        assert_eq!(s.set_atlas_grid(ids::ATLAS_TILES, 0, 0, 16, 16, 4, 4), 0);
        s
    }

    #[test]
    fn grid_lookup() {
        let s = configured();
        assert_eq!(s.rect(ids::ATLAS_HERO, 3), [96, 0, 32, 32]);
        assert_eq!(
            s.rect(ids::ATLAS_TILES, 4),
            [0, 0, 0, 0],
            "out of range frame yields an empty rect"
        );
        assert_eq!(s.rect(99, 0), [0, 0, 0, 0]);
    }

    #[test]
    fn rejects_bad_grids() {
        let mut s = DemoState::new();
        assert_eq!(s.set_atlas_grid(99, 0, 0, 16, 16, 4, 4), -1);
        assert_eq!(s.set_atlas_grid(1, 0, 0, 0, 16, 4, 4), -1);
        assert_eq!(s.set_atlas_grid(1, 65_000, 0, 1000, 16, 4, 4), -1);
    }

    #[test]
    fn frames_are_deterministic() {
        for mode in [MODE_2D, MODE_3D, MODE_HYBRID] {
            let mut a = configured();
            let mut b = configured();
            for f in [0, 1, 77, 1000] {
                assert!(a.build(mode, f) > 0);
                assert!(b.build(mode, f) > 0);
                assert_eq!(a.packet(), b.packet());
            }
        }
    }

    #[test]
    fn unknown_mode_fails_cleanly() {
        let mut s = configured();
        assert_eq!(s.build(9, 0), 0);
        assert!(s.packet().is_empty());
    }

    #[test]
    fn style_is_sanitized() {
        let st = Style3D::AUTHENTIC
            .with_raster(f32::NAN, 5.0, 99, 7, f32::INFINITY)
            .with_scene(false, false, 2, 5000);
        assert_eq!(
            st,
            Style3D {
                snap: 0.0,
                affine: 1.0,
                color_bits: 8,
                dither: 0,
                dither_strength: 0.0,
                fog: false,
                lighting: false,
                internal: [16, 1024],
            }
        );
    }

    #[test]
    fn grid_math_cannot_overflow() {
        let mut s = DemoState::new();
        // Origin near u32::MAX used to overflow in debug and wrap in release.
        assert_eq!(s.set_atlas_grid(1, u32::MAX, 0, 1, 1, 2, 2), -1);
        assert_eq!(s.set_atlas_grid(1, 0, 0, u32::MAX, 1, 2, 2), -1);
        assert_eq!(s.set_atlas_grid(1, 0, 0, 1, u32::MAX / 2 + 1, 1, 3), -1);
        // Every frame must fit in u16, not only the last one.
        assert_eq!(s.set_atlas_grid(1, 0, 0, 30_000, 16, 3, 2), 0);
        assert_eq!(s.set_atlas_grid(1, 0, 0, 30_000, 16, 3, 3), -1);
        assert_eq!(s.set_atlas_grid(1, 65_519, 0, 16, 16, 1, 1), 0);
        assert_eq!(s.set_atlas_grid(1, 65_520, 0, 16, 16, 1, 1), -1);
    }

    #[test]
    fn style_reaches_the_packet() {
        let mut s = configured();
        s.set_style(
            Style3D::AUTHENTIC
                .with_raster(0.0, 0.0, 5, 1, 0.5)
                .with_scene(true, false, 640, 480),
        );
        assert!(s.build(MODE_3D, 0) > 0);
        let p = s.packet();
        let payload = u32::from_le_bytes([p[56], p[57], p[58], p[59]]) as usize;
        let f32_at = |o: usize| f32::from_le_bytes([p[o], p[o + 1], p[o + 2], p[o + 3]]);
        let u16_at = |o: usize| u16::from_le_bytes([p[o], p[o + 1]]);
        assert_eq!((u16_at(payload + 128), u16_at(payload + 130)), (640, 480));
        assert_eq!(f32_at(payload + 180), 0.5, "dither strength");
        let flags = u32::from_le_bytes([
            p[payload + 188],
            p[payload + 189],
            p[payload + 190],
            p[payload + 191],
        ]);
        assert_eq!(flags, scene3d_flags::FOG, "lighting off, fog on");
    }
}
