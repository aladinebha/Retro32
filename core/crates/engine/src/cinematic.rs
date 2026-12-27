//! Cinematics: scenes that play by themselves. A cinematic belongs to one
//! scene of the project and directs what is in it: cameras, movements, clips,
//! words, sounds, what is seen, the look, and what the game is told.
//!
//! While one plays the game waits: characters are not steered, scripts are not
//! run in every step and nothing is entered or left. Clips, particles and the
//! input go on.
//!
//! There are two kinds of directions, and that is what lets a cinematic be
//! skipped and shown from any moment on:
//!
//! - **Curves** (cameras, movements, the look) only depend on the time. They
//!   are worked out for the moment that is shown and for no other one.
//! - **Acts** (a clip starts, words appear, a variable is set) happen once, in
//!   the order of their times. `next` of the [`Film`] is the first one that
//!   has not happened yet.
//!
//! Skipping lets all acts that are left happen in one step, together with the
//! clocks of the clips between them, and then takes the curves at their end.
//! So who watches and who skips go on in the same world. Going to a moment
//! ([`crate::Engine::show_cinematic`]) is the same from the beginning.

use crate::components::{AssetHandle, Between, Marker};
use crate::ecs::Entity;
use crate::hash::Fnv64;
use crate::look::Effects;
use crate::math::{self, Quat, Vec2, Vec3};
use crate::project::Project;
use crate::sort;
use crate::sound::Start;
use crate::vars::Var;
use crate::world::{Event, View2D, View3D, World};
use alloc::rc::Rc;
use alloc::string::String;
use alloc::vec::Vec;

/// Seconds in which a second press skips, after the first one has asked for it.
const ARMED: f32 = 3.0;
/// Seconds in which the bars above and below the picture come and go.
const BARS: f32 = 0.6;
/// What is rounded away when a time is compared with the clock.
const EPS: f32 = 1.0e-4;

/// Keys of up to three numbers, by time.
pub(crate) type Keys = Vec<(f32, Vec3)>;

/// The value of a curve at `t`. None without any keys.
pub(crate) fn along(keys: &[(f32, Vec3)], t: f32, between: Between) -> Option<Vec3> {
    let (first, last) = (keys.first()?, keys.last()?);
    if t <= first.0 {
        return Some(first.1);
    }
    if t >= last.0 {
        return Some(last.1);
    }
    let i = keys.partition_point(|k| k.0 <= t);
    let ((t0, v0), (t1, v1)) = (keys[i - 1], keys[i]);
    let h = t1 - t0;
    let s = (t - t0) / h;
    Some(match between {
        Between::Step => v0,
        Between::Linear => v0.lerp(v1, s),
        Between::Smooth => {
            let (s2, s3) = (s * s, s * s * s);
            let (m0, m1) = (tangent(keys, i - 1), tangent(keys, i));
            if v0 == v1 {
                // Nothing is lost to rounding, so what stands still does.
                return Some(v0);
            }
            v0.scale(2.0 * s3 - 3.0 * s2 + 1.0)
                + m0.scale((s3 - 2.0 * s2 + s) * h)
                + v1.scale(3.0 * s2 - 2.0 * s3)
                + m1.scale((s3 - s2) * h)
        }
    })
}

/// How fast a smooth curve passes key `i`. It rests at both ends, and at a key
/// before or after which nothing changes: what stands still stays there.
fn tangent(keys: &[(f32, Vec3)], i: usize) -> Vec3 {
    if i == 0 || i + 1 >= keys.len() {
        return Vec3::ZERO;
    }
    let (before, here, after) = (keys[i - 1], keys[i], keys[i + 1]);
    let (h0, h1) = (here.0 - before.0, after.0 - here.0);
    let d0 = (here.1 - before.1).scale(1.0 / h0);
    let d1 = (after.1 - here.1).scale(1.0 / h1);
    if d0 == Vec3::ZERO || d1 == Vec3::ZERO {
        return Vec3::ZERO;
    }
    (d0.scale(h1) + d1.scale(h0)).scale(1.0 / (h0 + h1))
}

/// Slowly away, and slowly there.
fn ease(k: f32) -> f32 {
    let k = math::clamp(k, 0.0, 1.0);
    k * k * (3.0 - 2.0 * k)
}

/// A number from -1 to 1 that changes smoothly with `x`, another one for each
/// `axis`. The same in every run: it is not one of the game's random numbers.
fn wander(axis: u32, x: f32) -> f32 {
    let at = |n: i32| {
        let mut h = (n as u32).wrapping_mul(0x9e37_79b1) ^ axis.wrapping_mul(0x85eb_ca77);
        h = (h ^ (h >> 15)).wrapping_mul(0x2c1b_3c6d);
        h = (h ^ (h >> 12)).wrapping_mul(0x297a_2d39);
        (h >> 16) as f32 / 32_767.5 - 1.0
    };
    let n = math::floor(x);
    math::lerp(at(n as i32), at(n as i32 + 1), ease(x - n))
}

/// A camera that is not held still: pixels in 2D, metres in 3D, and how often
/// it changes its mind in a second.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Shake {
    pub strength: f32,
    pub speed: f32,
}

impl Shake {
    fn at(&self, t: f32) -> (f32, f32) {
        let x = t * self.speed;
        (
            wander(1, x) * self.strength,
            wander(2, x + 0.37) * self.strength,
        )
    }
}

/// A shaking that a script asked for. It dies away.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Tremor {
    pub strength: f32,
    pub left: u32,
    pub total: u32,
}

/// What the camera does between two cuts. The times of its keys count from its
/// beginning.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Shot {
    pub at: f32,
    /// Seconds in which the view goes over from the shot before; 0 for a cut.
    pub blend: f32,
    /// The places in the keys are seen from this thing.
    pub follow: Option<Entity>,
    pub shake: Option<Shake>,
    pub between: Between,
    /// Where the camera is: its eye in 3D, the middle of the picture in 2D.
    pub place: Keys,
    /// What it looks at, in 3D.
    pub target: Keys,
    /// The angle of view in 3D and the zoom in 2D, or nothing for those of the
    /// game's own camera.
    pub lens: Keys,
    pub roll: Keys,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct CameraTrack {
    /// Seconds at the end in which the view goes back to the game's own.
    pub back: f32,
    pub shots: Vec<Shot>,
}

impl CameraTrack {
    /// The number of the shot at `t`.
    fn shot(&self, t: f32) -> Option<usize> {
        self.shots
            .partition_point(|s| s.at <= t + EPS)
            .checked_sub(1)
    }
}

/// A view that can be mixed with another one.
trait View: Copy {
    fn mix(self, to: Self, k: f32) -> Self;
}

impl View for View2D {
    fn mix(self, to: View2D, k: f32) -> View2D {
        View2D {
            centre: self.centre.lerp(to.centre, k),
            zoom: math::lerp(self.zoom, to.zoom, k),
            rotation: math::lerp_angle(self.rotation, to.rotation, k),
        }
    }
}

impl View for View3D {
    fn mix(self, to: View3D, k: f32) -> View3D {
        View3D {
            eye: self.eye.lerp(to.eye, k),
            target: self.target.lerp(to.target, k),
            fov_y: math::lerp(self.fov_y, to.fov_y, k),
            roll: math::lerp_angle(self.roll, to.roll, k),
            ..to
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct MoveTrack {
    pub entity: Entity,
    pub between: Between,
    pub position: Keys,
    /// About x, y and z; in 2D only z counts.
    pub rotation: Keys,
    pub scale: Keys,
}

/// What a [`LookTrack`] changes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Tone {
    Glow,
    Grain,
    Vignette,
    Fade,
    FadeColor,
    ClearColor,
    FogColor,
    FogNear,
    FogFar,
    /// What is left of a 2D picture where no lamp shines.
    Light,
    /// The light that comes from everywhere at once in 3D: its own colour, and
    /// what it leaves in the shade, from above and from below.
    Sun,
    Ambient,
    Ground,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct LookTrack {
    pub between: Between,
    pub tones: Vec<(Tone, Keys)>,
}

/// A colour as three numbers from 0 to 1, and back.
pub(crate) fn parts_of(color: u32) -> Vec3 {
    let part = |shift: u32| ((color >> shift) & 255) as f32 / 255.0;
    Vec3::new(part(0), part(8), part(16))
}

fn color_of(v: Vec3) -> u32 {
    let part = |x: f32| math::round(math::clamp(x, 0.0, 1.0) * 255.0) as u8;
    crate::rgba(part(v.x), part(v.y), part(v.z), 255)
}

/// Something that happens once.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Act {
    Clip {
        who: Entity,
        clip: Rc<str>,
        speed: Option<f32>,
        blend: Option<f32>,
    },
    /// A thing and all that is below it is seen, or not.
    Show(Entity, bool),
    /// A text is there. The speaker is another text, for the name.
    Words {
        on: Entity,
        text: Rc<str>,
        name: Option<(Entity, Rc<str>, u32)>,
    },
    /// The words are gone, and the name.
    Silence(Entity, Option<Entity>),
    Sound(AssetHandle, Option<Entity>, f32),
    Music(AssetHandle, f32, Option<f32>),
    Ambience(AssetHandle, f32, Option<f32>),
    Set(Rc<str>, Var),
    Add(Rc<str>, f64),
    Event(Marker),
}

impl Act {
    /// Whether it belongs to the first picture of a cinematic, which is there
    /// before the first step.
    pub fn is_seen(&self) -> bool {
        matches!(
            self,
            Act::Clip { .. } | Act::Show(..) | Act::Words { .. } | Act::Silence(..)
        )
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Cinematic {
    pub id: String,
    pub scene: usize,
    pub seconds: f32,
    /// Plays when the game comes into its scene.
    pub opens: bool,
    /// A variable that is set when it has been seen; it does not open the
    /// scene again after that.
    pub once: Option<Rc<str>>,
    pub skippable: bool,
    /// Something that is only seen after the first press.
    pub(crate) hint: Option<Entity>,
    /// What the game shows on the screen stays there.
    pub(crate) hud: bool,
    /// How much of the height of the picture the bars take, both together.
    pub(crate) bars: f32,
    /// Where the game goes on.
    pub(crate) next: Option<(usize, Option<Rc<str>>)>,
    pub(crate) flat: Option<CameraTrack>,
    pub(crate) deep: Option<CameraTrack>,
    pub(crate) moves: Vec<MoveTrack>,
    pub(crate) looks: Vec<LookTrack>,
    /// By time; at the same time those that are seen come first.
    pub(crate) acts: Vec<(f32, Act)>,
    /// Texts that are only seen while something is said, with their names.
    pub(crate) texts: Vec<Entity>,
    /// Everything that some track names.
    pub(crate) cast: Vec<Entity>,
}

impl Cinematic {
    pub(crate) fn events_mut(&mut self) -> impl Iterator<Item = &mut Marker> {
        self.acts.iter_mut().filter_map(|(_, act)| match act {
            Act::Event(m) => Some(m),
            _ => None,
        })
    }
}

/// A cinematic that plays.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Film {
    pub index: usize,
    /// Steps since it began, and all that it has.
    step: u32,
    steps: u32,
    /// The first act that has not happened yet.
    next: usize,
    /// Steps in which a press skips it.
    armed: u32,
    /// It is over, and only waits for the next scene.
    over: bool,
    /// What it shows on the screen, sorted: `cast` and all that is below.
    pub kept: Vec<Entity>,
    bars: f32,
    pub hides: bool,
}

impl World {
    /// The cinematic that plays, and the second it is at.
    pub fn cinematic(&self) -> Option<(usize, f32)> {
        self.film.as_ref().map(|f| (f.index, self.film_time(f)))
    }

    fn film_time(&self, f: &Film) -> f32 {
        f.step.min(f.steps) as f32 * self.dt
    }

    /// Whether the player was told that another press skips.
    pub fn cinematic_is_armed(&self) -> bool {
        self.film.as_ref().is_some_and(|f| f.armed > 0)
    }

    /// Begins a cinematic of this scene. False when there is none with this
    /// number, when it belongs to another scene, or when one plays already.
    pub fn play_cinematic(&mut self, project: &Project, index: usize) -> bool {
        let Some(c) = project.cinematics.get(index) else {
            return false;
        };
        if self.film.is_some() || c.scene != self.scene {
            return false;
        }
        let mut kept = Vec::new();
        for e in c.cast.iter().chain(&c.hint) {
            kept.extend(self.descendants_and_self(*e));
        }
        sort::sort(&mut kept);
        kept.dedup();
        for e in c.texts.iter().chain(&c.hint) {
            self.show_all(*e, false);
        }
        // Whoever is moved by hand does not go on running afterwards.
        for m in &c.moves {
            if let Some(b) = self.controller2d.get_mut(m.entity) {
                b.velocity = Vec2::ZERO;
            }
            if let Some(b) = self.controller3d.get_mut(m.entity) {
                b.velocity = Vec3::ZERO;
            }
        }
        let steps = math::round(c.seconds / self.dt) as u32;
        let mut film = Film {
            index,
            step: 0,
            steps: steps.max(1),
            next: 0,
            armed: 0,
            over: false,
            kept,
            bars: c.bars,
            hides: !c.hud,
        };
        while let Some((at, act)) = c.acts.get(film.next)
            && *at <= 0.0
            && act.is_seen()
        {
            self.act(project, index, act, &mut Vec::new(), None);
            film.next += 1;
        }
        self.film = Some(film);
        self.direct(c, 0.0);
        for m in &c.moves {
            self.skip_interpolation(m.entity);
        }
        self.cut = true;
        true
    }

    /// Skips the cinematic in the next step, as if somebody had pressed twice.
    pub fn skip_cinematic(&mut self) -> bool {
        self.skipping = self.film.is_some();
        self.skipping
    }

    /// How to skip a film is said to nobody while none plays.
    pub(crate) fn hide_hints(&mut self, project: &Project) {
        for c in &project.cinematics {
            if let Some(hint) = c.hint.filter(|_| c.scene == self.scene) {
                self.show_all(hint, false);
            }
        }
    }

    /// Plays the cinematic that opens this scene, unless it was seen.
    pub(crate) fn open_scene(&mut self, project: &Project) {
        let seen = |name: &Rc<str>| self.vars.get(name) == Some(&Var::Bool(true));
        let mut all = project.cinematics.iter();
        let opens = all
            .position(|c| c.opens && c.scene == self.scene && !c.once.as_ref().is_some_and(&seen));
        if let Some(i) = opens {
            self.play_cinematic(project, i);
        }
    }

    /// One step of the cinematic, in place of everything that people do in the
    /// game. False when none plays. The second value says that it was skipped.
    pub(crate) fn run_film(&mut self, project: &Project, events: &mut Vec<Event>) -> (bool, bool) {
        let Some(mut film) = self.film.take() else {
            return (false, false);
        };
        let Some(c) = project.cinematics.get(film.index) else {
            return (false, false);
        };
        let pressed = self.input.pointer.pressed || self.input.was_pressed(self.talk_buttons);
        self.input.take_all();
        let asked = core::mem::take(&mut self.skipping);
        if film.over {
            self.run_animation(events);
            self.film = Some(film);
            return (true, false);
        }
        let skip = asked || (c.skippable && pressed && film.armed > 0);
        let armed = film.armed;
        film.armed = if pressed && c.skippable {
            math::round(ARMED / self.dt) as u32
        } else {
            armed.saturating_sub(1)
        };
        if let Some(hint) = c.hint
            && (armed > 0) != (film.armed > 0)
        {
            self.show_all(hint, film.armed > 0);
        }
        let until = if skip { film.steps } else { film.step + 1 };
        self.go_to(project, c, &mut film, until, events, skip);
        let t = self.film_time(&film);
        self.direct(c, t);
        self.sample_animations();
        if skip {
            for m in &c.moves {
                self.skip_interpolation(m.entity);
            }
            self.cut = true;
        }
        if film.step >= film.steps {
            self.close(project, c, &mut film, events);
        }
        if film.over || film.step < film.steps {
            self.film = Some(film);
        }
        (true, skip)
    }

    /// Lets everything happen up to step `until`. With `quick` nobody sees or
    /// hears what is on the way: poses are only worked out where a later one
    /// begins with them, and only the last music is played.
    fn go_to(
        &mut self,
        project: &Project,
        c: &Cinematic,
        film: &mut Film,
        until: u32,
        events: &mut Vec<Event>,
        quick: bool,
    ) {
        let mut heard = [None, None];
        let begun = film.step;
        while film.step < until {
            if film.step > begun {
                self.age_texts();
            }
            film.step += 1;
            let last = film.step >= film.steps;
            let t = film.step as f32 * self.dt + EPS;
            while let Some((at, act)) = c.acts.get(film.next)
                && (last || *at <= t)
            {
                self.act(
                    project,
                    film.index,
                    act,
                    events,
                    quick.then_some(&mut heard),
                );
                film.next += 1;
            }
            self.run_clocks(events, quick);
        }
        for act in heard.into_iter().flatten() {
            self.act(project, film.index, &act, events, None);
        }
    }

    /// The end: the last words are gone, and the game has the world again, or
    /// goes to another scene.
    fn close(
        &mut self,
        project: &Project,
        c: &Cinematic,
        film: &mut Film,
        events: &mut Vec<Event>,
    ) {
        for e in c.texts.iter().chain(&c.hint) {
            self.show_all(*e, false);
            for e in self.descendants_and_self(*e) {
                if let Some(t) = self.text.get_mut(e) {
                    t.age = 0;
                }
            }
        }
        if let Some(name) = &c.once {
            let done = self.vars.set(name, Var::Bool(true));
            debug_assert!(done.is_ok(), "{name}: {done:?}");
        }
        events.push(Event::CinematicEnd(film.index as u32));
        if let Some((scene, at)) = &c.next {
            film.over = true;
            film.armed = 0;
            self.request_scene_at(*scene, at.clone());
            return;
        }
        // Nobody plays in the dark.
        if c.looks
            .iter()
            .any(|l| l.tones.iter().any(|t| t.0 == Tone::Fade))
        {
            let scene = project.scenes.get(self.scene);
            let own = scene.map_or(Effects::default(), |s| s.look.effects);
            self.effects.fade = own.fade;
            self.effects.fade_color = own.fade_color;
        }
        let back = [&c.flat, &c.deep];
        self.cut |= back
            .iter()
            .any(|k| k.as_ref().is_some_and(|k| k.back <= 0.0));
    }

    fn act(
        &mut self,
        project: &Project,
        index: usize,
        act: &Act,
        events: &mut Vec<Event>,
        later: Option<&mut [Option<Act>; 2]>,
    ) {
        match act {
            Act::Clip {
                who,
                clip,
                speed,
                blend,
            } => {
                if let Some(p) = self.animation.get_mut(*who) {
                    let Some(i) = p.find(clip) else { return };
                    // Skipped steps leave no pose behind to go over from.
                    p.sample();
                    p.speed = speed.unwrap_or(p.speed);
                    p.blend = blend.unwrap_or(p.blend);
                    p.start(i);
                } else {
                    self.play_sprite_clip(*who, clip);
                }
            }
            Act::Show(e, on) => self.show_all(*e, *on),
            Act::Words { on, text, name } => {
                self.write(*on, text, None);
                self.show_all(*on, true);
                if let Some((e, name, color)) = name {
                    self.write(*e, name, Some(*color));
                    self.show_all(*e, true);
                }
            }
            Act::Silence(on, name) => {
                self.show_all(*on, false);
                if let Some(e) = name {
                    self.show_all(*e, false);
                }
            }
            Act::Sound(sound, who, volume) => {
                if later.is_none() {
                    let how = Start {
                        entity: *who,
                        volume: *volume,
                        ..Start::default()
                    };
                    self.start_sound(project, *sound, how);
                }
            }
            Act::Music(sound, volume, fade) => match later {
                Some(later) => later[0] = Some(act.clone()),
                None => {
                    self.set_music(project, *sound, *volume, *fade);
                }
            },
            Act::Ambience(sound, volume, fade) => match later {
                Some(later) => later[1] = Some(act.clone()),
                None => {
                    self.set_ambience(project, *sound, *volume, *fade);
                }
            },
            // The loader has checked the names and the values.
            Act::Set(var, value) => {
                let done = self.vars.set(var, value.clone());
                debug_assert!(done.is_ok(), "{var}: {done:?}");
            }
            Act::Add(var, by) => {
                let done = self.vars.add(var, *by);
                debug_assert!(done.is_ok(), "{var}: {done:?}");
            }
            Act::Event(m) => {
                events.push(Event::Cinematic(index as u32, *m));
            }
        }
    }

    fn write(&mut self, e: Entity, text: &Rc<str>, tint: Option<u32>) {
        if let Some(t) = self.text.get_mut(e) {
            t.text = text.clone();
            t.age = 0;
            t.tint = tint.unwrap_or(t.tint);
        }
    }

    /// Shows or hides a thing and all that is below it. What emits particles
    /// begins or stops.
    fn show_all(&mut self, e: Entity, on: bool) {
        for e in self.descendants_and_self(e) {
            if let Some(s) = self.sprite.get_mut(e) {
                s.visible = on;
            }
            if let Some(t) = self.text.get_mut(e) {
                t.visible = on;
            }
            if let Some(m) = self.tilemap.get_mut(e) {
                m.visible = on;
            }
            if let Some(m) = self.mesh.get_mut(e) {
                m.visible = on;
            }
            if let Some(p) = self.emitter.get_mut(e) {
                p.playing = on;
            }
        }
    }

    /// Puts everything that follows a curve where it is at `t`.
    fn direct(&mut self, c: &Cinematic, t: f32) {
        for m in &c.moves {
            let at = |keys: &Keys| along(keys, t, m.between);
            if let Some(p) = self.transform2d.get_mut(m.entity) {
                if let Some(v) = at(&m.position) {
                    p.position = Vec2::new(v.x, v.y);
                }
                if let Some(v) = at(&m.rotation) {
                    p.rotation = v.z;
                }
                if let Some(v) = at(&m.scale) {
                    p.scale = Vec2::new(v.x, v.y);
                }
            }
            if let Some(p) = self.transform3d.get_mut(m.entity) {
                if let Some(v) = at(&m.position) {
                    p.position = v;
                }
                if let Some(v) = at(&m.rotation) {
                    p.rotation = Quat::from_turn(v);
                    if let Some(k) = self.controller3d.get_mut(m.entity) {
                        k.yaw = p.rotation.heading();
                    }
                }
                if let Some(v) = at(&m.scale) {
                    p.scale = v;
                }
            }
        }
        for look in &c.looks {
            for (tone, keys) in &look.tones {
                let Some(v) = along(keys, t, look.between) else {
                    continue;
                };
                self.tint(*tone, v);
            }
        }
    }

    fn tint(&mut self, tone: Tone, v: Vec3) {
        // A smooth curve may go a little beyond its keys.
        let part = math::clamp(v.x, 0.0, 1.0);
        let env = &mut self.environment;
        match tone {
            Tone::Glow => self.effects.glow = math::clamp(v.x, 0.0, 4.0),
            Tone::Grain => self.effects.grain = part,
            Tone::Vignette => self.effects.vignette = part,
            Tone::Fade => self.effects.fade = part,
            Tone::FadeColor => self.effects.fade_color = color_of(v),
            Tone::ClearColor => env.clear_color = color_of(v),
            Tone::FogColor => env.fog_color = color_of(v),
            Tone::FogNear => env.fog_near = math::max(v.x, 0.0),
            Tone::FogFar => env.fog_far = math::max(v.x, env.fog_near + 0.01),
            Tone::Light => env.light = color_of(v),
            Tone::Sun | Tone::Ambient | Tone::Ground => {
                if let Some((_, l)) = self.light.iter_mut().find(|(_, l)| l.range <= 0.0) {
                    match tone {
                        Tone::Sun => l.color = color_of(v),
                        Tone::Ambient => l.ambient = color_of(v),
                        _ => l.ground = Some(color_of(v)),
                    }
                }
            }
        }
    }

    /// The cinematic from its beginning to second `t`, in a scene that has
    /// just been loaded.
    pub(crate) fn go_to_moment(&mut self, project: &Project, index: usize, t: f32) -> bool {
        self.film = None;
        if !self.play_cinematic(project, index) {
            return false;
        }
        let (Some(mut film), Some(c)) = (self.film.take(), project.cinematics.get(index)) else {
            return false;
        };
        let until = math::round(math::clamp(t, 0.0, c.seconds) / self.dt) as u32;
        let until = until.min(film.steps);
        if until > 0 {
            // As the beginning of a step does.
            self.age_texts();
        }
        self.go_to(project, c, &mut film, until, &mut Vec::new(), true);
        let t = self.film_time(&film);
        self.direct(c, t);
        self.film = Some(film);
        true
    }

    // -- Cameras ---------------------------------------------------------

    /// What the cameras of the cinematic make of the game's own views. True
    /// when one of them has cut to another shot.
    pub(crate) fn film_views(
        &self,
        project: &Project,
        flat: Option<View2D>,
        deep: Option<View3D>,
    ) -> (Option<View2D>, Option<View3D>, bool) {
        let film = self.film.as_ref();
        let Some((f, c)) = film.and_then(|f| Some((f, project.cinematics.get(f.index)?))) else {
            return (flat, deep, false);
        };
        let t = self.film_time(f);
        let mut cut = false;
        let mut watch = |k: &CameraTrack| {
            let now = k.shot(t);
            let blends = now
                .and_then(|i| k.shots.get(i))
                .is_some_and(|s| s.blend > 0.0);
            cut |= now != k.shot(t - self.dt) && !blends;
        };
        let r = project.render2d;
        let flat = match &c.flat {
            Some(k) => {
                watch(k);
                let own = flat.unwrap_or(View2D {
                    centre: r.map_or(Vec2::ZERO, |r| {
                        Vec2::new(f32::from(r.width) * 0.5, f32::from(r.height) * 0.5)
                    }),
                    zoom: 1.0,
                    rotation: 0.0,
                });
                Some(play(k, c.seconds, t, own, |s| self.shot2d(s, t, &own)))
            }
            None => flat,
        };
        let deep = match &c.deep {
            Some(k) => {
                watch(k);
                let own = deep.unwrap_or(View3D {
                    eye: Vec3::new(0.0, 3.0, 8.0),
                    target: Vec3::ZERO,
                    fov_y: math::PI / 3.0,
                    near: 0.1,
                    far: 200.0,
                    roll: 0.0,
                });
                Some(play(k, c.seconds, t, own, |s| self.shot3d(s, t, &own)))
            }
            None => deep,
        };
        (flat, deep, cut)
    }

    fn shot2d(&self, s: &Shot, t: f32, own: &View2D) -> View2D {
        let here = t - s.at;
        let value = |keys: &Keys| along(keys, here, s.between);
        let from = s.follow.and_then(|e| self.world2d.get(e));
        let mut centre = from.map_or(Vec2::ZERO, |t| t.position);
        if let Some(v) = value(&s.place) {
            centre = centre + Vec2::new(v.x, v.y);
        }
        if let Some(shake) = &s.shake {
            let (x, y) = shake.at(t);
            centre = centre + Vec2::new(x, y);
        }
        View2D {
            centre,
            zoom: value(&s.lens).map_or(own.zoom, |v| math::max(v.x, 0.01)),
            rotation: value(&s.roll).map_or(0.0, |v| v.x),
        }
    }

    fn shot3d(&self, s: &Shot, t: f32, own: &View3D) -> View3D {
        let here = t - s.at;
        let value = |keys: &Keys| along(keys, here, s.between);
        let from = s.follow.and_then(|e| self.world3d.get(e));
        let from = from.map_or(Vec3::ZERO, |t| t.position);
        let mut view = View3D {
            eye: from + value(&s.place).unwrap_or(own.eye),
            target: from + value(&s.target).unwrap_or(own.target),
            fov_y: value(&s.lens).map_or(own.fov_y, |v| math::clamp(v.x, 0.05, 2.6)),
            roll: value(&s.roll).map_or(0.0, |v| v.x),
            ..*own
        };
        if let Some(shake) = &s.shake {
            view.push(shake.at(t));
        }
        view
    }

    /// Shakes the game's own camera for a while.
    pub fn shake(&mut self, strength: f32, seconds: f32) {
        let total = math::round(seconds / self.dt) as u32;
        self.tremor = (total > 0 && strength > 0.0).then_some(Tremor {
            strength,
            left: total,
            total,
        });
    }

    /// The views with what is left of a shaking.
    pub(crate) fn tremble(&mut self, flat: &mut Option<View2D>, deep: &mut Option<View3D>) {
        let Some(k) = &mut self.tremor else {
            return;
        };
        let part = k.left as f32 / k.total as f32;
        let shake = Shake {
            strength: k.strength * part * part,
            speed: 14.0,
        };
        let push = shake.at((k.total - k.left) as f32 * self.dt);
        if let Some(v) = flat {
            v.centre = v.centre + Vec2::new(push.0, push.1);
        }
        if let Some(v) = deep {
            v.push(push);
        }
        k.left -= 1;
        if k.left == 0 {
            self.tremor = None;
        }
    }

    /// How much of the picture the bars take now, both together.
    pub(crate) fn bars(&self, project: &Project, alpha: f32) -> f32 {
        let Some(f) = self.film.as_ref().filter(|f| f.bars > 0.0) else {
            return 0.0;
        };
        let c = project.cinematics.get(f.index);
        let left = f.steps.saturating_sub(f.step) as f32 + 1.0 - alpha;
        let past = f.step as f32 - 1.0 + alpha;
        // A film that opens a scene or ends in another one has them all the time.
        let mut part = 1.0;
        if !c.is_some_and(|c| c.opens) {
            part = math::min(part, ease(past * self.dt / BARS));
        }
        if !c.is_some_and(|c| c.next.is_some()) {
            part = math::min(part, ease(left * self.dt / BARS));
        }
        f.bars * part
    }

    /// Nothing at all in a game without cinematics.
    pub(crate) fn hash_film(&self, h: &mut Fnv64) {
        if let Some(f) = &self.film {
            h.u8(b'C');
            h.usize(f.index);
            h.u32(f.step);
            h.u32(f.armed);
            h.bool(f.over);
        }
        if let Some(k) = &self.tremor {
            h.u8(b'Q');
            h.f32(k.strength);
            h.u32(k.left);
            h.u32(k.total);
        }
    }
}

impl View3D {
    /// Moves the camera to its right and up, with what it looks at.
    fn push(&mut self, (right, up): (f32, f32)) {
        let ahead = (self.target - self.eye).normalize();
        let side = ahead.cross(Vec3::UP).normalize();
        let push = side.scale(right) + side.cross(ahead).scale(up);
        self.eye = self.eye + push;
        self.target = self.target + push;
    }

    /// Which way is up in the picture.
    pub(crate) fn up(&self) -> Vec3 {
        if self.roll == 0.0 {
            return Vec3::UP;
        }
        let ahead = (self.target - self.eye).normalize();
        Quat::from_axis_angle(ahead, self.roll).rotate(Vec3::UP)
    }
}

/// The view of a track at `t`: the shot, and what is left of the one before it
/// or already there of the game's own camera.
fn play<V: View>(k: &CameraTrack, seconds: f32, t: f32, own: V, view: impl Fn(&Shot) -> V) -> V {
    let Some((i, shot)) = k.shot(t).and_then(|i| Some((i, k.shots.get(i)?))) else {
        return own;
    };
    let mut now = view(shot);
    let part = (t - shot.at) / math::max(shot.blend, EPS);
    if shot.blend > 0.0 && part < 1.0 {
        let before = i.checked_sub(1).and_then(|i| k.shots.get(i));
        now = before.map_or(own, &view).mix(now, ease(part));
    }
    let left = seconds - t;
    if k.back > 0.0 && left < k.back {
        now = now.mix(own, ease(1.0 - left / k.back));
    }
    now
}

#[cfg(test)]
mod played;

#[cfg(test)]
mod tests {
    use super::*;

    fn keys(all: &[(f32, f32)]) -> Keys {
        all.iter()
            .map(|k| (k.0, Vec3::new(k.1, 0.0, 0.0)))
            .collect()
    }

    #[test]
    fn a_path_passes_its_keys_without_a_stop_or_a_jump() {
        let k = keys(&[(0.0, 0.0), (1.0, 10.0), (3.0, 30.0), (4.0, 20.0)]);
        let at = |t: f32| along(&k, t, Between::Smooth).unwrap().x;
        for (t, v) in [
            (0.0, 0.0),
            (1.0, 10.0),
            (3.0, 30.0),
            (4.0, 20.0),
            (9.0, 20.0),
        ] {
            assert!((at(t) - v).abs() < 1e-4, "{t}: {}", at(t));
        }
        let speed = |t: f32| (at(t + 0.001) - at(t - 0.001)) / 0.002;
        assert!(speed(1.0) > 5.0, "it goes on through the second key");
        assert!(
            (speed(0.999) - speed(1.001)).abs() < 0.2,
            "without a corner"
        );
        assert!(speed(0.002).abs() < 0.5 && speed(3.998).abs() < 0.5);
    }

    #[test]
    fn what_stands_still_stays_there() {
        let k = keys(&[(0.0, 5.0), (1.0, 5.0), (2.0, 9.0), (3.0, 9.0)]);
        for i in 0..=100 {
            let v = along(&k, i as f32 * 0.03, Between::Smooth).unwrap().x;
            assert!((5.0..=9.0).contains(&v), "{v}");
        }
        assert_eq!(along(&k, 0.5, Between::Smooth).unwrap().x, 5.0);
        assert_eq!(along(&k, 1.5, Between::Linear).unwrap().x, 7.0);
        assert_eq!(along(&k, 1.9, Between::Step).unwrap().x, 5.0);
        assert_eq!(along(&[], 1.0, Between::Step), None);
    }

    #[test]
    fn a_shaking_hand_is_the_same_every_time_and_stays_near() {
        let s = Shake {
            strength: 3.0,
            speed: 10.0,
        };
        let mut far: f32 = 0.0;
        for i in 0..600 {
            let t = i as f32 / 60.0;
            let (x, y) = s.at(t);
            assert_eq!((x, y), s.at(t));
            assert!(x.abs() <= 3.0 && y.abs() <= 3.0);
            let (nx, _) = s.at(t + 1.0 / 60.0);
            assert!((nx - x).abs() < 1.7, "no jumps");
            far = far.max(x.abs());
        }
        assert!(far > 1.0, "it does shake");
    }
}
