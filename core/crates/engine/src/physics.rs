//! Collision: character controllers against solid colliders, and trigger
//! overlap events.
//!
//! Colliders are axis-aligned boxes/rects, spheres and circles at the
//! entity's world position plus `offset`; rotation and scale do not affect
//! them. Two colliders interact only if each one's `mask` contains the
//! other's `layer`.
//!
//! Character controllers move one axis at a time (2D: x then y; 3D: x, z,
//! then y) and are pushed out of solid rects/boxes along the axis they moved
//! on. Solid circles and spheres do not block controllers. Contact uses a
//! small tolerance so resting on a surface or brushing past a wall does not
//! count as overlapping it.
//!
//! Raycasts return the nearest collider along a ray (boxes and spheres in 3D,
//! rects and circles in 2D), filtered by layer mask.
//!
//! Triggers: every pair of overlapping colliders in which at least one is a
//! trigger is tracked; pairs that start or stop overlapping become
//! `TriggerEnter`/`TriggerExit` events, sorted by entity IDs. The broad phase
//! is sweep-and-prune along the axis on which colliders are most spread out;
//! a step tracks at most [`MAX_TRIGGER_PAIRS`] pairs.
//!
//! The solid tiles of a tile map behave like solid rects on layer
//! [`TILE_LAYER`] that meet every layer: they stop characters and rays, and a
//! trigger that touches any of them is a pair with the map's entity. A
//! character is pushed out of all the tiles it runs into at once, so a wall
//! made of many tiles is as smooth as one large collider.

use crate::components::*;
use crate::ecs::{Entity, Store};
use crate::math::{self, Quat, Vec2, Vec3};
use crate::sort;
use crate::tiles::{CHUNK, Rect, Tilemap2D};
use crate::world::{Event, World};
use alloc::vec::Vec;
use core::cmp::Ordering;

/// Contact tolerance in world units (virtual pixels in 2D, metres in 3D).
const EPS_2D: f32 = 1.0e-3;
const EPS_3D: f32 = 1.0e-4;

/// The collision layer of solid tiles.
pub const TILE_LAYER: u8 = 0;

#[derive(Clone, Copy, Debug)]
struct Box2 {
    min: Vec2,
    max: Vec2,
}

impl From<Rect> for Box2 {
    fn from(r: Rect) -> Box2 {
        Box2 {
            min: Vec2::new(r[0], r[1]),
            max: Vec2::new(r[2], r[3]),
        }
    }
}

impl Box2 {
    fn rect(&self) -> Rect {
        [self.min.x, self.min.y, self.max.x, self.max.y]
    }
    fn around(centre: Vec2, half: Vec2) -> Box2 {
        Box2 {
            min: centre - half,
            max: centre + half,
        }
    }
    fn overlaps(&self, o: &Box2, eps: f32) -> bool {
        self.min.x < o.max.x - eps
            && o.min.x < self.max.x - eps
            && self.min.y < o.max.y - eps
            && o.min.y < self.max.y - eps
    }
}

#[derive(Clone, Copy, Debug)]
struct Box3 {
    min: Vec3,
    max: Vec3,
}

impl Box3 {
    fn around(centre: Vec3, half: Vec3) -> Box3 {
        Box3 {
            min: centre - half,
            max: centre + half,
        }
    }
    fn overlaps(&self, o: &Box3, eps: f32) -> bool {
        self.min.x < o.max.x - eps
            && o.min.x < self.max.x - eps
            && self.min.y < o.max.y - eps
            && o.min.y < self.max.y - eps
            && self.min.z < o.max.z - eps
            && o.min.z < self.max.z - eps
    }
}

#[derive(Clone, Copy, Debug)]
enum Shape2 {
    Rect(Box2),
    Circle(Vec2, f32),
}

#[derive(Clone, Copy, Debug)]
enum Shape3 {
    Box(Box3),
    Sphere(Vec3, f32),
}

#[derive(Clone, Copy, Debug)]
struct Placed<S> {
    e: Entity,
    shape: S,
    trigger: bool,
    layer: u8,
    mask: u32,
}

/// Most overlapping trigger pairs tracked per step. Once a step finds this
/// many, it stops looking (later pairs are not reported) and counts the step
/// in `World::trigger_overflow_steps`, so a hostile scene can exhaust neither
/// memory nor time.
pub const MAX_TRIGGER_PAIRS: usize = 16_384;

/// Extent of a shape along one axis, for the sweep-and-prune broad phase.
trait Span {
    const AXES: usize;
    fn span(&self, axis: usize) -> (f32, f32);
}

fn axis2(v: Vec2, axis: usize) -> f32 {
    if axis == 0 { v.x } else { v.y }
}

fn axis3(v: Vec3, axis: usize) -> f32 {
    match axis {
        0 => v.x,
        1 => v.y,
        _ => v.z,
    }
}

impl Span for Shape2 {
    const AXES: usize = 2;
    fn span(&self, axis: usize) -> (f32, f32) {
        match self {
            Shape2::Rect(b) => (axis2(b.min, axis), axis2(b.max, axis)),
            Shape2::Circle(c, r) => (axis2(*c, axis) - r, axis2(*c, axis) + r),
        }
    }
}

impl Span for Shape3 {
    const AXES: usize = 3;
    fn span(&self, axis: usize) -> (f32, f32) {
        match self {
            Shape3::Box(b) => (axis3(b.min, axis), axis3(b.max, axis)),
            Shape3::Sphere(c, r) => (axis3(*c, axis) - r, axis3(*c, axis) + r),
        }
    }
}

/// Appends every overlapping pair with at least one trigger, as (lower ID,
/// higher ID). Candidates come from a sweep along the axis on which the
/// colliders are most spread out: only colliders whose extents touch on that
/// axis are tested exactly, so typical scenes cost about O(n log n). Returns
/// false when it stopped at `MAX_TRIGGER_PAIRS`.
fn sweep_pairs<S: Span>(
    placed: &[Placed<S>],
    overlap: impl Fn(&S, &S) -> bool,
    out: &mut Vec<(Entity, Entity)>,
) -> bool {
    let mut axis = 0;
    let mut widest = f32::NEG_INFINITY;
    for a in 0..S::AXES {
        let (mut lo, mut hi) = (f32::INFINITY, f32::NEG_INFINITY);
        for p in placed {
            let (l, h) = p.shape.span(a);
            lo = math::min(lo, l);
            hi = math::max(hi, h);
        }
        if hi - lo > widest {
            widest = hi - lo;
            axis = a;
        }
    }
    let mut order: Vec<(f32, f32, usize)> = placed
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let (lo, hi) = p.shape.span(axis);
            (lo, hi, i)
        })
        .collect();
    // `total_cmp` is a total order even for NaN, so sorting cannot misbehave.
    sort::sort_by(&mut order, |a, b| {
        a.0.total_cmp(&b.0).then(a.2.cmp(&b.2)) == Ordering::Less
    });
    let mut active: Vec<(f32, usize)> = Vec::new();
    for &(lo, hi, i) in &order {
        // Keep colliders that may still reach this one (NaN extents stay; the exact test rejects them).
        active.retain(|&(max, _)| max.partial_cmp(&lo) != Some(Ordering::Less));
        let b = &placed[i];
        for &(_, j) in &active {
            let a = &placed[j];
            if (a.trigger || b.trigger)
                && interacts(a.layer, a.mask, b.layer, b.mask)
                && overlap(&a.shape, &b.shape)
            {
                if out.len() >= MAX_TRIGGER_PAIRS {
                    return false;
                }
                out.push(if a.e < b.e { (a.e, b.e) } else { (b.e, a.e) });
            }
        }
        active.push((hi, i));
    }
    true
}

fn interacts(a_layer: u8, a_mask: u32, b_layer: u8, b_mask: u32) -> bool {
    (a_mask >> b_layer) & 1 == 1 && (b_mask >> a_layer) & 1 == 1
}

fn overlap2(a: &Shape2, b: &Shape2) -> bool {
    match (a, b) {
        (Shape2::Rect(x), Shape2::Rect(y)) => x.overlaps(y, 0.0),
        (Shape2::Circle(c1, r1), Shape2::Circle(c2, r2)) => {
            let d = *c1 - *c2;
            let r = r1 + r2;
            d.dot(d) < r * r
        }
        (Shape2::Rect(b), Shape2::Circle(c, r)) | (Shape2::Circle(c, r), Shape2::Rect(b)) => {
            let p = Vec2::new(
                math::clamp(c.x, b.min.x, b.max.x),
                math::clamp(c.y, b.min.y, b.max.y),
            );
            let d = *c - p;
            d.dot(d) < r * r
        }
    }
}

fn overlap3(a: &Shape3, b: &Shape3) -> bool {
    match (a, b) {
        (Shape3::Box(x), Shape3::Box(y)) => x.overlaps(y, 0.0),
        (Shape3::Sphere(c1, r1), Shape3::Sphere(c2, r2)) => {
            let d = *c1 - *c2;
            let r = r1 + r2;
            d.dot(d) < r * r
        }
        (Shape3::Box(b), Shape3::Sphere(c, r)) | (Shape3::Sphere(c, r), Shape3::Box(b)) => {
            let p = Vec3::new(
                math::clamp(c.x, b.min.x, b.max.x),
                math::clamp(c.y, b.min.y, b.max.y),
                math::clamp(c.z, b.min.z, b.max.z),
            );
            let d = *c - p;
            d.dot(d) < r * r
        }
    }
}

/// A tile map with solid tiles, and where it stands.
struct PlacedMap<'a> {
    e: Entity,
    map: &'a Tilemap2D,
    at: Vec2,
}

fn solid_maps<'a>(maps: &'a Store<Tilemap2D>, at: &Store<Transform2D>) -> Vec<PlacedMap<'a>> {
    maps.iter()
        .filter(|(_, map)| map.solid)
        .filter_map(|(e, map)| {
            let at = at.get(e)?.position;
            Some(PlacedMap { e, map, at })
        })
        .collect()
}

/// How far a character that is seen from above may be from getting past a
/// corner, in pixels, so that it goes around it by itself.
const CORNER: f32 = 6.0;

/// The next velocity of a character that is seen from above. The stick is a
/// direction: with two keys at once it does not walk faster than with one.
fn walk_from_above(c: &CharacterController2D, stick: Vec2, dt: f32) -> Vec2 {
    let far = math::max(stick.length(), 1.0);
    // Up on the stick is up on the screen, where y goes down.
    let wanted = Vec2::new(stick.x, -stick.y).scale(c.speed / far);
    let change = wanted - c.velocity;
    let (left, step) = (change.length(), c.acceleration * dt);
    if left <= step {
        wanted
    } else {
        c.velocity + change.scale(step / left)
    }
}

/// A character that walks straight at an edge of something and would only have
/// to be a little further to the side: how far it slips there in this step.
fn around_corner(pos: Vec2, wanted: Vec2, got: Vec2, dt: f32, free: impl Fn(Vec2) -> bool) -> Vec2 {
    let speed = wanted.length();
    // Along which way it was stopped, and the direction across that way.
    let (ahead, side) = if wanted.x != 0.0 && got.x == 0.0 && wanted.y == 0.0 {
        (Vec2::new(wanted.x / speed, 0.0), Vec2::new(0.0, 1.0))
    } else if wanted.y != 0.0 && got.y == 0.0 && wanted.x == 0.0 {
        (Vec2::new(0.0, wanted.y / speed), Vec2::new(1.0, 0.0))
    } else {
        return Vec2::ZERO;
    };
    for way in [-1.0, 1.0] {
        let step = side.scale(way * math::min(speed * dt, CORNER));
        if free(pos + ahead + side.scale(way * CORNER)) && free(pos + step) {
            return step;
        }
    }
    Vec2::ZERO
}

/// The solid tiles that `me`, the body of `e`, overlaps: their lowest minimum
/// and highest maximum along one axis.
fn tile_span(maps: &[PlacedMap], e: Entity, me: &Box2, axis: usize) -> Option<(f32, f32)> {
    let mut out: Option<(f32, f32)> = None;
    for m in maps.iter().filter(|m| m.e != e) {
        m.map.solids_near(m.at, me.rect(), |r| {
            let tile = Box2::from(r);
            if me.overlaps(&tile, EPS_2D) {
                let (lo, hi) = (axis2(tile.min, axis), axis2(tile.max, axis));
                out = Some(match out {
                    None => (lo, hi),
                    Some((a, b)) => (math::min(a, lo), math::max(b, hi)),
                });
            }
            true
        });
    }
    out
}

/// Whether a shape overlaps a solid tile of the map.
fn touches_tiles(shape: &Shape2, m: &PlacedMap) -> bool {
    let area = match shape {
        Shape2::Rect(b) => b.rect(),
        Shape2::Circle(c, r) => [c.x - r, c.y - r, c.x + r, c.y + r],
    };
    let mut hit = false;
    m.map.solids_near(m.at, area, |r| {
        hit = overlap2(shape, &Shape2::Rect(Box2::from(r)));
        !hit
    });
    hit
}

/// How far a character at `middle` has to be lifted to stand on what is in its
/// way: 0 when nothing is, or when that is higher than `step` or leaves no room
/// above it.
fn climb<'a, I: Iterator<Item = &'a Box3>>(
    middle: Vec3,
    half: Vec3,
    step: f32,
    solids: impl Fn() -> I,
) -> f32 {
    let mut up = 0.0;
    if step <= 0.0 {
        return up;
    }
    let feet = middle.y - half.y;
    // Each round ends higher than the one before. A character that is in
    // several edges at once is on top of them after a few.
    for _ in 0..4 {
        let me = Box3::around(middle + Vec3::new(0.0, up, 0.0), half);
        let top = solids()
            .filter(|s| me.overlaps(s, EPS_3D))
            .map(|s| s.max.y)
            .fold(feet + up, math::max);
        if top <= feet + up {
            return up;
        }
        up = top - feet;
        if up > step + EPS_3D {
            break;
        }
    }
    0.0
}

impl World {
    fn placed2(&self) -> Vec<Placed<Shape2>> {
        self.collider2d
            .iter()
            .filter_map(|(e, c)| {
                let centre = self.world2d.get(e)?.position + c.offset;
                let shape = match c.shape {
                    Shape2D::Rect { half } => Shape2::Rect(Box2::around(centre, half)),
                    Shape2D::Circle { radius } => Shape2::Circle(centre, radius),
                };
                Some(Placed {
                    e,
                    shape,
                    trigger: c.trigger,
                    layer: c.layer,
                    mask: c.mask,
                })
            })
            .collect()
    }

    fn placed3(&self) -> Vec<Placed<Shape3>> {
        self.collider3d
            .iter()
            .filter_map(|(e, c)| {
                let centre = self.world3d.get(e)?.position + c.offset;
                let shape = match c.shape {
                    Shape3D::Box { half } => Shape3::Box(Box3::around(centre, half)),
                    Shape3D::Sphere { radius } => Shape3::Sphere(centre, radius),
                };
                Some(Placed {
                    e,
                    shape,
                    trigger: c.trigger,
                    layer: c.layer,
                    mask: c.mask,
                })
            })
            .collect()
    }

    /// Moves every 2D and 3D character controller for one step.
    pub(crate) fn run_controllers(&mut self) {
        if !self.controller2d.is_empty() {
            self.run_controllers_2d();
        }
        if !self.controller3d.is_empty() {
            self.run_controllers_3d();
        }
    }

    fn run_controllers_2d(&mut self) {
        let solids: Vec<Placed<Box2>> = self
            .placed2()
            .into_iter()
            .filter_map(|p| match p.shape {
                Shape2::Rect(b) if !p.trigger => Some(Placed {
                    e: p.e,
                    shape: b,
                    trigger: false,
                    layer: p.layer,
                    mask: p.mask,
                }),
                _ => None,
            })
            .collect();
        let maps = solid_maps(&self.tilemap, &self.world2d);
        let dt = self.dt;
        let input = self.input;
        let jump = self.jump_button;
        let ids: Vec<Entity> = self.controller2d.entities().collect();
        for e in ids {
            let (Some(col), Some(t), Some(c)) = (
                self.collider2d.get(e).copied(),
                self.transform2d.get(e).copied(),
                self.controller2d.get(e).copied(),
            ) else {
                continue;
            };
            let Shape2D::Rect { half } = col.shape else {
                continue;
            };
            let mut c = c;
            let mut pos = t.position;
            let stick = if c.enabled {
                input.move_vec()
            } else {
                Vec2::ZERO
            };
            if stick.x < 0.0 {
                c.facing_left = true;
            } else if stick.x > 0.0 {
                c.facing_left = false;
            }
            if c.from_above {
                c.velocity = walk_from_above(&c, stick, dt);
            } else {
                c.velocity.x = math::approach(c.velocity.x, stick.x * c.speed, c.acceleration * dt);
                c.velocity.y = math::min(c.velocity.y + c.gravity * dt, c.max_fall_speed);
                if c.enabled && input.was_pressed(jump) && (c.grounded || c.coyote > 0.0) {
                    c.velocity.y = -c.jump_speed;
                    c.coyote = 0.0;
                    c.grounded = false;
                }
                // Releasing jump early cuts the rise short (variable jump height).
                if input.was_released(jump) && c.velocity.y < 0.0 {
                    c.velocity.y *= 0.5;
                }
            }
            let blocks =
                |s: &Placed<Box2>| s.e != e && interacts(col.layer, col.mask, s.layer, s.mask);
            let maps = if interacts(col.layer, col.mask, TILE_LAYER, u32::MAX) {
                &maps[..]
            } else {
                &[]
            };

            let wanted = c.velocity;
            pos.x += c.velocity.x * dt;
            for s in solids.iter().filter(|s| blocks(s)) {
                let me = Box2::around(pos + col.offset, half);
                if me.overlaps(&s.shape, EPS_2D) {
                    if c.velocity.x > 0.0 {
                        pos.x = s.shape.min.x - half.x - col.offset.x;
                    } else if c.velocity.x < 0.0 {
                        pos.x = s.shape.max.x + half.x - col.offset.x;
                    }
                    c.velocity.x = 0.0;
                }
            }
            if let Some((lo, hi)) = tile_span(maps, e, &Box2::around(pos + col.offset, half), 0) {
                if c.velocity.x > 0.0 {
                    pos.x = lo - half.x - col.offset.x;
                } else if c.velocity.x < 0.0 {
                    pos.x = hi + half.x - col.offset.x;
                }
                c.velocity.x = 0.0;
            }
            let mut grounded = false;
            pos.y += c.velocity.y * dt;
            for s in solids.iter().filter(|s| blocks(s)) {
                let me = Box2::around(pos + col.offset, half);
                if me.overlaps(&s.shape, EPS_2D) {
                    if c.velocity.y > 0.0 {
                        pos.y = s.shape.min.y - half.y - col.offset.y;
                        grounded = true;
                    } else if c.velocity.y < 0.0 {
                        pos.y = s.shape.max.y + half.y - col.offset.y;
                    }
                    c.velocity.y = 0.0;
                }
            }
            if let Some((lo, hi)) = tile_span(maps, e, &Box2::around(pos + col.offset, half), 1) {
                if c.velocity.y > 0.0 {
                    pos.y = lo - half.y - col.offset.y;
                    grounded = true;
                } else if c.velocity.y < 0.0 {
                    pos.y = hi + half.y - col.offset.y;
                }
                c.velocity.y = 0.0;
            }
            if c.from_above {
                grounded = false;
                let free = |at: Vec2| {
                    let me = Box2::around(at + col.offset, half);
                    !solids
                        .iter()
                        .any(|s| blocks(s) && me.overlaps(&s.shape, EPS_2D))
                        && tile_span(maps, e, &me, 0).is_none()
                };
                pos = pos + around_corner(pos, wanted, c.velocity, dt, free);
            }
            c.grounded = grounded;
            c.coyote = if grounded {
                c.coyote_time
            } else {
                math::max(c.coyote - dt, 0.0)
            };
            if let Some(tm) = self.transform2d.get_mut(e) {
                tm.position = pos;
            }
            if let Some(cm) = self.controller2d.get_mut(e) {
                *cm = c;
            }
        }
    }

    fn run_controllers_3d(&mut self) {
        let solids: Vec<Placed<Box3>> = self
            .placed3()
            .into_iter()
            .filter_map(|p| match p.shape {
                Shape3::Box(b) if !p.trigger => Some(Placed {
                    e: p.e,
                    shape: b,
                    trigger: false,
                    layer: p.layer,
                    mask: p.mask,
                }),
                _ => None,
            })
            .collect();
        let dt = self.dt;
        let input = self.input;
        let jump = self.jump_button;
        let ids: Vec<Entity> = self.controller3d.entities().collect();
        for e in ids {
            let (Some(col), Some(t), Some(c)) = (
                self.collider3d.get(e).copied(),
                self.transform3d.get(e).copied(),
                self.controller3d.get(e).copied(),
            ) else {
                continue;
            };
            let Shape3D::Box { half } = col.shape else {
                continue;
            };
            let mut c = c;
            let mut pos = t.position;
            // Stick up (+y) walks towards -z, away from a default follow camera.
            let stick = if c.enabled {
                input.move_vec()
            } else {
                Vec2::ZERO
            };
            let mut dir = Vec3::new(stick.x, 0.0, -stick.y);
            let len = dir.length();
            if len > 1.0 {
                dir = dir.scale(1.0 / len);
            }
            let target = dir.scale(c.speed);
            let current = Vec3::new(c.velocity.x, 0.0, c.velocity.z);
            let delta = target - current;
            let dlen = delta.length();
            let step = c.acceleration * dt;
            let horizontal = if dlen <= step || dlen == 0.0 {
                target
            } else {
                current + delta.scale(step / dlen)
            };
            c.velocity.x = horizontal.x;
            c.velocity.z = horizontal.z;
            if len > 0.1 {
                let want = math::atan2(-dir.x, -dir.z);
                let diff = math::wrap_angle(want - c.yaw);
                let turn = c.turn_speed * dt;
                c.yaw = math::wrap_angle(c.yaw + math::clamp(diff, -turn, turn));
            }
            c.velocity.y = math::max(c.velocity.y - c.gravity * dt, -c.max_fall_speed);
            if c.enabled && input.was_pressed(jump) && (c.grounded || c.coyote > 0.0) {
                c.velocity.y = c.jump_speed;
                c.coyote = 0.0;
                c.grounded = false;
            }
            if input.was_released(jump) && c.velocity.y > 0.0 {
                c.velocity.y *= 0.5;
            }
            let blocks =
                |s: &Placed<Box3>| s.e != e && interacts(col.layer, col.mask, s.layer, s.mask);
            // Whoever stands walks up and down edges that are not too high.
            let step = if c.grounded { c.step_height } else { 0.0 };

            pos.x += c.velocity.x * dt;
            pos.y += climb(pos + col.offset, half, step, || {
                solids.iter().filter(|s| blocks(s)).map(|s| &s.shape)
            });
            for s in solids.iter().filter(|s| blocks(s)) {
                let me = Box3::around(pos + col.offset, half);
                if me.overlaps(&s.shape, EPS_3D) {
                    if c.velocity.x > 0.0 {
                        pos.x = s.shape.min.x - half.x - col.offset.x;
                    } else if c.velocity.x < 0.0 {
                        pos.x = s.shape.max.x + half.x - col.offset.x;
                    }
                    c.velocity.x = 0.0;
                }
            }
            pos.z += c.velocity.z * dt;
            pos.y += climb(pos + col.offset, half, step, || {
                solids.iter().filter(|s| blocks(s)).map(|s| &s.shape)
            });
            for s in solids.iter().filter(|s| blocks(s)) {
                let me = Box3::around(pos + col.offset, half);
                if me.overlaps(&s.shape, EPS_3D) {
                    if c.velocity.z > 0.0 {
                        pos.z = s.shape.min.z - half.z - col.offset.z;
                    } else if c.velocity.z < 0.0 {
                        pos.z = s.shape.max.z + half.z - col.offset.z;
                    }
                    c.velocity.z = 0.0;
                }
            }
            let mut grounded = false;
            pos.y += c.velocity.y * dt;
            for s in solids.iter().filter(|s| blocks(s)) {
                let me = Box3::around(pos + col.offset, half);
                if me.overlaps(&s.shape, EPS_3D) {
                    if c.velocity.y < 0.0 {
                        pos.y = s.shape.max.y + half.y - col.offset.y;
                        grounded = true;
                    } else if c.velocity.y > 0.0 {
                        pos.y = s.shape.min.y - half.y - col.offset.y;
                    }
                    c.velocity.y = 0.0;
                }
            }
            if step > 0.0 && !grounded && c.velocity.y <= 0.0 {
                // Over an edge: the next ground is not far below.
                let feet = pos.y + col.offset.y - half.y;
                let mut below = Box3::around(pos + col.offset, half);
                (below.min.y, below.max.y) = (feet - step, feet);
                let ground = solids
                    .iter()
                    .filter(|s| blocks(s) && below.overlaps(&s.shape, EPS_3D))
                    .map(|s| s.shape.max.y)
                    .fold(feet - step, math::max);
                if ground > feet - step && ground <= feet + EPS_3D {
                    pos.y = ground + half.y - col.offset.y;
                    c.velocity.y = 0.0;
                    grounded = true;
                }
            }
            c.grounded = grounded;
            c.coyote = if grounded {
                c.coyote_time
            } else {
                math::max(c.coyote - dt, 0.0)
            };
            if let Some(tm) = self.transform3d.get_mut(e) {
                tm.position = pos;
                tm.rotation = Quat::from_yaw(c.yaw);
            }
            if let Some(cm) = self.controller3d.get_mut(e) {
                *cm = c;
            }
        }
    }

    /// Finds overlapping pairs (at least one trigger) and appends enter/exit
    /// events, in pair order, to `events`.
    pub(crate) fn detect_triggers(&mut self, events: &mut Vec<Event>) {
        let mut current: Vec<(Entity, Entity)> = Vec::new();
        let placed = self.placed2();
        let complete = sweep_pairs(&placed, overlap2, &mut current)
            && self.tile_pairs(&placed, &mut current)
            && sweep_pairs(&self.placed3(), overlap3, &mut current);
        if !complete {
            self.trigger_overflow_steps = self.trigger_overflow_steps.saturating_add(1);
        }
        sort::sort(&mut current);
        // Merge the sorted previous and current pair lists.
        let prev = &self.pairs;
        let (mut i, mut j) = (0, 0);
        while i < prev.len() || j < current.len() {
            match (prev.get(i), current.get(j)) {
                (Some(p), Some(c)) if p == c => {
                    i += 1;
                    j += 1;
                }
                (Some(p), Some(c)) if p < c => {
                    events.push(Event::TriggerExit(p.0, p.1));
                    i += 1;
                }
                (Some(p), None) => {
                    events.push(Event::TriggerExit(p.0, p.1));
                    i += 1;
                }
                (_, Some(c)) => {
                    events.push(Event::TriggerEnter(c.0, c.1));
                    j += 1;
                }
                (None, None) => break,
            }
        }
        self.pairs = current;
    }

    /// Appends a pair for every trigger and every tile map of which it
    /// touches a solid tile. Returns false when it stopped at
    /// `MAX_TRIGGER_PAIRS`.
    fn tile_pairs(&self, placed: &[Placed<Shape2>], out: &mut Vec<(Entity, Entity)>) -> bool {
        let maps = solid_maps(&self.tilemap, &self.world2d);
        if maps.is_empty() {
            return true;
        }
        for p in placed {
            if !p.trigger || !interacts(p.layer, p.mask, TILE_LAYER, u32::MAX) {
                continue;
            }
            for m in &maps {
                if m.e != p.e && touches_tiles(&p.shape, m) {
                    if out.len() >= MAX_TRIGGER_PAIRS {
                        return false;
                    }
                    out.push(if p.e < m.e { (p.e, m.e) } else { (m.e, p.e) });
                }
            }
        }
        // An entity may carry both a collider and a map, so a pair may be there twice.
        sort::sort(out);
        out.dedup();
        true
    }

    /// Pairs currently overlapping (at least one trigger), sorted.
    pub fn overlapping_pairs(&self) -> &[(Entity, Entity)] {
        &self.pairs
    }
}

/// Result of a raycast.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RayHit<V> {
    pub entity: Entity,
    /// Distance along the (normalised) ray direction.
    pub distance: f32,
    pub point: V,
    /// Surface normal at the hit; `-direction` when the ray starts inside.
    pub normal: V,
}

/// Which colliders a raycast considers.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RayFilter {
    /// Layers to hit (bit `n` = layer `n`).
    pub mask: u32,
    pub include_triggers: bool,
    /// Typically the caster itself.
    pub ignore: Option<Entity>,
}

impl Default for RayFilter {
    fn default() -> Self {
        RayFilter {
            mask: u32::MAX,
            include_triggers: false,
            ignore: None,
        }
    }
}

/// Ray-box intersection by the slab method: the entry/exit interval so far
/// and the axis (with outward sign) through which the ray entered.
struct Slabs {
    t_in: f32,
    t_out: f32,
    entry: Option<(usize, f32)>,
}

impl Slabs {
    fn new() -> Slabs {
        Slabs {
            t_in: f32::NEG_INFINITY,
            t_out: f32::INFINITY,
            entry: None,
        }
    }
    /// Clips the interval by one axis' slab; false once the ray misses.
    fn clip(&mut self, axis: usize, o: f32, d: f32, lo: f32, hi: f32) -> bool {
        if d == 0.0 {
            return o >= lo && o <= hi;
        }
        let (mut t1, mut t2) = ((lo - o) / d, (hi - o) / d);
        let mut sign = -1.0;
        if t1 > t2 {
            core::mem::swap(&mut t1, &mut t2);
            sign = 1.0;
        }
        if t1 > self.t_in {
            self.t_in = t1;
            self.entry = Some((axis, sign));
        }
        if t2 < self.t_out {
            self.t_out = t2;
        }
        self.t_in <= self.t_out
    }
}

/// Where a ray along the unit vector `d` meets a rectangle, and the surface
/// normal there; `-d` at distance 0 when it starts inside.
fn ray_rect(origin: Vec2, d: Vec2, b: &Box2) -> Option<(f32, Vec2)> {
    let mut sl = Slabs::new();
    let ok =
        sl.clip(0, origin.x, d.x, b.min.x, b.max.x) && sl.clip(1, origin.y, d.y, b.min.y, b.max.y);
    if !ok || sl.t_out < 0.0 {
        None
    } else if sl.t_in <= 0.0 {
        Some((0.0, -d))
    } else {
        let n = match sl.entry {
            Some((0, s)) => Vec2::new(s, 0.0),
            Some((_, s)) => Vec2::new(0.0, s),
            None => -d,
        };
        Some((sl.t_in, n))
    }
}

/// The nearest solid tile along a ray within `max` world units. The ray is
/// followed in pieces no longer than a chunk, so a long one looks only at
/// the tiles it passes.
fn ray_tiles(origin: Vec2, d: Vec2, max: f32, m: &PlacedMap) -> Option<(f32, Vec2)> {
    let area = Box2::from(m.map.solid_area(m.at)?);
    let mut sl = Slabs::new();
    if !sl.clip(0, origin.x, d.x, area.min.x, area.max.x)
        || !sl.clip(1, origin.y, d.y, area.min.y, area.max.y)
    {
        return None;
    }
    let (mut t, end) = (math::max(sl.t_in, 0.0), math::min(sl.t_out, max));
    let side = CHUNK as f32;
    let across = |size: u16, speed: f32| side * f32::from(size) / math::max(speed.abs(), 1.0e-6);
    let piece = math::min(across(m.map.cell[0], d.x), across(m.map.cell[1], d.y));
    while t <= end {
        let next = math::min(t + piece, end);
        let (a, b) = (origin + d.scale(t), origin + d.scale(next));
        let near = [
            math::min(a.x, b.x) - EPS_2D,
            math::min(a.y, b.y) - EPS_2D,
            math::max(a.x, b.x) + EPS_2D,
            math::max(a.y, b.y) + EPS_2D,
        ];
        let mut best: Option<(f32, Vec2)> = None;
        m.map.solids_near(m.at, near, |r| {
            if let Some(hit) = ray_rect(origin, d, &Box2::from(r))
                && hit.0 <= end
                && best.is_none_or(|b| hit.0 < b.0)
            {
                best = Some(hit);
            }
            true
        });
        // A tile that is met only beyond this piece may be behind another one there.
        if best.is_some_and(|b| b.0 <= next) {
            return best;
        }
        // The last piece, or a ray so long that one more piece does not count any more.
        if next >= end || next <= t {
            return best;
        }
        t = next;
    }
    None
}

impl World {
    /// First collider hit by the ray from `origin` along `direction` within
    /// `max_distance`. Ties go to the lower entity ID.
    pub fn raycast3d(
        &self,
        origin: Vec3,
        direction: Vec3,
        max_distance: f32,
        filter: RayFilter,
    ) -> Option<RayHit<Vec3>> {
        let d = direction.normalize();
        if d.length() == 0.0 {
            return None;
        }
        let mut best: Option<RayHit<Vec3>> = None;
        for p in self.placed3() {
            if Some(p.e) == filter.ignore
                || (p.trigger && !filter.include_triggers)
                || (filter.mask >> p.layer) & 1 == 0
            {
                continue;
            }
            let hit = match p.shape {
                Shape3::Box(b) => {
                    let mut sl = Slabs::new();
                    let ok = sl.clip(0, origin.x, d.x, b.min.x, b.max.x)
                        && sl.clip(1, origin.y, d.y, b.min.y, b.max.y)
                        && sl.clip(2, origin.z, d.z, b.min.z, b.max.z);
                    if !ok || sl.t_out < 0.0 {
                        None
                    } else if sl.t_in <= 0.0 {
                        Some((0.0, -d))
                    } else {
                        let n = match sl.entry {
                            Some((0, s)) => Vec3::new(s, 0.0, 0.0),
                            Some((1, s)) => Vec3::new(0.0, s, 0.0),
                            Some((_, s)) => Vec3::new(0.0, 0.0, s),
                            None => -d,
                        };
                        Some((sl.t_in, n))
                    }
                }
                Shape3::Sphere(c, r) => {
                    let oc = origin - c;
                    let b = oc.dot(d);
                    let k = oc.dot(oc) - r * r;
                    let disc = b * b - k;
                    if k <= 0.0 {
                        Some((0.0, -d))
                    } else if disc < 0.0 || b > 0.0 {
                        None
                    } else {
                        let t = -b - math::sqrt(disc);
                        let point = origin + d.scale(t);
                        Some((t, (point - c).scale(1.0 / r)))
                    }
                }
            };
            if let Some((t, normal)) = hit
                && t <= max_distance
                && best.is_none_or(|h| t < h.distance)
            {
                best = Some(RayHit {
                    entity: p.e,
                    distance: t,
                    point: origin + d.scale(t),
                    normal,
                });
            }
        }
        best
    }

    /// 2D counterpart of [`World::raycast3d`] against rects, circles and solid
    /// tiles. A tie between a collider and a tile goes to the collider.
    pub fn raycast2d(
        &self,
        origin: Vec2,
        direction: Vec2,
        max_distance: f32,
        filter: RayFilter,
    ) -> Option<RayHit<Vec2>> {
        let len = direction.length();
        if len == 0.0 {
            return None;
        }
        let d = direction.scale(1.0 / len);
        let mut best: Option<RayHit<Vec2>> = None;
        for p in self.placed2() {
            if Some(p.e) == filter.ignore
                || (p.trigger && !filter.include_triggers)
                || (filter.mask >> p.layer) & 1 == 0
            {
                continue;
            }
            let hit = match p.shape {
                Shape2::Rect(b) => ray_rect(origin, d, &b),
                Shape2::Circle(c, r) => {
                    let oc = origin - c;
                    let b = oc.dot(d);
                    let k = oc.dot(oc) - r * r;
                    let disc = b * b - k;
                    if k <= 0.0 {
                        Some((0.0, -d))
                    } else if disc < 0.0 || b > 0.0 {
                        None
                    } else {
                        let t = -b - math::sqrt(disc);
                        let point = origin + d.scale(t);
                        Some((t, (point - c).scale(1.0 / r)))
                    }
                }
            };
            if let Some((t, normal)) = hit
                && t <= max_distance
                && best.is_none_or(|h| t < h.distance)
            {
                best = Some(RayHit {
                    entity: p.e,
                    distance: t,
                    point: origin + d.scale(t),
                    normal,
                });
            }
        }
        if (filter.mask >> TILE_LAYER) & 1 == 1 {
            for m in solid_maps(&self.tilemap, &self.world2d) {
                let max = best.map_or(max_distance, |h| math::min(h.distance, max_distance));
                if Some(m.e) != filter.ignore
                    && let Some((t, normal)) = ray_tiles(origin, d, max, &m)
                    && best.is_none_or(|h| t < h.distance)
                {
                    best = Some(RayHit {
                        entity: m.e,
                        distance: t,
                        point: origin + d.scale(t),
                        normal,
                    });
                }
            }
        }
        best
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shapes_overlap_strictly() {
        let a = Shape2::Rect(Box2::around(Vec2::ZERO, Vec2::new(1.0, 1.0)));
        let touching = Shape2::Rect(Box2::around(Vec2::new(2.0, 0.0), Vec2::new(1.0, 1.0)));
        let inside = Shape2::Circle(Vec2::new(1.5, 0.0), 0.6);
        let corner = Shape2::Circle(Vec2::new(1.5, 1.5), 0.6);
        assert!(!overlap2(&a, &touching), "touching edges do not overlap");
        assert!(overlap2(&a, &inside));
        assert!(
            !overlap2(&a, &corner),
            "0.707 from the corner is outside r=0.6"
        );
        let s1 = Shape3::Sphere(Vec3::ZERO, 1.0);
        let s2 = Shape3::Sphere(Vec3::new(1.9, 0.0, 0.0), 1.0);
        let b = Shape3::Box(Box3::around(
            Vec3::new(0.0, -2.0, 0.0),
            Vec3::new(5.0, 1.0, 5.0),
        ));
        assert!(overlap3(&s1, &s2));
        assert!(!overlap3(&s1, &b), "sphere resting exactly on the box top");
        assert!(interacts(0, u32::MAX, 3, 1));
        assert!(!interacts(0, u32::MAX, 3, 0b10));
    }

    /// Reference for `sweep_pairs`: test every pair.
    fn brute<S>(placed: &[Placed<S>], overlap: impl Fn(&S, &S) -> bool) -> Vec<(Entity, Entity)> {
        let mut out = Vec::new();
        for (i, a) in placed.iter().enumerate() {
            for b in &placed[i + 1..] {
                if (a.trigger || b.trigger)
                    && interacts(a.layer, a.mask, b.layer, b.mask)
                    && overlap(&a.shape, &b.shape)
                {
                    out.push(if a.e < b.e { (a.e, b.e) } else { (b.e, a.e) });
                }
            }
        }
        out.sort_unstable();
        out
    }

    #[test]
    fn sweep_finds_exactly_the_brute_force_pairs() {
        let mut rng = crate::rng::Pcg32::new(7, 1);
        let mut pairs = 0;
        for round in 0..24u32 {
            let n = 1 + round * 12;
            // Coarse grids make touching edges and coincident shapes common.
            let spread = if round % 3 == 0 { 16 } else { 200 };
            let mut coord = || (rng.below(spread) / 4 * 4) as f32;
            let mut p2 = Vec::new();
            let mut p3 = Vec::new();
            for i in 0..n {
                let e = Entity(n - i); // IDs in reverse placement order
                let (x, y, z) = (coord(), coord(), coord());
                let size = (coord() + 4.0) * 0.25;
                let pick = (x + y + z) as u32 % 7;
                let (trigger, layer, mask) = (
                    pick.is_multiple_of(2),
                    (pick % 3) as u8,
                    if pick == 5 { 0b10 } else { u32::MAX },
                );
                let shape2 = if pick < 4 {
                    Shape2::Rect(Box2::around(Vec2::new(x, y), Vec2::new(size, size * 0.5)))
                } else {
                    Shape2::Circle(Vec2::new(x, y), size)
                };
                let shape3 = if pick < 4 {
                    Shape3::Box(Box3::around(
                        Vec3::new(x, y, z),
                        Vec3::new(size, size * 0.5, size),
                    ))
                } else {
                    Shape3::Sphere(Vec3::new(x, y, z), size)
                };
                p2.push(Placed {
                    e,
                    shape: shape2,
                    trigger,
                    layer,
                    mask,
                });
                p3.push(Placed {
                    e,
                    shape: shape3,
                    trigger,
                    layer,
                    mask,
                });
            }
            let mut got = Vec::new();
            assert!(sweep_pairs(&p2, overlap2, &mut got));
            got.sort_unstable();
            assert_eq!(got, brute(&p2, overlap2), "2D round {round}");
            pairs += got.len();
            let mut got = Vec::new();
            assert!(sweep_pairs(&p3, overlap3, &mut got));
            got.sort_unstable();
            assert_eq!(got, brute(&p3, overlap3), "3D round {round}");
            pairs += got.len();
        }
        // The layouts give about 50,000 pairs in all, so the check has teeth.
        assert!(pairs > 10_000, "{pairs} pairs");
    }

    #[test]
    fn sweep_stops_at_the_pair_limit() {
        // 200 coincident triggers make 19,900 pairs, more than the limit.
        let placed: Vec<Placed<Shape2>> = (1..=200)
            .map(|id| Placed {
                e: Entity(id),
                shape: Shape2::Circle(Vec2::ZERO, 1.0),
                trigger: true,
                layer: 0,
                mask: u32::MAX,
            })
            .collect();
        let mut got = Vec::new();
        assert!(!sweep_pairs(&placed, overlap2, &mut got));
        assert_eq!(got.len(), MAX_TRIGGER_PAIRS);
    }
}
