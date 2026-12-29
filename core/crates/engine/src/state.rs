//! Canonical state hash of a world: the state that steps change, in a fixed
//! order (entities and every component store in ID order, floats by their
//! bits). Left out: definitions that steps do not change (animation clip
//! lists, project settings, assets), values derived every step (animation
//! offsets), diagnostics (`trigger_overflow_steps`) and render-only data
//! (scene environment and look, particles, parallax layers, previous transforms, the
//! interpolation skip list).
//! Two runs of the same project that hash equal after every step have
//! simulated identically.

use crate::components::*;
use crate::hash::Fnv64;
use crate::input::PointerState;
use crate::world::{View2D, View3D, World};

fn opt_entity(h: &mut Fnv64, v: Option<u32>) {
    match v {
        Some(id) => {
            h.u8(1);
            h.u32(id);
        }
        None => h.u8(0),
    }
}

fn t2(h: &mut Fnv64, t: &Transform2D) {
    h.vec2(t.position);
    h.f32(t.rotation);
    h.vec2(t.scale);
}

fn t3(h: &mut Fnv64, t: &Transform3D) {
    h.vec3(t.position);
    h.quat(t.rotation);
    h.vec3(t.scale);
}

fn view2d(h: &mut Fnv64, v: Option<View2D>) {
    if let Some(v) = v {
        h.u8(1);
        h.vec2(v.centre);
        h.f32(v.zoom);
        h.f32(v.rotation);
    } else {
        h.u8(0);
    }
}

fn view3d(h: &mut Fnv64, v: Option<View3D>) {
    if let Some(v) = v {
        h.u8(1);
        h.vec3(v.eye);
        h.vec3(v.target);
        h.f32(v.fov_y);
        h.f32(v.near);
        h.f32(v.far);
        // Only cinematics lean their cameras.
        if v.roll != 0.0 {
            h.f32(v.roll);
        }
    } else {
        h.u8(0);
    }
}

impl World {
    pub fn hash_state(&self, h: &mut Fnv64) {
        h.u64(self.tick);
        h.usize(self.scene);
        let (s, inc) = self.rng.state();
        h.u64(s);
        h.u64(inc);
        let i = &self.input;
        h.u32(i.down);
        h.u32(i.pressed);
        h.u32(i.released);
        for v in i.move_axis.iter().chain(i.look_axis.iter()) {
            h.i32(*v);
        }
        h.u32(self.next_id);
        h.usize(self.entities.len());
        for e in &self.entities {
            h.u32(e.0);
        }
        h.usize(self.names.len());
        for (e, n) in self.names.iter() {
            h.u32(e.0);
            h.str(n);
        }
        h.usize(self.parents.len());
        for (e, p) in self.parents.iter() {
            h.u32(e.0);
            h.u32(p.0);
        }
        h.usize(self.tags.len());
        for (e, tags) in self.tags.iter() {
            h.u32(e.0);
            h.usize(tags.len());
            for t in tags {
                h.str(self.tag_names.get(t.0 as usize).map_or("", |s| s.as_str()));
            }
        }
        h.usize(self.transform2d.len());
        for (e, t) in self.transform2d.iter() {
            h.u32(e.0);
            t2(h, t);
        }
        h.usize(self.transform3d.len());
        for (e, t) in self.transform3d.iter() {
            h.u32(e.0);
            t3(h, t);
        }
        h.usize(self.sprite.len());
        for (e, s) in self.sprite.iter() {
            h.u32(e.0);
            h.u32(s.atlas);
            h.u32(s.frame);
            h.u16(s.layer as u16);
            h.u16(s.order as u16);
            h.vec2(s.pivot);
            h.u32(s.tint);
            h.bool(s.flip_x);
            h.bool(s.flip_y);
            h.u8(s.blend as u8);
            h.u8(s.space as u8);
            h.bool(s.visible);
        }
        h.usize(self.sprite_animator.len());
        for (e, a) in self.sprite_animator.iter() {
            h.u32(e.0);
            h.usize(a.clip);
            h.bool(a.playing);
            h.f32(a.time);
            h.bool(a.finished);
            h.bool(a.fresh);
        }
        h.usize(self.camera2d.len());
        for (e, c) in self.camera2d.iter() {
            h.u32(e.0);
            h.f32(c.zoom);
            opt_entity(h, c.follow);
            h.vec2(c.offset);
            for v in c.bounds.iter().flatten() {
                h.f32(*v);
            }
        }
        h.usize(self.collider2d.len());
        for (e, c) in self.collider2d.iter() {
            h.u32(e.0);
            match c.shape {
                Shape2D::Rect { half } => {
                    h.u8(0);
                    h.vec2(half);
                }
                Shape2D::Circle { radius } => {
                    h.u8(1);
                    h.f32(radius);
                }
            }
            h.vec2(c.offset);
            h.bool(c.trigger);
            h.u8(c.layer);
            h.u32(c.mask);
        }
        h.usize(self.controller2d.len());
        for (e, c) in self.controller2d.iter() {
            h.u32(e.0);
            for v in [
                c.speed,
                c.acceleration,
                c.jump_speed,
                c.gravity,
                c.max_fall_speed,
                c.coyote_time,
                c.coyote,
            ] {
                h.f32(v);
            }
            h.bool(c.enabled);
            h.vec2(c.velocity);
            h.bool(c.grounded);
            h.bool(c.facing_left);
            // Only here if it is so: the recordings of games that are seen from
            // the side were made before there was anything else.
            if c.from_above {
                h.bool(true);
            }
        }
        h.usize(self.mesh.len());
        for (e, m) in self.mesh.iter() {
            h.u32(e.0);
            h.u32(m.mesh);
            h.u32(m.texture);
            h.u32(m.tint);
            h.bool(m.unlit);
            h.bool(m.double_sided);
            h.bool(m.visible);
            // Games from before textures had a size, and before edges were
            // walked up, keep their hashes.
            if m.texture_scale > 0.0 {
                h.f32(m.texture_scale);
            }
            // The same for those from before things shone by themselves.
            if m.glow != 0 {
                h.u32(m.glow);
                h.f32(m.glow_strength);
            }
            if let Some(side) = m.other_side {
                h.u8(match side {
                    OtherSide::Part => b'P',
                    OtherSide::Window => b'W',
                });
            }
            if !m.fog {
                h.u8(b'C');
            }
            if m.skin != [0.0; 4] {
                m.skin.iter().for_each(|&x| h.f32(x));
            }
            if m.edge > 0.0 {
                h.u8(b'E');
                h.f32(m.edge);
            }
            if let Some(blend) = m.blend {
                h.u8(match blend {
                    Through::Glass => b'G',
                    Through::Light => b'L',
                });
            }
        }
        h.usize(self.camera3d.len());
        for (e, c) in self.camera3d.iter() {
            h.u32(e.0);
            h.f32(c.fov_y);
            h.f32(c.near);
            h.f32(c.far);
            opt_entity(h, c.follow);
            h.vec3(c.offset);
            h.vec3(c.look_offset);
        }
        if let Some((half, _)) = &self.leaving {
            h.u32(half.left);
        }
        h.usize(self.light.len());
        for (e, l) in self.light.iter() {
            h.u32(e.0);
            h.vec3(l.direction);
            h.u32(l.color);
            h.u32(l.ambient);
            // Those where the shade is the same from all sides keep theirs.
            if let Some(ground) = l.ground {
                h.u32(ground);
            }
            // Games without lamps keep their hashes.
            if l.range > 0.0 {
                h.f32(l.range);
                h.f32(l.intensity);
                h.f32(l.cone);
            }
        }
        if !self.trail.is_empty() {
            h.u8(b'T');
            h.usize(self.trail.len());
            for (e, t) in self.trail.iter() {
                h.u32(e.0);
                h.bool(t.playing);
            }
        }
        // Games without loose things keep their hashes. Where they are is in their transforms.
        if !self.body3d.is_empty() {
            h.u8(b'B');
            h.usize(self.body3d.len());
            for (e, b) in self.body3d.iter() {
                h.u32(e.0);
                h.f32(b.mass);
            }
        }
        h.usize(self.collider3d.len());
        for (e, c) in self.collider3d.iter() {
            h.u32(e.0);
            match c.shape {
                Shape3D::Box { half } => {
                    h.u8(0);
                    h.vec3(half);
                }
                Shape3D::Sphere { radius } => {
                    h.u8(1);
                    h.f32(radius);
                }
            }
            h.vec3(c.offset);
            h.bool(c.trigger);
            h.u8(c.layer);
            h.u32(c.mask);
        }
        h.usize(self.controller3d.len());
        for (e, c) in self.controller3d.iter() {
            h.u32(e.0);
            for v in [
                c.speed,
                c.acceleration,
                c.jump_speed,
                c.gravity,
                c.max_fall_speed,
                c.turn_speed,
                c.coyote_time,
                c.coyote,
                c.yaw,
            ] {
                h.f32(v);
            }
            h.bool(c.enabled);
            h.vec3(c.velocity);
            h.bool(c.grounded);
            if c.step_height > 0.0 {
                h.f32(c.step_height);
            }
        }
        h.usize(self.animation.len());
        for (e, p) in self.animation.iter() {
            h.u32(e.0);
            h.usize(p.clip);
            h.bool(p.playing);
            h.f32(p.time);
            h.bool(p.finished);
            h.bool(p.fresh);
            // Games from before movements were blended keep their hashes.
            if p.speed != 1.0 || p.blend > 0.0 {
                h.u8(b'B');
                h.f32(p.speed);
                h.f32(p.blend);
                h.f32(p.blend_left);
                if p.blend_left > 0.0 {
                    h.usize(p.from.len());
                    for o in &p.from {
                        h.vec3(o.position);
                        h.f32(o.rotation);
                        h.vec3(o.turn);
                        h.vec3(o.scale);
                    }
                }
            }
            if !p.layers.is_empty() {
                h.u8(b'L');
                h.usize(p.layers.len());
                for l in &p.layers {
                    h.usize(l.clip);
                    h.f32(l.time);
                    h.f32(l.weight);
                    h.bool(l.leaving);
                    h.bool(l.fresh);
                }
            }
        }
        h.usize(self.world2d.len());
        for (e, t) in self.world2d.iter() {
            h.u32(e.0);
            t2(h, t);
        }
        h.usize(self.world3d.len());
        for (e, t) in self.world3d.iter() {
            h.u32(e.0);
            t3(h, t);
        }
        h.usize(self.pairs.len());
        for (a, b) in &self.pairs {
            h.u32(a.0);
            h.u32(b.0);
        }
        view2d(h, self.view2d);
        view3d(h, self.view3d);
        // Only worlds that have tile maps add them, so games from before tile
        // maps keep the hashes that their saved replays hold.
        if !self.tilemap.is_empty() {
            h.usize(self.tilemap.len());
            for (e, m) in self.tilemap.iter() {
                h.u32(e.0);
                h.u32(m.atlas);
                h.u16(m.cell[0]);
                h.u16(m.cell[1]);
                h.u16(m.layer as u16);
                h.u16(m.order as u16);
                h.u32(m.tint);
                h.bool(m.visible);
                h.bool(m.solid);
                h.usize(m.chunk_count());
                for c in m.chunks() {
                    h.i32(c.x);
                    h.i32(c.y);
                    h.u64(c.digest());
                }
            }
        }
        // Palettes count only where something wears one, for the same reason.
        let worn = self.sprite.iter().map(|(e, s)| (b'S', e, s.palette));
        let laid = self.tilemap.iter().map(|(e, m)| (b'M', e, m.palette));
        for (what, e, palette) in worn.chain(laid).filter(|w| w.2 != 0) {
            h.u8(what);
            h.u32(e.0);
            h.u16(palette);
        }
        // The same for texts and for games that nobody plays with a pointer.
        if !self.text.is_empty() {
            h.u8(b'T');
            h.usize(self.text.len());
            for (e, t) in self.text.iter() {
                h.u32(e.0);
                h.u32(t.atlas);
                h.str(&t.text);
                h.u16(t.width);
                h.u8(t.align as u8);
                h.u8(t.valign as u8);
                h.u16(t.layer as u16);
                h.u16(t.order as u16);
                h.u32(t.tint);
                h.u32(t.shadow);
                h.u8(t.space as u8);
                h.bool(t.visible);
                h.f32(t.speed);
                h.u32(t.age);
            }
        }
        let p = &self.input.pointer;
        if *p != PointerState::default() {
            h.u8(b'P');
            h.i32(p.at[0]);
            h.i32(p.at[1]);
            for v in [p.here, p.down, p.pressed, p.released] {
                h.bool(v);
            }
            if p.kept {
                h.u8(b'K');
            }
        }
        if self.input.taken != 0 || p.taken {
            h.u8(b'I');
            h.u32(self.input.taken);
            h.bool(p.taken);
        }
        if !self.bone.is_empty() {
            h.u8(b'J');
            h.usize(self.bone.len());
            for (e, b) in self.bone.iter() {
                h.u32(e.0);
                h.vec3(b.tip);
            }
        }
        if !self.dialogue.is_empty() {
            h.u8(b'D');
            h.usize(self.dialogue.len());
            for (e, d) in self.dialogue.iter() {
                h.u32(e.0);
                d.hash(h);
            }
        }
        self.hash_film(h);
    }
}
