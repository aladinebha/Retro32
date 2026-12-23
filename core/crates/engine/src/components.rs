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

use crate::math::{Quat, Vec2, Vec3};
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

/// Clip `index` of an animator with these own and sheet clips.
pub(crate) fn pick_clip<'a>(
    own: &'a [SpriteClip],
    sheet: &'a [SpriteClip],
    index: usize,
) -> Option<&'a SpriteClip> {
    match index.checked_sub(own.len()) {
        None => own.get(index),
        Some(i) => sheet.get(i),
    }
}

/// Index of the clip called `name`: the own clips first, then the sheet's.
pub(crate) fn find_clip(own: &[SpriteClip], sheet: &[SpriteClip], name: &str) -> Option<usize> {
    own.iter().chain(sheet).position(|c| c.name == name)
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
    /// Direction the light travels.
    pub direction: Vec3,
    pub color: u32,
    pub ambient: u32,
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
    /// Runtime state.
    pub enabled: bool,
    pub velocity: Vec3,
    pub grounded: bool,
    pub coyote: f32,
    /// Facing angle about +y in radians (0 faces -z).
    pub yaw: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AnimProperty {
    PositionX,
    PositionY,
    PositionZ,
    /// 2D rotation in radians.
    Rotation,
    /// 3D rotation about +y in radians.
    Yaw,
    /// Uniform scale factor.
    Scale,
}

#[derive(Clone, Debug, PartialEq)]
pub struct AnimTrack {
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
    pub tracks: Vec<AnimTrack>,
    /// Authored animation events: (time in seconds, name), sorted by time
    /// (ties keep file order).
    pub events: Vec<(f32, Marker)>,
}

/// Keyframe animation of the entity's own transform. Track values are offsets
/// added to the authored position and rotation, and factors for scale, so
/// animation never drifts the authored transform.
#[derive(Clone, Debug, PartialEq)]
pub struct AnimationPlayer {
    pub clips: Vec<AnimClip>,
    pub clip: usize,
    pub playing: bool,
    pub time: f32,
    pub finished: bool,
    /// The clip (re)started and has not been stepped yet: events at its
    /// start time fire in its first step.
    pub fresh: bool,
}

impl AnimationPlayer {
    pub fn find(&self, name: &str) -> Option<usize> {
        self.clips.iter().position(|c| c.name == name)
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

/// Current animation offsets, written by the animation clock and applied when
/// world transforms are computed.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AnimOffsets {
    pub position: Vec3,
    pub rotation: f32,
    pub yaw: f32,
    pub scale: f32,
}

impl Default for AnimOffsets {
    fn default() -> Self {
        AnimOffsets {
            position: Vec3::ZERO,
            rotation: 0.0,
            yaw: 0.0,
            scale: 1.0,
        }
    }
}
