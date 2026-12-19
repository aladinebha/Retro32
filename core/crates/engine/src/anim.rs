//! Animation clock: sprite frame animation and keyframe animation of
//! transforms, advanced once per fixed step.
//!
//! Keyframe tracks are sampled with linear interpolation; before the first key
//! a track holds the first value and after the last key the last value (loops
//! are seamless when the first and last keys match). Track values are offsets
//! from the authored transform (`AnimOffsets`), so animation never drifts it.

use crate::components::*;
use crate::math::{self, Vec3};
use crate::world::World;

/// Value of a track at time `t`.
pub fn sample(keys: &[(f32, f32)], t: f32) -> f32 {
    let (Some(first), Some(last)) = (keys.first(), keys.last()) else {
        return 0.0;
    };
    if t <= first.0 {
        return first.1;
    }
    if t >= last.0 {
        return last.1;
    }
    // First key strictly after t; keys are sorted by time.
    let i = keys.partition_point(|k| k.0 <= t);
    let (t0, v0) = keys[i - 1];
    let (t1, v1) = keys[i];
    math::lerp(v0, v1, (t - t0) / (t1 - t0))
}

/// Advances a clock by `dt` over a clip of `duration` seconds. Returns the new
/// time and whether a non-looping clip has finished.
fn advance(time: f32, dt: f32, duration: f32, looping: bool) -> (f32, bool) {
    let t = time + dt;
    if t < duration {
        (t, false)
    } else if looping && duration > 0.0 {
        (t - duration * math::floor(t / duration), false)
    } else {
        (duration, true)
    }
}

impl World {
    /// Advances sprite animators and keyframe players by one step.
    pub(crate) fn run_animation(&mut self) {
        let dt = self.dt;
        for (e, a) in self.sprite_animator.iter_mut() {
            let Some(clip) = a.clips.get(a.clip) else {
                continue;
            };
            if !a.playing || clip.frames.is_empty() {
                continue;
            }
            let n = clip.frames.len();
            let duration = n as f32 / clip.fps;
            let (t, done) = advance(a.time, dt, duration, clip.looping);
            a.time = t;
            let index = if done {
                a.finished = true;
                a.playing = false;
                n - 1
            } else {
                // Saturating float-to-int cast; clamped in case of rounding at the end.
                ((math::floor(t * clip.fps)) as usize).min(n - 1)
            };
            if let Some(s) = self.sprite.get_mut(e) {
                s.frame = clip.frames[index];
            }
        }
        for (_, p) in self.animation.iter_mut() {
            let Some(clip) = p.clips.get(p.clip) else {
                continue;
            };
            if !p.playing {
                continue;
            }
            let (t, done) = advance(p.time, dt, clip.duration, clip.looping);
            p.time = t;
            if done {
                p.finished = true;
                p.playing = false;
            }
        }
        self.sample_animations();
    }

    /// Writes every keyframe player's current pose into its `AnimOffsets`.
    pub fn sample_animations(&mut self) {
        for (e, p) in self.animation.iter() {
            let mut o = AnimOffsets::default();
            if let Some(clip) = p.clips.get(p.clip) {
                for track in &clip.tracks {
                    let v = sample(&track.keys, p.time);
                    match track.property {
                        AnimProperty::PositionX => o.position = o.position + Vec3::new(v, 0.0, 0.0),
                        AnimProperty::PositionY => o.position = o.position + Vec3::new(0.0, v, 0.0),
                        AnimProperty::PositionZ => o.position = o.position + Vec3::new(0.0, 0.0, v),
                        AnimProperty::Rotation => o.rotation += v,
                        AnimProperty::Yaw => o.yaw += v,
                        AnimProperty::Scale => o.scale *= v,
                    }
                }
            }
            self.anim_offsets.insert(e, o);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tracks_interpolate_and_hold() {
        let keys = [(0.0, 0.0), (1.0, 10.0), (2.0, 0.0)];
        assert_eq!(sample(&keys, -1.0), 0.0);
        assert_eq!(sample(&keys, 0.5), 5.0);
        assert_eq!(sample(&keys, 1.0), 10.0);
        assert_eq!(sample(&keys, 1.5), 5.0);
        assert_eq!(sample(&keys, 3.0), 0.0);
        assert_eq!(sample(&[(0.5, 3.0)], 0.0), 3.0);
        assert_eq!(sample(&[], 0.0), 0.0);
    }

    #[test]
    fn clocks_loop_or_finish() {
        assert_eq!(advance(0.5, 0.25, 1.0, false), (0.75, false));
        assert_eq!(advance(0.9, 0.25, 1.0, false), (1.0, true));
        let (t, done) = advance(0.9, 0.25, 1.0, true);
        assert!(!done && (t - 0.15).abs() < 1e-6, "{t}");
    }
}
