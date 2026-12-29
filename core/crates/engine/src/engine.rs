//! The engine: a loaded project, its world, the game rules and the packet
//! builder, stepped at a fixed rate.
//!
//! One fixed step runs, in order:
//! 1. input latch (pressed/released edges from the new snapshot);
//!    while a cinematic plays it comes here, in place of 2, 3 and 6;
//! 2. dialogues, which may use up presses before anything else sees them;
//! 3. character controllers (movement and collision against solids);
//! 4. animation clocks (sprite frames, keyframe offsets, animation events);
//! 5. world transforms (hierarchy);
//! 6. trigger detection (enter/exit events);
//! 7. game rules, which see the step's events (dialogue events first, then
//!    animation events, both by entity ID, then trigger events, by entity
//!    pair) and may change any component;
//! 8. animation offsets and world transforms again, then cameras, then what
//!    there is to hear (sounds that go with the step's events begin before 7);
//! 9. the game is saved, if a dialogue or the rules asked for that;
//! 10. a pending scene change, if they asked for one.
//!
//! The order is part of the determinism contract: the same project, seed and
//! input sequence give the same state hash after every step, natively and in
//! WebAssembly.

use crate::hash::Fnv64;
use crate::input::RawInput;
use crate::packet::{Look, PacketBuilder};
use crate::project::Project;
use crate::save::{Record, Saved};
use crate::vars::Keep;
use crate::world::{Event, SaveRequest, SceneRequest, World};
use alloc::boxed::Box;
use alloc::rc::Rc;
use alloc::string::String;
use alloc::vec::Vec;
use core::fmt::Write;
use retro32_frame_packet::WriteError;

/// Game-specific logic, run once per step after collision. Phase 2 games
/// implement this in Rust (`retro32-samples`); Phase 3 replaces it with scripts.
pub trait Rules {
    /// Called after every scene load (including reloads).
    fn start(&mut self, project: &Project, world: &mut World);
    /// Called once per fixed step with that step's events.
    fn update(&mut self, project: &Project, world: &mut World, events: &[Event]);
    /// Feeds all rule state that affects later steps into the state hash.
    fn hash(&self, h: &mut Fnv64);
    /// Adds game-specific fields to the status object hosts and tests read.
    fn status(&self, world: &World, out: &mut Status);
}

/// Rules for projects without game logic: the world just runs.
pub struct NoRules;

impl Rules for NoRules {
    fn start(&mut self, _: &Project, _: &mut World) {}
    fn update(&mut self, _: &Project, _: &mut World, _: &[Event]) {}
    fn hash(&self, _: &mut Fnv64) {}
    fn status(&self, _: &World, _: &mut Status) {}
}

/// Writer for the flat JSON status object.
pub struct Status {
    buf: String,
}

impl Status {
    fn new() -> Status {
        Status {
            buf: String::from("{"),
        }
    }
    fn key(&mut self, key: &str) {
        if self.buf.len() > 1 {
            self.buf.push(',');
        }
        self.string(key);
        self.buf.push(':');
    }
    fn string(&mut self, s: &str) {
        crate::json::write_string(&mut self.buf, s);
    }
    pub fn int(&mut self, key: &str, v: i64) {
        self.key(key);
        let _ = write!(self.buf, "{v}");
    }
    /// Non-finite numbers are written as `null`.
    pub fn num(&mut self, key: &str, v: f32) {
        self.key(key);
        if v.is_finite() {
            let _ = write!(self.buf, "{v}");
        } else {
            self.buf.push_str("null");
        }
    }
    /// A double, as script variables hold them; non-finite becomes `null`.
    pub fn num64(&mut self, key: &str, v: f64) {
        self.key(key);
        crate::json::write_f64(&mut self.buf, v);
    }
    pub fn nums64(&mut self, key: &str, values: &[f64]) {
        self.key(key);
        self.buf.push('[');
        for (i, v) in values.iter().enumerate() {
            if i > 0 {
                self.buf.push(',');
            }
            crate::json::write_f64(&mut self.buf, *v);
        }
        self.buf.push(']');
    }
    pub fn boolean(&mut self, key: &str, v: bool) {
        self.key(key);
        self.buf.push_str(if v { "true" } else { "false" });
    }
    pub fn text(&mut self, key: &str, v: &str) {
        self.key(key);
        self.string(v);
    }
    pub fn nums(&mut self, key: &str, values: &[f32]) {
        self.key(key);
        self.buf.push('[');
        for (i, v) in values.iter().enumerate() {
            if i > 0 {
                self.buf.push(',');
            }
            if v.is_finite() {
                let _ = write!(self.buf, "{v}");
            } else {
                self.buf.push_str("null");
            }
        }
        self.buf.push(']');
    }
    fn finish(mut self) -> String {
        self.buf.push('}');
        self.buf
    }
}

pub struct Engine {
    project: Project,
    world: World,
    rules: Box<dyn Rules>,
    builder: PacketBuilder,
    events: Vec<Event>,
    /// A saved game from before this one began. It is kept until this one
    /// saves, and nothing in this game can see it.
    older: Option<Rc<Saved>>,
    /// What is to be kept is another thing than when the host took it last.
    unwritten: bool,
    /// The step from which on a variable that is always kept is written again.
    write_from: u64,
}

impl Engine {
    /// Creates the world and loads the project's entry scene.
    pub fn new(project: Project, rules: Box<dyn Rules>) -> Engine {
        let world = World::new(&project);
        let mut engine = Engine {
            project,
            world,
            rules,
            builder: PacketBuilder::new(),
            events: Vec::new(),
            older: None,
            unwritten: false,
            write_from: 0,
        };
        engine.begin(Record::default(), false);
        engine
    }

    /// Begins a game with what was kept of earlier ones: where it was saved
    /// with `go_on`, and else (or when nothing was saved) from the start.
    /// Returns whether it goes on.
    pub fn begin(&mut self, record: Record, go_on: bool) -> bool {
        self.world = World::new(&self.project);
        self.events.clear();
        self.unwritten = false;
        self.write_from = 0;
        self.older = record.saved;
        let w = &mut self.world;
        for (name, value) in record.kept {
            // They were checked when they were read.
            let done = w.vars.set(&name, value);
            debug_assert!(done.is_ok(), "{name}: {done:?}");
        }
        w.vars.take_news();
        let saved = self.older.take_if(|_| go_on);
        if let Some(saved) = &saved {
            w.go_back(&self.project, saved);
        } else {
            w.load_scene(&self.project, self.project.entry_scene);
        }
        let goes_on = saved.is_some();
        w.saved = saved;
        self.project.progress.follow(&mut w.vars);
        self.rules.start(&self.project, w);
        goes_on
    }

    pub fn project(&self) -> &Project {
        &self.project
    }

    pub fn world(&self) -> &World {
        &self.world
    }

    /// Events of the most recent step.
    pub fn events(&self) -> &[Event] {
        &self.events
    }

    /// Advances the simulation by one fixed step.
    pub fn step(&mut self, input: RawInput) {
        self.step_begin(input);
        self.rules
            .update(&self.project, &mut self.world, &self.events);
        self.step_end();
    }

    /// First half of a step: input, dialogues, controllers, animation clocks
    /// and triggers. [`Engine::events`] now lists this step's events. Gameplay
    /// code (rules or scripts) may change the world until [`Engine::step_end`].
    pub fn step_begin(&mut self, input: RawInput) {
        let w = &mut self.world;
        // Nobody plays while a scene goes.
        let input = if w.leaving.is_some() {
            RawInput::default()
        } else {
            input
        };
        w.begin_step(input);
        self.events.clear();
        let (films, skipped) = w.run_film(&self.project, &mut self.events);
        if films {
            w.update_world_transforms();
            if !skipped {
                w.start_event_sounds(&self.project, &self.events);
            }
            return;
        }
        w.run_dialogues(&self.project, &mut self.events);
        w.run_controllers();
        w.run_animation(&mut self.events);
        w.update_world_transforms();
        w.detect_triggers(&mut self.events);
        w.start_event_sounds(&self.project, &self.events);
    }

    /// Second half of a step: animation offsets, transforms and cameras for
    /// whatever gameplay code changed, then the tick, then the game is saved
    /// if somebody asked for it, then a pending scene change. Returns true
    /// when a scene was (re)loaded, so a script host knows to start its
    /// scripts again.
    pub fn step_end(&mut self) -> bool {
        let w = &mut self.world;
        // Gameplay code may have started clips or spawned animated entities.
        w.sample_animations();
        w.update_world_transforms();
        w.update_cameras(&self.project);
        w.run_particles();
        w.run_trails();
        w.run_sounds(&self.project);
        // Before the game is saved, so that a save has what this step has done.
        self.project.progress.follow(&mut w.vars);
        w.tick += 1;
        if core::mem::take(&mut w.forget) {
            self.older = None;
            self.unwritten = true;
        }
        if let Some(ask) = w.take_save_request() {
            self.save(ask);
        }
        self.look_for_news();
        let w = &mut self.world;
        match w.leave(&self.project) {
            None => return false,
            Some(SceneRequest::Load(i, at)) if i < self.project.scenes.len() => {
                w.enter_scene(&self.project, i, at);
            }
            Some(SceneRequest::Reload) => {
                w.enter_scene(&self.project, w.scene(), w.entered.clone());
            }
            Some(SceneRequest::Saved) if w.saved.is_some() => {
                if let Some(saved) = w.saved.clone() {
                    w.go_back(&self.project, &saved);
                }
            }
            Some(SceneRequest::New) => {
                w.begin_anew(&self.project);
                self.project.progress.follow(&mut w.vars);
            }
            Some(_) => return false,
        }
        w.arrive(&self.project);
        self.rules.start(&self.project, w);
        true
    }

    /// Makes a saved game of what there is now.
    fn save(&mut self, ask: SaveRequest) {
        let w = &mut self.world;
        let Some(scene) = self.project.scenes.get(w.scene()) else {
            return;
        };
        let [music, ambience] = w.sounds.other_than(&scene.sound);
        // Only what the scene has itself is there when it begins again.
        let stays = |name: &Rc<str>| scene.entities.iter().any(|e| e.name == **name);
        w.saved = Some(Rc::new(Saved {
            scene: w.scene(),
            point: ask.at.filter(stays).or_else(|| w.entered.clone()),
            vars: w.vars.kept(Keep::Saved),
            states: w.vars.states().to_vec(),
            talk: ask.talk,
            music,
            ambience,
            steps: w.steps_played(),
        }));
        self.older = None;
        self.unwritten = true;
    }

    /// Notes when a variable that is always kept has changed, but not in
    /// every step: a host has to store what comes of it.
    fn look_for_news(&mut self) {
        let vars = &mut self.world.vars;
        if self.unwritten || (vars.has_news() && self.world.tick >= self.write_from) {
            vars.take_news();
            self.unwritten = true;
            let second = u64::from(self.project.simulation.fixed_step_hz);
            self.write_from = self.world.tick + second;
        }
    }

    /// The text of what is to be kept when the game ends, if it has changed
    /// since this was asked last. It is an error with the length of the text
    /// when that is more than hosts keep.
    pub fn take_record(&mut self) -> Option<Result<String, usize>> {
        if !core::mem::take(&mut self.unwritten) {
            return None;
        }
        let record = Record {
            kept: self.world.vars.kept(Keep::Always),
            saved: self.world.saved.clone().or_else(|| self.older.clone()),
        };
        Some(record.write(&self.project))
    }

    /// Shows second `t` of a cinematic, in its scene as it is when a new game
    /// comes there: for whoever works on it. False when there is none with
    /// this number.
    pub fn show_cinematic(&mut self, index: usize, t: f32) -> bool {
        let Some(c) = self.project.cinematics.get(index) else {
            return false;
        };
        self.world = World::new(&self.project);
        self.events.clear();
        let w = &mut self.world;
        w.no_opening = true;
        w.load_scene(&self.project, c.scene);
        w.go_to_moment(&self.project, index, t);
        w.sample_animations();
        w.update_world_transforms();
        w.update_cameras(&self.project);
        w.stand_still();
        true
    }

    /// Mutable access for the script call interface.
    pub(crate) fn parts_mut(&mut self) -> (&Project, &mut World, &[Event]) {
        (&self.project, &mut self.world, &self.events)
    }

    /// Frame packet for the current state, blended `alpha` of the way from
    /// the previous step (render-only).
    pub fn build_packet(&mut self, alpha: f32) -> Result<&[u8], WriteError> {
        self.builder.build(&self.project, &self.world, alpha, None)
    }

    /// How near the fine version of a thing is drawn (see
    /// [`crate::packet::PacketBuilder::set_near`]); no part of the game's state.
    pub fn set_near(&mut self, near: f32) {
        self.builder.set_near(near);
    }

    /// Frame packet for the current state with the tiles that `look` shows,
    /// for a host that puts its own camera into the packet.
    pub fn build_packet_for(&mut self, look: Look) -> Result<&[u8], WriteError> {
        self.builder
            .build(&self.project, &self.world, 1.0, Some(look))
    }

    /// What there is to hear after the last step (`World::take_sounds`).
    pub fn take_sounds(&mut self) -> &[f64] {
        self.world.take_sounds(&self.project)
    }

    /// Whether the last packet had to leave tiles out, because more were in
    /// view than a frame can hold.
    pub fn left_out(&self) -> bool {
        self.builder.left_out
    }

    /// Hash of the complete simulation state (world, script variables and rules).
    pub fn state_hash(&self) -> u64 {
        let mut h = Fnv64::new();
        self.world.hash_state(&mut h);
        self.world.vars.write_hash(&mut h);
        self.world.hash_saved(&mut h);
        self.rules.hash(&mut h);
        h.finish()
    }

    /// Hash of the entities and their components alone. Equal for a game
    /// run by Rust rules and the same game run by scripts.
    pub fn world_hash(&self) -> u64 {
        let mut h = Fnv64::new();
        self.world.hash_state(&mut h);
        h.finish()
    }

    /// Flat JSON object: tick, scene id, then the rules' fields.
    pub fn status_json(&self) -> String {
        let mut s = Status::new();
        s.int("tick", i64::try_from(self.world.tick).unwrap_or(i64::MAX));
        let scene = self
            .project
            .scenes
            .get(self.world.scene())
            .map_or("", |sc| sc.id.as_str());
        s.text("scene", scene);
        self.rules.status(&self.world, &mut s);
        self.world.vars.write_status(&mut s);
        // No variable has a ":" in its name.
        for (i, state) in self.world.vars.states().iter().enumerate() {
            let key = alloc::format!("progress:{}", self.project.progress.id(i));
            s.text(&key, state.name());
        }
        s.finish()
    }
}
