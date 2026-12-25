//! Particles: smoke, sparks, snow, dust. An emitter lets go of many small
//! pictures that fly, change and are gone. They are only to be seen: nothing
//! in a game can meet them, scripts cannot read them, and they are not
//! hashed. Their random numbers are their own, so a game goes on the same way
//! with or without them.

use alloc::vec::Vec;

use crate::ecs::{Entity, Store};
use crate::math::{self, Vec3};
use crate::rng::Pcg32;

/// Most particles of one emitter, and of a whole scene.
pub const MAX_OF_EMITTER: usize = 1000;
pub const MAX_PARTICLES: usize = 4000;
/// Most steps that an emitter has run when its scene begins (`warm`).
const MAX_WARM_STEPS: u32 = 1200;
/// Stream selector for the numbers of particles ("dust").
const STREAM: u64 = 0x6475_7374;

/// How particles are let go of. In a 2D scene lengths are pixels, y points
/// down and z is 0; in a 3D scene they are metres.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Emitter {
    pub atlas: u32,
    /// Each particle has one of `frames` pictures, from `frame` on.
    pub frame: u32,
    pub frames: u32,
    pub playing: bool,
    /// In a second.
    pub rate: f32,
    /// At once, when the emitter is there.
    pub burst: u32,
    /// Seconds, the shortest and the longest.
    pub life: [f32; 2],
    pub speed: [f32; 2],
    /// Where they fly to, of length 1, and how far from it, in radians.
    pub direction: Vec3,
    pub spread: f32,
    /// What draws them away: units a second, each second.
    pub pull: Vec3,
    /// Half the size of the box in which they begin.
    pub area: Vec3,
    /// At the beginning and at the end. In 2D 1 is the picture as it is; in
    /// 3D it is its height in metres.
    pub size: [f32; 2],
    pub color: [u32; 2],
    /// Radians a second, the least and the most.
    pub spin: [f32; 2],
    pub additive: bool,
    /// On the screen and not in the world; only in 2D.
    pub on_screen: bool,
    pub flat: bool,
    pub layer: i16,
    pub order: i16,
    /// Runs before the scene begins, as long as a particle lives.
    pub warm: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Particle {
    pub position: Vec3,
    pub velocity: Vec3,
    pub age: f32,
    pub life: f32,
    pub angle: f32,
    pub spin: f32,
    pub frame: u32,
}

/// The particles of one emitter, oldest first.
#[derive(Clone, Debug, Default)]
pub struct Cloud {
    /// The part of the next particle that is due already.
    due: f32,
    /// To be let go of in the next step, besides those that are due.
    pub(crate) wanted: u32,
    pub(crate) all: Vec<Particle>,
}

#[derive(Clone, Debug)]
pub struct Particles {
    rng: Pcg32,
    pub(crate) clouds: Store<Cloud>,
}

/// A look at one particle a little before the last step.
pub(crate) struct Seen {
    pub position: Vec3,
    pub size: f32,
    pub angle: f32,
    pub color: u32,
    pub frame: u32,
}

impl Particles {
    pub(crate) fn new(seed: u32) -> Particles {
        Particles {
            rng: Pcg32::new(u64::from(seed), STREAM),
            clouds: Store::default(),
        }
    }

    /// Lets go of `count` particles more in the next step.
    pub(crate) fn burst(&mut self, e: Entity, emitter: &Emitter, count: u32) {
        if self.clouds.get(e).is_none() {
            let first = Cloud {
                wanted: emitter.burst,
                ..Cloud::default()
            };
            self.clouds.insert(e, first);
        }
        if let Some(cloud) = self.clouds.get_mut(e) {
            cloud.wanted = cloud.wanted.saturating_add(count);
        }
    }

    pub(crate) fn count(&self) -> usize {
        self.clouds.iter().map(|(_, c)| c.all.len()).sum()
    }

    /// One step of `dt` seconds. `place` says where an emitter is, and
    /// where its direction points when it is turned.
    pub(crate) fn step(
        &mut self,
        emitters: &Store<Emitter>,
        place: &dyn Fn(Entity, Vec3) -> Option<(Vec3, Vec3)>,
        dt: f32,
    ) {
        let mut room = MAX_PARTICLES.saturating_sub(self.count());
        for (e, emitter) in emitters.iter() {
            self.burst(e, emitter, 0);
            let Some(cloud) = self.clouds.get_mut(e) else {
                continue;
            };
            for p in &mut cloud.all {
                p.age += dt;
                p.velocity = p.velocity + emitter.pull.scale(dt);
                p.position = p.position + p.velocity.scale(dt);
                p.angle += p.spin * dt;
            }
            let before = cloud.all.len();
            cloud.all.retain(|p| p.age < p.life);
            room += before - cloud.all.len();
            if emitter.playing {
                cloud.due += emitter.rate * dt;
            }
            let due = math::floor(cloud.due);
            cloud.due -= due;
            let here = MAX_OF_EMITTER.saturating_sub(cloud.all.len());
            let wanted = core::mem::take(&mut cloud.wanted);
            let count = (due as usize + wanted as usize).min(here).min(room);
            let Some((from, to)) = place(e, emitter.direction) else {
                continue;
            };
            for _ in 0..count {
                cloud.all.push(emitter.particle(from, to, &mut self.rng));
            }
            room -= count;
        }
    }

    /// The steps that an emitter runs before its scene begins.
    pub(crate) fn warm_steps(emitters: &Store<Emitter>, dt: f32) -> u32 {
        emitters
            .iter()
            .filter(|(_, e)| e.warm)
            .map(|(_, e)| (e.life[1] / dt) as u32)
            .max()
            .unwrap_or(0)
            .min(MAX_WARM_STEPS)
    }
}

impl Emitter {
    fn particle(&self, from: Vec3, d: Vec3, rng: &mut Pcg32) -> Particle {
        let mut between = |[a, b]: [f32; 2]| math::lerp(a, b, rng.next_f32());
        let life = between(self.life);
        let speed = between(self.speed);
        let spin = between(self.spin);
        let corner = Vec3::new(
            between([-1.0, 1.0]),
            between([-1.0, 1.0]),
            between([-1.0, 1.0]),
        );
        let off = between([-1.0, 1.0]);
        let turn = between([0.0, math::PI * 2.0]);
        let direction = if self.flat {
            let (s, c) = math::sin_cos(off * self.spread);
            Vec3::new(d.x * c - d.y * s, d.x * s + d.y * c, 0.0)
        } else {
            // Evenly over the part of a ball that the spread leaves.
            let (s, c) = math::sin_cos(self.spread * math::sqrt(off.abs()));
            let side = if d.y.abs() > 0.9 {
                Vec3::new(1.0, 0.0, 0.0)
            } else {
                Vec3::UP
            };
            let a = d.cross(side).normalize();
            let b = d.cross(a);
            let (ts, tc) = math::sin_cos(turn);
            d.scale(c) + a.scale(s * tc) + b.scale(s * ts)
        };
        Particle {
            position: from + self.area.mul_elem(corner),
            velocity: direction.scale(speed),
            age: 0.0,
            life,
            angle: 0.0,
            spin,
            frame: self.frame + rng.below(self.frames),
        }
    }

    /// A particle `ago` seconds before the last step.
    pub(crate) fn seen(&self, p: &Particle, ago: f32) -> Seen {
        let ago = math::min(ago, p.age);
        let t = math::clamp((p.age - ago) / p.life, 0.0, 1.0);
        let from = self.color[0].to_le_bytes();
        let to = self.color[1].to_le_bytes();
        let mix = |i: usize| math::lerp(f32::from(from[i]), f32::from(to[i]), t) as u8;
        Seen {
            position: p.position - p.velocity.scale(ago),
            size: math::lerp(self.size[0], self.size[1], t),
            angle: p.angle - p.spin * ago,
            color: u32::from_le_bytes([mix(0), mix(1), mix(2), mix(3)]),
            frame: p.frame,
        }
    }
}
