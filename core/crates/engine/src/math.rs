//! Deterministic math.
//!
//! Every function here uses only IEEE-754 addition, subtraction,
//! multiplication and division (round to nearest), in a fixed order and
//! without fused multiply-add. Rust never contracts `a * b + c` on its own, so
//! a native build and the WebAssembly build produce bit-identical results.
//! Platform `libm` functions are avoided on purpose: their last bits differ
//! between systems, which would break replays and state hashes.

use retro32_frame_packet::{IDENTITY, Mat4};

pub const PI: f32 = core::f32::consts::PI;
pub const TAU: f32 = core::f32::consts::TAU;
const PI_64: f64 = core::f64::consts::PI;
const FRAC_PI_2_64: f64 = core::f64::consts::FRAC_PI_2;
// pi/2 split for Cody-Waite range reduction (hi has 33 significant bits).
const PIO2_HI: f64 = 1.570_796_326_734_125_6;
const PIO2_LO: f64 = 6.077_100_506_506_192e-11;

/// Largest f32 below which a value can still have a fractional part.
const F32_INTEGRAL: f32 = 8_388_608.0;
const F64_INTEGRAL: f64 = 4_503_599_627_370_496.0;

pub fn floor(x: f32) -> f32 {
    if x.is_nan() || x.abs() >= F32_INTEGRAL {
        return x;
    }
    let t = x as i32 as f32;
    if t > x { t - 1.0 } else { t }
}

pub fn floor64(x: f64) -> f64 {
    if x.is_nan() || x.abs() >= F64_INTEGRAL {
        return x;
    }
    let t = x as i64 as f64;
    if t > x { t - 1.0 } else { t }
}

/// Rounds half away from zero.
pub fn round(x: f32) -> f32 {
    if x < 0.0 {
        -floor(-x + 0.5)
    } else {
        floor(x + 0.5)
    }
}

/// Correctly rounded square root (matches hardware `sqrt`), computed with
/// Newton steps in f64.
pub fn sqrt(x: f32) -> f32 {
    if x.is_nan() || x < 0.0 {
        return f32::NAN;
    }
    if x == 0.0 || x == f32::INFINITY {
        return x;
    }
    let xd = f64::from(x);
    // Halving the exponent gives a first guess within about 6%.
    let mut y = f64::from_bits((xd.to_bits() >> 1) + (0x3FF0_0000_0000_0000 >> 1));
    for _ in 0..5 {
        y = 0.5 * (y + xd / y);
    }
    y as f32
}

fn sin_poly(r: f64) -> f64 {
    let r2 = r * r;
    let p = -1.0 / 39_916_800.0 + r2 * (1.0 / 6_227_020_800.0);
    let p = 1.0 / 362_880.0 + r2 * p;
    let p = -1.0 / 5040.0 + r2 * p;
    let p = 1.0 / 120.0 + r2 * p;
    let p = -1.0 / 6.0 + r2 * p;
    r + r * r2 * p
}

fn cos_poly(r: f64) -> f64 {
    let r2 = r * r;
    let p = -1.0 / 3_628_800.0 + r2 * (1.0 / 479_001_600.0);
    let p = 1.0 / 40320.0 + r2 * p;
    let p = -1.0 / 720.0 + r2 * p;
    let p = 1.0 / 24.0 + r2 * p;
    let p = -0.5 + r2 * p;
    1.0 + r2 * p
}

/// Sine and cosine of `x` radians. Accurate to well below one f32 ulp for
/// |x| < 1e5; still deterministic beyond that.
pub fn sin_cos(x: f32) -> (f32, f32) {
    if !x.is_finite() {
        return (f32::NAN, f32::NAN);
    }
    let xd = f64::from(x);
    let k = floor64(xd / FRAC_PI_2_64 + 0.5);
    let r = (xd - k * PIO2_HI) - k * PIO2_LO;
    let (s, c) = (sin_poly(r), cos_poly(r));
    let q = (k - 4.0 * floor64(k / 4.0)) as i32;
    let (s, c) = match q {
        0 => (s, c),
        1 => (c, -s),
        2 => (-s, -c),
        _ => (-c, s),
    };
    (s as f32, c as f32)
}

pub fn sin(x: f32) -> f32 {
    sin_cos(x).0
}

pub fn cos(x: f32) -> f32 {
    sin_cos(x).1
}

pub fn tan(x: f32) -> f32 {
    let (s, c) = sin_cos(x);
    s / c
}

/// atan for 0 <= t <= 1.
fn atan_unit(t: f64) -> f64 {
    // Reduce to |u| <= tan(pi/12) with atan(t) = pi/6 + atan((t*sqrt3 - 1) / (t + sqrt3)).
    const SQRT3: f64 = 1.732_050_807_568_877_2;
    const TAN_PI_12: f64 = 0.267_949_192_431_122_7;
    let (base, u) = if t > TAN_PI_12 {
        (PI_64 / 6.0, (t * SQRT3 - 1.0) / (t + SQRT3))
    } else {
        (0.0, t)
    };
    let u2 = u * u;
    // Alternating series up to u^21; the first omitted term is below 3e-14.
    let mut p = 1.0 / 21.0;
    let mut k = 19.0;
    while k > 0.0 {
        p = 1.0 / k - u2 * p;
        k -= 2.0;
    }
    base + u * p
}

/// Angle of the vector (x, y) in radians, in (-pi, pi].
pub fn atan2(y: f32, x: f32) -> f32 {
    if x.is_nan() || y.is_nan() {
        return f32::NAN;
    }
    let (ax, ay) = (f64::from(x.abs()), f64::from(y.abs()));
    if ax == 0.0 && ay == 0.0 {
        return 0.0;
    }
    let a = if ay <= ax {
        atan_unit(ay / ax)
    } else {
        FRAC_PI_2_64 - atan_unit(ax / ay)
    };
    let a = if x < 0.0 { PI_64 - a } else { a };
    let a = if y < 0.0 { -a } else { a };
    a as f32
}

pub fn clamp(x: f32, lo: f32, hi: f32) -> f32 {
    if x < lo {
        lo
    } else if x > hi {
        hi
    } else {
        x
    }
}

pub fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

pub fn min(a: f32, b: f32) -> f32 {
    if a < b { a } else { b }
}

pub fn max(a: f32, b: f32) -> f32 {
    if a > b { a } else { b }
}

/// Moves `current` towards `target` by at most `step`.
pub fn approach(current: f32, target: f32, step: f32) -> f32 {
    if current < target {
        min(current + step, target)
    } else {
        max(current - step, target)
    }
}

/// Wraps an angle into (-pi, pi].
pub fn wrap_angle(a: f32) -> f32 {
    let w = a - TAU * floor((a + PI) / TAU);
    if w <= -PI { w + TAU } else { w }
}

/// Interpolates between two angles (radians) along the shorter way round.
/// When `b - a` is already within (-pi, pi] this is exactly [`lerp`].
pub fn lerp_angle(a: f32, b: f32, t: f32) -> f32 {
    a + wrap_angle(b - a) * t
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Vec2 {
    pub x: f32,
    pub y: f32,
}

impl Vec2 {
    pub const ZERO: Vec2 = Vec2 { x: 0.0, y: 0.0 };
    pub const ONE: Vec2 = Vec2 { x: 1.0, y: 1.0 };
    pub const fn new(x: f32, y: f32) -> Vec2 {
        Vec2 { x, y }
    }
    pub fn scale(self, s: f32) -> Vec2 {
        Vec2::new(self.x * s, self.y * s)
    }
    /// Component-wise product.
    pub fn mul_elem(self, o: Vec2) -> Vec2 {
        Vec2::new(self.x * o.x, self.y * o.y)
    }
    pub fn dot(self, o: Vec2) -> f32 {
        self.x * o.x + self.y * o.y
    }
    pub fn length(self) -> f32 {
        sqrt(self.dot(self))
    }
    /// Rotates clockwise on screen (y down) by `a` radians.
    pub fn rotate(self, a: f32) -> Vec2 {
        if a == 0.0 {
            return self;
        }
        let (s, c) = sin_cos(a);
        Vec2::new(self.x * c - self.y * s, self.x * s + self.y * c)
    }
    pub fn lerp(self, o: Vec2, t: f32) -> Vec2 {
        Vec2::new(lerp(self.x, o.x, t), lerp(self.y, o.y, t))
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Vec3 {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

impl Vec3 {
    pub const ZERO: Vec3 = Vec3 {
        x: 0.0,
        y: 0.0,
        z: 0.0,
    };
    pub const ONE: Vec3 = Vec3 {
        x: 1.0,
        y: 1.0,
        z: 1.0,
    };
    pub const UP: Vec3 = Vec3 {
        x: 0.0,
        y: 1.0,
        z: 0.0,
    };
    pub const fn new(x: f32, y: f32, z: f32) -> Vec3 {
        Vec3 { x, y, z }
    }
    pub fn scale(self, s: f32) -> Vec3 {
        Vec3::new(self.x * s, self.y * s, self.z * s)
    }
    /// Component-wise product.
    pub fn mul_elem(self, o: Vec3) -> Vec3 {
        Vec3::new(self.x * o.x, self.y * o.y, self.z * o.z)
    }
    pub fn dot(self, o: Vec3) -> f32 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }
    pub fn cross(self, o: Vec3) -> Vec3 {
        Vec3::new(
            self.y * o.z - self.z * o.y,
            self.z * o.x - self.x * o.z,
            self.x * o.y - self.y * o.x,
        )
    }
    pub fn length(self) -> f32 {
        sqrt(self.dot(self))
    }
    pub fn normalize(self) -> Vec3 {
        let l = self.length();
        if l > 0.0 { self.scale(1.0 / l) } else { self }
    }
    pub fn lerp(self, o: Vec3, t: f32) -> Vec3 {
        Vec3::new(
            lerp(self.x, o.x, t),
            lerp(self.y, o.y, t),
            lerp(self.z, o.z, t),
        )
    }
    pub fn to_array(self) -> [f32; 3] {
        [self.x, self.y, self.z]
    }
}

/// Unit quaternion (x, y, z, w).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Quat {
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub w: f32,
}

impl Default for Quat {
    fn default() -> Quat {
        Quat::IDENTITY
    }
}

impl Quat {
    pub const IDENTITY: Quat = Quat {
        x: 0.0,
        y: 0.0,
        z: 0.0,
        w: 1.0,
    };
    pub const fn new(x: f32, y: f32, z: f32, w: f32) -> Quat {
        Quat { x, y, z, w }
    }
    /// Rotation of `angle` radians about the Y axis (counter-clockwise seen from above).
    pub fn from_yaw(angle: f32) -> Quat {
        let (s, c) = sin_cos(angle * 0.5);
        Quat::new(0.0, s, 0.0, c)
    }
    /// The angle that `from_yaw` made this rotation of. Of a rotation that also
    /// tilts, it is the part about the Y axis.
    pub fn heading(self) -> f32 {
        wrap_angle(2.0 * atan2(self.y, self.w))
    }
    /// Rolls about z, then pitches about x, then turns about y, by the angles
    /// (in radians) of `turn`.
    pub fn from_turn(turn: Vec3) -> Quat {
        let yaw = Quat::from_yaw(turn.y);
        if turn.x == 0.0 && turn.z == 0.0 {
            return yaw;
        }
        let ((sx, cx), (sz, cz)) = (sin_cos(turn.x * 0.5), sin_cos(turn.z * 0.5));
        yaw * Quat::new(sx, 0.0, 0.0, cx) * Quat::new(0.0, 0.0, sz, cz)
    }
    pub fn from_axis_angle(axis: Vec3, angle: f32) -> Quat {
        let a = axis.normalize();
        let (s, c) = sin_cos(angle * 0.5);
        Quat::new(a.x * s, a.y * s, a.z * s, c)
    }
    fn product(self, o: Quat) -> Quat {
        Quat::new(
            self.w * o.x + self.x * o.w + self.y * o.z - self.z * o.y,
            self.w * o.y - self.x * o.z + self.y * o.w + self.z * o.x,
            self.w * o.z + self.x * o.y - self.y * o.x + self.z * o.w,
            self.w * o.w - self.x * o.x - self.y * o.y - self.z * o.z,
        )
    }
    pub fn normalize(self) -> Quat {
        let l = sqrt(self.x * self.x + self.y * self.y + self.z * self.z + self.w * self.w);
        if l > 0.0 {
            Quat::new(self.x / l, self.y / l, self.z / l, self.w / l)
        } else {
            Quat::IDENTITY
        }
    }
    pub fn rotate(self, v: Vec3) -> Vec3 {
        let u = Vec3::new(self.x, self.y, self.z);
        let t = u.cross(v).scale(2.0);
        v + t.scale(self.w) + u.cross(t)
    }
    /// Normalised linear interpolation along the shorter arc.
    pub fn nlerp(self, o: Quat, t: f32) -> Quat {
        let d = self.x * o.x + self.y * o.y + self.z * o.z + self.w * o.w;
        let o = if d < 0.0 {
            Quat::new(-o.x, -o.y, -o.z, -o.w)
        } else {
            o
        };
        Quat::new(
            lerp(self.x, o.x, t),
            lerp(self.y, o.y, t),
            lerp(self.z, o.z, t),
            lerp(self.w, o.w, t),
        )
        .normalize()
    }
}

impl core::ops::Add for Vec2 {
    type Output = Vec2;
    fn add(self, o: Vec2) -> Vec2 {
        Vec2::new(self.x + o.x, self.y + o.y)
    }
}

impl core::ops::Sub for Vec2 {
    type Output = Vec2;
    fn sub(self, o: Vec2) -> Vec2 {
        Vec2::new(self.x - o.x, self.y - o.y)
    }
}

impl core::ops::Neg for Vec2 {
    type Output = Vec2;
    fn neg(self) -> Vec2 {
        Vec2::new(-self.x, -self.y)
    }
}

impl core::ops::Add for Vec3 {
    type Output = Vec3;
    fn add(self, o: Vec3) -> Vec3 {
        Vec3::new(self.x + o.x, self.y + o.y, self.z + o.z)
    }
}

impl core::ops::Sub for Vec3 {
    type Output = Vec3;
    fn sub(self, o: Vec3) -> Vec3 {
        Vec3::new(self.x - o.x, self.y - o.y, self.z - o.z)
    }
}

impl core::ops::Neg for Vec3 {
    type Output = Vec3;
    fn neg(self) -> Vec3 {
        Vec3::new(-self.x, -self.y, -self.z)
    }
}

impl core::ops::Mul for Quat {
    type Output = Quat;
    /// Hamilton product: `a * b` applies `b` first, then `a`.
    fn mul(self, o: Quat) -> Quat {
        self.product(o)
    }
}

/// Column-major 4x4 matrices, as stored in frame packets.
pub fn mat_mul(a: &Mat4, b: &Mat4) -> Mat4 {
    let mut out = [0.0; 16];
    for c in 0..4 {
        for r in 0..4 {
            let mut s = 0.0;
            for k in 0..4 {
                s += a[k * 4 + r] * b[c * 4 + k];
            }
            out[c * 4 + r] = s;
        }
    }
    out
}

/// Translation * rotation * scale.
pub fn trs(t: Vec3, r: Quat, s: Vec3) -> Mat4 {
    let (x, y, z, w) = (r.x, r.y, r.z, r.w);
    let (xx, yy, zz) = (x * x, y * y, z * z);
    let (xy, xz, yz) = (x * y, x * z, y * z);
    let (wx, wy, wz) = (w * x, w * y, w * z);
    [
        (1.0 - 2.0 * (yy + zz)) * s.x,
        2.0 * (xy + wz) * s.x,
        2.0 * (xz - wy) * s.x,
        0.0,
        2.0 * (xy - wz) * s.y,
        (1.0 - 2.0 * (xx + zz)) * s.y,
        2.0 * (yz + wx) * s.y,
        0.0,
        2.0 * (xz + wy) * s.z,
        2.0 * (yz - wx) * s.z,
        (1.0 - 2.0 * (xx + yy)) * s.z,
        0.0,
        t.x,
        t.y,
        t.z,
        1.0,
    ]
}

/// Right-handed perspective with clip-space depth in [0, 1].
pub fn perspective(fov_y: f32, aspect: f32, near: f32, far: f32) -> Mat4 {
    let f = 1.0 / tan(fov_y * 0.5);
    let mut m = [0.0; 16];
    m[0] = f / aspect;
    m[5] = f;
    m[10] = far / (near - far);
    m[11] = -1.0;
    m[14] = near * far / (near - far);
    m
}

/// View matrix looking from `eye` at `target`. Looking straight along `up`
/// (or with `eye == target`) still gives a valid view: screen-up then
/// falls back to world -z (or +x when looking along z).
pub fn look_at(eye: Vec3, target: Vec3, up: Vec3) -> Mat4 {
    let d = target - eye;
    let f = if d.dot(d) > 0.0 {
        d.normalize()
    } else {
        Vec3::new(0.0, 0.0, -1.0)
    };
    let mut side = f.cross(up);
    if side.dot(side) < 1.0e-12 {
        let alt = if f.z > -0.9 && f.z < 0.9 {
            Vec3::new(0.0, 0.0, -1.0)
        } else {
            Vec3::new(1.0, 0.0, 0.0)
        };
        side = f.cross(alt);
    }
    let s = side.normalize();
    let u = s.cross(f);
    let mut m = IDENTITY;
    m[0] = s.x;
    m[1] = u.x;
    m[2] = -f.x;
    m[4] = s.y;
    m[5] = u.y;
    m[6] = -f.y;
    m[8] = s.z;
    m[9] = u.z;
    m[10] = -f.z;
    m[12] = -s.dot(eye);
    m[13] = -u.dot(eye);
    m[14] = f.dot(eye);
    m
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;

    /// Deterministic sample of f32 values across many magnitudes.
    fn samples() -> impl Iterator<Item = f32> {
        let mut s = 0x1234_5678u32;
        (0..20_000).map(move |_| {
            s ^= s << 13;
            s ^= s >> 17;
            s ^= s << 5;
            // Exponents from 2^-20 to 2^20, both signs.
            let e = (s >> 24) % 41;
            let m = (s & 0x007F_FFFF) as f32 / 8_388_608.0 + 1.0;
            let v = m * f32::powi(2.0, e as i32 - 20);
            if s & 1 == 0 { v } else { -v }
        })
    }

    #[test]
    fn sqrt_matches_hardware() {
        for v in samples() {
            let a = v.abs();
            assert_eq!(sqrt(a).to_bits(), a.sqrt().to_bits(), "sqrt({a})");
        }
        assert!(sqrt(-1.0).is_nan());
        assert_eq!(sqrt(0.0), 0.0);
        assert_eq!(sqrt(f32::INFINITY), f32::INFINITY);
        assert_eq!(
            sqrt(f32::MIN_POSITIVE).to_bits(),
            f32::MIN_POSITIVE.sqrt().to_bits()
        );
    }

    #[test]
    fn floor_and_round_match_std() {
        for v in samples() {
            assert_eq!(floor(v), v.floor(), "floor({v})");
        }
        for v in [-2.5f32, -1.5, -0.5, 0.5, 1.5, 2.5, 1e9, -1e9] {
            assert_eq!(round(v), v.round(), "round({v})");
        }
    }

    #[test]
    fn trig_is_accurate() {
        let mut worst = 0.0f64;
        for i in -20_000..20_000 {
            let x = i as f32 * 0.003_7;
            let (s, c) = sin_cos(x);
            let xd = f64::from(x);
            worst = worst.max((f64::from(s) - xd.sin()).abs());
            worst = worst.max((f64::from(c) - xd.cos()).abs());
        }
        // One f32 ulp at 1.0 is 1.2e-7; results are correctly rounded or 1 ulp away.
        assert!(worst < 1.2e-7, "worst error {worst}");
        for i in -2000..2000 {
            let y = (i as f32 * 0.37).sin_cos();
            let a = atan2(y.0, y.1);
            let r = f64::from(y.0).atan2(f64::from(y.1));
            assert!((f64::from(a) - r).abs() < 2.5e-7, "atan2 {y:?}");
        }
        assert_eq!(atan2(0.0, 0.0), 0.0);
        assert!((atan2(1.0, 0.0) - PI / 2.0).abs() < 1e-7);
        assert!((atan2(0.0, -1.0) - PI).abs() < 1e-7);
    }

    #[test]
    fn angles_wrap() {
        assert!((wrap_angle(3.0 * PI) - PI).abs() < 1e-5);
        // -3pi is not exact in f32, so either end of the range is correct.
        assert!((wrap_angle(-3.0 * PI).abs() - PI).abs() < 1e-5);
        assert!((wrap_angle(0.5) - 0.5).abs() < 1e-7);
    }

    #[test]
    fn quaternions_rotate() {
        let q = Quat::from_yaw(PI / 2.0);
        let v = q.rotate(Vec3::new(0.0, 0.0, -1.0));
        // A quarter turn counter-clockwise from above turns -Z (forward) into -X.
        assert!((v.x + 1.0).abs() < 1e-6 && v.z.abs() < 1e-6, "{v:?}");
        let m = trs(Vec3::ZERO, q, Vec3::ONE);
        let mv = [m[8], m[9], m[10]];
        // Third column is the rotated +Z axis.
        let z = q.rotate(Vec3::new(0.0, 0.0, 1.0));
        assert!((mv[0] - z.x).abs() < 1e-6 && (mv[2] - z.z).abs() < 1e-6);
    }

    #[test]
    fn projection_and_view() {
        let p = perspective(1.0, 1.0, 1.0, 10.0);
        let z_clip = |z: f32| (p[10] * z + p[14]) / (-z);
        assert!(z_clip(-1.0).abs() < 1e-5);
        assert!((z_clip(-10.0) - 1.0).abs() < 1e-5);
        let v = look_at(Vec3::new(0.0, 0.0, 5.0), Vec3::ZERO, Vec3::UP);
        assert!((v[14] + 5.0).abs() < 1e-6);
    }

    #[test]
    fn angles_interpolate_the_short_way_round() {
        // Inside (-pi, pi] it is plain lerp, bit for bit.
        assert_eq!(
            lerp_angle(0.25, 1.0, 0.5).to_bits(),
            lerp(0.25, 1.0, 0.5).to_bits()
        );
        // Across the +-pi seam it does not spin the long way.
        let a = PI - 0.1;
        let b = -PI + 0.1;
        let mid = lerp_angle(a, b, 0.5);
        assert!((wrap_angle(mid) - PI).abs() < 1e-5, "mid = {mid}");
        assert!((lerp_angle(a, b, 1.0) - (PI + 0.1)).abs() < 1e-5);
        // Accumulated (unwrapped) angles stay continuous.
        assert!((lerp_angle(100.0, 100.2, 0.5) - 100.1).abs() < 1e-4);
    }

    #[test]
    fn look_at_survives_looking_along_up() {
        let finite = |m: &Mat4| m.iter().all(|x| x.is_finite());
        let orthonormal = |m: &Mat4| {
            let rows = [
                Vec3::new(m[0], m[4], m[8]),
                Vec3::new(m[1], m[5], m[9]),
                Vec3::new(m[2], m[6], m[10]),
            ];
            rows.iter().all(|r| (r.length() - 1.0).abs() < 1e-5)
                && rows[0].dot(rows[1]).abs() < 1e-5
                && rows[1].dot(rows[2]).abs() < 1e-5
                && rows[0].dot(rows[2]).abs() < 1e-5
        };
        let eye = Vec3::new(2.0, 10.0, 3.0);
        for target in [Vec3::new(2.0, 0.0, 3.0), Vec3::new(2.0, 20.0, 3.0), eye] {
            let v = look_at(eye, target, Vec3::UP);
            assert!(finite(&v) && orthonormal(&v), "target {target:?}: {v:?}");
        }
        // Straight down: screen-up is world -z, screen-right is world +x.
        let v = look_at(eye, Vec3::new(2.0, 0.0, 3.0), Vec3::UP);
        assert!((v[0] - 1.0).abs() < 1e-6 && (v[9] + 1.0).abs() < 1e-6);
        // Looking along z with up = z uses the +x fallback.
        let v = look_at(
            Vec3::ZERO,
            Vec3::new(0.0, 0.0, -1.0),
            Vec3::new(0.0, 0.0, 1.0),
        );
        assert!(finite(&v) && orthonormal(&v));
    }
}
