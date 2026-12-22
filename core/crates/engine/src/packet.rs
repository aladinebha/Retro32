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
//! Interpolation: hosts step the simulation at a fixed rate and render at
//! display rate, passing `alpha` in `[0, 1]`, the fraction of a step elapsed
//! since the last one. Transforms and cameras are blended between the previous
//! and the current step; this affects only the picture, never the simulation.

use crate::components::*;
use crate::ecs::Entity;
use crate::math::{self, Vec2, Vec3};
use crate::project::{Project, ProjectKind, Style3D};
use crate::sort;
use crate::world::{View2D, View3D, World};
use alloc::vec::Vec;
use retro32_frame_packet::*;

const DEFAULT_LIGHT_DIR: Vec3 = Vec3::new(-0.4, -1.0, -0.3);

#[derive(Default)]
pub struct PacketBuilder {
    writer: PacketWriter,
    world_sprites: Vec<Sprite2D>,
    hud_sprites: Vec<Sprite2D>,
    draws: Vec<Draw3D>,
    /// Entities drawn without interpolation this frame, sorted.
    skip: Vec<Entity>,
}

impl PacketBuilder {
    pub fn new() -> PacketBuilder {
        PacketBuilder::default()
    }

    /// Builds the packet for the world's current step. The slice stays valid
    /// until the next call.
    pub fn build(
        &mut self,
        project: &Project,
        world: &World,
        alpha: f32,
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
        self.collect_sprites(project, world, alpha);
        self.writer.begin();
        let clear = world.environment.clear_color;
        let hud_size = match (project.render2d, project.render3d) {
            (Some(r), _) => (r.width, r.height, r.aspect),
            (None, Some(s)) => (s.internal_width, s.internal_height, [0, 0]),
            (None, None) => (320, 240, [0, 0]),
        };
        match project.kind {
            ProjectKind::TwoD => {
                self.world_pass(project, world, alpha, Some(clear))?;
            }
            ProjectKind::ThreeD | ProjectKind::Hybrid => {
                let style = project.render3d.unwrap_or_else(default_style);
                let (w, h, aspect) = match (project.kind, project.render2d) {
                    (ProjectKind::Hybrid, Some(r)) => (r.width, r.height, r.aspect),
                    _ => (style.internal_width, style.internal_height, [0, 0]),
                };
                self.collect_draws(world, alpha);
                let header = scene_header(world, &style, w, h, aspect, alpha);
                let desc = PassDesc::new(PassKind::Scene3D).clear(clear).clear_depth();
                self.writer.scene_3d(desc, &header, &self.draws)?;
                if project.kind == ProjectKind::Hybrid {
                    self.world_pass(project, world, alpha, None)?;
                }
            }
        }
        if !self.hud_sprites.is_empty() {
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
            self.writer.sprites_2d(
                PassDesc::new(PassKind::Sprites2D),
                &header,
                &self.hud_sprites,
            )?;
        }
        self.writer.finish(world.tick as u32, 0, 1)
    }

    fn world_pass(
        &mut self,
        project: &Project,
        world: &World,
        alpha: f32,
        clear: Option<u32>,
    ) -> Result<(), WriteError> {
        let r = project.render2d.unwrap_or(crate::project::Render2D {
            width: 320,
            height: 240,
            aspect: [0, 0],
            pixel_snap: true,
        });
        let view = lerp_view2d(world.prev_view2d, world.view2d, alpha).unwrap_or(View2D {
            centre: Vec2::new(f32::from(r.width) * 0.5, f32::from(r.height) * 0.5),
            zoom: 1.0,
            rotation: 0.0,
        });
        let header = Sprites2DHeader {
            virtual_width: r.width,
            virtual_height: r.height,
            display_aspect: r.aspect,
            camera: [view.centre.x, view.centre.y],
            zoom: view.zoom,
            rotation: view.rotation,
            flags: if r.pixel_snap {
                sprites_flags::PIXEL_SNAP
            } else {
                0
            },
        };
        let mut desc = PassDesc::new(PassKind::Sprites2D);
        if let Some(c) = clear {
            desc = desc.clear(c);
        }
        self.writer.sprites_2d(desc, &header, &self.world_sprites)
    }

    fn collect_sprites(&mut self, project: &Project, world: &World, alpha: f32) {
        self.world_sprites.clear();
        self.hud_sprites.clear();
        for (e, s) in world.sprite.iter() {
            if !s.visible {
                continue;
            }
            let (Some(cur), Some(sheet)) = (
                world.world2d.get(e),
                project.asset(s.atlas).and_then(|a| a.sheet.as_ref()),
            ) else {
                continue;
            };
            let t = if alpha >= 1.0 || self.skip.binary_search(&e).is_ok() {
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
            };
            let mut flags = 0;
            if s.flip_x {
                flags |= sprite_flags::FLIP_X;
            }
            if s.flip_y {
                flags |= sprite_flags::FLIP_Y;
            }
            if s.blend == Blend::Additive {
                flags |= sprite_flags::BLEND_ADDITIVE;
            }
            let pivot = if s.sheet_pivot {
                sheet.pivot(s.frame)
            } else {
                s.pivot
            };
            let sprite = Sprite2D {
                atlas_id: s.atlas,
                src: sheet.frame_rect(s.frame),
                position: [t.position.x, t.position.y],
                scale: [t.scale.x, t.scale.y],
                rotation: t.rotation,
                pivot: [pivot.x, pivot.y],
                tint: s.tint,
                layer: s.layer,
                order: s.order,
                flags,
            };
            match s.space {
                Space::World => self.world_sprites.push(sprite),
                Space::Screen => self.hud_sprites.push(sprite),
            }
        }
    }

    fn collect_draws(&mut self, world: &World, alpha: f32) {
        self.draws.clear();
        for (e, m) in world.mesh.iter() {
            if !m.visible {
                continue;
            }
            let Some(cur) = world.world3d.get(e) else {
                continue;
            };
            let t = if alpha >= 1.0 || self.skip.binary_search(&e).is_ok() {
                *cur
            } else {
                match world.prev3d.get(e) {
                    Some(p) => Transform3D {
                        position: p.position.lerp(cur.position, alpha),
                        rotation: p.rotation.nlerp(cur.rotation, alpha),
                        scale: p.scale.lerp(cur.scale, alpha),
                    },
                    None => *cur,
                }
            };
            let mut flags = 0;
            if m.unlit {
                flags |= draw3d_flags::UNLIT;
            }
            if m.double_sided {
                flags |= draw3d_flags::DOUBLE_SIDED;
            }
            self.draws.push(Draw3D {
                mesh_id: m.mesh,
                texture_id: m.texture,
                model: math::trs(t.position, t.rotation, t.scale),
                tint: m.tint,
                flags,
            });
        }
    }
}

fn default_style() -> Style3D {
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
            ..c
        },
        _ => c,
    })
}

fn scene_header(
    world: &World,
    style: &Style3D,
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
    });
    let ratio = if aspect[0] == 0 || aspect[1] == 0 {
        f32::from(w) / f32::from(h)
    } else {
        f32::from(aspect[0]) / f32::from(aspect[1])
    };
    let (dir, color, ambient) = match world.light.iter().next() {
        Some((_, l)) => (l.direction, l.color, l.ambient),
        None => (
            DEFAULT_LIGHT_DIR.normalize(),
            rgba(255, 255, 255, 255),
            rgba(64, 64, 64, 255),
        ),
    };
    let env = &world.environment;
    let mut flags = 0;
    if style.fog {
        flags |= scene3d_flags::FOG;
    }
    if style.lighting {
        flags |= scene3d_flags::LIGHTING;
    }
    Scene3DHeader {
        view: math::look_at(view.eye, view.target, Vec3::UP),
        projection: math::perspective(view.fov_y, ratio, view.near, view.far),
        internal_width: w,
        internal_height: h,
        display_aspect: aspect,
        fog_color: env.fog_color,
        fog_near: env.fog_near,
        fog_far: env.fog_far,
        ambient,
        light_dir: dir.to_array(),
        light_color: color,
        snap_precision: style.vertex_snap,
        affine: style.affine,
        color_bits: style.color_bits,
        dither: style.dither,
        dither_strength: style.dither_strength,
        flags,
    }
}
