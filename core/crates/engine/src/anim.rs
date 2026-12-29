//! Animation clock: sprite frame animation and keyframe animation of
//! transforms, advanced once per fixed step.
//!
//! Between two keys a track goes in a straight line, along a curve without
//! corners, or not at all until the next key: the clip says which. Before the
//! first key it holds the first value and after the last key the last value
//! (loops are seamless when the first and last keys match). Track values are
//! offsets from the authored transform (`AnimOffsets`), so animation never
//! drifts it.
//!
//! Characters. A track may name an entity below the one with the player: a
//! bone, for example. It is the nearest one of that name (then the one with
//! the lowest ID), and never one that belongs to another player with names
//! of its own, so a rider keeps their arms to themselves when the horse walks.
//! A name that nobody has moves nothing. What several clips do to one entity
//! adds up. A player with a `blend` time goes over from the pose it has to
//! the first one of a clip that starts.
//!
//! Over each other. A clip that is made for a part of the body (`over`) plays
//! beside the one that the whole body has: the part and everything below it
//! does as this clip says, and the rest goes on. It comes and goes within the
//! `blend` time, at its own speed, and ends by itself when it plays once. Its
//! authored events are sent, after those of the other clip; its end is not.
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
use crate::math;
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

/// The same along a curve that has no corners at the keys and never goes
/// beyond the two keys that it is between (a monotone cubic after Fritsch and
/// Carlson). Where the movement turns back it comes to rest for a moment, and
/// so it does at the ends, unless the track is a loop of `round` seconds whose
/// last key is its first one again: then it goes on across the seam.
pub fn sample_smooth(keys: &[(f32, f32)], t: f32, round: Option<f32>) -> f32 {
    let (Some(&first), Some(&last)) = (keys.first(), keys.last()) else {
        return 0.0;
    };
    if t <= first.0 {
        return first.1;
    }
    if t >= last.0 {
        return last.1;
    }
    let n = keys.len();
    let i = keys.partition_point(|k| k.0 <= t);
    let ((t0, v0), (t1, v1)) = (keys[i - 1], keys[i]);
    let seam = round.filter(|&d| n > 2 && first.0 == 0.0 && last.0 == d && first.1 == last.1);
    let before = if i > 1 {
        Some(keys[i - 2])
    } else {
        seam.map(|d| (keys[n - 2].0 - d, keys[n - 2].1))
    };
    let after = if i + 1 < n {
        Some(keys[i + 1])
    } else {
        seam.map(|d| (keys[1].0 + d, keys[1].1))
    };
    let span = t1 - t0;
    let slope = (v1 - v0) / span;
    let enter = before.map_or(0.0, |(t, v)| {
        tangent(t0 - t, (v0 - v) / (t0 - t), span, slope)
    });
    let leave = after.map_or(0.0, |(t, v)| {
        tangent(span, slope, t - t1, (v - v1) / (t - t1))
    });
    let s = (t - t0) / span;
    let (s2, s3) = (s * s, s * s * s);
    let v = v0 * (2.0 * s3 - 3.0 * s2 + 1.0)
        + enter * span * (s3 - 2.0 * s2 + s)
        + v1 * (3.0 * s2 - 2.0 * s3)
        + leave * span * (s3 - s2);
    if v.is_finite() {
        math::clamp(v, math::min(v0, v1), math::max(v0, v1))
    } else {
        // Keys that are almost at the same time, or values beyond all reason.
        math::lerp(v0, v1, s)
    }
}

/// The slope at a key between two spans of `h0` and `h1` seconds that rise by
/// `d0` and `d1` a second: none where the movement turns back.
fn tangent(h0: f32, d0: f32, h1: f32, d1: f32) -> f32 {
    if d0 * d1 <= 0.0 {
        return 0.0;
    }
    let (w0, w1) = (2.0 * h1 + h0, h1 + 2.0 * h0);
    (w0 + w1) / (w0 / d0 + w1 / d1)
}

/// The value of the last key that has been reached.
pub fn sample_step(keys: &[(f32, f32)], t: f32) -> f32 {
    let i = keys.partition_point(|k| k.0 <= t);
    keys.get(i.max(1) - 1).map_or(0.0, |k| k.1)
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
        self.run_clocks(events, false);
        self.sample_animations();
    }

    /// The clocks alone. With `quick` nobody works out the poses between the
    /// steps, so a player does it itself where the next clip begins with one.
    pub(crate) fn run_clocks(&mut self, events: &mut Vec<Event>, quick: bool) {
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
            // A clip that stands still is still gone over to.
            p.blend_left = math::max(p.blend_left - dt, 0.0);
            let Some(clip) = p.current() else {
                continue;
            };
            if !p.playing {
                p.run_layers(dt, |m| events.push(Event::Marker(e, m)));
                continue;
            }
            let t0 = p.time;
            if quick && p.blend > 0.0 && clip.next.is_some() && t0 + dt * p.speed >= clip.duration {
                p.sample();
            }
            let Some(clip) = pick_clip(&p.clips, &p.moves.clips, p.clip) else {
                continue;
            };
            let (t, pass) = advance(t0, dt * p.speed, clip.duration, clip.looping);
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
                if let Some(i) = next.and_then(|n| p.find(n)) {
                    p.start(i);
                }
            }
            p.run_layers(dt, |m| events.push(Event::Marker(e, m)));
        }
        merge_by_entity(events, first, mid);
    }

    /// Writes the current pose of every keyframe player into the
    /// `AnimOffsets` of the entities that it moves.
    pub fn sample_animations(&mut self) {
        self.keep_order();
        self.anim_offsets.clear();
        for (e, p) in self.animation.iter_mut() {
            p.sample();
            let below = self.moved.get(e);
            for (slot, o) in p.pose.iter().enumerate() {
                let whom = match slot.checked_sub(1) {
                    None => Some(e),
                    Some(i) => below.and_then(|names| names.get(i).copied().flatten()),
                };
                let Some(whom) = whom else { continue };
                let sum = self.anim_offsets.get(whom).map_or(*o, |had| had.with(o));
                self.anim_offsets.insert(whom, sum);
            }
        }
    }
}

impl AnimClip {
    /// How `slots` things are moved at `time`, in the place of what is in
    /// `pose`.
    pub(crate) fn pose_at(&self, time: f32, slots: usize, pose: &mut Vec<AnimOffsets>) {
        pose.clear();
        pose.resize(slots, AnimOffsets::default());
        let round = self.looping.then_some(self.duration);
        for track in &self.tracks {
            let Some(o) = pose.get_mut(track.slot) else {
                continue;
            };
            let v = match self.between {
                Between::Linear => sample(&track.keys, time),
                Between::Smooth => sample_smooth(&track.keys, time, round),
                Between::Step => sample_step(&track.keys, time),
            };
            o.add(track.property, v);
        }
    }
}

impl AnimationPlayer {
    /// One step of the clips that play over the others.
    fn run_layers(&mut self, dt: f32, mut fire: impl FnMut(Marker)) {
        if self.layers.is_empty() {
            return;
        }
        let by = if self.blend > 0.0 {
            dt / self.blend
        } else {
            1.0
        };
        for l in &mut self.layers {
            let Some(clip) = pick_clip(&self.clips, &self.moves.clips, l.clip) else {
                l.weight = 0.0;
                l.leaving = true;
                continue;
            };
            if l.leaving {
                l.weight = math::max(l.weight - by, 0.0);
                continue;
            }
            l.weight = math::min(l.weight + by, 1.0);
            let t0 = l.time;
            let (t, pass) = advance(t0, dt, clip.duration, clip.looping);
            l.time = t;
            keyframe_events(&clip.events, t0, t, clip.duration, l.fresh, pass, &mut fire);
            l.fresh = false;
            l.leaving = pass == Pass::Finished;
        }
        self.layers.retain(|l| !l.leaving || l.weight > 0.0);
    }

    /// Works out `pose` for the current clip and time.
    pub(crate) fn sample(&mut self) {
        let slots = 1 + self.moved();
        match pick_clip(&self.clips, &self.moves.clips, self.clip) {
            Some(clip) => clip.pose_at(self.time, slots, &mut self.pose),
            None => {
                self.pose.clear();
                self.pose.resize(slots, AnimOffsets::default());
            }
        }
        if self.blend_left > 0.0 {
            // Slowly away from the old pose, and slowly into the new one.
            let k = math::clamp(1.0 - self.blend_left / self.blend, 0.0, 1.0);
            let k = k * k * (3.0 - 2.0 * k);
            for (o, from) in self.pose.iter_mut().zip(&self.from) {
                *o = from.towards(o, k);
            }
        }
        self.sample_layers();
    }
}

impl AnimOffsets {
    fn add(&mut self, property: AnimProperty, v: f32) {
        match property {
            AnimProperty::PositionX => self.position.x += v,
            AnimProperty::PositionY => self.position.y += v,
            AnimProperty::PositionZ => self.position.z += v,
            AnimProperty::Rotation => self.rotation += v,
            AnimProperty::RotationX => self.turn.x += v,
            AnimProperty::Yaw => self.turn.y += v,
            AnimProperty::RotationZ => self.turn.z += v,
            AnimProperty::Scale => self.scale = self.scale.scale(v),
            AnimProperty::ScaleX => self.scale.x *= v,
            AnimProperty::ScaleY => self.scale.y *= v,
            AnimProperty::ScaleZ => self.scale.z *= v,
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

    /// A body whose clip 0 moves everything, and whose clips 1 and 2 are for
    /// what is in slot 2, with slot 3 below it.
    fn body(blend: f32) -> AnimationPlayer {
        let clip = |v: f32, over: Option<usize>, looping: bool| AnimClip {
            name: alloc::string::String::from("clip"),
            duration: 1.0,
            looping,
            next: None,
            over,
            between: Between::Linear,
            tracks: (0..4)
                .map(|slot| AnimTrack {
                    slot,
                    property: AnimProperty::PositionX,
                    keys: [(0.0, v)].into(),
                })
                .collect(),
            events: [(0.0, Marker(7)), (1.0, Marker(8))].into(),
        };
        let clips = [
            clip(1.0, None, true),
            clip(5.0, Some(2), false),
            clip(9.0, Some(2), true),
        ];
        let names = ["a", "b", "c"].map(alloc::string::String::from);
        let mut p = AnimationPlayer::new(clips.into(), names.into(), 0);
        p.blend = blend;
        p.above = [0, 0, 0, 2].into();
        p
    }

    fn places(p: &mut AnimationPlayer) -> Vec<f32> {
        p.sample();
        p.pose.iter().map(|o| o.position.x).collect()
    }

    #[test]
    fn a_clip_for_a_part_leaves_the_rest_alone() {
        let mut p = body(0.0);
        assert_eq!(places(&mut p), [1.0, 1.0, 1.0, 1.0]);
        p.start(1);
        assert!(p.clip == 0 && p.is_over(1));
        assert_eq!(places(&mut p), [1.0, 1.0, 5.0, 5.0]);
        let mut fired = Vec::new();
        for _ in 0..4 {
            p.run_layers(0.25, |m| fired.push(m.0));
        }
        assert_eq!(fired, [7, 8], "its events are sent, each once");
        assert!(!p.is_over(1), "it plays once");
        p.run_layers(0.25, |_| ());
        assert_eq!(places(&mut p), [1.0, 1.0, 1.0, 1.0]);
    }

    #[test]
    fn clips_for_one_part_take_turns() {
        let mut p = body(0.5);
        p.start(2);
        assert_eq!(places(&mut p), [1.0; 4], "it comes slowly");
        p.run_layers(0.25, |_| ());
        assert_eq!(places(&mut p), [1.0, 1.0, 5.0, 5.0], "half of the way");
        p.run_layers(0.25, |_| ());
        assert_eq!(places(&mut p), [1.0, 1.0, 9.0, 9.0]);
        p.start(1);
        assert!(p.is_over(1) && !p.is_over(2));
        p.run_layers(0.5, |_| ());
        assert_eq!(p.layers.len(), 1);
        assert_eq!(places(&mut p), [1.0, 1.0, 5.0, 5.0]);
        assert!(p.stop_over(1) && !p.stop_over(1));
        p.run_layers(0.5, |_| ());
        assert!(p.layers.is_empty());
        // The whole body goes over from what it does without its parts.
        p.start(2);
        p.run_layers(0.5, |_| ());
        places(&mut p);
        p.start(0);
        assert_eq!(p.from[3].position.x, 1.0);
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
