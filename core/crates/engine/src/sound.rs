//! What there is to hear.
//!
//! The engine makes no sound. It decides what is heard: which sounds play,
//! how far they are, how loud each one is and from which side it comes. After
//! every step a host can ask for that list ([`World::take_sounds`]) and lets
//! its loudspeakers do what the list says. So a game sounds the same however
//! it is played, and a test can ask what was heard without any loudspeaker.
//!
//! - A **voice** is one sound that plays. It belongs to an entity, to a place
//!   or to nobody, and its loudness is worked out anew in every step.
//! - A [`SoundSource`] gives an entity a sound of its own (a fire, an
//!   engine), and sounds that begin with its animation events (steps, the
//!   swing of a sword).
//! - **Music** and **ambience** play one sound each at a time, and go over
//!   from one into the next.
//! - Every sound belongs to a **group** ([`Group`]), whose loudness a game
//!   can change as a whole.
//!
//! Sounds do not count in the state hash: a game that gets a sound still
//! plays its recorded games. They follow the same steps as everything else,
//! so what is heard is the same in every run, too.

use crate::components::{AssetHandle, Marker, Space};
use crate::ecs::Entity;
use crate::math::{self, Vec2, Vec3};
use crate::packet::Look;
use crate::project::Project;
use crate::world::{Event, World};
use alloc::rc::Rc;
use alloc::vec::Vec;

/// Most sounds at one time. When there is one more, the oldest one that does
/// not go on by itself gives way.
pub const MAX_VOICES: usize = 32;
/// How often one sound can be heard at one time, and begin in one step.
const MAX_ALIKE: usize = 4;
const MAX_ALIKE_IN_A_STEP: usize = 2;
/// Seconds in which a sound that is cut off goes away.
pub(crate) const CUT: f32 = 0.08;
/// Seconds in which one piece of music turns into another when nobody says.
pub const CROSSFADE: f32 = 1.0;
/// How far to one side a sound can be: it always stays a little in both ears.
const WIDEST: f32 = 0.75;
/// Beginnings that are kept until a host asks for them.
const MAX_BEGINNINGS: usize = 64;

/// What sounds belong to, so that a game can change the loudness of all of
/// them at once.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Group {
    Effects,
    Music,
    Ambience,
    Voice,
    Interface,
}

pub const GROUPS: [&str; 5] = ["effects", "music", "ambience", "voice", "interface"];

impl Group {
    pub fn named(name: &str) -> Option<Group> {
        Some(match name {
            "effects" => Group::Effects,
            "music" => Group::Music,
            "ambience" => Group::Ambience,
            "voice" => Group::Voice,
            "interface" => Group::Interface,
            _ => return None,
        })
    }

    /// Whether it is heard in the room of the scene. Music and menus are not
    /// in the world of the game.
    fn is_in_the_room(self) -> bool {
        !matches!(self, Group::Music | Group::Interface)
    }
}

/// What the engine knows about a sound of the project.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SoundDef {
    pub seconds: f32,
    pub group: Group,
    pub volume: f32,
    pub looping: bool,
    /// Where it goes on after its end.
    pub loop_from: f32,
    /// How much higher or lower it may be each time, as a part of its pitch.
    pub vary: f32,
}

/// How far a sound carries: at its full loudness up to `near`, and silent
/// from `far` on. Metres in 3D, pixels of the world in 2D.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Reach {
    pub near: f32,
    pub far: f32,
}

/// Something in the scene that can be heard.
#[derive(Clone, Debug, PartialEq)]
pub struct SoundSource {
    /// Its own sound, or 0.
    pub sound: AssetHandle,
    /// Whether its own sound is to play.
    pub playing: bool,
    pub volume: f32,
    pub pitch: f32,
    /// `Screen` for a sound that is equally loud wherever the entity is.
    pub space: Space,
    pub reach: Reach,
    /// Sounds that begin with an event of its animations or of a dialogue.
    pub on: Rc<Vec<(Marker, AssetHandle)>>,
    /// The voice of its own sound, or 0.
    voice: u32,
}

impl SoundSource {
    pub fn new(sound: AssetHandle, playing: bool, reach: Reach) -> SoundSource {
        SoundSource {
            sound,
            playing,
            volume: 1.0,
            pitch: 1.0,
            space: Space::World,
            reach,
            on: Rc::new(Vec::new()),
            voice: 0,
        }
    }
}

/// Where a voice is.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Place {
    /// Equally loud everywhere, a little to one side.
    Nowhere { pan: f32 },
    /// A point of the 2D world.
    Flat(Vec2, Reach),
    /// A point of the 3D world.
    Deep(Vec3, Reach),
}

const EVERYWHERE: Place = Place::Nowhere { pan: 0.0 };

/// What a voice is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Role {
    /// It was started once and goes its own way.
    Free,
    /// The own sound of a [`SoundSource`].
    Source,
    Music,
    Ambience,
}

/// One sound that plays.
#[derive(Clone, Debug, PartialEq)]
pub struct Voice {
    pub id: u32,
    pub sound: AssetHandle,
    /// Whom it belongs to and follows.
    pub entity: Option<Entity>,
    place: Place,
    role: Role,
    pub volume: f32,
    pub pitch: f32,
    /// What `vary` made of its pitch.
    chance: f32,
    looping: bool,
    /// Seconds into the sound.
    pub time: f32,
    /// Steps since it began.
    age: u32,
    /// How much of it there is while it comes or goes, and how that changes in a step.
    fade: f32,
    fade_by: f32,
    /// It goes away, and nothing brings it back.
    ending: bool,
    /// How much of it comes this far.
    heard: f32,
    /// What the last step made of all this.
    pub gain: f32,
    pub pan: f32,
}

impl Voice {
    pub fn is_ending(&self) -> bool {
        self.ending
    }

    /// Lets it go away in so many seconds.
    fn end(&mut self, seconds: f32, dt: f32) {
        self.ending = true;
        self.fade_by = -per_step(seconds, dt);
    }

    /// Brings it (back) to its full loudness.
    fn come(&mut self, seconds: f32, dt: f32) {
        self.ending = false;
        self.fade_by = per_step(seconds, dt);
    }

    /// Whether it is one of those that begin when something happens.
    fn is_shot(&self, sound: AssetHandle) -> bool {
        self.role == Role::Free && self.sound == sound && !self.ending
    }
}

/// How much of a whole passes in a step that is done after so many seconds.
fn per_step(seconds: f32, dt: f32) -> f32 {
    if seconds <= dt { 1.0 } else { dt / seconds }
}

/// The loudness of a group, on its way to another one.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Level {
    now: f32,
    to: f32,
    by: f32,
}

/// The room of a scene: how long it echoes, and how much of the echo is heard.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Echo {
    pub seconds: f32,
    pub amount: f32,
}

/// What a scene sounds like by itself.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SceneSound {
    /// 0 for none.
    pub music: AssetHandle,
    pub ambience: AssetHandle,
    pub echo: Echo,
}

/// What the music or the ambience is, and how loud.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Track {
    /// 0 for silence.
    pub sound: AssetHandle,
    pub volume: f32,
}

/// How a sound is to begin.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Start {
    pub entity: Option<Entity>,
    pub place: Place,
    pub volume: f32,
    pub pitch: f32,
    /// Its own way when nobody says.
    pub looping: Option<bool>,
    /// Seconds in which it comes.
    pub fade: f32,
}

impl Default for Start {
    fn default() -> Start {
        Start {
            entity: None,
            place: EVERYWHERE,
            volume: 1.0,
            pitch: 1.0,
            looping: None,
            fade: 0.0,
        }
    }
}

/// Everything that is heard.
#[derive(Clone, Debug)]
pub struct Sounds {
    /// In the order in which they began.
    voices: Vec<Voice>,
    next: u32,
    levels: [Level; GROUPS.len()],
    echo: Echo,
    /// What began since a host asked last: for whom, and which sound.
    began: Vec<(u32, AssetHandle)>,
    list: Vec<f64>,
}

impl Default for Sounds {
    fn default() -> Self {
        Sounds {
            voices: Vec::new(),
            next: 1,
            levels: [Level {
                now: 1.0,
                to: 1.0,
                by: 0.0,
            }; GROUPS.len()],
            echo: Echo::default(),
            began: Vec::new(),
            list: Vec::new(),
        }
    }
}

impl Sounds {
    pub fn voices(&self) -> &[Voice] {
        &self.voices
    }

    pub fn voice(&self, id: u32) -> Option<&Voice> {
        self.voices.iter().find(|v| v.id == id)
    }

    pub(crate) fn voice_mut(&mut self, id: u32) -> Option<&mut Voice> {
        self.voices.iter_mut().find(|v| v.id == id)
    }

    pub fn echo(&self) -> Echo {
        self.echo
    }

    pub(crate) fn echo_mut(&mut self) -> &mut Echo {
        &mut self.echo
    }

    /// The loudness that a group has or is on its way to.
    pub fn level(&self, group: Group) -> f32 {
        self.levels[group as usize].to
    }

    /// Changes the loudness of a group, in so many seconds.
    pub(crate) fn set_level(&mut self, group: Group, to: f32, seconds: f32, dt: f32) {
        let level = &mut self.levels[group as usize];
        level.to = to;
        level.by = (to - level.now) * per_step(seconds, dt);
    }

    /// The voice of the music or the ambience, unless it is going away.
    fn track(&self, role: Role) -> Option<&Voice> {
        self.voices.iter().find(|v| v.role == role && !v.ending)
    }

    pub fn music(&self) -> Option<&Voice> {
        self.track(Role::Music)
    }

    pub fn ambience(&self) -> Option<&Voice> {
        self.track(Role::Ambience)
    }

    /// The music and the ambience where they are not those that the scene
    /// begins with, for a saved game.
    pub(crate) fn other_than(&self, scene: &SceneSound) -> [Option<Track>; 2] {
        let other = |role, usual: AssetHandle| {
            let now = self.track(role);
            let now = now.map_or(
                Track {
                    sound: 0,
                    volume: 1.0,
                },
                |v| Track {
                    sound: v.sound,
                    volume: v.volume,
                },
            );
            let same = now.sound == usual && now.volume == 1.0;
            (!same).then_some(now)
        };
        [
            other(Role::Music, scene.music),
            other(Role::Ambience, scene.ambience),
        ]
    }

    /// Makes room for one more voice. False when all of them go on forever.
    fn make_room(&mut self) -> bool {
        if self.voices.len() < MAX_VOICES {
            return true;
        }
        let first = |f: &dyn Fn(&Voice) -> bool| {
            self.voices
                .iter()
                .position(|v| v.role == Role::Free && f(v))
        };
        let gone = first(&|v| v.ending).or_else(|| first(&|v| !v.looping && v.age > 0));
        gone.map(|i| self.voices.remove(i)).is_some()
    }

    fn gain(&self, def: &SoundDef, v: &Voice) -> f32 {
        def.volume * v.volume * v.fade * self.levels[def.group as usize].now * v.heard
    }

    /// Whatever belongs to the scene that ends here goes away. What has only
    /// just begun (a door that falls shut) is heard to its end.
    fn leave_scene(&mut self, dt: f32) {
        for v in &mut self.voices {
            if matches!(v.role, Role::Music | Role::Ambience) {
                continue;
            }
            v.entity = None;
            // The camera that heard it is gone, too: it stays as it was.
            if !matches!(v.place, Place::Nowhere { .. }) {
                v.place = Place::Nowhere { pan: v.pan };
                v.volume *= v.heard;
            }
            if v.looping || v.role == Role::Source {
                v.end(CUT, dt);
            }
            v.role = Role::Free;
        }
    }
}

/// A number from -1 to 1 that belongs to a voice. The random numbers of the
/// game are not used for this: a sound must not change what happens next.
fn chance_of(id: u32) -> f32 {
    let mut z = u64::from(id).wrapping_mul(0x9e37_79b9_7f4a_7c15);
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    let top = (z >> 40) as u32;
    top as f32 * (2.0 / 16_777_216.0) - 1.0
}

/// How loud something is at a distance.
fn carries(distance: f32, reach: Reach) -> f32 {
    if distance <= reach.near {
        return 1.0;
    }
    if distance >= reach.far {
        return 0.0;
    }
    let left = (reach.far - distance) / (reach.far - reach.near);
    left * left
}

impl World {
    /// Where a voice of an entity is, as far as `reach` says how far it carries.
    fn place_of(&self, e: Entity, reach: Reach) -> Place {
        if let Some(t) = self.world3d.get(e) {
            Place::Deep(t.position, reach)
        } else if let Some(t) = self.world2d.get(e) {
            Place::Flat(t.position, reach)
        } else if let Some(t) = self.transform3d.get(e) {
            // It came in this step, and nothing has moved it yet.
            Place::Deep(t.position, reach)
        } else if let Some(t) = self.transform2d.get(e) {
            Place::Flat(t.position, reach)
        } else {
            EVERYWHERE
        }
    }

    /// The place of an entity for a sound that says nothing about it: that of
    /// its [`SoundSource`], and else as far as is usual.
    pub(crate) fn sound_place(&self, project: &Project, e: Entity, reach: Option<Reach>) -> Place {
        let source = self.sound.get(e);
        if reach.is_none() && source.is_some_and(|s| s.space == Space::Screen) {
            return EVERYWHERE;
        }
        let usual = || match source {
            Some(s) => s.reach,
            None => project.usual_reach(self.transform3d.contains(e)),
        };
        self.place_of(e, reach.unwrap_or_else(usual))
    }

    /// Starts a sound. Returns the number of its voice, or 0 when it is not
    /// heard because too much is.
    pub(crate) fn start_sound(&mut self, project: &Project, sound: AssetHandle, how: Start) -> u32 {
        self.start_voice(project, sound, how, Role::Free)
    }

    fn start_voice(
        &mut self,
        project: &Project,
        sound: AssetHandle,
        how: Start,
        role: Role,
    ) -> u32 {
        let Some(def) = project.sound(sound) else {
            return 0;
        };
        let looping = how.looping.unwrap_or(def.looping);
        let (heard, pan) = self.hear(project, how.place);
        let s = &mut self.sounds;
        if role == Role::Free {
            let alike = s.voices.iter().filter(|v| v.is_shot(sound));
            let (mut all, mut new) = (0, 0);
            for v in alike {
                all += 1;
                new += usize::from(v.age == 0);
            }
            if new >= MAX_ALIKE_IN_A_STEP {
                return 0;
            }
            if all >= MAX_ALIKE
                && let Some(oldest) = s.voices.iter_mut().find(|v| v.is_shot(sound) && !v.looping)
            {
                oldest.end(CUT, self.dt);
            }
        }
        if !s.make_room() {
            return 0;
        }
        let id = s.next;
        s.next = id.checked_add(1).unwrap_or(1);
        if s.began.len() < MAX_BEGINNINGS {
            s.began.push((how.entity.map_or(0, |e| e.0), sound));
        }
        let mut v = Voice {
            id,
            sound,
            entity: how.entity,
            place: how.place,
            role,
            volume: how.volume,
            pitch: how.pitch,
            chance: 1.0 + def.vary * chance_of(id),
            looping,
            time: 0.0,
            age: 0,
            fade: 1.0,
            fade_by: 0.0,
            ending: false,
            heard,
            gain: 0.0,
            pan,
        };
        if how.fade > 0.0 {
            v.fade = 0.0;
            v.come(how.fade, self.dt);
        }
        v.gain = s.gain(def, &v);
        s.voices.push(v);
        id
    }

    /// Lets the music go over into `sound` (0 for silence). Music that plays
    /// already goes on, also when it was about to go away.
    pub(crate) fn set_music(
        &mut self,
        project: &Project,
        sound: AssetHandle,
        volume: f32,
        fade: Option<f32>,
    ) -> u32 {
        self.set_track(project, Role::Music, sound, volume, fade)
    }

    pub(crate) fn set_ambience(
        &mut self,
        project: &Project,
        sound: AssetHandle,
        volume: f32,
        fade: Option<f32>,
    ) -> u32 {
        self.set_track(project, Role::Ambience, sound, volume, fade)
    }

    fn set_track(
        &mut self,
        project: &Project,
        role: Role,
        sound: AssetHandle,
        volume: f32,
        fade: Option<f32>,
    ) -> u32 {
        let dt = self.dt;
        let over = fade.unwrap_or(CROSSFADE);
        let mut before = false;
        let mut kept = 0;
        for v in self.sounds.voices.iter_mut().filter(|v| v.role == role) {
            if sound != 0 && v.sound == sound && kept == 0 {
                kept = v.id;
                v.volume = volume;
                if v.ending {
                    v.come(over, dt);
                }
                continue;
            }
            before = true;
            if !v.ending {
                v.end(over, dt);
            }
        }
        if kept != 0 || sound == 0 {
            return kept;
        }
        // The first music of a game begins with its first note.
        let fade = if before { over } else { fade.unwrap_or(0.0) };
        let how = Start {
            volume,
            fade,
            looping: None,
            ..Start::default()
        };
        self.start_voice(project, sound, how, role)
    }

    /// What a scene sounds like when it begins.
    pub(crate) fn begin_scene_sound(
        &mut self,
        project: &Project,
        echo: Echo,
        music: Track,
        ambience: Track,
    ) {
        self.sounds.leave_scene(self.dt);
        self.sounds.echo = echo;
        self.set_music(project, music.sound, music.volume, None);
        self.set_ambience(project, ambience.sound, ambience.volume, None);
    }

    /// Starts the sounds that go with the events of this step.
    pub(crate) fn start_event_sounds(&mut self, project: &Project, events: &[Event]) {
        if self.sound.is_empty() {
            return;
        }
        for ev in events {
            let (who, name) = match *ev {
                // What happens in a story is for everybody: a door may wait for it.
                Event::Dialogue(_, m) => (None, m),
                Event::Marker(e, m) => (Some(e), m),
                _ => continue,
            };
            let mut found: Vec<(Entity, AssetHandle)> = Vec::new();
            for (e, s) in self.sound.iter() {
                if who.is_none_or(|w| w == e) {
                    found.extend(s.on.iter().filter(|on| on.0 == name).map(|on| (e, on.1)));
                }
            }
            for (e, sound) in found {
                let how = self.sound.get(e).map_or(Start::default(), |s| Start {
                    volume: s.volume,
                    pitch: s.pitch,
                    ..Start::default()
                });
                let place = self.sound_place(project, e, None);
                self.start_sound(
                    project,
                    sound,
                    Start {
                        entity: Some(e),
                        place,
                        ..how
                    },
                );
            }
        }
    }

    /// Starts and stops the own sounds of entities, as they say. One that goes
    /// on and on takes no voice while it is too far away to be heard: there may
    /// be a hundred torches in a castle.
    fn follow_sources(&mut self, project: &Project) {
        if self.sound.is_empty() {
            return;
        }
        let mut sources = core::mem::take(&mut self.sound);
        for (e, s) in sources.iter_mut() {
            let Some(def) = project.sound(s.sound) else {
                s.playing = false;
                continue;
            };
            if !s.playing && s.voice == 0 {
                continue;
            }
            let place = match s.space {
                Space::Screen => EVERYWHERE,
                Space::World => self.place_of(e, s.reach),
            };
            let heard = !def.looping || self.hear(project, place).0 > 0.0;
            if s.voice == 0 {
                if heard {
                    let how = Start {
                        entity: Some(e),
                        place,
                        volume: s.volume,
                        pitch: s.pitch,
                        ..Start::default()
                    };
                    s.voice = self.start_voice(project, s.sound, how, Role::Source);
                }
            } else if s.playing && !heard {
                self.sounds.voices.retain(|v| v.id != s.voice);
                s.voice = 0;
            } else if let Some(v) = self.sounds.voices.iter_mut().find(|v| v.id == s.voice) {
                v.volume = s.volume;
                v.pitch = s.pitch;
                v.place = place;
                if !s.playing {
                    v.role = Role::Free;
                    v.end(CUT, self.dt);
                    s.voice = 0;
                }
            }
        }
        self.sound = sources;
    }

    /// Lets the sounds go on by one step, and works out how each one is heard.
    pub(crate) fn run_sounds(&mut self, project: &Project) {
        self.follow_sources(project);
        for level in &mut self.sounds.levels {
            let next = level.now + level.by;
            if (level.to - next) * level.by <= 0.0 {
                level.now = level.to;
                level.by = 0.0;
            } else {
                level.now = next;
            }
        }
        let mut voices = core::mem::take(&mut self.sounds.voices);
        let mut over = false;
        voices.retain_mut(|v| {
            let there = self.run_voice(project, v);
            over |= !there;
            there
        });
        self.sounds.voices = voices;
        if over {
            for (_, s) in self.sound.iter_mut() {
                if s.voice != 0 && !self.sounds.voices.iter().any(|v| v.id == s.voice) {
                    s.voice = 0;
                    s.playing = false;
                }
            }
        }
    }

    /// One step of a voice. False when there is nothing left to hear of it.
    fn run_voice(&self, project: &Project, v: &mut Voice) -> bool {
        let Some(def) = project.sound(v.sound) else {
            return false;
        };
        if v.age > 0 {
            v.time += self.dt * v.pitch * v.chance;
        }
        if v.age > 0 || v.ending {
            v.fade = math::clamp(v.fade + v.fade_by, 0.0, 1.0);
        }
        v.age = v.age.saturating_add(1);
        if v.time >= def.seconds {
            if !v.looping {
                return false;
            }
            let round = def.seconds - def.loop_from;
            let past = v.time - def.seconds;
            v.time = def.loop_from + (past - round * math::floor(past / round));
        }
        if let Some(e) = v.entity {
            if !self.is_alive(e) {
                // Whoever made it is gone. What is over soon is heard to its end.
                v.entity = None;
                if v.looping || v.role == Role::Source {
                    v.end(CUT, self.dt);
                }
            } else if let Place::Flat(_, reach) | Place::Deep(_, reach) = v.place {
                v.place = self.place_of(e, reach);
            }
        }
        if v.ending && v.fade <= 0.0 {
            return false;
        }
        (v.heard, v.pan) = self.hear(project, v.place);
        v.gain = self.sounds.gain(def, v);
        true
    }

    /// How loud something at a place is for the one who plays, and from which
    /// side it comes: -1 left, 1 right.
    fn hear(&self, project: &Project, place: Place) -> (f32, f32) {
        match place {
            Place::Nowhere { pan } => (1.0, pan),
            Place::Flat(at, reach) => {
                // From the middle of the picture.
                let look = Look::of_game(project, self, 1.0);
                let away = at - look.view.centre;
                let half = f32::from(look.width) * 0.5 / look.view.zoom;
                (
                    carries(away.length(), reach),
                    math::clamp(away.x / half, -1.0, 1.0) * WIDEST,
                )
            }
            Place::Deep(at, reach) => {
                let Some(view) = self.view3d else {
                    return (1.0, 0.0);
                };
                // As far as it is from what the camera looks at, which is the
                // hero of most games, and from the side on which one sees it.
                let distance = (at - view.target).length();
                let ahead = view.target - view.eye;
                let right = Vec3::new(-ahead.z, 0.0, ahead.x).normalize();
                let from_eye = at - view.eye;
                let length = from_eye.length();
                let side = if length > 1.0e-3 {
                    from_eye.dot(right) / length
                } else {
                    0.0
                };
                (
                    carries(distance, reach),
                    math::clamp(side, -1.0, 1.0) * WIDEST,
                )
            }
        }
    }

    /// The list for the host, or an empty one in a game without sounds:
    ///
    /// - how many voices there are, how many sounds began since the last time,
    ///   the seconds of the echo and its loudness;
    /// - for each voice: its number, the sound (its place in the project's
    ///   assets, from 1), seconds into the sound, loudness, side (-1 to 1),
    ///   speed (1 as it was recorded), and 1 for a sound that goes on, plus 2
    ///   for one that is heard in the room;
    /// - for each sound that began: the entity it belongs to (or 0) and the sound.
    pub fn take_sounds(&mut self, project: &Project) -> &[f64] {
        let s = &mut self.sounds;
        s.list.clear();
        if s.next == 1 && s.echo.amount == 0.0 {
            return &s.list;
        }
        s.list.extend([
            s.voices.len() as f64,
            s.began.len() as f64,
            f64::from(s.echo.seconds),
            f64::from(s.echo.amount),
        ]);
        for v in &s.voices {
            let room = project
                .sound(v.sound)
                .is_some_and(|d| d.group.is_in_the_room());
            let kind = u8::from(v.looping) + 2 * u8::from(room);
            s.list.extend([
                f64::from(v.id),
                f64::from(v.sound),
                f64::from(v.time),
                f64::from(v.gain),
                f64::from(v.pan),
                f64::from(v.pitch * v.chance),
                f64::from(kind),
            ]);
        }
        for (e, sound) in s.began.drain(..) {
            s.list.extend([f64::from(e), f64::from(sound)]);
        }
        &s.list
    }

    /// Stops a voice, in so many seconds.
    pub(crate) fn stop_sound(&mut self, id: u32, fade: f32) {
        let dt = self.dt;
        if let Some(v) = self.sounds.voice_mut(id) {
            v.end(fade, dt);
        }
    }

    /// Stops every voice that a sound has (or all sounds but the music and
    /// the ambience), in so many seconds.
    pub(crate) fn stop_sounds(&mut self, sound: Option<AssetHandle>, fade: f32) {
        let dt = self.dt;
        for v in &mut self.sounds.voices {
            let named = match sound {
                Some(s) => v.sound == s,
                None => matches!(v.role, Role::Free | Role::Source),
            };
            if named {
                v.end(fade, dt);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::{Engine, NoRules};
    use crate::input::RawInput;
    use crate::project;
    use alloc::boxed::Box;
    use alloc::format;
    use alloc::string::String;

    /// A project with two scenes, in which `entities` are in the first one.
    fn project_with(entities: &str, scene_sound: &str) -> String {
        format!(
            r#"{{"schemaVersion":2,"engineVersion":"0.1.0","id":"ears","name":"Ears","kind":"hybrid",
            "settings":{{"simulation":{{"fixedStepHz":60,"maxStepsPerFrame":5,"seed":7}},
              "render2d":{{"virtualWidth":320,"virtualHeight":224}},"render3d":"authentic-3d-retro"}},
            "assets":[
              {{"id":"hit","kind":"sound","source":"assets/hit.wav","seconds":0.5}},
              {{"id":"fire","kind":"sound","source":"assets/fire.wav","seconds":2,"loop":true,"volume":0.5}},
              {{"id":"theme","kind":"sound","source":"assets/theme.mp3","seconds":3,"group":"music","loopFrom":1}},
              {{"id":"battle","kind":"sound","source":"builtin:tune","group":"music","tune":{{"tempo":120,
                "instruments":{{"lead":{{"layers":[{{"wave":"square"}}]}}}},
                "tracks":[{{"instrument":"lead","notes":["C4 . Eb4 - | Bd4,G4! . x ."]}}]}}}},
              {{"id":"blip","kind":"sound","source":"builtin:tone","vary":0.2,"tone":{{"layers":[{{"wave":"sine","fall":0.1}}]}}}}
            ],
            "scenes":[
              {{"id":"one","name":"One","sound":{{{scene_sound}}},"entities":[{entities}]}},
              {{"id":"two","name":"Two","sound":{{"music":"theme"}},"entities":[]}},
              {{"id":"three","name":"Three","sound":{{"music":"battle","echo":{{"seconds":2}}}},"entities":[]}},
              {{"id":"four","name":"Four","entities":[]}}
            ],"entryScene":"one"}}"#
        )
    }

    fn engine(entities: &str, scene_sound: &str) -> Engine {
        let text = project_with(entities, scene_sound);
        let p = project::load(text.as_bytes()).unwrap_or_else(|e| panic!("{e}"));
        Engine::new(p, Box::new(NoRules))
    }

    /// A step in which scripts ask for something, and what they are told.
    fn step_with(e: &mut Engine, requests: &[&str]) -> Vec<String> {
        e.step_begin(RawInput::default());
        let told = requests
            .iter()
            .map(|r| {
                let mut out = String::new();
                e.script_call(r.as_bytes(), &mut out);
                out
            })
            .collect();
        e.step_end();
        told
    }

    fn steps(e: &mut Engine, n: usize) {
        for _ in 0..n {
            e.step(RawInput::default());
        }
    }

    fn names(e: &Engine) -> Vec<&str> {
        let name = |v: &Voice| e.project().asset(v.sound).map_or("", |a| a.id.as_str());
        e.world().sounds.voices().iter().map(name).collect()
    }

    fn gains(e: &Engine) -> Vec<f32> {
        e.world().sounds.voices().iter().map(|v| v.gain).collect()
    }

    const CAMERA: &str = r#"{"id":1,"name":"Camera","components":{"Transform2D":{"position":[160,112]},"Camera2D":{}}}"#;

    #[test]
    fn music_goes_on_from_scene_to_scene_and_over_into_another_one() {
        let mut e = engine("", r#""music":"theme""#);
        assert_eq!(names(&e), ["theme"], "it begins with the scene");
        assert_eq!(gains(&e), [1.0], "and with its first note");
        steps(&mut e, 30);
        let time = e.world().sounds.music().unwrap().time;
        assert!((time - 29.0 / 60.0).abs() < 1.0e-3, "{time}");
        // The same music in the next scene is the same voice.
        step_with(&mut e, &[r#"{"op":"scene","id":"two"}"#]);
        assert_eq!(names(&e), ["theme"]);
        steps(&mut e, 1);
        assert_eq!(gains(&e), [1.0]);
        assert!(e.world().sounds.music().unwrap().time > time);
        // Another one comes while it goes.
        step_with(&mut e, &[r#"{"op":"scene","id":"three"}"#]);
        steps(&mut e, 30);
        assert_eq!(names(&e), ["theme", "battle"]);
        let g = gains(&e);
        assert!(
            (g[0] - 0.5).abs() < 0.03 && (g[1] - 0.5).abs() < 0.03,
            "{g:?}"
        );
        assert_eq!(e.world().sounds.echo().amount, 0.25);
        steps(&mut e, 40);
        assert_eq!(
            (names(&e), gains(&e)),
            (alloc::vec!["battle"], alloc::vec![1.0])
        );
        // A scene without music is silent after a while.
        step_with(&mut e, &[r#"{"op":"scene","id":"four"}"#]);
        steps(&mut e, 61);
        assert!(names(&e).is_empty());
        assert_eq!(e.world().sounds.echo(), Echo::default());
    }

    #[test]
    fn music_that_a_script_names_again_after_a_restart_does_not_stop() {
        let mut e = engine("", "");
        step_with(&mut e, &[r#"{"op":"track","of":"music","name":"theme"}"#]);
        steps(&mut e, 200);
        // It has come to its end and gone on from 1 second.
        let time = e.world().sounds.music().unwrap().time;
        assert!((time - (200.0 / 60.0 - 2.0)).abs() < 1.0e-2, "{time}");
        step_with(&mut e, &[r#"{"op":"scene","reload":true}"#]);
        assert!(e.world().sounds.music().is_none(), "it is about to go");
        // This is what scripts do when the scene begins: before the next step.
        let mut out = String::new();
        e.script_call(br#"{"op":"track","of":"music","name":"theme"}"#, &mut out);
        steps(&mut e, 5);
        assert_eq!(
            (names(&e), gains(&e)),
            (alloc::vec!["theme"], alloc::vec![1.0])
        );
        // Silence.
        step_with(&mut e, &[r#"{"op":"track","of":"music","fade":0}"#]);
        assert!(names(&e).is_empty());
    }

    #[test]
    fn a_source_is_heard_from_its_place() {
        let fire = r#"{"id":2,"name":"Fire","components":{"Transform2D":{"position":[400,112]},"SoundSource":{"sound":"fire","near":100,"far":300}}}"#;
        let mut e = engine(&format!("{CAMERA},{fire}"), "");
        steps(&mut e, 1);
        // 240 away: three quarters of the way to the end, and to the right.
        let v = &e.world().sounds.voices()[0];
        assert!((v.gain - 0.5 * 0.3 * 0.3).abs() < 1.0e-4, "{}", v.gain);
        assert_eq!(v.pan, WIDEST);
        let set = |e: &mut Engine, prop: usize, x: f64| e.script_set(Entity(2), prop, x);
        assert_eq!(set(&mut e, 0, 80.0), 0);
        steps(&mut e, 1);
        let v = &e.world().sounds.voices()[0];
        assert_eq!((v.gain, v.pan), (0.5, -0.5 * WIDEST));
        // Out of reach it takes no voice, and comes back when it is near.
        set(&mut e, 0, 1000.0);
        steps(&mut e, 1);
        assert!(names(&e).is_empty());
        set(&mut e, 0, 160.0);
        steps(&mut e, 1);
        assert_eq!(names(&e), ["fire"]);
        // Its own sound can be put out, made louder, and lit again.
        set(&mut e, 92, 0.0);
        steps(&mut e, 10);
        assert!(names(&e).is_empty());
        set(&mut e, 92, 1.0);
        set(&mut e, 93, 2.0);
        steps(&mut e, 1);
        assert_eq!(gains(&e), [1.0]);
        // Whoever goes takes along what goes on and on.
        step_with(&mut e, &[r#"{"op":"despawn","id":2}"#]);
        steps(&mut e, 10);
        assert!(names(&e).is_empty());
    }

    #[test]
    fn in_3d_the_camera_says_from_which_side_and_how_far() {
        let things = r#"{"id":1,"name":"Camera","components":{"Transform3D":{"position":[0,2,10]},"Camera3D":{}}},
          {"id":2,"name":"Bell","components":{"Transform3D":{"position":[8,2,9]}}}"#;
        let mut e = engine(things, "");
        step_with(
            &mut e,
            &[
                r#"{"op":"sound","name":"hit","entity":2}"#,
                r#"{"op":"sound","name":"hit","at":[-3,2,9],"near":1,"far":5}"#,
            ],
        );
        let v = e.world().sounds.voices();
        // The camera looks along -z: what is at +x is on the right.
        assert!(
            v[0].pan > 0.7 && v[1].pan < -0.7,
            "{} {}",
            v[0].pan,
            v[1].pan
        );
        let near: f32 = (30.0 - 8.0) / 26.0;
        assert!((v[0].gain - near * near).abs() < 1.0e-3, "{}", v[0].gain);
        assert!((v[1].gain - 0.25).abs() < 1.0e-3, "{}", v[1].gain);
    }

    #[test]
    fn a_shot_ends_by_itself_also_when_its_thing_is_gone() {
        let thing = r#"{"id":2,"name":"Pot","components":{"Transform2D":{"position":[160,112]},"SoundSource":{"sound":"hit"}}}"#;
        let mut e = engine(&format!("{CAMERA},{thing}"), "");
        steps(&mut e, 1);
        assert_eq!(names(&e), ["hit"]);
        assert_eq!(e.script_set(Entity(2), 92, 1.0), 0);
        steps(&mut e, 29);
        assert_eq!(names(&e), ["hit"]);
        steps(&mut e, 2);
        assert!(names(&e).is_empty(), "half a second is over");
        assert_eq!(crate::script::get_prop(e.world(), Entity(2), 92), Some(0.0));
        let told = step_with(
            &mut e,
            &[
                r#"{"op":"sound","name":"hit","entity":2}"#,
                r#"{"op":"despawn","id":2}"#,
                r#"{"op":"sounding","name":"hit"}"#,
            ],
        );
        assert_eq!(told[2], r#"{"v":true}"#);
        steps(&mut e, 20);
        assert_eq!(gains(&e), [1.0], "it is heard to its end");
        steps(&mut e, 12);
        assert!(names(&e).is_empty());
    }

    #[test]
    fn many_sounds_at_once_stay_within_limits() {
        let mut e = engine("", r#""music":"theme""#);
        let hit = r#"{"op":"sound","name":"hit"}"#;
        let told = step_with(&mut e, &[hit, hit, hit]);
        assert_eq!(told[2], r#"{"id":0}"#, "twice in a step is enough");
        step_with(&mut e, &[hit, hit]);
        assert_eq!(names(&e).len(), 5);
        // The fifth one lets the first one go.
        step_with(&mut e, &[hit]);
        assert!(e.world().sounds.voices()[1].is_ending());
        // Sounds that go on do not give way, and the music stays.
        let go_on = r#"{"op":"sound","name":"fire","loop":true}"#;
        let mut last = String::new();
        for _ in 0..40 {
            last = step_with(&mut e, &[go_on]).remove(0);
        }
        let v = e.world().sounds.voices();
        assert!(v.len() <= MAX_VOICES);
        assert_eq!(names(&e)[0], "theme");
        assert_ne!(last, "", "every request is answered");
    }

    #[test]
    fn groups_change_their_loudness_softly() {
        let mut e = engine("", r#""music":"theme""#);
        let ask = r#"{"op":"level","group":"music","value":0.5,"fade":1}"#;
        assert_eq!(step_with(&mut e, &[ask]), [r#"{"v":0.5}"#]);
        steps(&mut e, 29);
        assert!((gains(&e)[0] - 0.75).abs() < 0.01, "{:?}", gains(&e));
        steps(&mut e, 40);
        assert_eq!(gains(&e), [0.5]);
        step_with(&mut e, &[r#"{"op":"level","group":"music","value":1}"#]);
        assert_eq!(gains(&e), [1.0]);
        let told = step_with(
            &mut e,
            &[
                r#"{"op":"level","group":"musik"}"#,
                r#"{"op":"level","group":"music","value":3}"#,
                r#"{"op":"sound","name":"Camera"}"#,
                r#"{"op":"sound","name":"hit","volume":9}"#,
                r#"{"op":"sound","name":"hit","at":[0,0],"near":5,"far":2}"#,
                r#"{"op":"voice","id":999}"#,
            ],
        );
        assert!(
            told[..5].iter().all(|t| t.starts_with("{\"e\":")),
            "{told:?}"
        );
        assert_eq!(told[5], r#"{"playing":false}"#);
    }

    #[test]
    fn sounds_go_with_animation_and_story_events() {
        let things = r#"{"id":2,"name":"Hero","components":{"Transform2D":{"position":[160,112]},
            "AnimationPlayer":{"clip":"swing","clips":{"swing":{"duration":0.5,"loop":false,"tracks":[{"property":"position.y","keys":[[0,0],[0.5,0]]}],"events":[{"time":0.25,"name":"slash"}]}}},
            "SoundSource":{"on":{"slash":"hit","open":"blip"}}}}"#;
        let mut e = engine(&format!("{CAMERA},{things}"), "");
        steps(&mut e, 14);
        assert!(names(&e).is_empty());
        steps(&mut e, 2);
        assert_eq!(names(&e), ["hit"]);
        // The list says what began, for whom.
        let list = e.take_sounds().to_vec();
        assert_eq!(list[..2], [1.0, 1.0]);
        assert_eq!(list[4 + 7..], [2.0, 1.0]);
        assert_eq!(e.take_sounds()[1], 0.0, "and says it once");
    }

    #[test]
    fn sounds_do_not_count_in_the_state() {
        let quiet =
            format!(r#"{CAMERA},{{"id":2,"name":"Fire","components":{{"Transform2D":{{}}}}}}"#);
        let loud = format!(
            r#"{CAMERA},{{"id":2,"name":"Fire","components":{{"Transform2D":{{}},"SoundSource":{{"sound":"fire"}}}}}}"#
        );
        let mut a = engine(&quiet, "");
        let mut b = engine(&loud, r#""music":"theme""#);
        for _ in 0..30 {
            step_with(&mut a, &[]);
            step_with(&mut b, &[r#"{"op":"sound","name":"blip"}"#]);
        }
        assert_eq!(a.state_hash(), b.state_hash());
        assert!(a.take_sounds().is_empty(), "nothing to say in a quiet game");
        assert!(!b.take_sounds().is_empty());
        // The chance in a pitch is its own, and the same in every run.
        let mut c = engine(&loud, r#""music":"theme""#);
        for _ in 0..30 {
            step_with(&mut c, &[r#"{"op":"sound","name":"blip"}"#]);
        }
        b.step_begin(RawInput::default());
        b.step_end();
        steps(&mut c, 1);
        c.take_sounds();
        assert_eq!(b.take_sounds(), c.take_sounds());
        let rates: Vec<f32> = b.world().sounds.voices().iter().map(|v| v.chance).collect();
        assert!(rates.iter().any(|r| *r > 1.01) || rates.iter().any(|r| *r < 0.99));
        assert!(rates.iter().all(|r| (0.8..=1.2).contains(r)));
    }

    #[test]
    fn recipes_say_how_long_they_are_and_what_is_wrong() {
        let p = project::load(project_with("", "").as_bytes()).unwrap();
        let seconds = |id: &str| p.sound(p.asset_handle(id).unwrap()).unwrap().seconds;
        // Eight steps of an eighth of a second each.
        assert_eq!(seconds("battle"), 1.0);
        assert!((seconds("blip") - 0.105).abs() < 1.0e-6);
        let wrong = |from: &str, to: &str| {
            let text = project_with("", "");
            assert!(text.contains(from), "{from}");
            let e = project::load(text.replace(from, to).as_bytes());
            format!("{}", e.expect_err(to))
        };
        for (from, to, message) in [
            (
                "Eb4",
                "Hb4",
                "/assets/3/tune/tracks/0/notes/0: \"Hb4\" is not a note",
            ),
            ("Bd4,G4!", "C4,D4,E4,F4,G4,A4,B4", "is not a note"),
            (
                r#""instrument":"lead""#,
                r#""instrument":"harp""#,
                "instrument \"harp\" does not exist",
            ),
            (r#""wave":"sine""#, r#""wave":"cosine""#, "must be one of"),
            (
                r#","seconds":0.5"#,
                "",
                "must have required property 'seconds'",
            ),
            (
                "assets/hit.wav",
                "assets/hit.flac",
                "must be a sound of the project",
            ),
            (
                r#""loopFrom":1"#,
                r#""loopFrom":3"#,
                "must be before the end",
            ),
            (
                r#""kind":"sound","source":"assets/hit.wav""#,
                r#""kind":"mesh","source":"builtin:cube""#,
                "only sounds have seconds",
            ),
            (
                r#""source":"builtin:tune""#,
                r#""source":"builtin:tone""#,
                "go together",
            ),
            (
                r#""tempo":120"#,
                r#""tempo":5"#,
                "must be between 20 and 400",
            ),
        ] {
            let said = wrong(from, to);
            assert!(said.contains(message), "{to}: {said}");
        }
    }
}
