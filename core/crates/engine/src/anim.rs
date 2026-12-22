//! Animation clock: sprite frame animation and keyframe animation of
//! transforms, advanced once per fixed step.
//!
//! Keyframe tracks are sampled with linear interpolation; before the first key
//! a track holds the first value and after the last key the last value (loops
//! are seamless when the first and last keys match). Track values are offsets
//! from the authored transform (`AnimOffsets`), so animation never drifts it.
//!
//! Events. A clip's authored events fire in the step in which the clip
//! reaches them: a sprite event when the clip enters its frame, a keyframe
//! event when the playhead passes its time (`previous < time <= new`). A
//! clip's first step after it starts (scene load, `play_*`) also counts its
//! starting frame or time, so events on frame 0 or at time 0 fire then.
//! Within a step a clip goes round a loop at most once, so each event fires
//! at most once per step. A non-looping clip that reaches its end stops and
//! sends `SpriteFinished` or `AnimationFinished` after its last events; when
//! it names a `next` clip, that one starts from its beginning in the step
//! after (its first events fire then).
//!
//! Order: all animation events of a step come before its trigger events.
//! They are sorted by entity ID; for one entity, sprite-clip events come
//! before keyframe-clip events, each in playhead order.

use crate::components::*;
use crate::math::{self, Vec3};
use crate::world::{Event, World};
use alloc::vec::Vec;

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

/// How a step moved a clip's playhead.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Pass {
    /// Stayed before the end.
    Within,
    /// Reached the end of a looping clip and went round.
    Wrapped,
    /// Reached the end of a non-looping clip.
    Finished,
}

/// Advances a clock by `dt` over a clip of `duration` seconds. Returns the new
/// time and how the playhead moved.
fn advance(time: f32, dt: f32, duration: f32, looping: bool) -> (f32, Pass) {
    let t = time + dt;
    if t < duration {
        (t, Pass::Within)
    } else if looping && duration > 0.0 {
        (t - duration * math::floor(t / duration), Pass::Wrapped)
    } else {
        (duration, Pass::Finished)
    }
}

/// Merges the runs `events[first..mid]` (sprite events) and `events[mid..]`
/// (keyframe events), each already in entity order, into one run in entity
/// order. Ties take from the first run, so sprite events stay ahead.
fn merge_by_entity(events: &mut Vec<Event>, first: usize, mid: usize) {
    if mid == first || mid == events.len() {
        return;
    }
    let tail = events.split_off(first);
    let (a, b) = tail.split_at(mid - first);
    let (mut i, mut j) = (0, 0);
    while i < a.len() || j < b.len() {
        if j >= b.len() || (i < a.len() && a[i].entity() <= b[j].entity()) {
            events.push(a[i]);
            i += 1;
        } else {
            events.push(b[j]);
            j += 1;
        }
    }
}

/// Index of the frame shown at time `t` of a clip with `n` frames.
fn frame_index(t: f32, fps: f32, n: usize) -> usize {
    // Saturating float-to-int cast; clamped in case of rounding at the end.
    ((math::floor(t * fps)) as usize).min(n - 1)
}

/// Sprite events for a step that showed frames `from` (exclusive, or
/// inclusive when `fresh`) up to `to`, going round once when `pass` wrapped.
fn sprite_events(
    events: &[(usize, Marker)],
    from: usize,
    to: usize,
    last: usize,
    fresh: bool,
    pass: Pass,
    mut fire: impl FnMut(Marker),
) {
    let lo = if fresh { from } else { from + 1 };
    let first_hi = if pass == Pass::Within { to } else { last };
    for &(f, m) in events {
        if f >= lo && f <= first_hi {
            fire(m);
        }
    }
    if pass == Pass::Wrapped {
        // From the start again, stopping short of what already fired.
        for &(f, m) in events {
            if f <= to && f < lo {
                fire(m);
            }
        }
    }
}

/// Keyframe events for a step that moved the playhead from `t0` (exclusive,
/// or inclusive when `fresh`) to `t1`, going round once when `pass` wrapped.
fn keyframe_events(
    events: &[(f32, Marker)],
    t0: f32,
    t1: f32,
    duration: f32,
    fresh: bool,
    pass: Pass,
    mut fire: impl FnMut(Marker),
) {
    let after_start = |t: f32| if fresh { t >= t0 } else { t > t0 };
    let first_hi = if pass == Pass::Within { t1 } else { duration };
    for &(t, m) in events {
        if after_start(t) && t <= first_hi {
            fire(m);
        }
    }
    if pass == Pass::Wrapped {
        for &(t, m) in events {
            if t <= t1 && !after_start(t) {
                fire(m);
            }
        }
    }
}

impl World {
    /// Advances sprite animators and keyframe players by one step and
    /// appends their events to `events`, in the order the module describes.
    pub(crate) fn run_animation(&mut self, events: &mut Vec<Event>) {
        let dt = self.dt;
        let first = events.len();
        for (e, a) in self.sprite_animator.iter_mut() {
            let Some(clip) = pick_clip(&a.clips, &a.sheet_clips, a.clip) else {
                continue;
            };
            if !a.playing || clip.frames.is_empty() {
                continue;
            }
            let n = clip.frames.len();
            let duration = n as f32 / clip.fps;
            let from = frame_index(a.time, clip.fps, n);
            let (t, pass) = advance(a.time, dt, duration, clip.looping);
            a.time = t;
            let index = if pass == Pass::Finished {
                a.finished = true;
                a.playing = false;
                n - 1
            } else {
                frame_index(t, clip.fps, n)
            };
            sprite_events(&clip.events, from, index, n - 1, a.fresh, pass, |m| {
                events.push(Event::Marker(e, m));
            });
            a.fresh = false;
            if let Some(s) = self.sprite.get_mut(e) {
                s.frame = clip.frames[index];
            }
            if pass == Pass::Finished {
                events.push(Event::SpriteFinished(e));
                let next = clip.next.as_deref();
                if let Some(i) = next.and_then(|n| find_clip(&a.clips, &a.sheet_clips, n)) {
                    a.start(i);
                }
            }
        }
        let mid = events.len();
        for (e, p) in self.animation.iter_mut() {
            let Some(clip) = p.clips.get(p.clip) else {
                continue;
            };
            if !p.playing {
                continue;
            }
            let t0 = p.time;
            let (t, pass) = advance(t0, dt, clip.duration, clip.looping);
            p.time = t;
            keyframe_events(&clip.events, t0, t, clip.duration, p.fresh, pass, |m| {
                events.push(Event::Marker(e, m));
            });
            p.fresh = false;
            if pass == Pass::Finished {
                p.finished = true;
                p.playing = false;
                events.push(Event::AnimationFinished(e));
                let next = clip.next.as_deref();
                if let Some(i) = next.and_then(|n| p.clips.iter().position(|c| c.name == n)) {
                    p.start(i);
                }
            }
        }
        merge_by_entity(events, first, mid);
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
        assert_eq!(advance(0.5, 0.25, 1.0, false), (0.75, Pass::Within));
        assert_eq!(advance(0.9, 0.25, 1.0, false), (1.0, Pass::Finished));
        let (t, pass) = advance(0.9, 0.25, 1.0, true);
        assert!(pass == Pass::Wrapped && (t - 0.15).abs() < 1e-6, "{t}");
    }

    fn sprite(from: usize, to: usize, fresh: bool, pass: Pass) -> Vec<u32> {
        // A 6-frame clip with events on frames 0, 2, 2 (two names) and 5.
        let events = [
            (0, Marker(10)),
            (2, Marker(20)),
            (2, Marker(21)),
            (5, Marker(50)),
        ];
        let mut out = Vec::new();
        sprite_events(&events, from, to, 5, fresh, pass, |m| out.push(m.0));
        out
    }

    #[test]
    fn sprite_events_fire_on_entering_their_frame() {
        assert_eq!(
            sprite(0, 0, true, Pass::Within),
            [10],
            "first step counts frame 0"
        );
        assert_eq!(sprite(0, 0, false, Pass::Within), [] as [u32; 0]);
        assert_eq!(
            sprite(1, 2, false, Pass::Within),
            [20, 21],
            "file order on ties"
        );
        assert_eq!(sprite(2, 3, false, Pass::Within), [] as [u32; 0]);
        assert_eq!(
            sprite(4, 0, false, Pass::Wrapped),
            [50, 10],
            "end, then start"
        );
        assert_eq!(sprite(3, 5, false, Pass::Finished), [50]);
        // Going round more than once still fires each event once.
        assert_eq!(sprite(2, 4, false, Pass::Wrapped), [50, 10, 20, 21]);
        assert_eq!(sprite(0, 3, true, Pass::Wrapped), [10, 20, 21, 50]);
    }

    fn keyframe(t0: f32, t1: f32, fresh: bool, pass: Pass) -> Vec<u32> {
        // A 1-second clip with events at 0, 0.5 and 1.
        let events = [(0.0, Marker(0)), (0.5, Marker(5)), (1.0, Marker(9))];
        let mut out = Vec::new();
        keyframe_events(&events, t0, t1, 1.0, fresh, pass, |m| out.push(m.0));
        out
    }

    #[test]
    fn keyframe_events_fire_when_the_playhead_passes() {
        assert_eq!(
            keyframe(0.0, 0.1, true, Pass::Within),
            [0],
            "first step counts time 0"
        );
        assert_eq!(
            keyframe(0.4, 0.5, false, Pass::Within),
            [5],
            "a step ending on it"
        );
        assert_eq!(
            keyframe(0.5, 0.6, false, Pass::Within),
            [] as [u32; 0],
            "not twice"
        );
        assert_eq!(
            keyframe(0.9, 0.1, false, Pass::Wrapped),
            [9, 0],
            "end and start of a loop"
        );
        assert_eq!(keyframe(0.9, 1.0, false, Pass::Finished), [9]);
        assert_eq!(
            keyframe(0.6, 0.7, false, Pass::Wrapped),
            [9, 0, 5],
            "once per step"
        );
    }
}
