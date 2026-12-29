//! Loose things: what falls, rolls and can be thrown about in a 3D scene.
//!
//! The core knows what they are and where they lie. How they move is worked out by Jolt Physics, beside the core in the
//! script Worker (`scripting/src/bodies.ts`), between the scripts and the end of every step: it asks here what there is,
//! and says where everything has come to. Nobody who walks is stopped by a loose thing; it gives way.

use crate::components::Shape3D;
use crate::ecs::{Entity, Store};
use crate::math::{Quat, Vec3};
use crate::world::World;
use alloc::vec::Vec;

/// Loose things and solid ones that are told in one answer.
const PAGE: usize = 800;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum BodyShape {
    Box {
        half: Vec3,
    },
    Sphere {
        radius: f32,
    },
    /// Upright: `half` is half of its height.
    Cylinder {
        half: f32,
        radius: f32,
    },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Body3D {
    pub shape: BodyShape,
    /// Where the middle of the shape is, seen from the thing.
    pub offset: Vec3,
    pub mass: f32,
    pub friction: f32,
    pub bounce: f32,
    /// It lies still until something touches it.
    pub asleep: bool,
}

/// So many that went are remembered; Jolt then hears of everything anew.
const MAX_GONE: usize = 2048;

/// Which loose or solid things have been put somewhere by the game, and when, and which have gone.
#[derive(Clone, Debug, Default)]
pub(crate) struct Stamps {
    clock: u32,
    /// Whoever last asked before this has to hear of everything.
    base: u32,
    at: Store<u32>,
    gone: Vec<(u32, Entity)>,
}

impl Stamps {
    fn tick(&mut self) -> u32 {
        self.clock = self.clock.wrapping_add(1);
        self.clock
    }

    pub(crate) fn clear(&mut self) {
        self.base = self.tick();
        self.at.clear();
        self.gone.clear();
    }

    /// These go; `doomed` is sorted.
    pub(crate) fn remove(&mut self, doomed: &[Entity]) {
        for &e in doomed.iter().filter(|&&e| self.at.contains(e)) {
            self.clock = self.clock.wrapping_add(1);
            self.gone.push((self.clock, e));
        }
        self.at.retain(|e| doomed.binary_search(&e).is_err());
        if self.gone.len() > MAX_GONE {
            self.base = self.clock;
            self.gone.clear();
        }
    }
}

/// One answer: numbers in a row, so that it stays short.
pub(crate) struct Told {
    /// Forget everything that was told before.
    pub anew: bool,
    /// The ids of those that went.
    pub gone: Vec<f64>,
    pub solids: Vec<f64>,
    pub bodies: Vec<f64>,
    pub next: Option<usize>,
}

impl World {
    /// The game has put this thing somewhere, or it has just come.
    pub(crate) fn stamp_body(&mut self, e: Entity) {
        let solid =
            self.collider3d.get(e).is_some_and(|c| !c.trigger) && !self.controller3d.contains(e);
        if self.body3d.contains(e) || solid {
            let now = self.stamps.tick();
            self.stamps.at.insert(e, now);
        }
    }

    pub(crate) fn body_clock(&self) -> u32 {
        self.stamps.clock
    }

    /// Solid things (id, 0 for a box and 1 for a ball, middle, half of its size) and loose ones (id, stamp, shape, half
    /// of its size, offset, mass, friction, bounce, asleep, place, turn), that were put
    /// somewhere since `seen`, from the `from`-th on.
    pub(crate) fn tell_bodies(&self, seen: Option<u32>, from: usize) -> Told {
        let since = seen.filter(|&s| s >= self.stamps.base && s <= self.stamps.clock);
        let news = |e: Entity| {
            let at = self.stamps.at.get(e).copied().unwrap_or(0);
            since.is_none_or(|s| at > s)
        };
        let mut told = Told {
            anew: since.is_none() && from == 0,
            gone: Vec::new(),
            solids: Vec::new(),
            bodies: Vec::new(),
            next: None,
        };
        if let Some(s) = since.filter(|_| from == 0) {
            let went = self.stamps.gone.iter().filter(|&&(at, _)| at > s);
            told.gone = went.map(|&(_, e)| f64::from(e.0)).collect();
        }
        let at = |e: Entity| self.world3d.get(e).or_else(|| self.transform3d.get(e));
        let n = |x: f32| f64::from(x);
        let mut i = 0;
        for (e, c) in self.collider3d.iter() {
            if c.trigger || self.controller3d.contains(e) || !news(e) {
                continue;
            }
            i += 1;
            if i <= from {
                continue;
            }
            if i > from + PAGE {
                told.next = Some(i - 1);
                return told;
            }
            let Some(t) = at(e) else { continue };
            let p = t.position + c.offset;
            let (kind, half) = match c.shape {
                Shape3D::Box { half } => (0.0, half),
                Shape3D::Sphere { radius } => (1.0, Vec3::new(radius, radius, radius)),
            };
            told.solids.extend([
                f64::from(e.0),
                kind,
                n(p.x),
                n(p.y),
                n(p.z),
                n(half.x),
                n(half.y),
                n(half.z),
            ]);
        }
        for (e, b) in self.body3d.iter().filter(|&(e, _)| news(e)) {
            i += 1;
            if i <= from {
                continue;
            }
            if i > from + PAGE {
                told.next = Some(i - 1);
                return told;
            }
            let Some(t) = self.transform3d.get(e) else {
                continue;
            };
            let (kind, half) = match b.shape {
                BodyShape::Box { half } => (0.0, half),
                BodyShape::Sphere { radius } => (1.0, Vec3::new(radius, radius, radius)),
                BodyShape::Cylinder { half, radius } => (2.0, Vec3::new(radius, half, radius)),
            };
            let (p, q, o) = (t.position, t.rotation, b.offset);
            told.bodies.extend([
                f64::from(e.0),
                f64::from(self.stamps.at.get(e).copied().unwrap_or(0)),
                kind,
                n(half.x),
                n(half.y),
                n(half.z),
                n(o.x),
                n(o.y),
                n(o.z),
                n(b.mass),
                n(b.friction),
                n(b.bounce),
                if b.asleep { 1.0 } else { 0.0 },
                n(p.x),
                n(p.y),
                n(p.z),
                n(q.x),
                n(q.y),
                n(q.z),
                n(q.w),
            ]);
        }
        told
    }

    /// Whoever walks: id, middle, half of the size.
    pub(crate) fn tell_walkers(&self) -> Vec<f64> {
        let mut out = Vec::new();
        for (e, k) in self.controller3d.iter() {
            let (Some(c), Some(t), true) =
                (self.collider3d.get(e), self.transform3d.get(e), k.enabled)
            else {
                continue;
            };
            let half = match c.shape {
                Shape3D::Box { half } => half,
                Shape3D::Sphere { radius } => Vec3::new(radius, radius, radius),
            };
            let p = t.position + c.offset;
            out.extend([f64::from(e.0)]);
            out.extend([p.x, p.y, p.z, half.x, half.y, half.z].map(f64::from));
        }
        out
    }

    /// Where a loose thing has come to. False when there is none with this number.
    pub(crate) fn move_body(&mut self, e: Entity, place: Vec3, turn: Quat) -> bool {
        if !self.body3d.contains(e) {
            return false;
        }
        let Some(t) = self.transform3d.get_mut(e) else {
            return false;
        };
        (t.position, t.rotation) = (place, turn);
        true
    }
}
