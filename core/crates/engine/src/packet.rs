//! Frame packets from the world.
//!
//! Pass layout by project kind:
//! - `2d`: world sprites (clears to the scene's clear colour), then HUD.
//! - `3d`: 3D scene (clears colour and depth), then HUD.
//! - `hybrid`: 3D scene at the 2D virtual resolution, world sprites over it,
//!   then HUD.
//!
//! The HUD pass holds sprites with `space: "screen"`, positioned in virtual
//! pixels from the top-left; it is only emitted when there are such sprites.
//! Its resolution is `render2d` when present, otherwise the 3D internal
//! resolution. Resource IDs in packets are asset handles (asset index + 1).
//!
//! Sprites and tiles of the world pass come in the order they are drawn in:
//! by layer, then order, then tile maps before sprites and sprites before
//! texts (what stands on a map or is written on a box is in front of it
//! without a number for that), then entity ID, and the tiles of a map row by
//! row. Only the tiles in view are written, so a map costs what is seen of
//! it. The HUD pass has the same order.
//!
//! Interpolation: hosts step the simulation at a fixed rate and render at
//! display rate, passing `alpha` in `[0, 1]`, the fraction of a step elapsed
//! since the last one. Transforms and cameras are blended between the previous
//! and the current step; this affects only the picture, never the simulation.

use crate::components::*;
use crate::ecs::Entity;
use crate::look::SceneLook;
use crate::math::{self, Vec2, Vec3};
use crate::project::{Project, ProjectKind, Style3D};
use crate::sort;
use crate::story::shaded;
use crate::text::{self, Line, Text2D};
use crate::tiles::{self, CHUNK, Parallax2D, Rect, Tilemap2D};
use crate::world::{MAX_LIVE_ENTITIES, View2D, View3D, World};
use alloc::string::String;
use alloc::vec::Vec;
use retro32_frame_packet::*;

const DEFAULT_LIGHT_DIR: Vec3 = Vec3::new(-0.4, -1.0, -0.3);

/// Most sprites and tiles of one pass: the renderer's budget
/// (`DEFAULT_LIMITS` in `protocol/src/frame-packet.ts`).
pub const MAX_PASS_SPRITES: usize = 65_536;
/// Most tiles, letters and repeated pictures of one frame. Every entity's own
/// sprite has its place besides them.
pub const MAX_EXTRA_SPRITES: usize = MAX_PASS_SPRITES - MAX_LIVE_ENTITIES;
/// Most copies of a repeated layer along one axis.
const MAX_REPEATS: i32 = 64;

/// What the world pass shows: the middle of the view, its size in pixels and
/// how they lie on the world. The editor looks at a scene with its own.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Look {
    pub view: View2D,
    pub width: u16,
    pub height: u16,
    /// The renderer puts every sprite on a whole pixel.
    pub snap: bool,
}

impl Look {
    /// The part of the world in view, as a rectangle around it.
    fn area(&self) -> Rect {
        let half = Vec2::new(
            f32::from(self.width) * 0.5 / self.view.zoom,
            f32::from(self.height) * 0.5 / self.view.zoom,
        );
        let (s, c) = math::sin_cos(self.view.rotation);
        let (s, c) = (s.abs(), c.abs());
        let h = Vec2::new(half.x * c + half.y * s, half.x * s + half.y * c);
        let m = self.view.centre;
        [m.x - h.x, m.y - h.y, m.x + h.x, m.y + h.y]
    }

    /// The place in the world that is seen at a point of the picture.
    pub(crate) fn world_point(&self, p: Vec2) -> Vec2 {
        let x = (p.x - f32::from(self.width) * 0.5) / self.view.zoom;
        let y = (p.y - f32::from(self.height) * 0.5) / self.view.zoom;
        let (s, c) = math::sin_cos(self.view.rotation);
        self.view.centre + Vec2::new(x * c - y * s, x * s + y * c)
    }

    /// How much larger or smaller a tile has to be so that it ends on the
    /// pixel on which the next one starts. The renderer rounds where a sprite
    /// starts, not where it ends, so between two tiles that are 12.3 pixels
    /// wide a line would stay open here and there.
    fn fitted(&self, v: f32, size: f32, axis: usize) -> f32 {
        if !self.snap || self.view.rotation != 0.0 {
            return 1.0;
        }
        let pixels = self.pixel(v + size, axis) - self.pixel(v, axis);
        (pixels / (f64::from(size) * f64::from(self.view.zoom))) as f32
    }

    /// The whole pixel on which the renderer puts the world coordinate `v`.
    /// The same arithmetic as `sprite-batch.ts`, in 64 bits as there.
    fn pixel(&self, v: f32, axis: usize) -> f64 {
        let (camera, size) = if axis == 0 {
            (self.view.centre.x, self.width)
        } else {
            (self.view.centre.y, self.height)
        };
        let at = (f64::from(v) - f64::from(camera)) * f64::from(self.view.zoom);
        math::floor64(at + f64::from(size) / 2.0 + 0.5)
    }
}

/// A layer or order as the packet holds it, where they start at 0: the
/// renderer only compares them.
fn in_packet(v: i16) -> u16 {
    (v as u16) ^ 0x8000
}

/// What is drawn: at the same place in the order, maps come first and texts last.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum What {
    Map,
    Sprite,
    Particles,
    Text,
}

/// Something of the world or the HUD pass, sorted by when it is drawn.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
struct Item {
    layer: i16,
    order: i16,
    what: What,
    entity: Entity,
}

/// Where copies of a repeated layer are drawn along one axis: first and last
/// copy, and the distance between them.
type Copies = (i32, i32, f32);

/// The copies of something that reaches from `lo` to `hi` and that comes back
/// every `repeat` units which `from..to` shows. Without a repeat: itself.
fn copies(lo: f32, hi: f32, repeat: f32, from: f32, to: f32) -> Copies {
    if repeat <= 0.0 {
        return (0, 0, 0.0);
    }
    let far = 1.0e6;
    let first = math::clamp(math::floor((from - hi) / repeat), -far, far) as i32;
    let last = math::clamp(math::floor((to - lo) / repeat) + 1.0, -far, far) as i32;
    (first, last.min(first + MAX_REPEATS - 1), repeat)
}

#[derive(Default)]
pub struct PacketBuilder {
    writer: PacketWriter,
    items: Vec<Item>,
    world_sprites: Vec<Sprite2D>,
    hud_sprites: Vec<Sprite2D>,
    /// Where the columns of a map start, and how wide its tiles are drawn.
    columns: Vec<(f32, f32)>,
    /// A text with its variables, and its lines.
    words: String,
    lines: Vec<Line>,
    /// Tiles, letters and repeated pictures that may still be written in this frame.
    extras: usize,
    /// The last frame had more tiles in view than it could hold.
    pub left_out: bool,
    draws: Vec<Draw3D>,
    bones: Vec<BoneRows>,
    trails: Vec<TrailEdge>,
    lamps: Vec<Light2D>,
    billboards: Vec<Billboard>,
    /// Entities drawn without interpolation this frame, sorted.
    skip: Vec<Entity>,
    /// Of the things that are only drawn from near or from far away, those
    /// that were in the last picture, sorted.
    ranged: Vec<Entity>,
    /// How much sooner things change to what is for far away; nothing: as the
    /// game says it. See [`PacketBuilder::set_near`].
    near: Option<f32>,
}

/// Distances up to here become shorter by the whole of what a slow device
/// asks for, and from twice as far on they stay as they are.
const NEAR_THINGS: f32 = 100.0;

impl PacketBuilder {
    pub fn new() -> PacketBuilder {
        PacketBuilder::default()
    }

    /// For a device that is too slow for all of the fine things: what is only
    /// drawn from near is left out, or changed for what is there from far
    /// away, at `near` (0.1 to 1) times the distance. Both ends of a range
    /// move alike, so nothing is missing between the two.
    pub fn set_near(&mut self, near: f32) {
        self.near = (0.1..1.0).contains(&near).then_some(near);
    }

    fn sooner(&self, far: f32) -> f32 {
        let Some(near) = self.near else { return far };
        let share = math::clamp(far / NEAR_THINGS - 1.0, 0.0, 1.0);
        far * (near + (1.0 - near) * share)
    }

    /// Builds the packet for the world's current step. The slice stays valid
    /// until the next call. `look` writes the tiles that somebody sees who
    /// looks at the world in another way than the game's camera: the editor,
    /// which puts its own camera into the packet.
    pub fn build(
        &mut self,
        project: &Project,
        world: &World,
        alpha: f32,
        look: Option<Look>,
    ) -> Result<&[u8], WriteError> {
        let alpha = if alpha.is_nan() {
            1.0
        } else {
            math::clamp(alpha, 0.0, 1.0)
        };
        self.skip.clear();
        self.skip.extend_from_slice(&world.no_interp);
        sort::sort(&mut self.skip);
        self.skip.dedup();
        let own = Look::of_game(project, world, alpha);
        // Whoever looks in another way sees lamps that the game's camera does not.
        let lit = look.is_none().then(|| own.area());
        self.collect_sprites(project, world, alpha, look.unwrap_or(own));
        self.writer.begin();
        let looks = project
            .scenes
            .get(world.scene())
            .map_or(&project.look, |s| &s.look);
        let marks = mark(looks);
        let clear = world.environment.clear_color;
        let hud_size = match (project.render2d, project.render3d) {
            (Some(r), _) => (r.width, r.height, r.aspect),
            (None, Some(s)) => (s.internal_width, s.internal_height, [0, 0]),
            (None, None) => (320, 240, [0, 0]),
        };
        match project.kind {
            ProjectKind::TwoD => {
                self.world_pass(project, own, Some(clear), marks)?;
                self.darkness(project, world, alpha, own, lit)?;
            }
            ProjectKind::ThreeD | ProjectKind::Hybrid => {
                let style = looks.style;
                let (w, h, aspect) = match (project.kind, project.render2d) {
                    (ProjectKind::Hybrid, Some(r)) => (r.width, r.height, r.aspect),
                    _ => (style.internal_width, style.internal_height, [0, 0]),
                };
                self.collect_draws(world, alpha);
                let header = scene_header(world, looks, w, h, aspect, alpha);
                self.collect_billboards(project, world, alpha, &header);
                self.trails.clear();
                for (e, path) in world.trail_paths.iter() {
                    if let Some(trail) = world.trail.get(e) {
                        trail.draw(path, alpha, world.dt, &mut self.trails);
                    }
                }
                let lamps = lamps3d(world, alpha);
                let mut desc = PassDesc::new(PassKind::Scene3D).clear(clear).clear_depth();
                desc.flags |= marks;
                self.writer.scene_3d(
                    desc,
                    &header,
                    &Things3D {
                        draws: &self.draws,
                        lights: &lamps,
                        billboards: &self.billboards,
                        bones: &self.bones,
                        trails: &self.trails,
                    },
                )?;
                if project.kind == ProjectKind::Hybrid {
                    self.world_pass(project, own, None, marks)?;
                    self.darkness(project, world, alpha, own, lit)?;
                }
            }
        }
        let seed = world.tick as u32;
        let effects = world.effects_now(alpha);
        let light = looks.before_screen(&effects, world.bars(project, alpha), seed);
        let end = looks.at_the_end(&effects, seed);
        let palette = &looks.palette.colors;
        if self.hud_sprites.is_empty() {
            // Nothing is between the two, so they are done in one.
            let both = match (light, end) {
                (Some(light), Some(end)) => Some(FinishHeader {
                    glow: light.glow,
                    glow_threshold: light.glow_threshold,
                    glow_size: light.glow_size,
                    vignette: light.vignette,
                    bars: light.bars,
                    ..end
                }),
                (light, end) => light.or(end),
            };
            if let Some(header) = both {
                self.writer.picture_finish(&header, palette)?;
            }
        } else {
            if let Some(header) = light {
                self.writer.picture_finish(&header, &[])?;
            }
            let (w, h, aspect) = hud_size;
            let header = Sprites2DHeader {
                virtual_width: w,
                virtual_height: h,
                display_aspect: aspect,
                camera: [f32::from(w) * 0.5, f32::from(h) * 0.5],
                zoom: 1.0,
                rotation: 0.0,
                flags: sprites_flags::PIXEL_SNAP,
            };
            let mut desc = PassDesc::new(PassKind::Sprites2D);
            // Letters and bars keep their pixels, however fine the picture is.
            desc.flags |= marks & pass_flags::WINDOW;
            self.writer.sprites_2d(desc, &header, &self.hud_sprites)?;
            if let Some(header) = end {
                self.writer.picture_finish(&header, palette)?;
            }
        }
        self.writer.finish(world.tick as u32, 0, 1)
    }

    fn world_pass(
        &mut self,
        project: &Project,
        look: Look,
        clear: Option<u32>,
        marks: u16,
    ) -> Result<(), WriteError> {
        let header = Sprites2DHeader {
            virtual_width: look.width,
            virtual_height: look.height,
            display_aspect: project.render2d.map_or([0, 0], |r| r.aspect),
            camera: [look.view.centre.x, look.view.centre.y],
            zoom: look.view.zoom,
            rotation: look.view.rotation,
            flags: if look.snap {
                sprites_flags::PIXEL_SNAP
            } else {
                0
            },
        };
        let mut desc = PassDesc::new(PassKind::Sprites2D);
        if let Some(c) = clear {
            desc = desc.clear(c);
        }
        desc.flags |= marks;
        self.writer.sprites_2d(desc, &header, &self.world_sprites)
    }

    /// The dark of a 2D scene, and the lamps in it: those that reach into
    /// `seen`, or all of them.
    fn darkness(
        &mut self,
        project: &Project,
        world: &World,
        alpha: f32,
        look: Look,
        seen: Option<[f32; 4]>,
    ) -> Result<(), WriteError> {
        const BRIGHT: u32 = 0x00ff_ffff;
        let ambient = world.environment.light;
        if ambient & BRIGHT == BRIGHT {
            return Ok(());
        }
        self.lamps.clear();
        for (e, l) in world.light.iter().filter(|(_, l)| l.range > 0.0) {
            let Some(at) = self.blended2d(world, e, alpha) else {
                continue;
            };
            let mut p = at.position;
            if let Some(layer) = world.carriers.get(e).and_then(|c| world.parallax.get(*c)) {
                p = p + Look::shift(project, world, alpha, layer, look);
            }
            let reaches = seen.is_none_or(|area| {
                p.x + l.range > area[0]
                    && p.y + l.range > area[1]
                    && p.x - l.range < area[2]
                    && p.y - l.range < area[3]
            });
            if reaches && self.lamps.len() < MAX_LIGHTS_2D {
                self.lamps.push(Light2D {
                    position: [p.x, p.y],
                    radius: l.range,
                    color: l.color,
                    intensity: l.intensity,
                });
            }
        }
        let header = Lights2DHeader {
            virtual_width: look.width,
            virtual_height: look.height,
            display_aspect: project.render2d.map_or([0, 0], |r| r.aspect),
            camera: [look.view.centre.x, look.view.centre.y],
            zoom: look.view.zoom,
            rotation: look.view.rotation,
            ambient,
        };
        self.writer
            .lights_2d(PassDesc::new(PassKind::Lights2D), &header, &self.lamps)
    }

    fn collect_sprites(&mut self, project: &Project, world: &World, alpha: f32, look: Look) {
        self.world_sprites.clear();
        self.hud_sprites.clear();
        self.extras = MAX_EXTRA_SPRITES;
        self.left_out = false;
        self.items.clear();
        for (entity, s) in world.sprite.iter().filter(|(_, s)| s.visible) {
            self.items.push(Item {
                layer: s.layer,
                order: s.order,
                what: What::Sprite,
                entity,
            });
        }
        for (entity, m) in world.tilemap.iter().filter(|(_, m)| m.visible) {
            self.items.push(Item {
                layer: m.layer,
                order: m.order,
                what: What::Map,
                entity,
            });
        }
        for (entity, p) in world.emitter.iter().filter(|(_, p)| p.flat) {
            self.items.push(Item {
                layer: p.layer,
                order: p.order,
                what: What::Particles,
                entity,
            });
        }
        for (entity, t) in world.text.iter().filter(|(_, t)| t.visible) {
            self.items.push(Item {
                layer: t.layer,
                order: t.order,
                what: What::Text,
                entity,
            });
        }
        // A cinematic has the screen to itself.
        if let Some(film) = world.film.as_ref().filter(|f| f.hides) {
            self.items.retain(|item| {
                let e = item.entity;
                let on_screen = match item.what {
                    What::Map => false,
                    What::Sprite => world
                        .sprite
                        .get(e)
                        .is_some_and(|s| s.space == Space::Screen),
                    What::Particles => world.emitter.get(e).is_some_and(|p| p.on_screen),
                    What::Text => world.text.get(e).is_some_and(|t| t.space == Space::Screen),
                };
                !on_screen || film.kept.binary_search(&e).is_ok()
            });
        }
        sort::sort(&mut self.items);
        let items = core::mem::take(&mut self.items);
        for item in &items {
            let e = item.entity;
            let Some(mut t) = self.blended2d(world, e, alpha) else {
                continue;
            };
            let carrier = world.carriers.get(e).and_then(|c| world.parallax.get(*c));
            let shade = world.shades.get(e).copied();
            match item.what {
                What::Map => {
                    if let Some(m) = world.tilemap.get(e) {
                        let at = carrier.map_or(t.position, |p| {
                            t.position + Look::shift(project, world, alpha, p, look)
                        });
                        self.push_map(project, m, at, carrier, look, world.time());
                    }
                }
                What::Sprite => {
                    let Some(s) = world.sprite.get(e) else {
                        continue;
                    };
                    match (s.space, carrier) {
                        (Space::Screen, _) => {
                            if let Some(sprite) = sprite_of(project, s, &t, shade) {
                                self.hud_sprites.push(sprite);
                            }
                        }
                        (Space::World, None) => {
                            if let Some(sprite) = sprite_of(project, s, &t, shade) {
                                self.world_sprites.push(sprite);
                            }
                        }
                        (Space::World, Some(p)) => {
                            t.position = t.position + Look::shift(project, world, alpha, p, look);
                            if let Some(sprite) = sprite_of(project, s, &t, shade) {
                                self.push_copies(sprite, p, look);
                            }
                        }
                    }
                }
                What::Particles => {
                    let shift =
                        carrier.map_or(Vec2::ZERO, |p| Look::shift(project, world, alpha, p, look));
                    self.push_particles(project, world, e, alpha, shift);
                }
                What::Text => {
                    if let Some(text) = world.text.get(e) {
                        if let (Space::World, Some(p)) = (text.space, carrier) {
                            t.position = t.position + Look::shift(project, world, alpha, p, look);
                        }
                        self.push_text(project, world, text, &t, shade);
                    }
                }
            }
        }
        self.items = items;
    }

    /// The entity's place in the picture, between the last step and this one.
    fn blended2d(&self, world: &World, e: Entity, alpha: f32) -> Option<Transform2D> {
        let cur = world.world2d.get(e)?;
        Some(if alpha >= 1.0 || self.skip.binary_search(&e).is_ok() {
            *cur
        } else {
            match world.prev2d.get(e) {
                Some(p) => Transform2D {
                    position: p.position.lerp(cur.position, alpha),
                    rotation: math::lerp_angle(p.rotation, cur.rotation, alpha),
                    scale: p.scale.lerp(cur.scale, alpha),
                },
                None => *cur,
            }
        })
    }

    fn push_particles(
        &mut self,
        project: &Project,
        world: &World,
        e: Entity,
        alpha: f32,
        shift: Vec2,
    ) {
        let (Some(emitter), Some(cloud)) = (world.emitter.get(e), world.particles.clouds.get(e))
        else {
            return;
        };
        let sheet = project.asset(emitter.atlas).and_then(|a| a.sheet.as_ref());
        let Some(sheet) = sheet else {
            return;
        };
        let (out, shift) = if emitter.on_screen {
            (&mut self.hud_sprites, Vec2::ZERO)
        } else {
            (&mut self.world_sprites, shift)
        };
        for p in &cloud.all {
            if self.extras == 0 {
                self.left_out = true;
                return;
            }
            let seen = emitter.seen(p, world.dt * (1.0 - alpha));
            if seen.color >> 24 == 0 {
                continue;
            }
            self.extras -= 1;
            let src = sheet.frame_rect(seen.frame);
            out.push(Sprite2D {
                atlas_id: emitter.atlas,
                src,
                position: [seen.position.x + shift.x, seen.position.y + shift.y],
                scale: [seen.size; 2],
                rotation: seen.angle,
                pivot: [f32::from(src[2]) * 0.5, f32::from(src[3]) * 0.5],
                tint: seen.color,
                layer: in_packet(emitter.layer),
                order: in_packet(emitter.order),
                flags: blend_flags(emitter.additive),
            });
        }
    }

    /// The particles of a 3D scene, the furthest first: they lie over each
    /// other in the order in which they are written.
    fn collect_billboards(
        &mut self,
        project: &Project,
        world: &World,
        alpha: f32,
        header: &Scene3DHeader,
    ) {
        self.billboards.clear();
        for (e, cloud) in world.particles.clouds.iter() {
            let Some(emitter) = world.emitter.get(e).filter(|p| !p.flat) else {
                continue;
            };
            let sheet = project.asset(emitter.atlas).and_then(|a| a.sheet.as_ref());
            let Some(sheet) = sheet else {
                continue;
            };
            for p in &cloud.all {
                let seen = emitter.seen(p, world.dt * (1.0 - alpha));
                if seen.color >> 24 == 0 {
                    continue;
                }
                let src = sheet.frame_rect(seen.frame);
                let wide = f32::from(src[2]) / f32::from(src[3]);
                self.billboards.push(Billboard {
                    atlas_id: emitter.atlas,
                    src,
                    position: seen.position.to_array(),
                    size: [seen.size * wide, seen.size],
                    rotation: seen.angle,
                    tint: seen.color,
                    flags: blend_flags(emitter.additive),
                });
            }
        }
        // The third row of the view matrix gives the way towards the camera.
        let v = &header.view;
        let near = |b: &Billboard| {
            let [x, y, z] = b.position;
            v[2] * x + v[6] * y + v[10] * z
        };
        sort::sort_by(&mut self.billboards, |a, b| near(a) < near(b));
    }

    /// The letters of a text that are to be seen. Each is a sprite with the
    /// text's own place and transform whose pivot says where on the text it
    /// is, so the renderer puts all of them on the same whole pixel.
    fn push_text(
        &mut self,
        project: &Project,
        world: &World,
        t: &Text2D,
        at: &Transform2D,
        shade: Option<u32>,
    ) {
        let sheet = project.asset(t.atlas).and_then(|a| a.sheet.as_ref());
        let Some((sheet, font)) = sheet.and_then(|s| Some((s, s.font.as_ref()?))) else {
            return;
        };
        if self.extras == 0 {
            self.left_out = true;
            return;
        }
        let mut words = core::mem::take(&mut self.words);
        let mut lines = core::mem::take(&mut self.lines);
        text::expand(&t.text, &world.vars, &mut words);
        let count = font.lay_out(&words, t.width, &mut lines);
        let colour = |tint: u32| shade.map_or(tint, |shade| shaded(tint, shade));
        let mut letter = Sprite2D {
            atlas_id: t.atlas,
            src: [0; 4],
            position: [at.position.x, at.position.y],
            scale: [at.scale.x, at.scale.y],
            rotation: at.rotation,
            pivot: [0.0, 0.0],
            tint: colour(t.tint),
            layer: in_packet(t.layer),
            order: in_packet(t.order),
            flags: 0,
        };
        let shown = t.shown(count, project.simulation.fixed_step_hz);
        let shadow = Some(colour(t.shadow)).filter(|c| c >> 24 != 0);
        let below = i32::from(font.shadow);
        let out = match t.space {
            Space::Screen => &mut self.hud_sprites,
            Space::World => &mut self.world_sprites,
        };
        'all: for (i, line) in lines.iter().enumerate() {
            let (mut x, y) = t.place(font, &lines, i);
            for (n, c) in (line.before..).zip(words[line.from..line.to].chars()) {
                if n >= shown {
                    break 'all;
                }
                let (frame, width) = font.glyph(c);
                if let Some(frame) = frame {
                    let needs = 1 + usize::from(shadow.is_some());
                    if self.extras < needs {
                        self.left_out = true;
                        break 'all;
                    }
                    self.extras -= needs;
                    letter.src = sheet.frame_rect(frame);
                    if let Some(tint) = shadow {
                        out.push(Sprite2D {
                            pivot: [-(x + below) as f32, -(y + below) as f32],
                            tint,
                            ..letter
                        });
                    }
                    out.push(Sprite2D {
                        pivot: [-x as f32, -y as f32],
                        ..letter
                    });
                }
                x += width + font.spacing();
            }
        }
        self.words = words;
        self.lines = lines;
    }

    /// A sprite of a layer that may repeat.
    fn push_copies(&mut self, sprite: Sprite2D, layer: &Parallax2D, look: Look) {
        let area = look.area();
        let [_, _, w, h] = sprite.src;
        let [px, py] = sprite.pivot;
        let reach = Vec2::new(
            math::max(px.abs(), (f32::from(w) - px).abs()) * sprite.scale[0].abs(),
            math::max(py.abs(), (f32::from(h) - py).abs()) * sprite.scale[1].abs(),
        )
        .length();
        let [x, y] = sprite.position;
        let across = copies(x - reach, x + reach, layer.repeat.x, area[0], area[2]);
        let down = copies(y - reach, y + reach, layer.repeat.y, area[1], area[3]);
        for (i, j) in grid(across, down) {
            if (i, j) != (across.0, down.0) {
                // The first one is the entity's own.
                if self.extras == 0 {
                    self.left_out = true;
                    return;
                }
                self.extras -= 1;
            }
            self.world_sprites.push(Sprite2D {
                position: [x + i as f32 * across.2, y + j as f32 * down.2],
                ..sprite
            });
        }
    }

    /// The tiles of a map that `look` shows, and those of its copies when a
    /// layer repeats it.
    fn push_map(
        &mut self,
        project: &Project,
        m: &Tilemap2D,
        at: Vec2,
        layer: Option<&Parallax2D>,
        look: Look,
        seconds: f64,
    ) {
        let Some(sheet) = project.asset(m.atlas).and_then(|a| a.sheet.as_ref()) else {
            return;
        };
        let Some((x0, y0, x1, y1)) = m.chunk_extent() else {
            return;
        };
        let area = look.area();
        let (cw, ch) = (f32::from(m.cell[0]), f32::from(m.cell[1]));
        let largest = sheet.largest.map(f32::from);
        let repeat = layer.map_or(Vec2::ZERO, |p| p.repeat);
        let picture = sheet.picture(m.atlas, m.palette);
        let moving = sheet.moving_at(seconds);
        let side = CHUNK as f32;
        let across = copies(
            at.x + x0 as f32 * side * cw,
            at.x + (x1 + 1) as f32 * side * cw + largest[0],
            repeat.x,
            area[0],
            area[2],
        );
        let down = copies(
            at.y + y0 as f32 * side * ch,
            at.y + (y1 + 1) as f32 * side * ch + largest[1],
            repeat.y,
            area[1],
            area[3],
        );
        for (i, j) in grid(across, down) {
            let origin = Vec2::new(at.x + i as f32 * across.2, at.y + j as f32 * down.2);
            // Tiles that end or start on the edge of the view are not in it. A frame
            // that is larger than its cell is seen from further right and below.
            let cells = (
                tiles::cell_index(area[0] - origin.x - largest[0], m.cell[0]) + 1,
                tiles::cell_index(area[1] - origin.y - largest[1], m.cell[1]) + 1,
                tiles::cell_index_up(area[2] - origin.x, m.cell[0]) - 1,
                tiles::cell_index_up(area[3] - origin.y, m.cell[1]) - 1,
            );
            // What is the same for all tiles of a column or a row is worked out once:
            // a frame may hold tens of thousands of tiles.
            let (first, last) = (cells.0.max(x0 * CHUNK), cells.2.min((x1 + 1) * CHUNK - 1));
            self.columns.clear();
            self.columns.extend((first..=last).map(|c| {
                let x = origin.x + c as f32 * cw;
                (x, look.fitted(x, cw, 0))
            }));
            let mut row = (i32::MIN, 0.0, 1.0);
            m.tiles_in((first, cells.1, last, cells.3), |c, r, frame| {
                if self.extras == 0 {
                    self.left_out = true;
                    return false;
                }
                self.extras -= 1;
                if row.0 != r {
                    let y = origin.y + r as f32 * ch;
                    row = (r, y, look.fitted(y, ch, 1));
                }
                let Some(&(x, wide)) = self.columns.get((c - first) as usize) else {
                    return true;
                };
                let shown = match moving.binary_search_by(|m| m.0.cmp(&frame)) {
                    Ok(i) => moving[i].1,
                    Err(_) => frame,
                };
                self.world_sprites.push(Sprite2D {
                    atlas_id: picture,
                    src: sheet.frame_rect(shown),
                    position: [x, row.1],
                    scale: [wide, row.2],
                    rotation: 0.0,
                    pivot: [0.0, 0.0],
                    tint: m.tint,
                    layer: in_packet(m.layer),
                    order: in_packet(m.order),
                    flags: 0,
                });
                true
            });
        }
    }

    /// Where an entity is in the picture, `alpha` of the way from the last step.
    fn seen3d(&self, world: &World, e: Entity, alpha: f32) -> Option<Transform3D> {
        let cur = world.world3d.get(e)?;
        if alpha >= 1.0 || self.skip.binary_search(&e).is_ok() {
            return Some(*cur);
        }
        Some(world.prev3d.get(e).map_or(*cur, |p| Transform3D {
            position: p.position.lerp(cur.position, alpha),
            rotation: p.rotation.nlerp(cur.rotation, alpha),
            scale: p.scale.lerp(cur.scale, alpha),
        }))
    }

    /// Whether a thing is as far from the camera as it wants to be. One that
    /// was in the last picture may stay a little longer, so that nothing comes
    /// and goes while somebody stands at the edge of its range.
    fn in_range(&self, world: &World, e: Entity, eye: Vec3, range: [f32; 2]) -> bool {
        let Some(t) = world.world3d.get(e) else {
            return false;
        };
        let more = match self.ranged.binary_search(&e) {
            Ok(_) => 0.03,
            Err(_) => 0.0,
        };
        let far = (t.position - eye).length();
        far >= self.sooner(range[0]) * (1.0 - more) && far < self.sooner(range[1]) * (1.0 + more)
    }

    fn collect_draws(&mut self, world: &World, alpha: f32) {
        self.draws.clear();
        self.bones.clear();
        let eye = eye_of(world, alpha);
        let mut ranged = Vec::new();
        for (e, m) in world.mesh.iter() {
            if !m.visible {
                continue;
            }
            if let Some(range) = m.range {
                if !self.in_range(world, e, eye, range) {
                    continue;
                }
                ranged.push(e);
            }
            let mut flags = 0;
            if m.unlit {
                flags |= draw3d_flags::UNLIT;
            }
            if m.double_sided {
                flags |= draw3d_flags::DOUBLE_SIDED;
            }
            match m.other_side {
                Some(OtherSide::Part) => flags |= draw3d_flags::OTHER_SIDE,
                Some(OtherSide::Window) => flags |= draw3d_flags::WINDOW,
                None => {}
            }
            if !m.fog {
                flags |= draw3d_flags::CLEAR;
            }
            flags |= match m.blend {
                Some(Through::Glass) => draw3d_flags::GLASS,
                Some(Through::Light) => draw3d_flags::LIGHT,
                None if m.edge > 0.0 => draw3d_flags::EDGED,
                None => 0,
            };
            let model = if m.joints.is_empty() {
                let Some(t) = self.seen3d(world, e, alpha) else {
                    continue;
                };
                if m.texture_scale > 0.0 {
                    flags |= draw3d_flags::repeat(m.texture_scale);
                }
                math::trs(t.position, t.rotation, t.scale)
            } else {
                // The bones say where it is, and nothing else does.
                let Some(bones) = world.bent.get(e) else {
                    continue;
                };
                let first = self.bones.len();
                for &b in bones {
                    let Some(t) = self.seen3d(world, b, alpha) else {
                        break;
                    };
                    let c = math::trs(t.position, t.rotation, t.scale);
                    self.bones.push([
                        c[0], c[4], c[8], c[12], c[1], c[5], c[9], c[13], c[2], c[6], c[10], c[14],
                    ]);
                }
                if self.bones.len() - first < bones.len() {
                    self.bones.truncate(first);
                    continue;
                }
                flags |= draw3d_flags::bent(first as u32);
                IDENTITY
            };
            self.draws.push(Draw3D {
                mesh_id: m.mesh,
                texture_id: m.texture,
                model,
                tint: m.tint,
                flags,
                glow_id: m.glow,
                glow: m.glow_strength,
                skin: [m.skin[0], m.skin[1], m.skin[2], m.skin[3].max(m.edge)]
                    .map(|x| math::round(x * 255.0) as u8),
            });
        }
        self.ranged = ranged;
    }
}

/// Where the game's camera is, `alpha` of the way from the last step.
fn eye_of(world: &World, alpha: f32) -> Vec3 {
    lerp_view3d(world.prev_view3d, world.view3d, alpha).map_or(Vec3::ZERO, |v| v.eye)
}

/// Every pair of a copy across and a copy down, row by row.
fn grid(across: Copies, down: Copies) -> impl Iterator<Item = (i32, i32)> {
    (down.0..=down.1).flat_map(move |j| (across.0..=across.1).map(move |i| (i, j)))
}

fn blend_flags(additive: bool) -> u32 {
    if additive {
        sprite_flags::BLEND_ADDITIVE
    } else {
        sprite_flags::BLEND_ALPHA
    }
}

/// The flags of the passes that show the world.
fn mark(look: &SceneLook) -> u16 {
    let mut flags = 0;
    if look.window {
        flags |= pass_flags::WINDOW;
    }
    if look.smooth {
        flags |= pass_flags::SMOOTH;
    }
    flags
}

/// The lamps that are nearest to the camera, as many as a picture can have,
/// without those that shine only behind it. Where a street has more, the last
/// ones among them shine less the nearer they are to those that are left out,
/// so that no lamp goes on or off at once.
fn lamps3d(world: &World, alpha: f32) -> Vec<Light3D> {
    let view = lerp_view3d(world.prev_view3d, world.view3d, alpha);
    let eye = view.map_or(Vec3::ZERO, |v| v.eye);
    let ahead = view.map_or(Vec3::ZERO, |v| (v.target - v.eye).normalize());
    let mut all: Vec<(f32, Light3D)> = Vec::new();
    for (e, l) in world.light.iter().filter(|(_, l)| l.range > 0.0) {
        let Some(t) = world.world3d.get(e) else {
            continue;
        };
        let from = world
            .prev3d
            .get(e)
            .filter(|_| !world.no_interp.contains(&e));
        let at = from.map_or(t.position, |p| p.position.lerp(t.position, alpha));
        if (at - eye).dot(ahead) < -l.range {
            continue;
        }
        all.push((
            (at - eye).length() - l.range,
            Light3D {
                position: at.to_array(),
                range: l.range,
                direction: t.rotation.rotate(l.direction).to_array(),
                cone: l.cone,
                color: l.color,
                intensity: l.intensity,
            },
        ));
    }
    sort::sort_by(&mut all, |a, b| a.0 < b.0);
    if let Some(&(limit, _)) = all.get(MAX_LIGHTS_3D) {
        let over = math::max(limit * 0.3, 1.0);
        for (far, l) in &mut all {
            l.intensity *= math::clamp((limit - *far) / over, 0.0, 1.0);
        }
    }
    all.truncate(MAX_LIGHTS_3D);
    all.into_iter().map(|(_, l)| l).collect()
}

/// The record of a sprite at `t`; none when its sheet is not there.
fn sprite_of(
    project: &Project,
    s: &SpriteRenderer,
    t: &Transform2D,
    shade: Option<u32>,
) -> Option<Sprite2D> {
    let sheet = project.asset(s.atlas).and_then(|a| a.sheet.as_ref())?;
    let mut flags = 0;
    if s.flip_x {
        flags |= sprite_flags::FLIP_X;
    }
    if s.flip_y {
        flags |= sprite_flags::FLIP_Y;
    }
    flags |= blend_flags(s.blend == Blend::Additive);
    let pivot = if s.sheet_pivot {
        sheet.pivot(s.frame)
    } else {
        s.pivot
    };
    Some(Sprite2D {
        atlas_id: sheet.picture(s.atlas, s.palette),
        src: sheet.frame_rect(s.frame),
        position: [t.position.x, t.position.y],
        scale: [t.scale.x, t.scale.y],
        rotation: t.rotation,
        pivot: [pivot.x, pivot.y],
        tint: shade.map_or(s.tint, |shade| shaded(s.tint, shade)),
        layer: in_packet(s.layer),
        order: in_packet(s.order),
        flags,
    })
}

impl Look {
    /// What the game's own camera shows, `alpha` of the way from the last step.
    pub(crate) fn of_game(project: &Project, world: &World, alpha: f32) -> Look {
        let r = project.render2d.unwrap_or(crate::project::Render2D {
            width: 320,
            height: 240,
            aspect: [0, 0],
            pixel_snap: true,
        });
        let window = project
            .scenes
            .get(world.scene())
            .is_some_and(|s| s.look.window);
        Look {
            view: lerp_view2d(world.prev_view2d, world.view2d, alpha).unwrap_or(View2D {
                centre: Vec2::new(f32::from(r.width) * 0.5, f32::from(r.height) * 0.5),
                zoom: 1.0,
                rotation: 0.0,
            }),
            width: r.width,
            height: r.height,
            // A picture as fine as the window has places between the pixels.
            snap: r.pixel_snap && !window,
        }
    }

    /// How far a layer is moved for this look. It stands where it was put
    /// when the corner (0, 0) of the level is the corner of the game's picture.
    pub(crate) fn shift(
        project: &Project,
        world: &World,
        alpha: f32,
        p: &Parallax2D,
        look: Look,
    ) -> Vec2 {
        let home = project.render2d.map_or(Vec2::new(160.0, 120.0), |r| {
            Vec2::new(f32::from(r.width) * 0.5, f32::from(r.height) * 0.5)
        });
        p.offset(look.view.centre, home, world.dt * (1.0 - alpha))
    }
}

pub(crate) fn default_style() -> Style3D {
    Style3D::preset("authentic-3d-retro").unwrap_or(Style3D {
        internal_width: 320,
        internal_height: 240,
        vertex_snap: 0.0,
        affine: 0.0,
        color_bits: 0,
        dither: 0,
        dither_strength: 0.0,
        lighting: true,
        fog: false,
    })
}

fn lerp_view2d(prev: Option<View2D>, cur: Option<View2D>, alpha: f32) -> Option<View2D> {
    let c = cur?;
    Some(match prev {
        Some(p) if alpha < 1.0 => View2D {
            centre: p.centre.lerp(c.centre, alpha),
            zoom: math::lerp(p.zoom, c.zoom, alpha),
            rotation: math::lerp_angle(p.rotation, c.rotation, alpha),
        },
        _ => c,
    })
}

fn lerp_view3d(prev: Option<View3D>, cur: Option<View3D>, alpha: f32) -> Option<View3D> {
    let c = cur?;
    Some(match prev {
        Some(p) if alpha < 1.0 => View3D {
            eye: p.eye.lerp(c.eye, alpha),
            target: p.target.lerp(c.target, alpha),
            fov_y: math::lerp(p.fov_y, c.fov_y, alpha),
            roll: math::lerp_angle(p.roll, c.roll, alpha),
            ..c
        },
        _ => c,
    })
}

fn scene_header(
    world: &World,
    look: &SceneLook,
    w: u16,
    h: u16,
    aspect: [u16; 2],
    alpha: f32,
) -> Scene3DHeader {
    let view = lerp_view3d(world.prev_view3d, world.view3d, alpha).unwrap_or(View3D {
        eye: Vec3::new(0.0, 3.0, 8.0),
        target: Vec3::ZERO,
        fov_y: math::PI / 3.0,
        near: 0.1,
        far: 100.0,
        roll: 0.0,
    });
    let ratio = if aspect[0] == 0 || aspect[1] == 0 {
        f32::from(w) / f32::from(h)
    } else {
        f32::from(aspect[0]) / f32::from(aspect[1])
    };
    let (dir, color, ambient, ground) = match world.light.iter().find(|(_, l)| l.range == 0.0) {
        Some((_, l)) => (
            l.direction,
            l.color,
            l.ambient,
            l.ground.unwrap_or(l.ambient),
        ),
        None => (
            DEFAULT_LIGHT_DIR.normalize(),
            rgba(255, 255, 255, 255),
            rgba(64, 64, 64, 255),
            rgba(64, 64, 64, 255),
        ),
    };
    let env = &world.environment;
    let style = &look.style;
    let (shadow_strength, shadow_distance, shadow_size) = look.shadow();
    let (width, height) = look.size3d(w, h, ratio);
    // A picture with other lines is as wide on the screen as before.
    let aspect = if (width, height) != (w, h) && aspect == [0, 0] {
        [w, h]
    } else {
        aspect
    };
    Scene3DHeader {
        view: math::look_at(view.eye, view.target, view.up()),
        projection: math::perspective(view.fov_y, ratio, view.near, view.far),
        internal_width: width,
        internal_height: height,
        display_aspect: aspect,
        fog_color: env.fog_color,
        fog_near: env.fog_near,
        // Scripts set the two one after the other.
        fog_far: math::max(env.fog_far, env.fog_near),
        ambient,
        light_dir: dir.to_array(),
        light_color: color,
        snap_precision: style.vertex_snap,
        affine: style.affine,
        color_bits: style.color_bits,
        dither: style.dither,
        dither_strength: style.dither_strength,
        flags: look.scene_flags(),
        shadow_strength,
        shadow_distance,
        shadow_size,
        wet_height: env.wet.height,
        wet: [
            env.wet.strength,
            env.wet.puddles,
            env.wet.streaks,
            env.wet.ripples,
        ]
        .map(|x| math::round(x * 255.0) as u8),
        ground,
        haze: env.haze,
    }
}
