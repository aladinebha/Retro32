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

use crate::components::*;
use crate::ecs::Entity;
use crate::math::{self, Quat, Vec2, Vec3};
use crate::sort;
use crate::world::{Event, World};
use alloc::vec::Vec;
use core::cmp::Ordering;

/// Contact tolerance in world units (virtual pixels in 2D, metres in 3D).
const EPS_2D: f32 = 1.0e-3;
const EPS_3D: f32 = 1.0e-4;

#[derive(Clone, Copy, Debug)]
struct Box2 {
    min: Vec2,
    max: Vec2,
}

impl Box2 {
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
            let stick = if c.enabled { input.move_vec().x } else { 0.0 };
            c.velocity.x = math::approach(c.velocity.x, stick * c.speed, c.acceleration * dt);
            if stick < 0.0 {
                c.facing_left = true;
            } else if stick > 0.0 {
                c.facing_left = false;
            }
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
            let blocks =
                |s: &Placed<Box2>| s.e != e && interacts(col.layer, col.mask, s.layer, s.mask);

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

            pos.x += c.velocity.x * dt;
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
        let complete = sweep_pairs(&self.placed2(), overlap2, &mut current)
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

    /// 2D counterpart of [`World::raycast3d`] against rects and circles.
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
                Shape2::Rect(b) => {
                    let mut sl = Slabs::new();
                    let ok = sl.clip(0, origin.x, d.x, b.min.x, b.max.x)
                        && sl.clip(1, origin.y, d.y, b.min.y, b.max.y);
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
