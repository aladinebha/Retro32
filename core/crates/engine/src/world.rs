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

use crate::components::*;
use crate::ecs::{Entity, Store};
use crate::input::{InputState, mask};
use crate::math::{Quat, Vec2, Vec3};
use crate::project::{Environment, Project, StartTime};
use crate::rng::{Pcg32, WORLD_STREAM};
use alloc::collections::BTreeMap;
use alloc::string::String;
use alloc::vec;
use alloc::vec::Vec;

/// Interned tag name, valid for the current scene.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Tag(pub u32);

/// Something that happened during a step, delivered to game rules.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Event {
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
}

impl Event {
    /// The other entity of a trigger event, if `e` takes part in it.
    pub fn other(&self, e: Entity) -> Option<Entity> {
        let (a, b) = match *self {
            Event::TriggerEnter(a, b) | Event::TriggerExit(a, b) => (a, b),
            Event::Marker(..) | Event::SpriteFinished(_) | Event::AnimationFinished(_) => {
                return None;
            }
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
    /// The entity an animation event is about, or the lower-ID entity of a
    /// trigger pair.
    pub fn entity(&self) -> Entity {
        match *self {
            Event::Marker(e, _) | Event::SpriteFinished(e) | Event::AnimationFinished(e) => e,
            Event::TriggerEnter(a, _) | Event::TriggerExit(a, _) => a,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SceneRequest {
    Load(usize),
    Reload,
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
}

pub struct World {
    /// Fixed steps since the world was created (not reset by scene loads).
    pub tick: u64,
    /// Seconds per fixed step.
    pub dt: f32,
    pub rng: Pcg32,
    pub input: InputState,
    pub(crate) button_mask: u32,
    pub(crate) jump_button: u32,
    pub(crate) scene: usize,
    pub environment: Environment,
    pub(crate) entities: Vec<Entity>,
    pub(crate) next_id: u32,
    pub(crate) names: Store<String>,
    pub(crate) parents: Store<Entity>,
    pub(crate) tags: Store<Vec<Tag>>,
    pub(crate) tag_names: Vec<String>,
    /// Tag name to handle, for interning and lookups by name.
    tag_ids: BTreeMap<String, Tag>,
    order: Vec<Entity>,
    order_dirty: bool,

    pub transform2d: Store<Transform2D>,
    pub transform3d: Store<Transform3D>,
    pub sprite: Store<SpriteRenderer>,
    pub sprite_animator: Store<SpriteAnimator>,
    pub camera2d: Store<Camera2D>,
    pub collider2d: Store<Collider2D>,
    pub controller2d: Store<CharacterController2D>,
    pub mesh: Store<MeshRenderer>,
    pub camera3d: Store<Camera3D>,
    pub light: Store<Light>,
    pub collider3d: Store<Collider3D>,
    pub controller3d: Store<CharacterController3D>,
    pub animation: Store<AnimationPlayer>,

    pub(crate) anim_offsets: Store<AnimOffsets>,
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
    request: Option<SceneRequest>,
}

impl World {
    /// An empty world for `project`. Call [`World::load_scene`] next.
    pub fn new(project: &Project) -> World {
        let button_mask = match project.actions.iter().filter(|a| !a.axis).count() {
            32.. => u32::MAX,
            n => (1u32 << n) - 1,
        };
        World {
            tick: 0,
            dt: 1.0 / project.simulation.fixed_step_hz as f32,
            rng: Pcg32::new(u64::from(project.simulation.seed), WORLD_STREAM),
            input: InputState::default(),
            button_mask,
            jump_button: mask(project.button_bit("jump")),
            scene: project.entry_scene,
            environment: Environment::default(),
            entities: Vec::new(),
            next_id: 1,
            names: Store::default(),
            parents: Store::default(),
            tags: Store::default(),
            tag_names: Vec::new(),
            tag_ids: BTreeMap::new(),
            order: Vec::new(),
            order_dirty: false,
            transform2d: Store::default(),
            transform3d: Store::default(),
            sprite: Store::default(),
            sprite_animator: Store::default(),
            camera2d: Store::default(),
            collider2d: Store::default(),
            controller2d: Store::default(),
            mesh: Store::default(),
            camera3d: Store::default(),
            light: Store::default(),
            collider3d: Store::default(),
            controller3d: Store::default(),
            animation: Store::default(),
            anim_offsets: Store::default(),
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
            request: None,
        }
    }

    /// Replaces the world's contents with scene `index` of `project`. The
    /// tick, the random generator and the input latch carry over.
    pub fn load_scene(&mut self, project: &Project, index: usize) {
        self.clear();
        let Some(scene) = project.scenes.get(index) else {
            return;
        };
        self.scene = index;
        self.environment = scene.environment;
        // Scene entities may be listed in any order; work in ID order so
        // random start times do not depend on file order.
        let mut defs: Vec<&crate::project::EntityDef> = scene.entities.iter().collect();
        defs.sort_by_key(|d| d.id);
        for def in defs {
            let e = Entity(def.id);
            let c = &def.components;
            self.entities.push(e);
            self.names.insert(e, def.name.clone());
            if let Some(p) = def.parent {
                self.parents.insert(e, Entity(p));
            }
            if !c.tags.is_empty() {
                let tags = c.tags.iter().map(|t| self.intern(t)).collect();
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
                    if let Some(f) = a.clips.get(a.clip).and_then(|clip| clip.frames.first()) {
                        s.frame = *f;
                    }
                    self.sprite_animator.insert(e, a.clone());
                }
                self.sprite.insert(e, s);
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
            if let Some(v) = c.collider3d {
                self.collider3d.insert(e, v);
            }
            if let Some(v) = c.controller3d {
                self.controller3d.insert(e, v);
            }
            if let Some((player, start)) = &c.animation {
                let mut player = player.clone();
                let duration = player
                    .clips
                    .get(player.clip)
                    .map_or(0.0, |clip| clip.duration);
                player.time = match *start {
                    StartTime::At(t) => t,
                    StartTime::Random => self.rng.next_f32() * duration,
                };
                self.animation.insert(e, player);
                self.anim_offsets.insert(e, AnimOffsets::default());
            }
        }
        // Spawned IDs keep counting up across scene loads, so an ID handed
        // out by `spawn` never comes back within a session.
        let above_scene = self.entities.last().map_or(1, |e| e.0.saturating_add(1));
        self.next_id = self.next_id.max(above_scene);
        self.order_dirty = true;
        self.sample_animations();
        self.update_world_transforms();
        self.update_cameras(project);
        self.prev2d.clone_from(&self.world2d);
        self.prev3d.clone_from(&self.world3d);
        self.prev_view2d = self.view2d;
        self.prev_view3d = self.view3d;
    }

    fn clear(&mut self) {
        self.entities.clear();
        self.names.clear();
        self.parents.clear();
        self.tags.clear();
        self.tag_names.clear();
        self.tag_ids.clear();
        self.order.clear();
        self.transform2d.clear();
        self.transform3d.clear();
        self.sprite.clear();
        self.sprite_animator.clear();
        self.camera2d.clear();
        self.collider2d.clear();
        self.controller2d.clear();
        self.mesh.clear();
        self.camera3d.clear();
        self.light.clear();
        self.collider3d.clear();
        self.controller3d.clear();
        self.animation.clear();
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
        self.request = None;
    }

    /// Handle for tag `name`; handles count up in first-seen order.
    fn intern(&mut self, name: &str) -> Tag {
        if let Some(&t) = self.tag_ids.get(name) {
            return t;
        }
        let t = Tag(u32::try_from(self.tag_names.len()).unwrap_or(u32::MAX));
        self.tag_names.push(String::from(name));
        self.tag_ids.insert(String::from(name), t);
        t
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
        self.tag_ids.get(name).copied()
    }

    pub fn has_tag(&self, e: Entity, tag: Tag) -> bool {
        self.tags.get(e).is_some_and(|t| t.contains(&tag))
    }

    /// Live entities with `tag`, in ascending ID order.
    pub fn with_tag(&self, tag: Tag) -> Vec<Entity> {
        self.tags
            .iter()
            .filter(|(_, t)| t.contains(&tag))
            .map(|(e, _)| e)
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
        let id = self.next_id;
        self.next_id = id.checked_add(1)?;
        let e = Entity(id);
        self.entities.push(e);
        self.names.insert(e, String::from(name));
        self.order_dirty = true;
        Some(e)
    }

    /// Removes `e` and all its descendants. Their IDs are not reused.
    pub fn despawn(&mut self, e: Entity) {
        if !self.is_alive(e) {
            return;
        }
        let mut doomed = self.descendants_and_self(e);
        doomed.sort_unstable();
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
        self.camera2d.retain(|e| !gone(e));
        self.collider2d.retain(|e| !gone(e));
        self.controller2d.retain(|e| !gone(e));
        self.mesh.retain(|e| !gone(e));
        self.camera3d.retain(|e| !gone(e));
        self.light.retain(|e| !gone(e));
        self.collider3d.retain(|e| !gone(e));
        self.controller3d.retain(|e| !gone(e));
        self.animation.retain(|e| !gone(e));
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
    fn descendants_and_self(&self, e: Entity) -> Vec<Entity> {
        let mut out = vec![e];
        if self.parents.is_empty() {
            return out;
        }
        let mut by_parent: Vec<(Entity, Entity)> = self
            .parents
            .iter()
            .map(|(child, &parent)| (parent, child))
            .collect();
        by_parent.sort_unstable();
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

    /// Moves a 2D entity without interpolating the jump on screen.
    pub fn teleport2d(&mut self, e: Entity, position: Vec2) {
        if let Some(t) = self.transform2d.get_mut(e) {
            t.position = position;
        }
        self.skip_interpolation(e);
    }

    /// Moves a 3D entity without interpolating the jump on screen.
    pub fn teleport3d(&mut self, e: Entity, position: Vec3) {
        if let Some(t) = self.transform3d.get_mut(e) {
            t.position = position;
        }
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
        let Some(i) = a.clips.iter().position(|c| c.name == name) else {
            return false;
        };
        if i != a.clip || a.finished {
            a.clip = i;
            a.time = 0.0;
            a.finished = false;
            a.playing = true;
            a.fresh = true;
            let frame = a.clips[i].frames.first().copied();
            if let (Some(f), Some(s)) = (frame, self.sprite.get_mut(e)) {
                s.frame = f;
            }
        }
        true
    }

    /// Starts keyframe clip `name` on `e` from the beginning. Returns false if
    /// there is no such clip.
    pub fn play_animation(&mut self, e: Entity, name: &str) -> bool {
        let Some(p) = self.animation.get_mut(e) else {
            return false;
        };
        let Some(i) = p.clips.iter().position(|c| c.name == name) else {
            return false;
        };
        p.clip = i;
        p.time = 0.0;
        p.finished = false;
        p.playing = true;
        p.fresh = true;
        true
    }

    /// Asks the engine to load another scene after this step.
    pub fn request_scene(&mut self, index: usize) {
        self.request = Some(SceneRequest::Load(index));
    }

    /// Asks the engine to reload the current scene after this step.
    pub fn request_reload(&mut self) {
        self.request = Some(SceneRequest::Reload);
    }

    pub(crate) fn take_request(&mut self) -> Option<SceneRequest> {
        self.request.take()
    }

    // -- Step plumbing ---------------------------------------------------

    /// Start of a fixed step: remember last step's transforms for
    /// interpolation and latch the new input snapshot.
    pub(crate) fn begin_step(&mut self, raw: crate::input::RawInput) {
        self.prev2d.clone_from(&self.world2d);
        self.prev3d.clone_from(&self.world3d);
        self.prev_view2d = self.view2d;
        self.prev_view3d = self.view3d;
        self.no_interp.clear();
        self.input.latch(raw, self.button_mask);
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
        keyed.sort_unstable();
        self.order = keyed.into_iter().map(|(_, e)| e).collect();
        self.order_dirty = false;
    }

    /// Recomputes world transforms from local transforms, animation offsets
    /// and the hierarchy.
    pub(crate) fn update_world_transforms(&mut self) {
        if self.order_dirty {
            self.rebuild_order();
        }
        for i in 0..self.order.len() {
            let e = self.order[i];
            let parent = self.parents.get(e).copied();
            let offsets = self.anim_offsets.get(e).copied();
            if let Some(local) = self.transform2d.get(e) {
                let mut t = *local;
                if let Some(o) = offsets {
                    t.position = t.position + Vec2::new(o.position.x, o.position.y);
                    t.rotation += o.rotation;
                    t.scale = t.scale.scale(o.scale);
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
                    if o.yaw != 0.0 {
                        t.rotation = (t.rotation * Quat::from_yaw(o.yaw)).normalize();
                    }
                    t.scale = t.scale.scale(o.scale);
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
