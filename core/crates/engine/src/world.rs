//! The world: live entities, their components and the per-scene state the
//! fixed-step simulation works on.
//!
//! A world is built from one `SceneDef` at a time. Systems (controllers,
//! collision, animation, cameras) live in their own modules as further
//! `impl World` blocks; `Engine` runs them in a fixed order every step.
//!
//! Hierarchy: an entity may have a parent with the same transform kind. World
//! transforms are recomputed parents-first (depth order, then ID). Composition
//! is translation, rotation and scale applied separately (no shear): a
//! child's world position is the parent's position plus the child's position
//! scaled and rotated by the parent.

use crate::bodies;
use crate::body::{Body3D, Stamps};
use crate::cinematic::{Film, Tremor};
use crate::components::*;
use crate::ecs::{Entity, Store};
use crate::hash::Fnv64;
use crate::input::{InputState, mask};
use crate::look::{Effects, Fade};
use crate::math::{self, Quat, Vec2, Vec3};
use crate::particles::{Emitter, Particles};
use crate::project::{ComponentDefs, Environment, Project, StartTime};
use crate::rng::{Pcg32, WORLD_STREAM};
use crate::save::Saved;
use crate::sort;
use crate::sound::{SoundSource, Sounds, Track};
use crate::story::{DialoguePlayer, Talk};
use crate::text::Text2D;
use crate::tiles::{MAX_CHANGED_CHUNKS, Parallax2D, SetError, Tilemap2D};
use crate::trail::{Paths, Trail};
use crate::vars::Vars;
use alloc::rc::Rc;
use alloc::string::String;
use alloc::vec;
use alloc::vec::Vec;

/// Most entities alive at once. A script that spawns in a loop stops here.
pub const MAX_LIVE_ENTITIES: usize = 20_000;
/// Most entities one fixed step may spawn (scripts and rules together).
pub const MAX_SPAWNS_PER_STEP: u32 = 1_000;

/// `World::with_tag` returns at most this many entities.
pub const MAX_TAG_RESULTS: usize = 8192;

/// Interned tag name, valid for the current scene.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Tag(pub u32);

/// Something that happened during a step, delivered to game rules.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Event {
    /// The story that a dialogue player plays came to an event
    /// ([`crate::Project::marker_name`] gives the name).
    Dialogue(Entity, Marker),
    /// A dialogue came to its end. The number is the place in the story where
    /// it ended ([`crate::Project::dialogue_at`] gives the dialogue).
    DialogueEnd(Entity, u32),
    /// A sprite or keyframe clip of the entity reached one of its authored
    /// events ([`crate::Project::marker_name`] gives the name).
    Marker(Entity, Marker),
    /// The entity's non-looping sprite clip finished and stopped.
    SpriteFinished(Entity),
    /// The entity's non-looping keyframe clip finished and stopped.
    AnimationFinished(Entity),
    /// Two colliders started overlapping (at least one is a trigger). `a < b`.
    TriggerEnter(Entity, Entity),
    /// Two colliders stopped overlapping. Not sent when an entity is despawned.
    TriggerExit(Entity, Entity),
    /// A cinematic came to an event. The number is its place in
    /// [`Project::cinematics`].
    Cinematic(u32, Marker),
    /// A cinematic came to its end, or was skipped.
    CinematicEnd(u32),
}

impl Event {
    /// The other entity of a trigger event, if `e` takes part in it.
    pub fn other(&self, e: Entity) -> Option<Entity> {
        let (a, b) = match *self {
            Event::TriggerEnter(a, b) | Event::TriggerExit(a, b) => (a, b),
            Event::Dialogue(..)
            | Event::DialogueEnd(..)
            | Event::Marker(..)
            | Event::SpriteFinished(_)
            | Event::AnimationFinished(_)
            | Event::Cinematic(..)
            | Event::CinematicEnd(_) => return None,
        };
        if a == e {
            Some(b)
        } else if b == e {
            Some(a)
        } else {
            None
        }
    }
    pub fn is_enter(&self) -> bool {
        matches!(self, Event::TriggerEnter(..))
    }
    /// The entity a dialogue or animation event is about, or the lower-ID
    /// entity of a trigger pair. A cinematic is about no entity.
    pub fn entity(&self) -> Entity {
        match *self {
            Event::Dialogue(e, _)
            | Event::DialogueEnd(e, _)
            | Event::Marker(e, _)
            | Event::SpriteFinished(e)
            | Event::AnimationFinished(e) => e,
            Event::TriggerEnter(a, _) | Event::TriggerExit(a, _) => a,
            // Nobody has this number.
            Event::Cinematic(..) | Event::CinematicEnd(_) => Entity(0),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SceneRequest {
    /// Another scene, and the thing in it at which the player comes in.
    Load(usize, Option<Rc<str>>),
    /// The same scene again, entered as it was.
    Reload,
    /// Back to the saved game.
    Saved,
    /// A new game, from the entry scene on.
    New,
}

/// Somebody wants the game to be saved.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct SaveRequest {
    /// The thing at which it goes on; without one, where the scene was entered.
    pub at: Option<Rc<str>>,
    pub talk: Option<Talk>,
}

/// Half of the way from one scene to another.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Half {
    pub left: u32,
    total: u32,
    color: u32,
}

impl Half {
    fn of(fade: &Fade, dt: f32) -> Option<Half> {
        let total = math::round(fade.seconds * 0.5 / dt) as u32;
        (total > 0).then_some(Half {
            left: total,
            total,
            color: fade.color,
        })
    }

    fn next(self) -> Option<Half> {
        (self.left > 1).then(|| Half {
            left: self.left - 1,
            ..self
        })
    }

    /// How much of it is left.
    fn part(&self, alpha: f32) -> f32 {
        let left = self.left as f32 + 1.0 - alpha;
        math::clamp(left / self.total as f32, 0.0, 1.0)
    }
}

/// What the active 2D camera shows: the world point at the view centre.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View2D {
    pub centre: Vec2,
    pub zoom: f32,
    pub rotation: f32,
}

/// Where the active 3D camera is and what it looks at.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View3D {
    pub eye: Vec3,
    pub target: Vec3,
    pub fov_y: f32,
    pub near: f32,
    pub far: f32,
    /// How far it leans to one side, in radians.
    pub roll: f32,
}

pub struct World {
    /// Fixed steps since the world was created (not reset by scene loads).
    pub tick: u64,
    /// Seconds per fixed step.
    pub dt: f32,
    pub rng: Pcg32,
    pub input: InputState,
    pub(crate) button_mask: u32,
    /// The buttons that a press of the pointer holds down.
    pub(crate) pointer_buttons: u32,
    pub(crate) jump_button: u32,
    /// The buttons that go on with a dialogue.
    pub(crate) talk_buttons: u32,
    pub(crate) scene: usize,
    pub environment: Environment,
    /// Of the look of the scene, what scripts can change. Not hashed.
    pub effects: Effects,
    pub(crate) entities: Vec<Entity>,
    pub(crate) next_id: u32,
    /// Entities spawned since the step began (or the scene loaded).
    spawned_this_step: u32,
    /// Game variables written by scripts; they persist across scene loads.
    pub vars: Vars,
    pub(crate) names: Store<String>,
    pub(crate) parents: Store<Entity>,
    pub(crate) tags: Store<Vec<Tag>>,
    /// Tag names of the current scene, sorted; a `Tag` is an index here.
    pub(crate) tag_names: Vec<String>,
    pub(crate) order: Vec<Entity>,
    order_dirty: bool,
    /// The parallax layer that carries an entity: itself or the nearest one
    /// above it. Worked out with `order`.
    pub(crate) carriers: Store<Entity>,

    pub transform2d: Store<Transform2D>,
    pub transform3d: Store<Transform3D>,
    pub sprite: Store<SpriteRenderer>,
    pub sprite_animator: Store<SpriteAnimator>,
    pub tilemap: Store<Tilemap2D>,
    pub text: Store<Text2D>,
    pub dialogue: Store<DialoguePlayer>,
    /// Colours laid over sprites and texts by the dialogues, worked out anew
    /// in every step.
    pub(crate) shades: Store<u32>,
    /// Only how things are drawn, so not hashed.
    pub parallax: Store<Parallax2D>,
    pub camera2d: Store<Camera2D>,
    pub collider2d: Store<Collider2D>,
    pub controller2d: Store<CharacterController2D>,
    pub mesh: Store<MeshRenderer>,
    pub camera3d: Store<Camera3D>,
    pub light: Store<Light>,
    pub emitter: Store<Emitter>,
    pub trail: Store<Trail>,
    /// Where the trails were. Only to be seen, so not hashed.
    pub(crate) trail_paths: Paths,
    /// What the emitters have let go of. Only to be seen, so not hashed.
    pub(crate) particles: Particles,
    pub collider3d: Store<Collider3D>,
    pub body3d: Store<Body3D>,
    /// When a loose or solid thing was put somewhere. Only for Jolt, so not hashed.
    pub(crate) stamps: Stamps,
    pub controller3d: Store<CharacterController3D>,
    pub animation: Store<AnimationPlayer>,
    pub bone: Store<Bone>,
    /// Scripts attached to entities. Not hashed: the script host owns them.
    pub scripts: Store<ScriptRef>,
    /// Who can be heard, and what is heard. Not hashed (see `sound`).
    pub sound: Store<SoundSource>,
    pub sounds: Sounds,

    pub(crate) anim_offsets: Store<AnimOffsets>,
    /// Whom the clips of a player move: one entry for each of its `targets`,
    /// found again whenever an entity comes or goes.
    pub(crate) moved: Store<Vec<Option<Entity>>>,
    /// The bones of each mesh that bends, in the order of its joints. A mesh
    /// whose bones are not all there is not drawn, and has none here.
    pub(crate) bent: Store<Vec<Entity>>,
    pub(crate) world2d: Store<Transform2D>,
    pub(crate) prev2d: Store<Transform2D>,
    pub(crate) world3d: Store<Transform3D>,
    pub(crate) prev3d: Store<Transform3D>,
    /// Entities drawn at their current transform this step, without interpolation.
    pub(crate) no_interp: Vec<Entity>,
    /// Overlapping collider pairs (at least one trigger), sorted.
    pub(crate) pairs: Vec<(Entity, Entity)>,
    /// Steps in which trigger detection stopped at
    /// `physics::MAX_TRIGGER_PAIRS` pairs (diagnostics; the pairs themselves
    /// are simulation state and hashed).
    pub trigger_overflow_steps: u64,
    pub(crate) view2d: Option<View2D>,
    pub(crate) prev_view2d: Option<View2D>,
    pub(crate) view3d: Option<View3D>,
    pub(crate) prev_view3d: Option<View3D>,
    /// The cinematic that plays. The game waits for it.
    pub(crate) film: Option<Film>,
    /// Somebody wants to skip it.
    pub(crate) skipping: bool,
    /// Scenes do not begin with their cinematics: somebody looks at another
    /// moment.
    pub(crate) no_opening: bool,
    /// The view jumps in this step.
    pub(crate) cut: bool,
    pub(crate) tremor: Option<Tremor>,
    request: Option<SceneRequest>,
    /// The scene that goes, and what comes after it.
    pub(crate) leaving: Option<(Half, SceneRequest)>,
    /// The scene that has just come. Only to be seen, so not hashed.
    arriving: Option<Half>,
    /// The thing at which the player came into this scene.
    pub(crate) entered: Option<Rc<str>>,
    /// The game that was saved last, or gone on with.
    pub(crate) saved: Option<Rc<Saved>>,
    save_request: Option<SaveRequest>,
    /// Somebody wants the saved game to be forgotten.
    pub(crate) forget: bool,
    /// Steps that were played before the world had taken `counted_from` of them.
    steps_before: u64,
    counted_from: u64,
}

impl World {
    /// An empty world for `project`. Call [`World::load_scene`] next.
    pub fn new(project: &Project) -> World {
        let button_mask = match project.actions.iter().filter(|a| !a.axis).count() {
            32.. => u32::MAX,
            n => (1u32 << n) - 1,
        };
        // Any button will do in a game that has none of these.
        let talk = ["confirm", "interact", "jump"]
            .iter()
            .fold(0, |all, name| all | mask(project.button_bit(name)));
        World {
            tick: 0,
            dt: 1.0 / project.simulation.fixed_step_hz as f32,
            rng: Pcg32::new(u64::from(project.simulation.seed), WORLD_STREAM),
            input: InputState::default(),
            button_mask,
            pointer_buttons: project.pointer_buttons,
            jump_button: mask(project.button_bit("jump")),
            talk_buttons: if talk == 0 { button_mask } else { talk },
            scene: project.entry_scene,
            environment: Environment::default(),
            effects: Effects::default(),
            entities: Vec::new(),
            next_id: 1,
            spawned_this_step: 0,
            vars: project.fresh_vars(),
            names: Store::default(),
            parents: Store::default(),
            tags: Store::default(),
            tag_names: Vec::new(),
            order: Vec::new(),
            order_dirty: false,
            carriers: Store::default(),
            transform2d: Store::default(),
            transform3d: Store::default(),
            sprite: Store::default(),
            sprite_animator: Store::default(),
            tilemap: Store::default(),
            text: Store::default(),
            dialogue: Store::default(),
            shades: Store::default(),
            parallax: Store::default(),
            camera2d: Store::default(),
            collider2d: Store::default(),
            controller2d: Store::default(),
            mesh: Store::default(),
            camera3d: Store::default(),
            light: Store::default(),
            emitter: Store::default(),
            trail: Store::default(),
            trail_paths: Paths::default(),
            body3d: Store::default(),
            stamps: Stamps::default(),
            particles: Particles::new(project.simulation.seed),
            collider3d: Store::default(),
            controller3d: Store::default(),
            animation: Store::default(),
            bone: Store::default(),
            scripts: Store::default(),
            sound: Store::default(),
            sounds: Sounds::default(),
            anim_offsets: Store::default(),
            moved: Store::default(),
            bent: Store::default(),
            world2d: Store::default(),
            prev2d: Store::default(),
            world3d: Store::default(),
            prev3d: Store::default(),
            no_interp: Vec::new(),
            pairs: Vec::new(),
            trigger_overflow_steps: 0,
            view2d: None,
            prev_view2d: None,
            view3d: None,
            prev_view3d: None,
            film: None,
            skipping: false,
            no_opening: false,
            cut: false,
            tremor: None,
            request: None,
            leaving: None,
            arriving: None,
            entered: None,
            saved: None,
            save_request: None,
            forget: false,
            steps_before: 0,
            counted_from: 0,
        }
    }

    /// Replaces the world's contents with scene `index` of `project`. The
    /// tick, the random generator and the input latch carry over.
    pub fn load_scene(&mut self, project: &Project, index: usize) {
        self.enter_scene(project, index, None);
    }

    /// Goes back to a saved game: the variables, the scene and the place in it.
    pub(crate) fn go_back(&mut self, project: &Project, saved: &Saved) {
        self.vars.start_again();
        for (name, value) in &saved.vars {
            // They were checked when they were saved or read.
            let done = self.vars.set(name, value.clone());
            debug_assert!(done.is_ok(), "{name}: {done:?}");
        }
        for (i, state) in saved.states.iter().enumerate() {
            self.vars.set_state(i, *state);
        }
        self.steps_before = saved.steps;
        self.counted_from = self.tick;
        self.build_scene(project, saved.scene, saved.point.clone(), Some(saved));
    }

    /// Begins a new game: every variable as it is at the start, but for those
    /// that are always kept, nothing of the story done, and the entry scene.
    pub(crate) fn begin_anew(&mut self, project: &Project) {
        self.vars.start_again();
        self.steps_before = 0;
        self.counted_from = self.tick;
        self.enter_scene(project, project.entry_scene, None);
    }

    /// Loads a scene, and puts the player at the thing called `at` in it.
    pub(crate) fn enter_scene(&mut self, project: &Project, index: usize, at: Option<Rc<str>>) {
        self.build_scene(project, index, at, None);
    }

    fn build_scene(
        &mut self,
        project: &Project,
        index: usize,
        at: Option<Rc<str>>,
        saved: Option<&Saved>,
    ) {
        self.clear();
        self.entered = None;
        let Some(scene) = project.scenes.get(index) else {
            return;
        };
        self.scene = index;
        self.environment = scene.environment;
        self.effects = scene.look.effects;
        self.particles = Particles::new(project.simulation.seed ^ index as u32);
        // Scene entities may be listed in any order; work in ID order so
        // random start times do not depend on file order.
        let mut defs: Vec<&crate::project::EntityDef> = scene.entities.iter().collect();
        sort::sort_by(&mut defs, |a, b| a.id < b.id);
        // Prefab tags are interned too, so spawned entities can carry them.
        let mut names: Vec<&str> = defs
            .iter()
            .map(|d| &d.components)
            .chain(project.prefabs.iter().map(|p| &p.components))
            .flat_map(|c| c.tags.iter().map(String::as_str))
            .collect();
        sort::sort(&mut names);
        names.dedup();
        self.tag_names = names.into_iter().map(String::from).collect();
        for def in defs {
            let e = Entity(def.id);
            self.entities.push(e);
            self.names.insert(e, def.name.clone());
            if let Some(p) = def.parent {
                self.parents.insert(e, Entity(p));
            }
            self.insert_components(e, &def.components);
        }
        // Spawned IDs keep counting up across scene loads, so an ID handed
        // out by `spawn` never comes back within a session.
        let above_scene = self.entities.last().map_or(1, |e| e.0.saturating_add(1));
        self.next_id = self.next_id.max(above_scene);
        self.order_dirty = true;
        self.spawned_this_step = 0;
        if let Some(name) = at.filter(|name| self.put_player_at(name)) {
            self.entered = Some(name);
        }
        self.hide_hints(project);
        if let Some(talk) = saved.and_then(|s| s.talk.as_ref()) {
            self.resume_talk(talk);
        } else if !self.no_opening {
            self.open_scene(project);
        }
        self.begin_dialogues(project);
        self.sample_animations();
        self.update_world_transforms();
        self.update_cameras(project);
        for _ in 0..Particles::warm_steps(&self.emitter, self.dt) {
            self.run_particles();
        }
        self.stand_still();
        let own = |sound| Track { sound, volume: 1.0 };
        let music = saved.and_then(|s| s.music);
        let ambience = saved.and_then(|s| s.ambience);
        self.begin_scene_sound(
            project,
            scene.sound.echo,
            music.unwrap_or(own(scene.sound.music)),
            ambience.unwrap_or(own(scene.sound.ambience)),
        );
    }

    /// Whom the player moves: the first thing with the tag "player", or else
    /// the only character that there is.
    fn player(&self) -> Option<Entity> {
        let tagged = self.tag("player").map(|t| self.with_tag(t));
        if let Some(first) = tagged.and_then(|all| all.first().copied()) {
            return Some(first);
        }
        let flat = self.controller2d.entities();
        let mut all = flat.chain(self.controller3d.entities());
        all.next().filter(|_| all.next().is_none())
    }

    /// Puts the player at the thing called `name`, and turns a character in
    /// space the way that the thing is turned. False when there is no such thing.
    fn put_player_at(&mut self, name: &str) -> bool {
        let Some(point) = self.find(name) else {
            return false;
        };
        let Some(player) = self.player().filter(|p| *p != point) else {
            return true;
        };
        self.update_world_transforms();
        let above = self.parent(player);
        if let Some(to) = self.world2d.get(point).map(|t| t.position) {
            let frame = above.and_then(|a| self.world2d.get(a).copied());
            let to = frame.map_or(to, |f| {
                let d = (to - f.position).rotate(-f.rotation);
                Vec2::new(d.x / f.scale.x, d.y / f.scale.y)
            });
            if let Some(t) = self.transform2d.get_mut(player)
                && to.x.is_finite()
                && to.y.is_finite()
            {
                t.position = to;
            }
        } else if let Some(at) = self.world3d.get(point).copied() {
            // A character in space has nothing above it.
            if above.is_some() {
                return true;
            }
            if let Some(t) = self.transform3d.get_mut(player) {
                let yaw = at.rotation.heading();
                t.position = at.position;
                t.rotation = Quat::from_yaw(yaw);
                if let Some(c) = self.controller3d.get_mut(player) {
                    c.yaw = yaw;
                }
            }
        }
        true
    }

    /// Adds the components of `c` to entity `e`: tags, sprites (with their
    /// first animation frame), colliders, controllers, scripts, and
    /// animation players, whose random start times draw from the world's
    /// generator.
    fn insert_components(&mut self, e: Entity, c: &ComponentDefs) {
        if !c.tags.is_empty() {
            let tags = c.tags.iter().filter_map(|t| self.tag(t)).collect();
            self.tags.insert(e, tags);
        }
        if let Some(t) = c.transform2d {
            self.transform2d.insert(e, t);
        }
        if let Some(t) = c.transform3d {
            self.transform3d.insert(e, t);
        }
        if let Some(s) = &c.sprite {
            let mut s = s.clone();
            if let Some(a) = &c.sprite_animator {
                if let Some(f) = a.current().and_then(|clip| clip.frames.first()) {
                    s.frame = *f;
                }
                self.sprite_animator.insert(e, a.clone());
            }
            self.sprite.insert(e, s);
        }
        if let Some(v) = &c.tilemap {
            self.tilemap.insert(e, v.clone());
        }
        if let Some(v) = &c.text {
            self.text.insert(e, v.clone());
        }
        if let Some(v) = &c.dialogue {
            self.dialogue.insert(e, v.clone());
        }
        if let Some(v) = c.parallax {
            self.parallax.insert(e, v);
        }
        if let Some(v) = c.camera2d {
            self.camera2d.insert(e, v);
        }
        if let Some(v) = c.collider2d {
            self.collider2d.insert(e, v);
        }
        if let Some(v) = c.controller2d {
            self.controller2d.insert(e, v);
        }
        if let Some(v) = &c.mesh {
            self.mesh.insert(e, v.clone());
        }
        if let Some(v) = c.camera3d {
            self.camera3d.insert(e, v);
        }
        if let Some(v) = c.light {
            self.light.insert(e, v);
        }
        if let Some(v) = c.particles {
            self.emitter.insert(e, v);
        }
        if let Some(v) = c.trail {
            self.trail.insert(e, v);
        }
        if let Some(v) = c.collider3d {
            self.collider3d.insert(e, v);
        }
        if let Some(mut v) = c.controller3d {
            // A character begins facing the way that it was put.
            v.yaw = c.transform3d.map_or(0.0, |t| t.rotation.heading());
            self.controller3d.insert(e, v);
        }
        if let Some((player, start)) = &c.animation {
            let mut player = player.clone();
            let duration = player.current().map_or(0.0, |clip| clip.duration);
            player.time = match *start {
                StartTime::At(t) => t,
                StartTime::Random => self.rng.next_f32() * duration,
            };
            self.animation.insert(e, player);
            self.anim_offsets.insert(e, AnimOffsets::default());
        }
        if let Some(v) = c.bone {
            self.bone.insert(e, v);
        }
        if let Some(v) = c.body3d {
            self.body3d.insert(e, v);
        }
        self.stamp_body(e);
        if let Some(v) = &c.script {
            self.scripts.insert(e, v.clone());
        }
        if let Some(v) = &c.sound {
            self.sound.insert(e, v.clone());
        }
    }

    /// Creates an entity from prefab `index` of `project`, optionally under
    /// `parent`. Returns `None` when the prefab does not exist, the entity
    /// limits are reached, or the parent would not match the prefab's
    /// transform kind.
    pub fn instantiate(
        &mut self,
        project: &Project,
        index: usize,
        parent: Option<Entity>,
    ) -> Option<Entity> {
        let prefab = project.prefabs.get(index)?;
        if let Some(p) = parent {
            let c = &prefab.components;
            let fits = self.is_alive(p)
                && (c.transform2d.is_none() || self.transform2d.contains(p))
                && (c.transform3d.is_none() || self.transform3d.contains(p));
            if !fits || c.controller2d.is_some() || c.controller3d.is_some() || c.body3d.is_some() {
                return None;
            }
        }
        let e = self.spawn(&prefab.name)?;
        if let Some(p) = parent {
            self.parents.insert(e, p);
        }
        self.insert_components(e, &prefab.components);
        Some(e)
    }

    fn clear(&mut self) {
        self.entities.clear();
        self.names.clear();
        self.parents.clear();
        self.tags.clear();
        self.tag_names.clear();
        self.order.clear();
        self.carriers.clear();
        self.transform2d.clear();
        self.transform3d.clear();
        self.sprite.clear();
        self.sprite_animator.clear();
        self.tilemap.clear();
        self.text.clear();
        self.dialogue.clear();
        self.shades.clear();
        self.parallax.clear();
        self.camera2d.clear();
        self.collider2d.clear();
        self.controller2d.clear();
        self.mesh.clear();
        self.camera3d.clear();
        self.light.clear();
        self.emitter.clear();
        self.trail.clear();
        self.trail_paths.clear();
        self.body3d.clear();
        self.stamps.clear();
        self.collider3d.clear();
        self.controller3d.clear();
        self.animation.clear();
        self.bone.clear();
        self.moved.clear();
        self.bent.clear();
        self.scripts.clear();
        self.sound.clear();
        self.anim_offsets.clear();
        self.world2d.clear();
        self.prev2d.clear();
        self.world3d.clear();
        self.prev3d.clear();
        self.no_interp.clear();
        self.pairs.clear();
        self.view2d = None;
        self.prev_view2d = None;
        self.view3d = None;
        self.prev_view3d = None;
        self.film = None;
        self.skipping = false;
        self.cut = false;
        self.tremor = None;
        self.request = None;
        self.leaving = None;
        self.arriving = None;
    }

    // -- Queries ---------------------------------------------------------

    /// Index of the current scene in the project.
    pub fn scene(&self) -> usize {
        self.scene
    }

    /// Live entities in ascending ID order.
    pub fn entities(&self) -> &[Entity] {
        &self.entities
    }

    pub fn is_alive(&self, e: Entity) -> bool {
        self.entities.binary_search(&e).is_ok()
    }

    /// First live entity (lowest ID) with this name.
    pub fn find(&self, name: &str) -> Option<Entity> {
        self.names
            .iter()
            .find(|(_, n)| n.as_str() == name)
            .map(|(e, _)| e)
    }

    pub fn name(&self, e: Entity) -> Option<&str> {
        self.names.get(e).map(String::as_str)
    }

    pub fn parent(&self, e: Entity) -> Option<Entity> {
        self.parents.get(e).copied()
    }

    /// The tag's handle, if any entity in this scene was ever given it.
    pub fn tag(&self, name: &str) -> Option<Tag> {
        self.tag_names
            .binary_search_by(|t| t.as_str().cmp(name))
            .ok()
            .and_then(|i| u32::try_from(i).ok())
            .map(Tag)
    }

    pub fn has_tag(&self, e: Entity, tag: Tag) -> bool {
        self.tags.get(e).is_some_and(|t| t.contains(&tag))
    }

    /// Live entities with `tag`, in ascending ID order (at most
    /// [`MAX_TAG_RESULTS`]).
    pub fn with_tag(&self, tag: Tag) -> Vec<Entity> {
        self.tags
            .iter()
            .filter(|(_, t)| t.contains(&tag))
            .map(|(e, _)| e)
            .take(MAX_TAG_RESULTS)
            .collect()
    }

    /// World-space transform as of the last transform update.
    pub fn world_transform2d(&self, e: Entity) -> Option<Transform2D> {
        self.world2d.get(e).copied()
    }

    pub fn world_transform3d(&self, e: Entity) -> Option<Transform3D> {
        self.world3d.get(e).copied()
    }

    /// The active 2D camera's view after the last step.
    pub fn view2d(&self) -> Option<View2D> {
        self.view2d
    }

    pub fn view3d(&self) -> Option<View3D> {
        self.view3d
    }

    /// Simulated seconds since the world was created.
    pub fn time(&self) -> f64 {
        self.tick as f64 * f64::from(self.dt)
    }

    // -- Commands --------------------------------------------------------

    /// Creates an entity with a fresh ID (above every ID used so far) and no
    /// components. Insert components into the public stores afterwards.
    pub fn spawn(&mut self, name: &str) -> Option<Entity> {
        if self.entities.len() >= MAX_LIVE_ENTITIES || self.spawned_this_step >= MAX_SPAWNS_PER_STEP
        {
            return None;
        }
        let id = self.next_id;
        self.next_id = id.checked_add(1)?;
        let e = Entity(id);
        self.entities.push(e);
        self.names.insert(e, String::from(name));
        self.order_dirty = true;
        self.spawned_this_step += 1;
        Some(e)
    }

    /// Removes `e` and all its descendants. Their IDs are not reused.
    pub fn despawn(&mut self, e: Entity) {
        if !self.is_alive(e) {
            return;
        }
        let mut doomed = self.descendants_and_self(e);
        sort::sort(&mut doomed);
        doomed.dedup();
        self.remove_entities(&doomed);
    }

    /// Removes the entities in `doomed` (sorted) with one pass over each
    /// store, so removing a large subtree stays linear.
    fn remove_entities(&mut self, doomed: &[Entity]) {
        let gone = |e: Entity| doomed.binary_search(&e).is_ok();
        self.entities.retain(|&e| !gone(e));
        self.names.retain(|e| !gone(e));
        self.parents.retain(|e| !gone(e));
        self.tags.retain(|e| !gone(e));
        self.transform2d.retain(|e| !gone(e));
        self.transform3d.retain(|e| !gone(e));
        self.sprite.retain(|e| !gone(e));
        self.sprite_animator.retain(|e| !gone(e));
        self.tilemap.retain(|e| !gone(e));
        self.text.retain(|e| !gone(e));
        self.dialogue.retain(|e| !gone(e));
        self.shades.retain(|e| !gone(e));
        self.parallax.retain(|e| !gone(e));
        self.camera2d.retain(|e| !gone(e));
        self.collider2d.retain(|e| !gone(e));
        self.controller2d.retain(|e| !gone(e));
        self.mesh.retain(|e| !gone(e));
        self.camera3d.retain(|e| !gone(e));
        self.light.retain(|e| !gone(e));
        self.emitter.retain(|e| !gone(e));
        self.trail.retain(|e| !gone(e));
        self.trail_paths.retain(|e| !gone(e));
        self.body3d.retain(|e| !gone(e));
        self.stamps.remove(doomed);
        self.particles.clouds.retain(|e| !gone(e));
        self.collider3d.retain(|e| !gone(e));
        self.controller3d.retain(|e| !gone(e));
        self.animation.retain(|e| !gone(e));
        self.bone.retain(|e| !gone(e));
        self.moved.retain(|e| !gone(e));
        self.bent.retain(|e| !gone(e));
        self.scripts.retain(|e| !gone(e));
        self.sound.retain(|e| !gone(e));
        self.carriers.retain(|e| !gone(e));
        self.anim_offsets.retain(|e| !gone(e));
        self.world2d.retain(|e| !gone(e));
        self.prev2d.retain(|e| !gone(e));
        self.world3d.retain(|e| !gone(e));
        self.prev3d.retain(|e| !gone(e));
        self.no_interp.retain(|&e| !gone(e));
        self.pairs.retain(|&(a, b)| !gone(a) && !gone(b));
        self.order_dirty = true;
    }

    /// `e` followed by its descendants, breadth-first, children in ID
    /// order. Indexes children by parent once, so deep or wide hierarchies
    /// cost O(n log n).
    pub(crate) fn descendants_and_self(&self, e: Entity) -> Vec<Entity> {
        let mut out = vec![e];
        if self.parents.is_empty() {
            return out;
        }
        let mut by_parent: Vec<(Entity, Entity)> = self
            .parents
            .iter()
            .map(|(child, &parent)| (parent, child))
            .collect();
        sort::sort(&mut by_parent);
        let mut i = 0;
        // The loader rejects parent cycles; the length bound is a backstop.
        while i < out.len() && out.len() <= self.entities.len() {
            let p = out[i];
            let first = by_parent.partition_point(|&(q, _)| q < p);
            for &(q, child) in &by_parent[first..] {
                if q != p {
                    break;
                }
                out.push(child);
            }
            i += 1;
        }
        out
    }

    /// The nearest entity below `e` that is called `name`; of several that are
    /// as near, the one with the lowest ID.
    pub fn find_below(&self, e: Entity, name: &str) -> Option<Entity> {
        let mut by_parent: Vec<(Entity, Entity)> = self
            .parents
            .iter()
            .map(|(child, &parent)| (parent, child))
            .collect();
        sort::sort(&mut by_parent);
        let mut level = vec![e];
        // The loader rejects parent cycles, so every level is a new one.
        while !level.is_empty() {
            let mut next = Vec::new();
            for &p in &level {
                let first = by_parent.partition_point(|&(q, _)| q < p);
                let children = by_parent[first..].iter().take_while(|&&(q, _)| q == p);
                next.extend(children.map(|&(_, child)| child));
            }
            let named = next.iter().filter(|&&c| self.name(c) == Some(name));
            if let Some(&found) = named.min() {
                return Some(found);
            }
            level = next;
        }
        None
    }

    /// Moves a 2D entity without interpolating the jump on screen.
    pub fn teleport2d(&mut self, e: Entity, position: Vec2) {
        if let Some(t) = self.transform2d.get_mut(e) {
            t.position = position;
        }
        self.stamp_body(e);
        self.skip_interpolation(e);
    }

    /// Moves a 3D entity without interpolating the jump on screen.
    pub fn teleport3d(&mut self, e: Entity, position: Vec3) {
        if let Some(t) = self.transform3d.get_mut(e) {
            t.position = position;
        }
        self.stamp_body(e);
        self.skip_interpolation(e);
    }

    /// Draws `e` and its descendants at their current transforms until the next step.
    pub fn skip_interpolation(&mut self, e: Entity) {
        // May hold repeats; packet building sorts and deduplicates.
        let d = self.descendants_and_self(e);
        self.no_interp.extend(d);
    }

    /// Switches `e`'s sprite animation to clip `name`, restarting it only if
    /// it is a different clip. Returns false if there is no such clip.
    pub fn play_sprite_clip(&mut self, e: Entity, name: &str) -> bool {
        let Some(a) = self.sprite_animator.get_mut(e) else {
            return false;
        };
        let Some(i) = a.find(name) else {
            return false;
        };
        if i != a.clip || a.finished {
            a.start(i);
            let frame = a.current().and_then(|c| c.frames.first().copied());
            if let (Some(f), Some(s)) = (frame, self.sprite.get_mut(e)) {
                s.frame = f;
            }
        }
        true
    }

    /// Puts tile `tile` into a cell of `e`'s map, or takes it out with
    /// [`crate::tiles::EMPTY`]. `None` when the entity has no map. The caller
    /// has checked that the sheet has the frame.
    pub fn set_tile(
        &mut self,
        e: Entity,
        column: i32,
        row: i32,
        tile: i16,
    ) -> Option<Result<(), SetError>> {
        if self.tilemap.get(e)?.needs_chunk(column, row, tile) {
            // Chunks are shared until they change; only the changed ones cost memory for each map.
            let changed: usize = self.tilemap.iter().map(|(_, m)| m.changed_count()).sum();
            if changed >= MAX_CHANGED_CHUNKS {
                return Some(Err(SetError::TooMany));
            }
        }
        Some(self.tilemap.get_mut(e)?.set(column, row, tile))
    }

    /// Starts keyframe clip `name` on `e` from the beginning, or with `keep`
    /// only when it is not the one that is playing. Returns false if there is
    /// no such clip.
    pub fn play_animation(&mut self, e: Entity, name: &str, keep: bool) -> bool {
        let Some(p) = self.animation.get_mut(e) else {
            return false;
        };
        let Some(i) = p.find(name) else {
            return false;
        };
        let plays = p.is_over(i) || (p.clip == i && p.playing);
        if !keep || !plays {
            p.start(i);
        }
        true
    }

    /// Ends clip `name` of `e` where it plays over the others. False when it
    /// does not.
    pub fn stop_animation(&mut self, e: Entity, name: &str) -> bool {
        self.animation
            .get_mut(e)
            .is_some_and(|p| p.find(name).is_some_and(|i| p.stop_over(i)))
    }

    /// Asks the engine to load another scene after this step.
    pub fn request_scene(&mut self, index: usize) {
        self.request_scene_at(index, None);
    }

    /// The same, and the player comes in at the thing with this name.
    pub fn request_scene_at(&mut self, index: usize, at: Option<Rc<str>>) {
        self.request = Some(SceneRequest::Load(index, at));
    }

    /// Asks the engine to reload the current scene after this step.
    pub fn request_reload(&mut self) {
        self.request = Some(SceneRequest::Reload);
    }

    /// Asks the engine to go back to the saved game after this step. False when
    /// there is none.
    pub fn request_saved(&mut self) -> bool {
        if self.saved.is_none() && self.save_request.is_none() {
            return false;
        }
        self.request = Some(SceneRequest::Saved);
        true
    }

    /// Asks the engine to begin a new game after this step.
    pub fn request_new_game(&mut self) {
        self.request = Some(SceneRequest::New);
    }

    /// One step of all particles.
    pub(crate) fn run_particles(&mut self) {
        let mut particles = core::mem::replace(&mut self.particles, Particles::new(0));
        let place = |e: Entity, d: Vec3| {
            if let Some(t) = self.world2d.get(e) {
                let to = Vec2::new(d.x, d.y).rotate(t.rotation);
                let at = Vec3::new(t.position.x, t.position.y, 0.0);
                return Some((at, Vec3::new(to.x, to.y, 0.0)));
            }
            let t = self.world3d.get(e)?;
            Some((t.position, t.rotation.rotate(d)))
        };
        particles.step(&self.emitter, &place, self.dt);
        self.particles = particles;
    }

    /// One step of all trails.
    pub(crate) fn run_trails(&mut self) {
        for (e, trail) in self.trail.iter() {
            if self.trail_paths.get(e).is_none() {
                self.trail_paths.insert(e, Default::default());
            }
            let ends = self.world3d.get(e).map(|t| {
                let at = |p: Vec3| {
                    let far = Vec3::new(p.x * t.scale.x, p.y * t.scale.y, p.z * t.scale.z);
                    t.position + t.rotation.rotate(far)
                };
                (at(trail.from), at(trail.to))
            });
            if let Some(path) = self.trail_paths.get_mut(e) {
                trail.step(path, ends, self.dt);
            }
        }
    }

    /// What is to be done now of what was asked for: a scene that fades goes
    /// a while after somebody wants it to, and until then nobody can want
    /// another one.
    pub(crate) fn leave(&mut self, project: &Project) -> Option<SceneRequest> {
        let asked = self.take_request();
        if let Some((half, request)) = self.leaving.take() {
            return match half.next() {
                None => Some(request),
                Some(half) => {
                    self.leaving = Some((half, request));
                    None
                }
            };
        }
        let asked = asked?;
        let next = match &asked {
            SceneRequest::Load(i, _) => Some(*i),
            SceneRequest::Reload => Some(self.scene),
            SceneRequest::Saved => self.saved.as_ref().map(|s| s.scene),
            SceneRequest::New => Some(project.entry_scene),
        };
        let scene = next.and_then(|i| project.scenes.get(i));
        match scene.and_then(|s| Half::of(&s.fade, self.dt)) {
            None => Some(asked),
            Some(half) => {
                self.leaving = Some((half, asked));
                None
            }
        }
    }

    /// The scene has come: it comes out of the colour in which the last went.
    pub(crate) fn arrive(&mut self, project: &Project) {
        let scene = project.scenes.get(self.scene);
        self.arriving = scene.and_then(|s| Half::of(&s.fade, self.dt));
    }

    /// The effects with the fade between two scenes, `alpha` of the way from
    /// the last step.
    pub(crate) fn effects_now(&self, alpha: f32) -> Effects {
        let (part, color) = match (&self.leaving, &self.arriving) {
            (Some((h, _)), _) => (1.0 - h.part(alpha), h.color),
            (None, Some(h)) => (h.part(alpha), h.color),
            (None, None) => return self.effects,
        };
        if part <= self.effects.fade {
            return self.effects;
        }
        Effects {
            fade: part,
            fade_color: color,
            ..self.effects
        }
    }

    pub(crate) fn take_request(&mut self) -> Option<SceneRequest> {
        self.request.take()
    }

    /// Asks the engine to save the game after this step. Of several wishes in
    /// one step the last one names the thing.
    pub(crate) fn request_save(&mut self, at: Option<Rc<str>>, talk: Option<Talk>) {
        let ask = self.save_request.get_or_insert_default();
        ask.at = at.or(ask.at.take());
        ask.talk = talk.or(ask.talk.take());
    }

    pub(crate) fn take_save_request(&mut self) -> Option<SaveRequest> {
        self.save_request.take()
    }

    /// Whether a script can go back to a saved game.
    pub fn has_saved(&self) -> bool {
        self.saved.is_some() || self.save_request.is_some()
    }

    /// Forgets the saved game.
    pub(crate) fn forget_saved(&mut self) {
        self.saved = None;
        self.save_request = None;
        self.forget = true;
    }

    /// Steps that this game was played, with those before it was saved.
    pub fn steps_played(&self) -> u64 {
        self.steps_before + (self.tick - self.counted_from)
    }

    /// Feeds what is to be gone back to into a state hash, and nothing at all
    /// in a game that never saves and has no named places to come in at.
    pub(crate) fn hash_saved(&self, h: &mut Fnv64) {
        if self.entered.is_none() && !self.has_saved() {
            return;
        }
        h.str(self.entered.as_deref().unwrap_or(""));
        h.bool(self.saved.is_some());
        if let Some(saved) = &self.saved {
            h.u64(saved.hash());
        }
        h.bool(self.save_request.is_some());
        if let Some(ask) = &self.save_request {
            h.str(ask.at.as_deref().unwrap_or(""));
            h.bool(ask.talk.is_some());
            if let Some(talk) = &ask.talk {
                talk.hash(h);
            }
        }
    }

    // -- Step plumbing ---------------------------------------------------

    /// Start of a fixed step: remember last step's transforms for
    /// interpolation and latch the new input snapshot.
    pub(crate) fn begin_step(&mut self, raw: crate::input::RawInput) {
        self.stand_still();
        self.no_interp.clear();
        self.spawned_this_step = 0;
        self.arriving = self.arriving.take().and_then(Half::next);
        self.input
            .latch(raw, self.button_mask, self.pointer_buttons);
        for (_, layer) in self.parallax.iter_mut() {
            layer.advance(self.dt);
        }
        self.age_texts();
    }

    /// What is drawn now is also what was drawn before.
    pub(crate) fn stand_still(&mut self) {
        self.prev2d.clone_from(&self.world2d);
        self.prev3d.clone_from(&self.world3d);
        self.prev_view2d = self.view2d;
        self.prev_view3d = self.view3d;
    }

    pub(crate) fn age_texts(&mut self) {
        for (_, t) in self.text.iter_mut() {
            if t.speed > 0.0 {
                t.age = t.age.saturating_add(1);
            }
        }
    }

    /// Orders entities parents-first (by hierarchy depth, then ID). Depths are
    /// memoised, so a deep chain costs O(n log n), not O(n * depth).
    fn rebuild_order(&mut self) {
        const UNKNOWN: usize = usize::MAX;
        let n = self.entities.len();
        let mut depth = vec![UNKNOWN; n];
        let mut path: Vec<usize> = Vec::new();
        for start in 0..n {
            if depth[start] != UNKNOWN {
                continue;
            }
            // Walk up to a root or to an entity whose depth is known.
            path.clear();
            let mut cur = start;
            let base = loop {
                path.push(cur);
                let parent = self.parents.get(self.entities[cur]).copied();
                match parent.and_then(|p| self.entities.binary_search(&p).ok()) {
                    Some(p) if depth[p] != UNKNOWN => break depth[p] + 1,
                    // A cycle (rejected by the loader) cannot loop forever.
                    Some(p) if path.len() <= n => cur = p,
                    _ => break 0,
                }
            };
            for (k, &i) in path.iter().rev().enumerate() {
                depth[i] = base + k;
            }
        }
        let mut keyed: Vec<(usize, Entity)> = self
            .entities
            .iter()
            .enumerate()
            .map(|(i, &e)| (depth[i], e))
            .collect();
        sort::sort(&mut keyed);
        self.order = keyed.into_iter().map(|(_, e)| e).collect();
        self.order_dirty = false;
        self.find_carriers();
        self.find_moved();
        self.find_bones();
    }

    /// Finds the bones of every mesh that bends (see `bodies.rs`).
    fn find_bones(&mut self) {
        self.bent.clear();
        if self.mesh.iter().all(|(_, m)| m.joints.is_empty()) {
            return;
        }
        let place = |e: &Entity| self.entities.binary_search(e).ok();
        let order: Vec<usize> = self.order.iter().filter_map(place).collect();
        let found = bodies::find(
            &order,
            |i| self.parents.get(self.entities[i]).and_then(place),
            |i| self.name(self.entities[i]).unwrap_or(""),
            |i| self.mesh.get(self.entities[i]).map_or(&[], |m| &m.joints),
        );
        for (body, bones) in found {
            if let Ok(bones) = bones {
                let bones = bones.into_iter().map(|i| self.entities[i]).collect();
                self.bent.insert(self.entities[body], bones);
            }
        }
    }

    /// Brings the order up to date, when an entity has come or gone.
    pub(crate) fn keep_order(&mut self) {
        if self.order_dirty {
            self.rebuild_order();
        }
    }

    /// Finds the entities that the clips of the players name. Parents come
    /// before their children, and of those with the same depth the one with
    /// the lowest ID, so the first one with a name is the nearest.
    fn find_moved(&mut self) {
        self.moved.clear();
        let named = |p: &AnimationPlayer| p.moved() > 0;
        if !self.animation.iter().any(|(_, p)| named(p)) {
            return;
        }
        for (e, p) in self.animation.iter().filter(|(_, p)| named(p)) {
            self.moved.insert(e, vec![None; p.moved()]);
        }
        for (_, p) in self.animation.iter_mut() {
            p.above.clear();
            p.above.resize(1 + p.moved(), 0);
        }
        // The nearest entity above each one that has a player with names, and
        // the slot in it of the entity or of the nearest one above that has one.
        let mut above: Vec<(Option<Entity>, usize)> = vec![(None, 0); self.entities.len()];
        for &e in &self.order {
            let (Ok(i), Some(&parent)) = (self.entities.binary_search(&e), self.parents.get(e))
            else {
                continue;
            };
            let (player, up) = if self.moved.contains(parent) {
                (Some(parent), 0)
            } else {
                self.entities
                    .binary_search(&parent)
                    .map_or((None, 0), |p| above[p])
            };
            above[i] = (player, up);
            let Some(player) = player else { continue };
            let (Some(name), Some(p)) = (self.names.get(e), self.animation.get_mut(player)) else {
                continue;
            };
            let Some(slot) = p.slot_of(name) else {
                continue;
            };
            if let Some(whom) = self.moved.get_mut(player).and_then(|m| m.get_mut(slot - 1))
                && whom.is_none()
            {
                *whom = Some(e);
                p.above[slot] = up;
                above[i].1 = slot;
            }
        }
    }

    /// Gives every entity under a parallax layer the layer that carries it.
    /// Parents come before their children, so one pass is enough.
    fn find_carriers(&mut self) {
        self.carriers.clear();
        if self.parallax.is_empty() {
            return;
        }
        let mut found: Vec<(Entity, Entity)> = Vec::new();
        let mut at: Vec<Option<Entity>> = vec![None; self.entities.len()];
        for &e in &self.order {
            let Ok(i) = self.entities.binary_search(&e) else {
                continue;
            };
            at[i] = if self.parallax.contains(e) {
                Some(e)
            } else {
                self.parents
                    .get(e)
                    .and_then(|p| self.entities.binary_search(p).ok())
                    .and_then(|p| at[p])
            };
            if let Some(carrier) = at[i] {
                found.push((e, carrier));
            }
        }
        // In ID order, so that every insert appends.
        sort::sort(&mut found);
        for (e, carrier) in found {
            self.carriers.insert(e, carrier);
        }
    }

    /// Recomputes world transforms from local transforms, animation offsets
    /// and the hierarchy.
    pub(crate) fn update_world_transforms(&mut self) {
        self.keep_order();
        for i in 0..self.order.len() {
            let e = self.order[i];
            let parent = self.parents.get(e).copied();
            let offsets = self.anim_offsets.get(e).copied();
            if let Some(local) = self.transform2d.get(e) {
                let mut t = *local;
                if let Some(o) = offsets {
                    t.position = t.position + Vec2::new(o.position.x, o.position.y);
                    t.rotation += o.rotation;
                    t.scale = t.scale.mul_elem(Vec2::new(o.scale.x, o.scale.y));
                }
                let w = match parent.and_then(|p| self.world2d.get(p)) {
                    Some(pw) => compose2d(pw, &t),
                    None => t,
                };
                self.world2d.insert(e, w);
            } else {
                self.world2d.remove(e);
            }
            if let Some(local) = self.transform3d.get(e) {
                let mut t = *local;
                if let Some(o) = offsets {
                    t.position = t.position + o.position;
                    if o.turn != Vec3::ZERO {
                        t.rotation = (t.rotation * Quat::from_turn(o.turn)).normalize();
                    }
                    t.scale = t.scale.mul_elem(o.scale);
                }
                let w = match parent.and_then(|p| self.world3d.get(p)) {
                    Some(pw) => compose3d(pw, &t),
                    None => t,
                };
                self.world3d.insert(e, w);
            } else {
                self.world3d.remove(e);
            }
        }
    }
}

pub fn compose2d(parent: &Transform2D, local: &Transform2D) -> Transform2D {
    Transform2D {
        position: parent.position
            + local
                .position
                .mul_elem(parent.scale)
                .rotate(parent.rotation),
        rotation: parent.rotation + local.rotation,
        scale: parent.scale.mul_elem(local.scale),
    }
}

pub fn compose3d(parent: &Transform3D, local: &Transform3D) -> Transform3D {
    Transform3D {
        position: parent.position
            + parent
                .rotation
                .rotate(local.position.mul_elem(parent.scale)),
        rotation: (parent.rotation * local.rotation).normalize(),
        scale: parent.scale.mul_elem(local.scale),
    }
}
