//! Ways through a scene: a surface of flat pieces on which somebody can walk, baked beforehand
//! (Recast makes it, see `tools/src/navigation.ts`), and the shortest way over it.
//!
//! A way is found in two steps. First A* goes from piece to piece over the edges they share.
//! Then a string is pulled tight through those edges, and where it bends are the corners of the way.
//! Everything is decided by numbers that are the same on every machine, and ties by the number of the piece.

use crate::math::{self, Vec3};
use alloc::vec;
use alloc::vec::Vec;

/// Pieces of one scene.
pub const MAX_POLYGONS: usize = 8192;
/// Corners of all pieces of one scene.
pub const MAX_VERTICES: usize = 16384;
/// Corners of one piece.
pub const MAX_CORNERS: usize = 6;
/// Pieces that one search may look at. What lies farther away is answered with a way that leads near it.
const MAX_LOOKED_AT: usize = 4096;
/// Corners of a way that are told.
pub const MAX_WAY: usize = 64;
/// How far beside the surface somebody may stand and still be on it.
const BESIDE: f32 = 3.0;
/// A step up counts as much as this many steps to the side, when the nearest piece is looked for.
const HEIGHT_COUNTS: f32 = 3.0;

#[derive(Clone, Debug, PartialEq, Default)]
pub struct NavMesh {
    vertices: Vec<Vec3>,
    /// Corners of each piece, all the way round in the same direction.
    polygons: Vec<Vec<u16>>,
    /// For each edge of each piece the piece behind it.
    links: Vec<Vec<Option<u16>>>,
    middles: Vec<Vec3>,
}

/// A way: its corners, the first one is where it begins, and whether it gets there.
#[derive(Clone, Debug, PartialEq)]
pub struct Way {
    pub points: Vec<Vec3>,
    pub reaches: bool,
}

/// Twice the area of a triangle seen from above; its sign says on which side c lies.
fn side(a: Vec3, b: Vec3, c: Vec3) -> f32 {
    (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)
}

fn flat(a: Vec3, b: Vec3) -> f32 {
    let (x, z) = (a.x - b.x, a.z - b.z);
    math::sqrt(x * x + z * z)
}

impl NavMesh {
    /// Puts the pieces together. Every one of them has 3 to 6 corners, and every corner exists. `None` if not.
    pub fn new(vertices: Vec<Vec3>, mut polygons: Vec<Vec<u16>>) -> Option<NavMesh> {
        if vertices.len() > MAX_VERTICES || polygons.len() > MAX_POLYGONS {
            return None;
        }
        let mut edges: Vec<(u16, u16, u16, u8)> = Vec::new();
        let mut middles = Vec::with_capacity(polygons.len());
        for (i, p) in polygons.iter_mut().enumerate() {
            if !(3..=MAX_CORNERS).contains(&p.len())
                || p.iter().any(|&v| usize::from(v) >= vertices.len())
            {
                return None;
            }
            let at = |k: usize| vertices[usize::from(p[k % p.len()])];
            let mut area = 0.0;
            let mut sum = Vec3::ZERO;
            for k in 0..p.len() {
                area += side(at(0), at(k), at(k + 1));
                sum = sum + at(k);
            }
            middles.push(sum.scale(1.0 / p.len() as f32));
            if area < 0.0 {
                p.reverse();
            }
            for k in 0..p.len() {
                let (a, b) = (p[k], p[(k + 1) % p.len()]);
                edges.push((a.min(b), a.max(b), i as u16, k as u8));
            }
        }
        edges.sort_unstable();
        let mut links: Vec<Vec<Option<u16>>> =
            polygons.iter().map(|p| vec![None; p.len()]).collect();
        for w in edges.windows(2) {
            let ((a, b, p, e), (c, d, q, f)) = (w[0], w[1]);
            if a == c && b == d && p != q {
                links[usize::from(p)][usize::from(e)] = Some(q);
                links[usize::from(q)][usize::from(f)] = Some(p);
            }
        }
        Some(NavMesh {
            vertices,
            polygons,
            links,
            middles,
        })
    }

    pub fn is_empty(&self) -> bool {
        self.polygons.is_empty()
    }

    fn corner(&self, polygon: usize, k: usize) -> Vec3 {
        let p = &self.polygons[polygon];
        self.vertices[usize::from(p[k % p.len()])]
    }

    /// The place on a piece that is nearest to a point, seen from above.
    fn on(&self, polygon: usize, at: Vec3) -> Vec3 {
        let n = self.polygons[polygon].len();
        let mut best: Option<(f32, Vec3)> = None;
        for k in 0..n {
            let (a, b) = (self.corner(polygon, k), self.corner(polygon, k + 1));
            if side(a, b, at) >= 0.0 {
                continue;
            }
            // Outside of this edge: the nearest place on it.
            let (x, z) = (b.x - a.x, b.z - a.z);
            let long = x * x + z * z;
            let t = if long > 0.0 {
                math::clamp(((at.x - a.x) * x + (at.z - a.z) * z) / long, 0.0, 1.0)
            } else {
                0.0
            };
            let p = a + (b - a).scale(t);
            let d = flat(p, at);
            if best.is_none_or(|(b, _)| d < b) {
                best = Some((d, p));
            }
        }
        match best {
            Some((_, p)) => p,
            // Above it or below it: the height of the triangle of its fan that it falls into.
            None => {
                let a = self.corner(polygon, 0);
                for k in 1..n - 1 {
                    let (b, c) = (self.corner(polygon, k), self.corner(polygon, k + 1));
                    let all = side(a, b, c);
                    let (u, v) = (side(a, at, c), side(a, b, at));
                    if all > 0.0 && u >= 0.0 && v >= 0.0 && u + v <= all * 1.001 {
                        let y = a.y + (b.y - a.y) * (u / all) + (c.y - a.y) * (v / all);
                        return Vec3::new(at.x, y, at.z);
                    }
                }
                Vec3::new(at.x, self.middles[polygon].y, at.z)
            }
        }
    }

    /// The piece somebody stands on, or stands beside, and the place on it.
    fn nearest(&self, at: Vec3) -> Option<(usize, Vec3)> {
        let mut best: Option<(f32, usize, Vec3)> = None;
        for i in 0..self.polygons.len() {
            let most = best.map_or(BESIDE, |b| b.0);
            // Most pieces are far away, and that is quickly seen.
            let mut low = Vec3::new(f32::MAX, 0.0, f32::MAX);
            let mut high = Vec3::new(f32::MIN, 0.0, f32::MIN);
            for &v in &self.polygons[i] {
                let v = self.vertices[usize::from(v)];
                low.x = math::min(low.x, v.x);
                low.z = math::min(low.z, v.z);
                high.x = math::max(high.x, v.x);
                high.z = math::max(high.z, v.z);
            }
            if at.x < low.x - most
                || at.x > high.x + most
                || at.z < low.z - most
                || at.z > high.z + most
            {
                continue;
            }
            let p = self.on(i, at);
            let up = p.y - at.y;
            let d = flat(p, at) + HEIGHT_COUNTS * if up < 0.0 { -up } else { up };
            if d < most || (best.is_none() && d <= most) {
                best = Some((d, i, p));
            }
        }
        best.map(|(_, i, p)| (i, p))
    }

    /// The shortest way from one place to another. `None` when it does not begin on the surface.
    /// When it cannot get there, it leads as near as it can.
    pub fn way(&self, from: Vec3, to: Vec3) -> Option<Way> {
        let (start, begin) = self.nearest(from)?;
        let (goal, end) = match self.nearest(to) {
            Some((i, p)) => (Some(i), p),
            None => (None, to),
        };
        let n = self.polygons.len();
        // How far it is to each piece, where one comes into it, and from which edge of which piece.
        let mut cost = vec![f32::MAX; n];
        let mut place = vec![begin; n];
        let mut before: Vec<Option<(u16, u8)>> = vec![None; n];
        let mut done = vec![false; n];
        let mut open = Heap::default();
        cost[start] = 0.0;
        open.push(flat(begin, end), start as u16);
        let (mut last, mut left) = (start, flat(self.on(start, end), end));
        let mut looked = 0;
        while let Some(i) = open.pop() {
            let i = usize::from(i);
            if done[i] {
                continue;
            }
            done[i] = true;
            if Some(i) == goal {
                last = i;
                break;
            }
            let near = flat(self.on(i, end), end);
            if near < left {
                (last, left) = (i, near);
            }
            looked += 1;
            if looked >= MAX_LOOKED_AT {
                break;
            }
            for (k, link) in self.links[i].iter().enumerate() {
                let Some(j) = *link else { continue };
                let j_ = usize::from(j);
                if done[j_] {
                    continue;
                }
                let (a, b) = (self.corner(i, k), self.corner(i, k + 1));
                // Through the edge where it is nearest to a straight line; long pieces would lead astray through their middles.
                let through = toward(place[i], end, a, b);
                let c = cost[i] + (through - place[i]).length();
                if c < cost[j_] {
                    cost[j_] = c;
                    place[j_] = through;
                    before[j_] = Some((i as u16, k as u8));
                    open.push(c + (end - through).length(), j);
                }
            }
        }
        let reaches = Some(last) == goal;
        let end = if reaches { end } else { self.on(last, end) };
        let mut gates = Vec::new();
        let mut at = last;
        while let Some((i, k)) = before[at] {
            let (i, k) = (usize::from(i), usize::from(k));
            gates.push((self.corner(i, k), self.corner(i, k + 1)));
            at = i;
        }
        gates.reverse();
        let mut points = pull(begin, end, &gates);
        let reaches = reaches && points.len() <= MAX_WAY;
        points.truncate(MAX_WAY);
        Some(Way { points, reaches })
    }
}

/// Where a straight line from `from` to `to` goes through an edge, or its nearer end.
fn toward(from: Vec3, to: Vec3, a: Vec3, b: Vec3) -> Vec3 {
    let (u, v) = (side(from, to, a), side(from, to, b));
    let t = if (u < 0.0) != (v < 0.0) && u != v {
        u / (u - v)
    } else {
        let (u, v) = (if u < 0.0 { -u } else { u }, if v < 0.0 { -v } else { v });
        if u <= v { 0.0 } else { 1.0 }
    };
    a + (b - a).scale(math::clamp(t, 0.0, 1.0))
}

fn same(a: Vec3, b: Vec3) -> bool {
    flat(a, b) < 1.0e-3
}

/// The string through the gates, pulled tight. A gate's first corner lies on the one side of the way, its second one on the other.
fn pull(from: Vec3, to: Vec3, gates: &[(Vec3, Vec3)]) -> Vec<Vec3> {
    let mut out = vec![from];
    let gate = |i: usize| {
        if i < gates.len() { gates[i] } else { (to, to) }
    };
    let mut apex = from;
    let (mut one, mut two) = (from, from);
    let (mut at_one, mut at_two) = (0, 0);
    let mut i = 0;
    // Every corner that is found starts again behind it, so this ends; the number is for certainty.
    let mut most = (gates.len() + 2) * (gates.len() + 2);
    while i <= gates.len() && most > 0 {
        most -= 1;
        let (a, b) = gate(i);
        // `a` is the side on which `side` is negative, `b` the other one.
        if side(apex, two, b) <= 0.0 {
            if same(apex, two) || side(apex, one, b) > 0.0 {
                (two, at_two) = (b, i);
            } else {
                out.push(one);
                apex = one;
                i = at_one + 1;
                (two, at_two) = (apex, at_one);
                continue;
            }
        }
        if side(apex, one, a) >= 0.0 {
            if same(apex, one) || side(apex, two, a) < 0.0 {
                (one, at_one) = (a, i);
            } else {
                out.push(two);
                apex = two;
                i = at_two + 1;
                (one, at_one) = (apex, at_two);
                continue;
            }
        }
        i += 1;
    }
    out.push(to);
    out.dedup_by(|a, b| same(*a, *b));
    if out.len() == 1 {
        out.push(to);
    }
    out
}

/// The smallest number first, and with the same number the smaller piece.
#[derive(Default)]
struct Heap(Vec<(f32, u16)>);

impl Heap {
    fn before(a: (f32, u16), b: (f32, u16)) -> bool {
        a.0 < b.0 || (a.0 == b.0 && a.1 < b.1)
    }

    fn push(&mut self, much: f32, what: u16) {
        self.0.push((much, what));
        let mut i = self.0.len() - 1;
        while i > 0 {
            let up = (i - 1) / 2;
            if !Heap::before(self.0[i], self.0[up]) {
                break;
            }
            self.0.swap(i, up);
            i = up;
        }
    }

    fn pop(&mut self) -> Option<u16> {
        let last = self.0.len().checked_sub(1)?;
        self.0.swap(0, last);
        let out = self.0.pop()?;
        let mut i = 0;
        loop {
            let mut least = i;
            for c in [2 * i + 1, 2 * i + 2] {
                if c < self.0.len() && Heap::before(self.0[c], self.0[least]) {
                    least = c;
                }
            }
            if least == i {
                return Some(out.1);
            }
            self.0.swap(i, least);
            i = least;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A field of squares of one metre; `#` is a wall.
    fn field(rows: &[&str]) -> NavMesh {
        let wide = rows[0].len();
        let mut vertices = Vec::new();
        for z in 0..=rows.len() {
            for x in 0..=wide {
                vertices.push(Vec3::new(x as f32, 0.0, z as f32));
            }
        }
        let at = |x: usize, z: usize| (z * (wide + 1) + x) as u16;
        let mut polygons = Vec::new();
        for (z, r) in rows.iter().enumerate() {
            for (x, c) in r.chars().enumerate() {
                if c != '#' {
                    polygons.push(vec![at(x, z), at(x + 1, z), at(x + 1, z + 1), at(x, z + 1)]);
                }
            }
        }
        NavMesh::new(vertices, polygons).unwrap()
    }

    fn long(w: &Way) -> f32 {
        w.points.windows(2).map(|p| (p[1] - p[0]).length()).sum()
    }

    /// Whether a way stays on the field.
    fn stays(rows: &[&str], w: &Way) -> bool {
        w.points.windows(2).all(|p| {
            (1..200).all(|i| {
                let q = p[0] + (p[1] - p[0]).scale(i as f32 / 200.0);
                let free = |x: f32, z: f32| {
                    rows.get(z as usize)
                        .and_then(|r| r.as_bytes().get(x as usize))
                        .is_some_and(|&c| c != b'#')
                };
                [-0.01, 0.01]
                    .iter()
                    .any(|a| [-0.01, 0.01].iter().any(|b| free(q.x + a, q.z + b)))
            })
        })
    }

    #[test]
    fn a_free_way_is_a_straight_line() {
        let m = field(&["......", "......", "......"]);
        let w = m
            .way(Vec3::new(0.2, 0.0, 0.2), Vec3::new(5.7, 0.0, 2.6))
            .unwrap();
        assert!(w.reaches);
        assert_eq!(w.points.len(), 2, "{:?}", w.points);
    }

    #[test]
    fn it_goes_round_a_wall_and_touches_its_corners() {
        let rows = [".......", "..###..", "..###..", "......."];
        let m = field(&rows);
        let (a, b) = (Vec3::new(0.5, 0.0, 1.8), Vec3::new(6.5, 0.0, 1.4));
        let w = m.way(a, b).unwrap();
        assert!(w.reaches && stays(&rows, &w), "{:?}", w.points);
        assert_eq!(w.points.len(), 4);
        // Over the top, because that is shorter: round (2, 1) and (5, 1) and not round (2, 3) and (5, 3).
        assert_eq!((w.points[1].x, w.points[1].z), (2.0, 1.0));
        assert_eq!((w.points[2].x, w.points[2].z), (5.0, 1.0));
    }

    #[test]
    fn it_finds_its_way_through_a_maze_and_never_through_a_wall() {
        let rows = [
            ".#........",
            ".#.######.",
            ".#.#....#.",
            ".#.#.##.#.",
            ".#.#.#..#.",
            ".#.#.####.",
            "...#......",
        ];
        let m = field(&rows);
        let places: Vec<(usize, usize)> = (0..7)
            .flat_map(|z| (0..10).map(move |x| (x, z)))
            .filter(|&(x, z)| rows[z].as_bytes()[x] != b'#')
            .collect();
        for &(x, z) in &places {
            for &(u, v) in &places {
                let (a, b) = (
                    Vec3::new(x as f32 + 0.5, 0.0, z as f32 + 0.5),
                    Vec3::new(u as f32 + 0.5, 0.0, v as f32 + 0.5),
                );
                let w = m.way(a, b).unwrap();
                assert!(
                    w.reaches && stays(&rows, &w),
                    "{a:?} to {b:?}: {:?}",
                    w.points
                );
                assert_eq!(*w.points.last().unwrap(), b);
                let back = m.way(b, a).unwrap();
                assert!((long(&w) - long(&back)).abs() < 1.2, "{a:?} to {b:?}");
            }
        }
    }

    #[test]
    fn what_cannot_be_reached_is_approached() {
        let m = field(&["..#..", "..#..", "..#.."]);
        let w = m
            .way(Vec3::new(0.5, 0.0, 0.5), Vec3::new(4.5, 0.0, 2.5))
            .unwrap();
        assert!(!w.reaches);
        assert_eq!(w.points.last().unwrap().x, 2.0);
        // And nobody goes anywhere who does not stand on the surface.
        assert!(m.way(Vec3::new(40.0, 0.0, 0.0), Vec3::ZERO).is_none());
        assert!(NavMesh::default().way(Vec3::ZERO, Vec3::ZERO).is_none());
    }

    #[test]
    fn floors_above_each_other_are_told_apart() {
        let square = |y: f32| {
            [(0.0, 0.0), (4.0, 0.0), (4.0, 4.0), (0.0, 4.0)].map(|(x, z)| Vec3::new(x, y, z))
        };
        let v: Vec<Vec3> = square(0.0).into_iter().chain(square(3.0)).collect();
        let m = NavMesh::new(v, vec![vec![0, 1, 2, 3], vec![7, 6, 5, 4]]).unwrap();
        let up = m
            .way(Vec3::new(1.0, 3.1, 1.0), Vec3::new(3.0, 3.0, 3.0))
            .unwrap();
        assert!(up.reaches && up.points.iter().all(|p| p.y == 3.0), "{up:?}");
        let through = m
            .way(Vec3::new(1.0, 0.0, 1.0), Vec3::new(3.0, 3.0, 3.0))
            .unwrap();
        assert!(!through.reaches);
    }

    #[test]
    fn what_is_broken_is_refused() {
        let v = vec![Vec3::ZERO; 3];
        assert!(NavMesh::new(v.clone(), vec![vec![0, 1]]).is_none());
        assert!(NavMesh::new(v.clone(), vec![vec![0, 1, 3]]).is_none());
        assert!(NavMesh::new(v, vec![vec![0, 1, 2]; MAX_POLYGONS + 1]).is_none());
    }
}
