//! Built-in component types. The project schema
//! (`protocol/project-schema/project.schema.json`) is the contract for their
//! serialised form; `project.rs` loads them.
//!
//! Conventions:
//! - 2D: world units are virtual pixels, +x right, +y down, rotation in
//!   radians, clockwise on screen.
//! - 3D: right-handed, +y up, -z forward, units are metres, rotation is a
//!   unit quaternion.
//! - A child's world transform is its parent's world transform applied to its
//!   local transform. Colliders are axis-aligned and ignore rotation and scale.

use crate::math::{self, Quat, Vec2, Vec3};
use alloc::rc::Rc;
use alloc::string::String;
use alloc::vec::Vec;

/// Handle of an asset declared in the project's `assets` list: its index + 1.
/// Hosts create renderer resources with the same number, so packets can carry
/// handles directly. Handles are never reused within a session.
pub type AssetHandle = u32;

/// A gameplay script attached to an entity: the script asset and its authored
/// properties as canonical JSON text (an object of scalars and flat arrays,
/// at most [`crate::project::MAX_SCRIPT_PROPS_BYTES`] bytes). The engine only
/// stores it; the script host runs it. Not part of the state hash.
#[derive(Clone, Debug, PartialEq)]
pub struct ScriptRef {
    pub asset: AssetHandle,
    pub props: String,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Transform2D {
    pub position: Vec2,
    pub rotation: f32,
    pub scale: Vec2,
}

impl Default for Transform2D {
    fn default() -> Self {
        Transform2D {
            position: Vec2::ZERO,
            rotation: 0.0,
            scale: Vec2::ONE,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Transform3D {
    pub position: Vec3,
    pub rotation: Quat,
    pub scale: Vec3,
}

impl Default for Transform3D {
    fn default() -> Self {
        Transform3D {
            position: Vec3::ZERO,
            rotation: Quat::IDENTITY,
            scale: Vec3::ONE,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Blend {
    Alpha,
    Additive,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Space {
    /// Drawn through the scene's 2D camera.
    World,
    /// Drawn in a HUD pass at fixed virtual-screen coordinates.
    Screen,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SpriteRenderer {
    pub atlas: AssetHandle,
    pub frame: u32,
    /// Which of the sheet's palettes it wears, from 1; 0 is its own colours.
    pub palette: u16,
    /// Draw order: lower layers first, then lower orders; both may be negative.
    pub layer: i16,
    pub order: i16,
    pub pivot: Vec2,
    /// The sprite names no pivot of its own: the sheet's pivot for the frame
    /// shown is used when it is drawn (`pivot` holds the first frame's).
    pub sheet_pivot: bool,
    pub tint: u32,
    pub flip_x: bool,
    pub flip_y: bool,
    pub blend: Blend,
    pub space: Space,
    pub visible: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SpriteClip {
    pub name: String,
    /// A clip that plays there and back is laid out both ways when it loads
    /// (a, b, c becomes a, b, c, b), so playing it is an ordinary loop.
    pub frames: Vec<u32>,
    pub fps: f32,
    pub looping: bool,
    /// The clip that starts when this one has played once.
    pub next: Option<String>,
    /// Authored animation events: (index into `frames`, name), sorted by
    /// index (ties keep file order).
    pub events: Vec<(usize, Marker)>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SpriteAnimator {
    /// The entity's own clips. They are looked up before the sheet's, so an
    /// own clip replaces the sheet's clip of the same name.
    pub clips: Rc<Vec<SpriteClip>>,
    /// The clips of the entity's sheet, shared by everything that uses it.
    pub sheet_clips: Rc<Vec<SpriteClip>>,
    /// Index of the current clip: the own clips first, then the sheet's.
    pub clip: usize,
    pub playing: bool,
    /// Seconds since the clip started.
    pub time: f32,
    pub finished: bool,
    /// The clip (re)started and has not been stepped yet: events on its
    /// first frame fire in its first step.
    pub fresh: bool,
}

/// What is found by its name.
pub(crate) trait Named {
    fn name(&self) -> &str;
}

impl Named for SpriteClip {
    fn name(&self) -> &str {
        &self.name
    }
}

impl Named for AnimClip {
    fn name(&self) -> &str {
        &self.name
    }
}

/// Clip `index` of somebody with these own clips and those that they share.
pub(crate) fn pick_clip<'a, C>(own: &'a [C], shared: &'a [C], index: usize) -> Option<&'a C> {
    match index.checked_sub(own.len()) {
        None => own.get(index),
        Some(i) => shared.get(i),
    }
}

/// Index of the clip called `name`: the own clips first, then the shared ones.
pub(crate) fn find_clip<C: Named>(own: &[C], shared: &[C], name: &str) -> Option<usize> {
    own.iter().chain(shared).position(|c| c.name() == name)
}

impl SpriteAnimator {
    pub fn current(&self) -> Option<&SpriteClip> {
        pick_clip(&self.clips, &self.sheet_clips, self.clip)
    }

    pub fn find(&self, name: &str) -> Option<usize> {
        find_clip(&self.clips, &self.sheet_clips, name)
    }

    /// Starts clip `index` from its beginning.
    pub(crate) fn start(&mut self, index: usize) {
        self.clip = index;
        self.time = 0.0;
        self.finished = false;
        self.playing = true;
        self.fresh = true;
    }
}

/// Handle of an animation event name. Names are interned per project in
/// order of first appearance; see [`crate::Project::marker_name`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Marker(pub u32);

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Camera2D {
    pub zoom: f32,
    pub follow: Option<u32>,
    pub offset: Vec2,
    /// Optional world rectangle (min x, min y, max x, max y) the view stays inside.
    pub bounds: Option<[f32; 4]>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shape2D {
    Rect { half: Vec2 },
    Circle { radius: f32 },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Collider2D {
    pub shape: Shape2D,
    pub offset: Vec2,
    pub trigger: bool,
    /// Collision layer, 0..=31.
    pub layer: u8,
    /// Layers this collider interacts with.
    pub mask: u32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CharacterController2D {
    /// Seen from above: the stick walks in all directions, and nothing falls or
    /// jumps. Otherwise the game is seen from the side.
    pub from_above: bool,
    pub speed: f32,
    pub acceleration: f32,
    pub jump_speed: f32,
    pub gravity: f32,
    pub max_fall_speed: f32,
    pub coyote_time: f32,
    /// Runtime state.
    pub enabled: bool,
    pub velocity: Vec2,
    pub grounded: bool,
    pub coyote: f32,
    pub facing_left: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct MeshRenderer {
    pub mesh: AssetHandle,
    /// 0 = untextured.
    pub texture: AssetHandle,
    pub tint: u32,
    pub unlit: bool,
    pub double_sided: bool,
    pub visible: bool,
    /// Metres that the texture covers, on every side of the thing and however
    /// it is scaled. 0: the mesh says how it is laid on.
    pub texture_scale: f32,
    /// The names of the bones that it bends with, from its mesh; empty when it
    /// does not.
    pub joints: Rc<[String]>,
    /// The texture that says what shines by itself; 0 = nothing does.
    pub glow: AssetHandle,
    pub glow_strength: f32,
    pub other_side: Option<OtherSide>,
    /// Whether the fog of the scene reaches it; not so for a sky.
    pub fog: bool,
    /// Relief, gloss, metal and sway, each 0 to 1.
    pub skin: [f32; 4],
    /// How bright the light along its edge is, 0 to 1. What sways has none.
    pub edge: f32,
    /// Whether what is behind it is seen through it.
    pub blend: Option<Through>,
    /// From how many metres away from the camera up to how many it is drawn.
    /// None: always.
    pub range: Option<[f32; 2]>,
}

/// How a thing that is not solid is laid on what is behind it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Through {
    /// Over it, as much as its colour is solid.
    Glass,
    /// Added to it.
    Light,
}

/// There can be another place on the other side of the water, which is only
/// seen when somebody looks into it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OtherSide {
    /// A thing of the other place.
    Part,
    /// A surface in which the other place is mirrored.
    Window,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Camera3D {
    /// Vertical field of view in radians.
    pub fov_y: f32,
    pub near: f32,
    pub far: f32,
    pub follow: Option<u32>,
    /// World-space offset from the followed entity.
    pub offset: Vec3,
    /// Point looked at, relative to the followed entity.
    pub look_offset: Vec3,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Light {
    /// Direction the light travels: that of the sun, or where a lamp with a
    /// cone shines to.
    pub direction: Vec3,
    pub color: u32,
    /// The light in the shade: all of it, or only what comes from above when
    /// `ground` says what comes from below.
    pub ambient: u32,
    pub ground: Option<u32>,
    /// How far a lamp shines, in metres, or in pixels in a 2D scene. 0: this
    /// is the sun, which is everywhere.
    pub range: f32,
    pub intensity: f32,
    /// Cosine of half the angle of a lamp's cone; -1 shines to all sides.
    pub cone: f32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shape3D {
    Box { half: Vec3 },
    Sphere { radius: f32 },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Collider3D {
    pub shape: Shape3D,
    pub offset: Vec3,
    pub trigger: bool,
    pub layer: u8,
    pub mask: u32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CharacterController3D {
    pub speed: f32,
    pub acceleration: f32,
    pub jump_speed: f32,
    pub gravity: f32,
    pub max_fall_speed: f32,
    pub turn_speed: f32,
    pub coyote_time: f32,
    /// The highest edge, in metres, that is walked up and down without a jump.
    pub step_height: f32,
    /// Runtime state.
    pub enabled: bool,
    pub velocity: Vec3,
    pub grounded: bool,
    pub coyote: f32,
    /// Facing angle about +y in radians (0 faces -z).
    pub yaw: f32,
}

/// A joint of a character. Bones are entities, so everything under a bone
/// turns with it: the next bones and the meshes that hang from it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bone {
    /// Where the bone ends, seen from its joint. Tools draw it; the engine
    /// does not need it.
    pub tip: Vec3,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AnimProperty {
    PositionX,
    PositionY,
    PositionZ,
    /// 2D rotation in radians.
    Rotation,
    /// 3D rotation about +x in radians.
    RotationX,
    /// 3D rotation about +y in radians.
    Yaw,
    /// 3D rotation about +z in radians.
    RotationZ,
    /// Uniform scale factor.
    Scale,
    ScaleX,
    ScaleY,
    ScaleZ,
}

/// What a clip does between two keys.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Between {
    /// A straight line from key to key.
    #[default]
    Linear,
    /// A curve without corners that never goes beyond its keys.
    Smooth,
    /// Every key holds until the next one.
    Step,
}

#[derive(Clone, Debug, PartialEq)]
pub struct AnimTrack {
    /// Whom it moves: 0 is the entity with the player, and `n` the one that
    /// is called like entry `n - 1` of the names that the player moves (see
    /// [`AnimationPlayer::slot_of`]).
    pub slot: usize,
    pub property: AnimProperty,
    /// (time in seconds, value), sorted by time.
    pub keys: Vec<(f32, f32)>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct AnimClip {
    pub name: String,
    /// Seconds. A clip that plays there and back is laid out both ways when
    /// it loads, so this is twice the authored duration.
    pub duration: f32,
    pub looping: bool,
    /// The clip that starts when this one has played once.
    pub next: Option<String>,
    /// A clip that plays over the others: it moves only the thing in this
    /// slot (see [`AnimTrack::slot`]) and what is below it, while the rest of
    /// the body goes on with what it does.
    pub over: Option<usize>,
    pub between: Between,
    pub tracks: Vec<AnimTrack>,
    /// Authored animation events: (time in seconds, name), sorted by time
    /// (ties keep file order).
    pub events: Vec<(f32, Marker)>,
}

/// A clip that plays over the others.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AnimLayer {
    pub clip: usize,
    pub time: f32,
    /// From 0, nothing of it is seen, to 1.
    pub weight: f32,
    /// It is over, or another one takes its place: its weight goes down.
    pub leaving: bool,
    pub fresh: bool,
}

/// Clips that play over the others at the same time.
const MAX_LAYERS: usize = 4;

/// Keyframe animation of the entity's own transform and of those below it.
/// Track values are offsets added to the authored position and rotation, and
/// factors for scale, so animation never drifts the authored transform.
#[derive(Clone, Debug, PartialEq)]
pub struct AnimationPlayer {
    /// The entity's own clips. They are looked up before the model's, so an
    /// own clip replaces the model's clip of the same name.
    pub clips: Rc<Vec<AnimClip>>,
    /// The names of the entities below this one that its own clips move and
    /// that the model does not name, sorted.
    pub targets: Rc<Vec<String>>,
    /// The model whose movements it has too; 0 is none.
    pub model: AssetHandle,
    /// Those movements, shared by everybody who has them.
    pub moves: Rc<Moves>,
    /// Index of the current clip: the own clips first, then the model's.
    pub clip: usize,
    pub playing: bool,
    pub time: f32,
    pub finished: bool,
    /// The clip (re)started and has not been stepped yet: events at its
    /// start time fire in its first step.
    pub fresh: bool,
    /// How fast time goes in the clips: 1 is as they were made.
    pub speed: f32,
    /// Seconds in which the pose of one clip turns into that of the next.
    pub blend: f32,
    /// What is left of them, and the pose that is being left.
    pub blend_left: f32,
    pub from: Vec<AnimOffsets>,
    /// The pose of the last sample, one entry for each slot. Not part of the
    /// state: it follows from the rest.
    pub pose: Vec<AnimOffsets>,
    /// The clips that play over that one, the last one on top.
    pub layers: Vec<AnimLayer>,
    /// The pose without them, when there are any. Follows from the rest.
    pub bare: Vec<AnimOffsets>,
    /// For each slot the one that it is below. Follows from the scene.
    pub above: Vec<usize>,
}

/// The movements that a model has, for every figure that shows it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Moves {
    pub clips: Rc<Vec<AnimClip>>,
    /// The names that they move, sorted.
    pub targets: Vec<String>,
}

impl AnimationPlayer {
    /// A player that starts with clip `clip`. `targets` are the names that
    /// the tracks of the clips use, sorted.
    pub fn new(clips: Vec<AnimClip>, targets: Vec<String>, clip: usize) -> AnimationPlayer {
        AnimationPlayer {
            clips: Rc::new(clips),
            targets: Rc::new(targets),
            model: 0,
            moves: Rc::new(Moves::default()),
            clip,
            playing: true,
            time: 0.0,
            finished: false,
            fresh: true,
            speed: 1.0,
            blend: 0.0,
            blend_left: 0.0,
            from: Vec::new(),
            pose: Vec::new(),
            layers: Vec::new(),
            bare: Vec::new(),
            above: Vec::new(),
        }
    }

    /// Clip `index`: the own clips first, then the model's.
    pub fn get(&self, index: usize) -> Option<&AnimClip> {
        pick_clip(&self.clips, &self.moves.clips, index)
    }

    /// The clip that the whole body plays.
    pub fn current(&self) -> Option<&AnimClip> {
        self.get(self.clip)
    }

    pub fn find(&self, name: &str) -> Option<usize> {
        find_clip(&self.clips, &self.moves.clips, name)
    }

    /// How many other entities its clips name.
    pub fn moved(&self) -> usize {
        self.moves.targets.len() + self.targets.len()
    }

    /// The slot of whoever is called `name`: 0 is the entity itself, and the
    /// names of the model come before those that only the own clips use.
    pub fn slot_of(&self, name: &str) -> Option<usize> {
        slot_among(&self.moves.targets, &self.targets, name)
    }

    /// Starts clip `index` from its beginning. A player that blends goes over
    /// to it from the pose it has now. One that plays over the others starts
    /// beside the one that is playing.
    pub(crate) fn start(&mut self, index: usize) {
        if self.get(index).is_some_and(|c| c.over.is_some()) {
            return self.start_over(index);
        }
        if self.blend > 0.0 && !self.pose.is_empty() {
            self.from.clone_from(if self.layers.is_empty() {
                &self.pose
            } else {
                &self.bare
            });
            self.blend_left = self.blend;
        }
        self.clip = index;
        self.time = 0.0;
        self.finished = false;
        self.playing = true;
        self.fresh = true;
    }

    /// A body has two arms, but no arm can do two things: a clip takes the
    /// place of another one for the same part.
    fn start_over(&mut self, index: usize) {
        let over = self.get(index).and_then(|c| c.over);
        let mut weight = if self.blend > 0.0 { 0.0 } else { 1.0 };
        if let Some(i) = self.layers.iter().position(|l| l.clip == index) {
            weight = self.layers.remove(i).weight;
        }
        for l in &mut self.layers {
            let other = pick_clip(&self.clips, &self.moves.clips, l.clip);
            l.leaving |= other.is_some_and(|c| c.over == over);
        }
        if self.layers.len() >= MAX_LAYERS {
            self.layers.remove(0);
        }
        self.layers.push(AnimLayer {
            clip: index,
            time: 0.0,
            weight,
            leaving: false,
            fresh: true,
        });
    }

    /// Whether clip `index` plays over the others now.
    pub fn is_over(&self, index: usize) -> bool {
        self.layers.iter().any(|l| l.clip == index && !l.leaving)
    }

    /// Ends clip `index` where it plays over the others.
    pub fn stop_over(&mut self, index: usize) -> bool {
        let was = self.is_over(index);
        for l in &mut self.layers {
            l.leaving |= l.clip == index;
        }
        was
    }

    /// Whether `slot` is the thing in slot `top` or below it.
    fn is_below(&self, slot: usize, top: usize) -> bool {
        let mut at = slot;
        // No chain is longer than there are slots.
        for _ in 0..=self.above.len() {
            if at == top {
                return true;
            }
            match self.above.get(at) {
                Some(&up) if up != at => at = up,
                _ => return false,
            }
        }
        false
    }

    /// Lays the clips that play over the others onto `pose`.
    pub(crate) fn sample_layers(&mut self) {
        if self.layers.is_empty() {
            return;
        }
        self.bare.clone_from(&self.pose);
        let mut own = Vec::new();
        for i in 0..self.layers.len() {
            let l = self.layers[i];
            let Some(clip) = pick_clip(&self.clips, &self.moves.clips, l.clip) else {
                continue;
            };
            let Some(top) = clip.over else { continue };
            clip.pose_at(l.time, self.pose.len(), &mut own);
            let k = l.weight * l.weight * (3.0 - 2.0 * l.weight);
            for (slot, o) in own.iter().enumerate() {
                if self.is_below(slot, top) {
                    self.pose[slot] = self.pose[slot].towards(o, k);
                }
            }
        }
    }
}

/// The slot of `name` among those of a model and those that only its own clips
/// use, both sorted.
pub(crate) fn slot_among(model: &[String], own: &[String], name: &str) -> Option<usize> {
    let at = |names: &[String]| names.binary_search_by(|t| t.as_str().cmp(name)).ok();
    at(model)
        .map(|i| 1 + i)
        .or_else(|| at(own).map(|i| 1 + model.len() + i))
}

/// Current animation offsets, written by the animation clock and applied when
/// world transforms are computed.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AnimOffsets {
    pub position: Vec3,
    /// 2D rotation.
    pub rotation: f32,
    /// 3D rotation about x, y and z: a thing is rolled about its z first,
    /// then pitched about its x, then turned about its y.
    pub turn: Vec3,
    pub scale: Vec3,
}

impl Default for AnimOffsets {
    fn default() -> Self {
        AnimOffsets {
            position: Vec3::ZERO,
            rotation: 0.0,
            turn: Vec3::ZERO,
            scale: Vec3::ONE,
        }
    }
}

impl AnimOffsets {
    /// Both at once: what several clips do to the same entity adds up.
    pub(crate) fn with(&self, o: &AnimOffsets) -> AnimOffsets {
        AnimOffsets {
            position: self.position + o.position,
            rotation: self.rotation + o.rotation,
            turn: self.turn + o.turn,
            scale: self.scale.mul_elem(o.scale),
        }
    }

    /// A pose between this one (`k` = 0) and another (`k` = 1).
    pub(crate) fn towards(&self, o: &AnimOffsets, k: f32) -> AnimOffsets {
        AnimOffsets {
            position: self.position.lerp(o.position, k),
            rotation: math::lerp(self.rotation, o.rotation, k),
            turn: self.turn.lerp(o.turn, k),
            scale: self.scale.lerp(o.scale, k),
        }
    }
}
