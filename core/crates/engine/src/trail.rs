//! Trails: the ribbon of light that a weapon leaves behind it. Like
//! particles they are only to be seen: nothing meets them, and where they
//! were is not hashed.

use alloc::vec::Vec;

use retro32_frame_packet::{TrailEdge, trail_flags};

use crate::ecs::Store;
use crate::math::{self, Vec3};

/// Most edges of a ribbon that is remembered: two seconds of steps.
const MAX_EDGES: usize = 128;
/// A ribbon is made round between two steps, so that a fast blow has no corners.
const PARTS: usize = 4;
/// Most edges of all ribbons in one picture.
const MAX_DRAWN: usize = 8192;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Trail {
    /// The two ends of the edge that draws the ribbon, seen from the thing.
    pub from: Vec3,
    pub to: Vec3,
    /// How long it stays.
    pub seconds: f32,
    /// At `to`; towards `from` it vanishes.
    pub color: u32,
    pub additive: bool,
    pub playing: bool,
}

#[derive(Clone, Copy, Debug)]
struct Edge {
    from: Vec3,
    to: Vec3,
    age: f32,
    begins: bool,
}

/// Where the edge of one trail was, oldest first.
#[derive(Clone, Debug, Default)]
pub struct Path {
    edges: Vec<Edge>,
    /// The trail was on in the last step, so the next edge goes on with it.
    on: bool,
}

pub(crate) type Paths = Store<Path>;

impl Trail {
    /// One step: `ends` is where the two ends are now.
    pub(crate) fn step(&self, path: &mut Path, ends: Option<(Vec3, Vec3)>, dt: f32) {
        for e in &mut path.edges {
            e.age += dt;
        }
        path.edges.retain(|e| e.age < self.seconds);
        let now = ends.filter(|_| self.playing);
        if let Some((from, to)) = now {
            if path.edges.len() == MAX_EDGES {
                path.edges.remove(0);
            }
            path.edges.push(Edge {
                from,
                to,
                age: 0.0,
                begins: !path.on,
            });
        }
        path.on = now.is_some();
    }

    /// The ribbon a little before the last step (`alpha` of 1 is that step), as
    /// it is drawn. It ends where the thing is seen.
    pub(crate) fn draw(&self, path: &Path, alpha: f32, dt: f32, out: &mut Vec<TrailEdge>) {
        let mut edges = path.edges.clone();
        if path.on
            && let [.., before, last] = &mut edges[..]
            && !last.begins
        {
            last.from = before.from.lerp(last.from, alpha);
            last.to = before.to.lerp(last.to, alpha);
        }
        let late = dt * (1.0 - alpha);
        let mut first = 0;
        while first < edges.len() {
            let more = edges[first + 1..].iter().position(|e| e.begins);
            let end = more.map_or(edges.len(), |n| first + 1 + n);
            self.ribbon(&edges[first..end], late, out);
            first = end;
        }
    }

    fn ribbon(&self, edges: &[Edge], late: f32, out: &mut Vec<TrailEdge>) {
        let last = edges.len() - 1;
        if last == 0 || out.len() + last * PARTS >= MAX_DRAWN {
            return;
        }
        let at = |i: isize| edges[i.clamp(0, last as isize) as usize];
        let mut flags = trail_flags::BEGINS;
        for i in 0..last {
            let i = i as isize;
            let near = [at(i - 1), at(i), at(i + 1), at(i + 2)];
            let whole = i as usize + 1 == last;
            for part in 0..PARTS + usize::from(whole) {
                let t = part as f32 / PARTS as f32;
                let age = near[1].age + (near[2].age - near[1].age) * t - late;
                let left = math::clamp(1.0 - age / self.seconds, 0.0, 1.0);
                let clear = self.color & 0x00ff_ffff;
                let solid = (self.color >> 24) as f32 * left * left;
                out.push(TrailEdge {
                    from: round(near.map(|e| e.from), t).to_array(),
                    to: round(near.map(|e| e.to), t).to_array(),
                    color_from: clear,
                    color_to: clear | (solid as u32) << 24,
                    flags: flags
                        | if self.additive {
                            trail_flags::ADDITIVE
                        } else {
                            0
                        },
                });
                flags = 0;
            }
        }
    }
}

/// A round way from the second to the third of four places (Catmull and Rom).
fn round(p: [Vec3; 4], t: f32) -> Vec3 {
    let [a, b, c, d] = p;
    let t2 = t * t;
    let t3 = t2 * t;
    (a.scale(-t3 + 2.0 * t2 - t)
        + b.scale(3.0 * t3 - 5.0 * t2 + 2.0)
        + c.scale(-3.0 * t3 + 4.0 * t2 + t)
        + d.scale(t3 - t2))
    .scale(0.5)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TRAIL: Trail = Trail {
        from: Vec3::ZERO,
        to: Vec3::UP,
        seconds: 0.5,
        color: 0xffff_ffff,
        additive: true,
        playing: true,
    };

    fn swung(steps: usize, on: impl Fn(usize) -> bool) -> Path {
        let mut path = Path::default();
        for i in 0..steps {
            let x = i as f32;
            let trail = Trail {
                playing: on(i),
                ..TRAIL
            };
            let ends = (Vec3::new(x, 0.0, 0.0), Vec3::new(x, 1.0, 0.0));
            trail.step(&mut path, Some(ends), 1.0 / 60.0);
        }
        path
    }

    #[test]
    fn a_ribbon_goes_through_every_place_and_vanishes_with_time() {
        let mut out = Vec::new();
        TRAIL.draw(&swung(5, |_| true), 1.0, 1.0 / 60.0, &mut out);
        assert_eq!(out.len(), 4 * PARTS + 1);
        for (i, e) in out.iter().enumerate() {
            if i % PARTS == 0 {
                assert!((e.to[0] - (i / PARTS) as f32).abs() < 1.0e-5);
            }
            assert_eq!(e.flags & trail_flags::BEGINS != 0, i == 0);
            assert_eq!(e.color_from >> 24, 0);
        }
        assert!(out[0].color_to < out[16].color_to);
        assert!(swung(200, |_| true).edges.len() <= 31);
    }

    #[test]
    fn a_trail_that_was_off_begins_another_ribbon() {
        let mut out = Vec::new();
        TRAIL.draw(&swung(9, |i| i != 4), 1.0, 1.0 / 60.0, &mut out);
        let begins: Vec<f32> = out
            .iter()
            .filter(|e| e.flags & trail_flags::BEGINS != 0)
            .map(|e| e.to[0])
            .collect();
        assert_eq!(begins, [0.0, 5.0]);
    }

    #[test]
    fn it_ends_where_the_thing_is_seen() {
        let mut out = Vec::new();
        TRAIL.draw(&swung(5, |_| true), 0.25, 1.0 / 60.0, &mut out);
        assert!((out.last().unwrap().to[0] - 3.25).abs() < 1.0e-5);
    }

    #[test]
    fn one_place_is_no_ribbon() {
        let mut out = Vec::new();
        TRAIL.draw(&swung(1, |_| true), 1.0, 1.0 / 60.0, &mut out);
        TRAIL.draw(&Path::default(), 1.0, 1.0 / 60.0, &mut out);
        assert!(out.is_empty());
    }
}
