//! What gameplay scripts can ask of the engine.
//!
//! Scripts run in JavaScript, outside the core, and are not trusted. They
//! reach the engine through three narrow doors:
//!
//! - a **property table** ([`PROPS`]): numeric reads and writes of component
//!   fields, addressed by entity ID and property index. Writes are checked
//!   against the same ranges the project loader enforces, so a script cannot
//!   put a value into the world that a project file could not.
//! - two calls for the **tiles** of a tile map ([`get_tile`] and
//!   [`Engine::script_set_tile`]), because a board or a cave is read cell by
//!   cell.
//! - a **request/reply protocol** ([`Engine::script_call`]): one JSON object
//!   in (`{"op": ...}`), one JSON object out. Operations cover everything
//!   that is not a single number: finding and spawning entities, raycasts,
//!   events, input, game variables, scene changes, saving. A failed request gets
//!   `{"e": code, "m": message}`; replies of successful requests never have
//!   an `e` key.
//!
//! Every ID, name, number and size in a request is validated here. The core
//! never trusts the script side, and nothing in this module can panic.

use crate::components::*;
use crate::ecs::Entity;
use crate::engine::Engine;
use crate::json::{self, Value, write_f64, write_string};
use crate::math::{self, Quat, Vec2, Vec3};
use crate::physics::RayFilter;
use crate::project::{MAX_SCRIPT_PROPS_BYTES, Project, SceneDef};
use crate::sound::{GROUPS, Group, Place, Reach, Start};
use crate::story::Ask;
use crate::text::MAX_TEXT;
use crate::tiles::{EMPTY, SetError};
use crate::vars::{MAX_VAR_NUMS, Var, VarError, Vars};
use crate::world::{Event, World};
use alloc::format;
use alloc::rc::Rc;
use alloc::string::String;
use alloc::vec::Vec;

/// Largest request the host may send (bytes).
pub const MAX_REQUEST_BYTES: usize = 16 * 1024;
/// Largest reply the core writes (bytes). Operations that could exceed it
/// return a page and say how to ask for the rest.
pub const MAX_REPLY_BYTES: usize = 128 * 1024;
/// Events or script attachments per page.
const PAGE: usize = 256;

// -- Error codes (in replies as `e`) ---------------------------------------

pub const E_BAD_REQUEST: i32 = -1;
pub const E_UNKNOWN_OP: i32 = -2;
pub const E_NOT_FOUND: i32 = -3;
pub const E_LIMIT: i32 = -4;
pub const E_UNSUPPORTED: i32 = -5;
pub const E_BAD_VALUE: i32 = -6;

/// Return codes of `set_prop` (the FFI passes them on).
pub const SET_OK: i32 = 0;
pub const SET_NO_ENTITY: i32 = -1;
pub const SET_NO_COMPONENT: i32 = -2;
pub const SET_READ_ONLY: i32 = -3;
pub const SET_BAD_VALUE: i32 = -4;
pub const SET_BAD_PROP: i32 = -5;
/// The cell is outside of what a tile map can hold.
pub const SET_TOO_FAR: i32 = -7;
/// The game has changed as many parts of its tile maps as it may.
pub const SET_TOO_MANY: i32 = -8;

/// What `get_tile` gives for an entity without a tile map (a cell without a
/// tile is [`EMPTY`], -1).
pub const TILE_NO_MAP: i32 = -2;
/// What `get_tile` gives for a column or row that is not a whole number.
pub const TILE_BAD_CELL: i32 = -4;

pub(crate) struct Fail(pub(crate) i32, pub(crate) &'static str);

pub(crate) type Out = Result<(), Fail>;

pub(crate) fn bad(m: &'static str) -> Fail {
    Fail(E_BAD_REQUEST, m)
}

// -- Property table ---------------------------------------------------------

/// How a property's number is read: a float, a boolean (0 or 1) or a whole
/// number.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ty {
    Float,
    Bool,
    Int,
}

impl Ty {
    fn letter(self) -> &'static str {
        match self {
            Ty::Float => "f",
            Ty::Bool => "b",
            Ty::Int => "i",
        }
    }
}

const BIG: f64 = f32::MAX as f64;
const U32_MAX: f64 = u32::MAX as f64;

/// One entry of [`PROPS`].
pub struct PropDef {
    pub name: &'static str,
    pub ty: Ty,
    pub write: bool,
    /// Accepted range for writes (inclusive).
    pub lo: f64,
    pub hi: f64,
}

const fn rw(name: &'static str, ty: Ty, lo: f64, hi: f64) -> PropDef {
    PropDef {
        name,
        ty,
        write: true,
        lo,
        hi,
    }
}

const fn ro(name: &'static str, ty: Ty) -> PropDef {
    PropDef {
        name,
        ty,
        write: false,
        lo: 0.0,
        hi: 0.0,
    }
}

use Ty::{Bool as B, Float as F, Int as I};

/// Every property scripts can read or write. A property's number is its
/// index; scripts fetch this table with the `props` operation, so the names
/// live only here. `get_prop` and `set_prop` match on the same indices (a
/// test checks the landmarks).
pub const PROPS: &[PropDef] = &[
    // 0..5: Transform2D
    rw("transform2d.position.x", F, -BIG, BIG),
    rw("transform2d.position.y", F, -BIG, BIG),
    rw("transform2d.rotation", F, -BIG, BIG),
    rw("transform2d.scale.x", F, -BIG, BIG),
    rw("transform2d.scale.y", F, -BIG, BIG),
    // 5..8: world-space 2D
    ro("world2d.position.x", F),
    ro("world2d.position.y", F),
    ro("world2d.rotation", F),
    // 8..15: Transform3D
    rw("transform3d.position.x", F, -BIG, BIG),
    rw("transform3d.position.y", F, -BIG, BIG),
    rw("transform3d.position.z", F, -BIG, BIG),
    rw("transform3d.yaw", F, -BIG, BIG),
    rw("transform3d.scale.x", F, -BIG, BIG),
    rw("transform3d.scale.y", F, -BIG, BIG),
    rw("transform3d.scale.z", F, -BIG, BIG),
    // 15..18: world-space 3D
    ro("world3d.position.x", F),
    ro("world3d.position.y", F),
    ro("world3d.position.z", F),
    // 18..25: SpriteRenderer
    rw("sprite.frame", I, 0.0, U32_MAX),
    rw("sprite.layer", I, -32768.0, 32767.0),
    rw("sprite.order", I, -32768.0, 32767.0),
    rw("sprite.tint", I, 0.0, U32_MAX),
    rw("sprite.flipX", B, 0.0, 1.0),
    rw("sprite.flipY", B, 0.0, 1.0),
    rw("sprite.visible", B, 0.0, 1.0),
    // 25..27: MeshRenderer
    rw("mesh.tint", I, 0.0, U32_MAX),
    rw("mesh.visible", B, 0.0, 1.0),
    // 27..39: CharacterController2D
    rw("controller2d.enabled", B, 0.0, 1.0),
    rw("controller2d.velocity.x", F, -BIG, BIG),
    rw("controller2d.velocity.y", F, -BIG, BIG),
    rw("controller2d.grounded", B, 0.0, 1.0),
    rw("controller2d.coyote", F, 0.0, 1.0),
    ro("controller2d.facingLeft", B),
    rw("controller2d.speed", F, 0.0, 1.0e3),
    rw("controller2d.acceleration", F, 0.0, 1.0e5),
    rw("controller2d.jumpSpeed", F, 0.0, 1.0e3),
    rw("controller2d.gravity", F, 0.0, 1.0e4),
    rw("controller2d.maxFallSpeed", F, 0.0, 1.0e3),
    rw("controller2d.coyoteTime", F, 0.0, 1.0),
    // 39..53: CharacterController3D
    rw("controller3d.enabled", B, 0.0, 1.0),
    rw("controller3d.velocity.x", F, -BIG, BIG),
    rw("controller3d.velocity.y", F, -BIG, BIG),
    rw("controller3d.velocity.z", F, -BIG, BIG),
    rw("controller3d.grounded", B, 0.0, 1.0),
    rw("controller3d.coyote", F, 0.0, 1.0),
    rw("controller3d.yaw", F, -BIG, BIG),
    rw("controller3d.speed", F, 0.0, 1.0e3),
    rw("controller3d.acceleration", F, 0.0, 1.0e5),
    rw("controller3d.jumpSpeed", F, 0.0, 1.0e3),
    rw("controller3d.gravity", F, 0.0, 1.0e4),
    rw("controller3d.maxFallSpeed", F, 0.0, 1.0e3),
    rw("controller3d.turnSpeed", F, 0.0, 1.0e3),
    rw("controller3d.coyoteTime", F, 0.0, 1.0),
    // 53..60: cameras
    rw("camera2d.zoom", F, 0.01, 100.0),
    rw("camera2d.offset.x", F, -BIG, BIG),
    rw("camera2d.offset.y", F, -BIG, BIG),
    rw("camera3d.fovY", F, 0.174_532_93, 2.094_395_2),
    rw("camera3d.offset.x", F, -BIG, BIG),
    rw("camera3d.offset.y", F, -BIG, BIG),
    rw("camera3d.offset.z", F, -BIG, BIG),
    // 60..65: Tilemap2D
    ro("tilemap2d.cell.x", F),
    ro("tilemap2d.cell.y", F),
    rw("tilemap2d.visible", B, 0.0, 1.0),
    rw("tilemap2d.solid", B, 0.0, 1.0),
    rw("tilemap2d.tint", I, 0.0, U32_MAX),
    // 65..69: Parallax2D
    rw("parallax2d.factor.x", F, -8.0, 8.0),
    rw("parallax2d.factor.y", F, -8.0, 8.0),
    rw("parallax2d.scroll.x", F, -8192.0, 8192.0),
    rw("parallax2d.scroll.y", F, -8192.0, 8192.0),
    // 69..76: Text2D
    rw("text2d.layer", I, -32768.0, 32767.0),
    rw("text2d.order", I, -32768.0, 32767.0),
    rw("text2d.tint", I, 0.0, U32_MAX),
    rw("text2d.shadow", I, 0.0, U32_MAX),
    rw("text2d.visible", B, 0.0, 1.0),
    rw("text2d.speed", F, 0.0, 1000.0),
    rw("text2d.width", I, 0.0, 4096.0),
    // 76..78: DialoguePlayer
    ro("dialogue.playing", B),
    rw("dialogue.freeze", B, 0.0, 1.0),
    // 78..82: AnimationPlayer
    ro("animation.playing", B),
    rw("animation.time", F, 0.0, 3600.0),
    rw("animation.speed", F, 0.0, 16.0),
    rw("animation.blend", F, 0.0, 10.0),
    // 82..86: the sky and the fog of the scene. They belong to no entity.
    rw("environment.clearColor", I, 0.0, U32_MAX),
    rw("environment.fogColor", I, 0.0, U32_MAX),
    rw("environment.fogNear", F, 0.0, 1.0e5),
    rw("environment.fogFar", F, 0.0, 1.0e5),
    // 86..91: Light
    rw("light.color", I, 0.0, U32_MAX),
    rw("light.ambient", I, 0.0, U32_MAX),
    rw("light.direction.x", F, -BIG, BIG),
    rw("light.direction.y", F, -BIG, BIG),
    rw("light.direction.z", F, -BIG, BIG),
    // 91: CharacterController3D
    rw("controller3d.stepHeight", F, 0.0, 100.0),
    // 92..95: SoundSource
    rw("sound.playing", B, 0.0, 1.0),
    rw("sound.volume", F, 0.0, 2.0),
    rw("sound.pitch", F, 0.25, 4.0),
    // 95: Environment, 96..98: Light
    rw("environment.light", I, 0.0, U32_MAX),
    rw("light.range", F, 0.01, 1.0e5),
    rw("light.intensity", F, 0.0, 16.0),
    // 98..103: the look of the scene
    rw("look.glow", F, 0.0, 4.0),
    rw("look.grain", F, 0.0, 1.0),
    rw("look.vignette", F, 0.0, 1.0),
    rw("look.fade", F, 0.0, 1.0),
    rw("look.fadeColor", I, 0.0, U32_MAX),
    // 103..106: ParticleEmitter
    rw("particles.playing", B, 0.0, 1.0),
    rw("particles.rate", F, 0.0, 1000.0),
    rw("particles.burst", I, 0.0, 1000.0),
    // 106: Environment, 107: MeshRenderer, 108: Trail
    rw("environment.wetness", F, 0.0, 1.0),
    rw("mesh.glowStrength", F, 0.0, 4.0),
    rw("trail.playing", B, 0.0, 1.0),
    // 109: Light
    rw("light.ground", I, 0.0, U32_MAX),
    // 110: Body3D
    ro("body3d.mass", F),
];

/// The properties that belong to the scene and not to an entity.
const fn of_the_scene(prop: usize) -> bool {
    matches!(prop, 82..=85 | 95 | 98..=102 | 106)
}

fn flag(v: bool) -> f64 {
    if v { 1.0 } else { 0.0 }
}

fn num(v: f32) -> f64 {
    f64::from(v)
}

/// A colour as scripts read and write it, 0xRRGGBBAA. The engine keeps the
/// four bytes in memory order, so red is its lowest byte.
fn colour(tint: u32) -> f64 {
    f64::from(tint.swap_bytes())
}

/// Reads property `prop` of `e`. `None` when the entity or the component
/// does not exist, or the property number is unknown.
pub fn get_prop(w: &World, e: Entity, prop: usize) -> Option<f64> {
    let t2 = || w.transform2d.get(e);
    let t3 = || w.transform3d.get(e);
    let w2 = || w.world2d.get(e);
    let w3 = || w.world3d.get(e);
    let sp = || w.sprite.get(e);
    let c2 = || w.controller2d.get(e);
    let c3 = || w.controller3d.get(e);
    Some(match prop {
        0 => num(t2()?.position.x),
        1 => num(t2()?.position.y),
        2 => num(t2()?.rotation),
        3 => num(t2()?.scale.x),
        4 => num(t2()?.scale.y),
        5 => num(w2()?.position.x),
        6 => num(w2()?.position.y),
        7 => num(w2()?.rotation),
        8 => num(t3()?.position.x),
        9 => num(t3()?.position.y),
        10 => num(t3()?.position.z),
        11 => num(t3()?.rotation.heading()),
        12 => num(t3()?.scale.x),
        13 => num(t3()?.scale.y),
        14 => num(t3()?.scale.z),
        15 => num(w3()?.position.x),
        16 => num(w3()?.position.y),
        17 => num(w3()?.position.z),
        18 => f64::from(sp()?.frame),
        19 => f64::from(sp()?.layer),
        20 => f64::from(sp()?.order),
        21 => colour(sp()?.tint),
        22 => flag(sp()?.flip_x),
        23 => flag(sp()?.flip_y),
        24 => flag(sp()?.visible),
        25 => colour(w.mesh.get(e)?.tint),
        26 => flag(w.mesh.get(e)?.visible),
        27 => flag(c2()?.enabled),
        28 => num(c2()?.velocity.x),
        29 => num(c2()?.velocity.y),
        30 => flag(c2()?.grounded),
        31 => num(c2()?.coyote),
        32 => flag(c2()?.facing_left),
        33 => num(c2()?.speed),
        34 => num(c2()?.acceleration),
        35 => num(c2()?.jump_speed),
        36 => num(c2()?.gravity),
        37 => num(c2()?.max_fall_speed),
        38 => num(c2()?.coyote_time),
        39 => flag(c3()?.enabled),
        40 => num(c3()?.velocity.x),
        41 => num(c3()?.velocity.y),
        42 => num(c3()?.velocity.z),
        43 => flag(c3()?.grounded),
        44 => num(c3()?.coyote),
        45 => num(c3()?.yaw),
        46 => num(c3()?.speed),
        47 => num(c3()?.acceleration),
        48 => num(c3()?.jump_speed),
        49 => num(c3()?.gravity),
        50 => num(c3()?.max_fall_speed),
        51 => num(c3()?.turn_speed),
        52 => num(c3()?.coyote_time),
        53 => num(w.camera2d.get(e)?.zoom),
        54 => num(w.camera2d.get(e)?.offset.x),
        55 => num(w.camera2d.get(e)?.offset.y),
        56 => num(w.camera3d.get(e)?.fov_y),
        57 => num(w.camera3d.get(e)?.offset.x),
        58 => num(w.camera3d.get(e)?.offset.y),
        59 => num(w.camera3d.get(e)?.offset.z),
        60 => f64::from(w.tilemap.get(e)?.cell[0]),
        61 => f64::from(w.tilemap.get(e)?.cell[1]),
        62 => flag(w.tilemap.get(e)?.visible),
        63 => flag(w.tilemap.get(e)?.solid),
        64 => colour(w.tilemap.get(e)?.tint),
        65 => num(w.parallax.get(e)?.factor.x),
        66 => num(w.parallax.get(e)?.factor.y),
        67 => num(w.parallax.get(e)?.scroll.x),
        68 => num(w.parallax.get(e)?.scroll.y),
        69 => f64::from(w.text.get(e)?.layer),
        70 => f64::from(w.text.get(e)?.order),
        71 => colour(w.text.get(e)?.tint),
        72 => colour(w.text.get(e)?.shadow),
        73 => flag(w.text.get(e)?.visible),
        74 => num(w.text.get(e)?.speed),
        75 => f64::from(w.text.get(e)?.width),
        76 => flag(w.dialogue.get(e)?.is_playing()),
        77 => flag(w.dialogue.get(e)?.freeze),
        78 => flag(w.animation.get(e)?.playing),
        79 => num(w.animation.get(e)?.time),
        80 => num(w.animation.get(e)?.speed),
        81 => num(w.animation.get(e)?.blend),
        82 => colour(w.environment.clear_color),
        83 => colour(w.environment.fog_color),
        84 => num(w.environment.fog_near),
        85 => num(w.environment.fog_far),
        86 => colour(w.light.get(e)?.color),
        87 => colour(w.light.get(e)?.ambient),
        88 => num(w.light.get(e)?.direction.x),
        89 => num(w.light.get(e)?.direction.y),
        90 => num(w.light.get(e)?.direction.z),
        91 => num(c3()?.step_height),
        92 => flag(w.sound.get(e)?.playing),
        93 => num(w.sound.get(e)?.volume),
        94 => num(w.sound.get(e)?.pitch),
        95 => colour(w.environment.light),
        96 => num(w.light.get(e)?.range),
        97 => num(w.light.get(e)?.intensity),
        98 => num(w.effects.glow),
        99 => num(w.effects.grain),
        100 => num(w.effects.vignette),
        101 => num(w.effects.fade),
        102 => colour(w.effects.fade_color),
        103 => flag(w.emitter.get(e)?.playing),
        104 => num(w.emitter.get(e)?.rate),
        // What it lets go of when it comes; a write asks for some more.
        105 => f64::from(w.emitter.get(e)?.burst),
        106 => num(w.environment.wet.strength),
        107 => num(w.mesh.get(e)?.glow_strength),
        108 => flag(w.trail.get(e)?.playing),
        109 => {
            let l = w.light.get(e)?;
            colour(l.ground.unwrap_or(l.ambient))
        }
        110 => num(w.body3d.get(e)?.mass),
        _ => return None,
    })
}

/// Writes property `prop` of `e`. Returns one of the `SET_*` codes.
pub fn set_prop(w: &mut World, e: Entity, prop: usize, value: f64) -> i32 {
    let Some(def) = PROPS.get(prop) else {
        return SET_BAD_PROP;
    };
    if !of_the_scene(prop) && !w.is_alive(e) {
        return SET_NO_ENTITY;
    }
    if !def.write {
        return SET_READ_ONLY;
    }
    let ok = match def.ty {
        Ty::Float => value.is_finite() && value >= def.lo && value <= def.hi,
        Ty::Bool => value == 0.0 || value == 1.0,
        Ty::Int => value >= def.lo && value <= def.hi && math::floor64(value) == value,
    };
    if !ok {
        return SET_BAD_VALUE;
    }
    let x = value as f32;
    let on = value == 1.0;
    // `Some(())` when the component exists and the field was written.
    let done: Option<()> = (|| {
        match prop {
            0 => w.transform2d.get_mut(e)?.position.x = x,
            1 => w.transform2d.get_mut(e)?.position.y = x,
            2 => w.transform2d.get_mut(e)?.rotation = x,
            3 => w.transform2d.get_mut(e)?.scale.x = x,
            4 => w.transform2d.get_mut(e)?.scale.y = x,
            8 => w.transform3d.get_mut(e)?.position.x = x,
            9 => w.transform3d.get_mut(e)?.position.y = x,
            10 => w.transform3d.get_mut(e)?.position.z = x,
            11 => {
                w.transform3d.get_mut(e)?.rotation = Quat::from_yaw(x);
                // The controller of a character says in every step where it faces.
                if let Some(c) = w.controller3d.get_mut(e) {
                    c.yaw = x;
                }
            }
            12 => w.transform3d.get_mut(e)?.scale.x = x,
            13 => w.transform3d.get_mut(e)?.scale.y = x,
            14 => w.transform3d.get_mut(e)?.scale.z = x,
            18 => w.sprite.get_mut(e)?.frame = value as u32,
            19 => w.sprite.get_mut(e)?.layer = value as i16,
            20 => w.sprite.get_mut(e)?.order = value as i16,
            21 => w.sprite.get_mut(e)?.tint = (value as u32).swap_bytes(),
            22 => w.sprite.get_mut(e)?.flip_x = on,
            23 => w.sprite.get_mut(e)?.flip_y = on,
            24 => w.sprite.get_mut(e)?.visible = on,
            25 => w.mesh.get_mut(e)?.tint = (value as u32).swap_bytes(),
            26 => w.mesh.get_mut(e)?.visible = on,
            27 => w.controller2d.get_mut(e)?.enabled = on,
            28 => w.controller2d.get_mut(e)?.velocity.x = x,
            29 => w.controller2d.get_mut(e)?.velocity.y = x,
            30 => w.controller2d.get_mut(e)?.grounded = on,
            31 => w.controller2d.get_mut(e)?.coyote = x,
            33 => w.controller2d.get_mut(e)?.speed = x,
            34 => w.controller2d.get_mut(e)?.acceleration = x,
            35 => w.controller2d.get_mut(e)?.jump_speed = x,
            36 => w.controller2d.get_mut(e)?.gravity = x,
            37 => w.controller2d.get_mut(e)?.max_fall_speed = x,
            38 => w.controller2d.get_mut(e)?.coyote_time = x,
            39 => w.controller3d.get_mut(e)?.enabled = on,
            40 => w.controller3d.get_mut(e)?.velocity.x = x,
            41 => w.controller3d.get_mut(e)?.velocity.y = x,
            42 => w.controller3d.get_mut(e)?.velocity.z = x,
            43 => w.controller3d.get_mut(e)?.grounded = on,
            44 => w.controller3d.get_mut(e)?.coyote = x,
            45 => w.controller3d.get_mut(e)?.yaw = x,
            46 => w.controller3d.get_mut(e)?.speed = x,
            47 => w.controller3d.get_mut(e)?.acceleration = x,
            48 => w.controller3d.get_mut(e)?.jump_speed = x,
            49 => w.controller3d.get_mut(e)?.gravity = x,
            50 => w.controller3d.get_mut(e)?.max_fall_speed = x,
            51 => w.controller3d.get_mut(e)?.turn_speed = x,
            52 => w.controller3d.get_mut(e)?.coyote_time = x,
            53 => w.camera2d.get_mut(e)?.zoom = x,
            54 => w.camera2d.get_mut(e)?.offset.x = x,
            55 => w.camera2d.get_mut(e)?.offset.y = x,
            56 => w.camera3d.get_mut(e)?.fov_y = x,
            57 => w.camera3d.get_mut(e)?.offset.x = x,
            58 => w.camera3d.get_mut(e)?.offset.y = x,
            59 => w.camera3d.get_mut(e)?.offset.z = x,
            62 => w.tilemap.get_mut(e)?.visible = on,
            63 => w.tilemap.get_mut(e)?.solid = on,
            64 => w.tilemap.get_mut(e)?.tint = (value as u32).swap_bytes(),
            65 => w.parallax.get_mut(e)?.factor.x = x,
            66 => w.parallax.get_mut(e)?.factor.y = x,
            67 => w.parallax.get_mut(e)?.scroll.x = x,
            68 => w.parallax.get_mut(e)?.scroll.y = x,
            69 => w.text.get_mut(e)?.layer = value as i16,
            70 => w.text.get_mut(e)?.order = value as i16,
            71 => w.text.get_mut(e)?.tint = (value as u32).swap_bytes(),
            72 => w.text.get_mut(e)?.shadow = (value as u32).swap_bytes(),
            73 => w.text.get_mut(e)?.visible = on,
            74 => w.text.get_mut(e)?.speed = x,
            75 => w.text.get_mut(e)?.width = value as u16,
            77 => w.dialogue.get_mut(e)?.freeze = on,
            79 => {
                let p = w.animation.get_mut(e)?;
                p.time = math::min(x, p.current().map_or(0.0, |c| c.duration));
            }
            80 => w.animation.get_mut(e)?.speed = x,
            81 => w.animation.get_mut(e)?.blend = x,
            82 => w.environment.clear_color = (value as u32).swap_bytes(),
            83 => w.environment.fog_color = (value as u32).swap_bytes(),
            84 => w.environment.fog_near = x,
            85 => w.environment.fog_far = x,
            86 => w.light.get_mut(e)?.color = (value as u32).swap_bytes(),
            87 => w.light.get_mut(e)?.ambient = (value as u32).swap_bytes(),
            88 => w.light.get_mut(e)?.direction.x = x,
            89 => w.light.get_mut(e)?.direction.y = x,
            90 => w.light.get_mut(e)?.direction.z = x,
            91 => w.controller3d.get_mut(e)?.step_height = x,
            92 => w.sound.get_mut(e)?.playing = on,
            93 => w.sound.get_mut(e)?.volume = x,
            94 => w.sound.get_mut(e)?.pitch = x,
            95 => w.environment.light = (value as u32).swap_bytes(),
            96 => {
                // The sun is everywhere.
                let lamp = w.light.get_mut(e).filter(|l| l.range > 0.0);
                lamp?.range = x;
            }
            97 => w.light.get_mut(e)?.intensity = x,
            98 => w.effects.glow = x,
            99 => w.effects.grain = x,
            100 => w.effects.vignette = x,
            101 => w.effects.fade = x,
            102 => w.effects.fade_color = (value as u32).swap_bytes(),
            103 => w.emitter.get_mut(e)?.playing = on,
            104 => w.emitter.get_mut(e)?.rate = x,
            105 => {
                let emitter = *w.emitter.get(e)?;
                w.particles.burst(e, &emitter, value as u32);
            }
            106 => w.environment.wet.strength = x,
            107 => w.mesh.get_mut(e)?.glow_strength = x,
            108 => w.trail.get_mut(e)?.playing = on,
            109 => w.light.get_mut(e)?.ground = Some((value as u32).swap_bytes()),
            _ => return None,
        }
        Some(())
    })();
    if done.is_some() {
        if (8..=11).contains(&prop) {
            w.stamp_body(e);
        }
        SET_OK
    } else {
        SET_NO_COMPONENT
    }
}

// -- Math and random numbers -------------------------------------------------

pub const MATH_SIN: u32 = 0;
pub const MATH_COS: u32 = 1;
pub const MATH_TAN: u32 = 2;
pub const MATH_ATAN2: u32 = 3;
pub const MATH_SQRT: u32 = 4;
/// Random float in `[0, 1)`.
pub const RNG_FLOAT: u32 = 10;
/// Random 32-bit integer.
pub const RNG_U32: u32 = 11;
/// Random integer in `[0, a)`.
pub const RNG_BELOW: u32 = 12;
/// Mixes `a` into the generator, so that the numbers go on another way. Gives 0.
pub const RNG_STIR: u32 = 13;

/// Platform-independent math for scripts (JavaScript's `Math.sin` and
/// friends differ between browsers) and draws from the world's seeded
/// generator. NaN for an unknown operation.
pub fn script_math(w: &mut World, op: u32, a: f64, b: f64) -> f64 {
    let (x, y) = (a as f32, b as f32);
    match op {
        MATH_SIN => num(math::sin(x)),
        MATH_COS => num(math::cos(x)),
        MATH_TAN => num(math::tan(x)),
        MATH_ATAN2 => num(math::atan2(x, y)),
        MATH_SQRT => num(math::sqrt(x)),
        RNG_FLOAT => num(w.rng.next_f32()),
        RNG_U32 => f64::from(w.rng.next_u32()),
        RNG_BELOW => {
            let bound = if a.is_finite() && a >= 0.0 {
                a as u32
            } else {
                0
            };
            f64::from(w.rng.below(bound))
        }
        RNG_STIR => {
            // Adding zero makes the two zeros one.
            w.rng.stir((a + 0.0).to_bits());
            0.0
        }
        _ => f64::NAN,
    }
}

// -- Request parsing helpers --------------------------------------------------

struct Req<'a>(&'a Value);

impl Req<'_> {
    fn str(&self, key: &str) -> Result<&str, Fail> {
        match self.0.get(key) {
            Some(Value::String(s)) => Ok(s),
            _ => Err(bad("a string field is missing or has the wrong type")),
        }
    }
    fn opt_str(&self, key: &str) -> Result<Option<&str>, Fail> {
        match self.0.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(s)),
            Some(_) => Err(bad("a string field has the wrong type")),
        }
    }
    fn num(&self, key: &str) -> Result<f64, Fail> {
        match self.0.get(key) {
            Some(Value::Number(n)) => Ok(*n),
            _ => Err(bad("a number field is missing or has the wrong type")),
        }
    }
    fn opt_num(&self, key: &str) -> Result<Option<f64>, Fail> {
        match self.0.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Number(n)) => Ok(Some(*n)),
            Some(_) => Err(bad("a number field has the wrong type")),
        }
    }
    /// A number that must be within a range, if there is one.
    fn within(&self, key: &str, lo: f32, hi: f32) -> Result<Option<f32>, Fail> {
        match self.opt_num(key)? {
            None => Ok(None),
            Some(n) if n >= f64::from(lo) && n <= f64::from(hi) => Ok(Some(n as f32)),
            Some(_) => Err(Fail(E_BAD_VALUE, "a number is out of its range")),
        }
    }
    fn flag(&self, key: &str, default: bool) -> Result<bool, Fail> {
        match self.0.get(key) {
            None | Some(Value::Null) => Ok(default),
            Some(Value::Bool(b)) => Ok(*b),
            Some(_) => Err(bad("a boolean field has the wrong type")),
        }
    }
    fn entity_of(v: &Value) -> Result<Entity, Fail> {
        match v {
            Value::Number(n) if *n >= 1.0 && *n <= U32_MAX && math::floor64(*n) == *n => {
                Ok(Entity(*n as u32))
            }
            _ => Err(bad("an entity id must be an integer from 1 to 4294967295")),
        }
    }
    fn entity(&self, key: &str) -> Result<Entity, Fail> {
        Req::entity_of(
            self.0
                .get(key)
                .ok_or_else(|| bad("an entity id is missing"))?,
        )
    }
    fn opt_entity(&self, key: &str) -> Result<Option<Entity>, Fail> {
        match self.0.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(v) => Req::entity_of(v).map(Some),
        }
    }
    /// A vector of exactly `N` finite numbers.
    fn vector<const N: usize>(&self, key: &str) -> Result<[f32; N], Fail> {
        let Some(Value::Array(items)) = self.0.get(key) else {
            return Err(bad("a vector field is missing or is not an array"));
        };
        if items.len() != N {
            return Err(bad("a vector has the wrong number of items"));
        }
        let mut out = [0.0f32; N];
        for (slot, item) in out.iter_mut().zip(items) {
            let Value::Number(n) = item else {
                return Err(bad("vector items must be numbers"));
            };
            let f = *n as f32;
            if !f.is_finite() {
                return Err(Fail(E_BAD_VALUE, "vector items must fit a 32-bit float"));
            }
            *slot = f;
        }
        Ok(out)
    }
    /// A list of numbers of any length.
    fn numbers(&self, key: &str) -> Result<Vec<f64>, Fail> {
        let Some(Value::Array(items)) = self.0.get(key) else {
            return Err(bad("a list is missing or is not an array"));
        };
        items
            .iter()
            .map(|item| match item {
                Value::Number(n) if n.is_finite() => Ok(*n),
                _ => Err(bad("the items of a list must be numbers")),
            })
            .collect()
    }
    fn index(&self, key: &str) -> Result<usize, Fail> {
        match self.opt_num(key)? {
            None => Ok(0),
            Some(n) if n >= 0.0 && n <= f64::from(u32::MAX) && math::floor64(n) == n => {
                Ok(n as usize)
            }
            Some(_) => Err(Fail(E_BAD_VALUE, "an index is a non-negative integer")),
        }
    }
}

/// A column or row number as scripts send it: a whole number that fits.
fn cell_number(v: f64) -> Option<i32> {
    (v >= f64::from(i32::MIN) && v <= f64::from(i32::MAX) && math::floor64(v) == v)
        .then_some(v as i32)
}

/// The tile in a cell of `e`'s map: the number of its frame, -1 for none,
/// [`TILE_NO_MAP`] or [`TILE_BAD_CELL`].
pub fn get_tile(w: &World, e: Entity, column: f64, row: f64) -> i32 {
    let Some(map) = w.tilemap.get(e) else {
        return TILE_NO_MAP;
    };
    match (cell_number(column), cell_number(row)) {
        (Some(c), Some(r)) => i32::from(map.get(c, r)),
        _ => TILE_BAD_CELL,
    }
}

fn push_id(out: &mut String, e: Entity) {
    out.push_str(&format!("{}", e.0));
}

fn push_vec<const N: usize>(out: &mut String, v: [f32; N]) {
    out.push('[');
    for (i, x) in v.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        write_f64(out, f64::from(*x));
    }
    out.push(']');
}

fn error_reply(out: &mut String, code: i32, message: &str) {
    out.clear();
    out.push_str(&format!("{{\"e\":{code},\"m\":"));
    write_string(out, message);
    out.push('}');
}

fn yes_no(out: &mut String, yes: bool) {
    out.push_str(if yes { "{\"v\":true}" } else { "{\"v\":false}" });
}

// -- Operations ---------------------------------------------------------------

impl Engine {
    /// Writes a component property for a script ([`set_prop`]).
    pub fn script_set(&mut self, e: Entity, prop: usize, value: f64) -> i32 {
        let (_, world, _) = self.parts_mut();
        set_prop(world, e, prop, value)
    }

    /// Math and random draws for scripts ([`script_math`]).
    pub fn script_set_tile(&mut self, e: Entity, column: f64, row: f64, tile: f64) -> i32 {
        let (project, w, _) = self.parts_mut();
        if !w.is_alive(e) {
            return SET_NO_ENTITY;
        }
        let Some(map) = w.tilemap.get(e) else {
            return SET_NO_COMPONENT;
        };
        let frames = project
            .asset(map.atlas)
            .and_then(|a| a.sheet.as_ref())
            .map_or(0, |s| s.frames());
        let whole = tile >= f64::from(EMPTY) && tile < f64::from(frames);
        let (Some(c), Some(r)) = (cell_number(column), cell_number(row)) else {
            return SET_BAD_VALUE;
        };
        if !whole || math::floor64(tile) != tile {
            return SET_BAD_VALUE;
        }
        match w.set_tile(e, c, r, tile as i16) {
            None => SET_NO_COMPONENT,
            Some(Ok(())) => SET_OK,
            Some(Err(SetError::TooFar)) => SET_TOO_FAR,
            Some(Err(SetError::TooMany)) => SET_TOO_MANY,
        }
    }

    /// Platform-independent math and seeded random draws; see the operation
    /// numbers above.
    pub fn script_math(&mut self, op: u32, a: f64, b: f64) -> f64 {
        let (_, world, _) = self.parts_mut();
        script_math(world, op, a, b)
    }

    /// Runs one script request and writes its JSON reply into `out`
    /// (cleared first). Returns false when the reply is an error object.
    pub fn script_call(&mut self, request: &[u8], out: &mut String) -> bool {
        out.clear();
        let result = if request.len() > MAX_REQUEST_BYTES {
            Err(bad("request is larger than 16 KiB"))
        } else {
            match json::parse(request) {
                Ok(v) => self.dispatch(&v, out),
                Err(_) => Err(bad("request is not valid JSON")),
            }
        };
        let result = match result {
            Ok(()) if out.len() > MAX_REPLY_BYTES => {
                Err(Fail(E_LIMIT, "reply is larger than 128 KiB"))
            }
            other => other,
        };
        match result {
            Ok(()) => true,
            Err(Fail(code, message)) => {
                error_reply(out, code, message);
                false
            }
        }
    }

    fn dispatch(&mut self, v: &Value, out: &mut String) -> Out {
        let req = Req(v);
        let op = req.str("op")?;
        let (project, world, events) = self.parts_mut();
        match op {
            "props" => op_props(out),
            "find" => {
                let name = req.str("name")?;
                let found = if v.get("under").is_some() {
                    world.find_below(req.entity("under")?, name)
                } else {
                    world.find(name)
                };
                out.push_str("{\"id\":");
                push_id(out, found.unwrap_or(Entity(0)));
                out.push('}');
                Ok(())
            }
            "withTag" => {
                let ids = world
                    .tag(req.str("tag")?)
                    .map(|t| world.with_tag(t))
                    .unwrap_or_default();
                out.push_str("{\"ids\":[");
                for (i, e) in ids.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    push_id(out, *e);
                }
                out.push_str("]}");
                Ok(())
            }
            "info" => op_info(world, req.entity("id")?, out),
            "inspect" => crate::inspect::op_inspect(project, world, v, out),
            "hasTag" => {
                let e = req.entity("id")?;
                let yes = world
                    .tag(req.str("tag")?)
                    .is_some_and(|t| world.has_tag(e, t));
                yes_no(out, yes);
                Ok(())
            }
            "spawn" => op_spawn(project, world, &req, out),
            "despawn" => {
                let e = req.entity("id")?;
                if !world.is_alive(e) {
                    return Err(Fail(E_NOT_FOUND, "no such entity"));
                }
                world.despawn(e);
                out.push_str("{}");
                Ok(())
            }
            "playSprite" | "playAnimation" => {
                let e = req.entity("id")?;
                if !world.is_alive(e) {
                    return Err(Fail(E_NOT_FOUND, "no such entity"));
                }
                let clip = req.str("clip")?;
                let ok = if op == "playSprite" {
                    world.play_sprite_clip(e, clip)
                } else {
                    world.play_animation(e, clip, req.flag("keep", false)?)
                };
                yes_no(out, ok);
                Ok(())
            }
            "palette" => op_palette(project, world, &req, out),
            "stopAnimation" => {
                let ok = world.stop_animation(req.entity("id")?, req.str("clip")?);
                yes_no(out, ok);
                Ok(())
            }
            "clip" => {
                let p = world.animation.get(req.entity("id")?);
                let clip = p.and_then(|p| p.current());
                out.push_str("{\"v\":");
                write_string(out, clip.map_or("", |c| c.name.as_str()));
                out.push('}');
                Ok(())
            }
            "teleport" => op_teleport(world, &req, out),
            "scene" => {
                if req.flag("reload", false)? {
                    world.request_reload();
                } else {
                    let Some(i) = project.scene_index(req.str("id")?) else {
                        return Err(Fail(E_NOT_FOUND, "no such scene"));
                    };
                    let at = thing(project, i, req.opt_str("at")?)?;
                    world.request_scene_at(i, at);
                }
                out.push_str("{}");
                Ok(())
            }
            "newGame" => {
                world.request_new_game();
                out.push_str("{}");
                Ok(())
            }
            "entered" => {
                out.push_str("{\"v\":");
                write_string(out, world.entered.as_deref().unwrap_or(""));
                out.push('}');
                Ok(())
            }
            "save" => {
                let at = thing(project, world.scene(), req.opt_str("at")?)?;
                world.request_save(at, None);
                out.push_str("{}");
                Ok(())
            }
            "saved" => {
                yes_no(out, world.has_saved());
                Ok(())
            }
            "load" => {
                let there = world.request_saved();
                yes_no(out, there);
                Ok(())
            }
            "progress" => {
                let Some(i) = project.progress.find(req.str("id")?) else {
                    return Err(Fail(
                        E_NOT_FOUND,
                        "the project has no such chapter, quest or ending",
                    ));
                };
                out.push_str("{\"v\":");
                write_string(out, world.vars.state(i).name());
                out.push('}');
                Ok(())
            }
            "words" => {
                let Some(text) = project.text(req.str("id")?) else {
                    return Err(Fail(E_NOT_FOUND, "the project has no such text"));
                };
                out.push_str("{\"v\":");
                write_string(out, text);
                out.push('}');
                Ok(())
            }
            "forget" => {
                world.forget_saved();
                out.push_str("{}");
                Ok(())
            }
            "raycast" => op_raycast(world, &req, out),
            "path" => op_path(project, world, &req, out),
            "bodies" => op_bodies(world, &req, out),
            "bodiesSet" => op_bodies_set(world, &req, out),
            "cinematic" => op_cinematic(project, world, &req, out),
            "shake" => {
                let strength = req.within("strength", 0.0, 1000.0)?.unwrap_or(1.0);
                world.shake(strength, req.within("seconds", 0.0, 60.0)?.unwrap_or(0.4));
                out.push_str("{}");
                Ok(())
            }
            "events" => op_events(project, world, events, &req, out),
            "input" => {
                op_input(project, world, out);
                Ok(())
            }
            "over" => {
                let e = req.entity("id")?;
                if !world.is_alive(e) {
                    return Err(Fail(E_NOT_FOUND, "no such entity"));
                }
                yes_no(out, crate::pointer::over(project, world, e));
                Ok(())
            }
            "text" => op_text(project, world, &req, out),
            "dialogue" => op_dialogue(project, world, &req, out),
            "sound" => op_sound(project, world, &req, out),
            "track" => op_track(project, world, &req, out),
            "voice" => op_voice(world, &req, out),
            "soundStop" => {
                let sound = match req.opt_str("name")? {
                    Some(name) => Some(sound_named(project, name)?),
                    None => None,
                };
                world.stop_sounds(sound, req.within("fade", 0.0, 60.0)?.unwrap_or(0.0));
                out.push_str("{}");
                Ok(())
            }
            "sounding" => {
                let sound = sound_named(project, req.str("name")?)?;
                let voices = world.sounds.voices();
                yes_no(
                    out,
                    voices.iter().any(|v| v.sound == sound && !v.is_ending()),
                );
                Ok(())
            }
            "level" => op_level(world, &req, out),
            "echo" => op_echo(world, &req, out),
            "sounds" => {
                op_sounds(project, world, out);
                Ok(())
            }
            "soundNames" => {
                op_sound_names(project, out);
                Ok(())
            }
            "varSet" => op_var_set(world, &req, out),
            "varGet" => {
                let key = declared(world, req.str("key")?)?;
                out.push_str("{\"v\":");
                match world.vars.get(key) {
                    Some(v) => Vars::write_json(v, out),
                    None => out.push_str("null"),
                }
                out.push('}');
                Ok(())
            }
            "varDelete" => {
                let key = declared(world, req.str("key")?)?;
                let had = world.vars.remove(key);
                yes_no(out, had);
                Ok(())
            }
            "vars" => {
                out.push_str("{\"vars\":{");
                for (i, (k, v)) in world.vars.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write_string(out, k);
                    out.push(':');
                    Vars::write_json(v, out);
                }
                out.push_str("}}");
                Ok(())
            }
            "scripts" => op_scripts(project, world, &req, out),
            "project" => {
                op_project(project, world, out);
                Ok(())
            }
            _ => Err(Fail(E_UNKNOWN_OP, "unknown operation")),
        }
    }
}

/// The name of a thing at which a scene can be entered. It has to be one that
/// the scene has itself: what a script has spawned is not there when the scene
/// begins.
fn thing(project: &Project, scene: usize, name: Option<&str>) -> Result<Option<Rc<str>>, Fail> {
    let Some(name) = name else {
        return Ok(None);
    };
    let has = |s: &SceneDef| s.entities.iter().any(|e| e.name == name);
    if !project.scenes.get(scene).is_some_and(has) {
        return Err(Fail(
            E_NOT_FOUND,
            "the scene itself has nothing of this name",
        ));
    }
    Ok(Some(name.into()))
}

fn op_input(project: &Project, w: &World, out: &mut String) {
    let i = &w.input;
    let p = &i.pointer;
    let at = crate::pointer::in_world(project, w);
    out.push_str(&format!(
        "{{\"down\":{},\"pressed\":{},\"released\":{},\"move\":[{},{}],\"look\":[{},{}]",
        i.down,
        i.pressed,
        i.released,
        i.move_axis[0],
        i.move_axis[1],
        i.look_axis[0],
        i.look_axis[1]
    ));
    out.push_str(&format!(
        ",\"pointer\":{{\"x\":{},\"y\":{},\"here\":{},\"down\":{},\"pressed\":{},\"released\":{},\"world\":",
        p.at[0], p.at[1], p.here, p.down, p.pressed, p.released
    ));
    push_vec(out, [at.x, at.y]);
    out.push_str("}}");
}

/// The palette of a sprite or, with `map`, of a tile map: tells its name, and
/// puts on the one called `name` first (an empty name: its own colours).
fn op_palette(
    project: &Project,
    world: &mut World,
    req: &Req,
    out: &mut String,
) -> Result<(), Fail> {
    let e = req.entity("id")?;
    let of = if req.flag("map", false)? {
        world.tilemap.get_mut(e).map(|m| (m.atlas, &mut m.palette))
    } else {
        world.sprite.get_mut(e).map(|s| (s.atlas, &mut s.palette))
    };
    let Some((atlas, palette)) = of else {
        return Err(Fail(E_NOT_FOUND, "the entity has no such component"));
    };
    let Some(sheet) = project.asset(atlas).and_then(|a| a.sheet.as_ref()) else {
        return Err(Fail(E_NOT_FOUND, "the sheet is not there"));
    };
    if let Some(name) = req.opt_str("name")? {
        *palette = match name {
            "" => 0,
            _ => sheet
                .palette(name)
                .ok_or(Fail(E_NOT_FOUND, "the sheet has no palette of that name"))?,
        };
    }
    let worn = usize::from(*palette).checked_sub(1);
    out.push_str("{\"v\":");
    write_string(
        out,
        worn.and_then(|i| sheet.palettes.get(i))
            .map_or("", String::as_str),
    );
    out.push('}');
    Ok(())
}

/// Reads an entity's text, and changes it first: `set` begins another text,
/// `finish` shows all of its letters.
fn op_text(project: &Project, w: &mut World, req: &Req, out: &mut String) -> Out {
    let e = req.entity("id")?;
    let step_hz = project.simulation.fixed_step_hz;
    let Some(t) = w.text.get_mut(e) else {
        return Err(Fail(E_NOT_FOUND, "the entity has no Text2D"));
    };
    if let Some(s) = req.opt_str("set")? {
        if s.chars().count() > MAX_TEXT {
            return Err(Fail(E_LIMIT, "a text has at most 2000 characters"));
        }
        if *t.text != *s {
            t.text = s.into();
            t.age = 0;
        }
    }
    if req.flag("finish", false)? {
        t.age = u32::MAX;
    }
    let mut words = String::new();
    crate::text::expand(&t.text, &w.vars, &mut words);
    let length = words.chars().count() as u32;
    let Some(t) = w.text.get(e) else {
        return Ok(());
    };
    out.push_str("{\"text\":");
    write_string(out, &t.text);
    out.push_str(&format!(
        ",\"length\":{length},\"shown\":{}",
        t.shown(length, step_hz)
    ));
    // Where the whole text is, seen from the entity: left, top, right, bottom.
    if req.flag("box", false)?
        && let Some([left, top, right, bottom]) = crate::pointer::text_box(project, w, e)
    {
        // Whole pixels, so there is nothing to round.
        out.push_str(&format!(",\"box\":[{left},{top},{right},{bottom}]"));
    }
    out.push('}');
    Ok(())
}

/// Says what a dialogue player does, after telling it what to do: `play` a
/// dialogue (`dialogue` and `passage`, or its own), `stop`, go on (`next`) or
/// `choose` a choice, counted from 0.
fn op_dialogue(project: &Project, w: &mut World, req: &Req, out: &mut String) -> Out {
    let e = req.entity("id")?;
    let Some(p) = w.dialogue.get_mut(e) else {
        return Err(Fail(E_NOT_FOUND, "the entity has no DialoguePlayer"));
    };
    match req.opt_str("do")? {
        None => {}
        Some("play") => {
            let at = match req.opt_str("dialogue")? {
                Some(id) => {
                    let Some(at) = project.story.address(id, req.opt_str("passage")?) else {
                        return Err(Fail(E_NOT_FOUND, "no such dialogue or passage"));
                    };
                    at
                }
                None => p.start.ok_or(Fail(
                    E_BAD_VALUE,
                    "the player has no dialogue of its own: name one",
                ))?,
            };
            p.play(at);
        }
        Some("stop") => p.stop(),
        Some("next") => p.ask = Some(Ask::Next),
        Some("choose") => {
            let i = req.index("choice")?;
            p.ask = u8::try_from(i).ok().map(Ask::Choose);
        }
        Some(_) => {
            return Err(bad("do is \"play\", \"stop\", \"next\" or \"choose\""));
        }
    }
    let Some(p) = w.dialogue.get(e) else {
        return Ok(());
    };
    out.push('{');
    w.write_dialogue(project, p, out);
    out.push('}');
    Ok(())
}

// -- Sounds -------------------------------------------------------------------

fn sound_named(project: &Project, name: &str) -> Result<AssetHandle, Fail> {
    project
        .asset_handle(name)
        .filter(|h| project.sound(*h).is_some())
        .ok_or(Fail(E_NOT_FOUND, "no such sound"))
}

/// Starts a sound: at an entity (which it follows), at a point (`at`, with two
/// numbers in the 2D world and three in the 3D world), or everywhere.
fn op_sound(project: &Project, w: &mut World, req: &Req, out: &mut String) -> Out {
    let sound = sound_named(project, req.str("name")?)?;
    let entity = req.opt_entity("entity")?;
    if entity.is_some_and(|e| !w.is_alive(e)) {
        return Err(Fail(E_NOT_FOUND, "no such entity"));
    }
    let point = match req.0.get("at") {
        None | Some(Value::Null) => None,
        Some(Value::Array(a)) if a.len() == 2 => {
            let [x, y] = req.vector::<2>("at")?;
            Some(Place::Flat(
                Vec2::new(x, y),
                reach(req, project.usual_reach(false))?,
            ))
        }
        Some(_) => {
            let [x, y, z] = req.vector::<3>("at")?;
            Some(Place::Deep(
                Vec3::new(x, y, z),
                reach(req, project.usual_reach(true))?,
            ))
        }
    };
    let place = match (point, entity) {
        (Some(place), _) => place,
        (None, Some(e)) => {
            let usual = w.sound.get(e).map_or_else(
                || project.usual_reach(w.transform3d.contains(e)),
                |s| s.reach,
            );
            let own = req.opt_num("near")?.is_some() || req.opt_num("far")?.is_some();
            let wanted = reach(req, usual)?;
            w.sound_place(project, e, own.then_some(wanted))
        }
        (None, None) => Place::Nowhere { pan: 0.0 },
    };
    let looping = match req.0.get("loop") {
        None | Some(Value::Null) => None,
        Some(_) => Some(req.flag("loop", false)?),
    };
    let how = Start {
        entity: entity.filter(|_| point.is_none()),
        place,
        volume: req.within("volume", 0.0, 2.0)?.unwrap_or(1.0),
        pitch: req.within("pitch", 0.25, 4.0)?.unwrap_or(1.0),
        looping,
        fade: req.within("fade", 0.0, 60.0)?.unwrap_or(0.0),
    };
    let id = w.start_sound(project, sound, how);
    out.push_str(&format!("{{\"id\":{id}}}"));
    Ok(())
}

/// How far a sound is to carry: what the request says, and else what is usual.
fn reach(req: &Req, usual: Reach) -> Result<Reach, Fail> {
    let near = req.within("near", 0.0, 1.0e5)?;
    let far = req.within("far", 0.1, 1.0e6)?;
    let found = match (near, far) {
        (Some(near), Some(far)) => Reach { near, far },
        (Some(near), None) => Reach {
            near,
            far: math::max(usual.far, near * 2.0),
        },
        (None, Some(far)) => Reach {
            near: math::min(usual.near, far * 0.4),
            far,
        },
        (None, None) => usual,
    };
    if found.far <= found.near && near.is_some() {
        return Err(Fail(E_BAD_VALUE, "far must be greater than near"));
    }
    Ok(found)
}

/// Lets the music or the ambience go over into another sound, or into silence.
fn op_track(project: &Project, w: &mut World, req: &Req, out: &mut String) -> Out {
    let sound = match req.opt_str("name")? {
        Some(name) => sound_named(project, name)?,
        None => 0,
    };
    let volume = req.within("volume", 0.0, 2.0)?.unwrap_or(1.0);
    let fade = req.within("fade", 0.0, 60.0)?;
    let id = if req.str("of")? == "ambience" {
        w.set_ambience(project, sound, volume, fade)
    } else {
        w.set_music(project, sound, volume, fade)
    };
    out.push_str(&format!("{{\"id\":{id}}}"));
    Ok(())
}

/// Says how a voice does, after changing its loudness or its pitch, or after
/// letting it go away (`stop` says in how many seconds).
fn op_voice(w: &mut World, req: &Req, out: &mut String) -> Out {
    let id = req.index("id")?;
    let id = u32::try_from(id).unwrap_or(0);
    let volume = req.within("volume", 0.0, 2.0)?;
    let pitch = req.within("pitch", 0.25, 4.0)?;
    if let Some(v) = w.sounds.voice_mut(id) {
        v.volume = volume.unwrap_or(v.volume);
        v.pitch = pitch.unwrap_or(v.pitch);
    }
    if let Some(fade) = req.within("stop", 0.0, 60.0)? {
        w.stop_sound(id, fade);
    }
    match w.sounds.voice(id).filter(|v| !v.is_ending()) {
        Some(v) => out.push_str(&format!(
            "{{\"playing\":true,\"volume\":{},\"pitch\":{},\"time\":{}}}",
            v.volume, v.pitch, v.time
        )),
        None => out.push_str("{\"playing\":false}"),
    }
    Ok(())
}

/// The loudness of a group, after changing it.
fn op_level(w: &mut World, req: &Req, out: &mut String) -> Out {
    let Some(group) = Group::named(req.str("group")?) else {
        return Err(Fail(
            E_NOT_FOUND,
            "the groups are effects, music, ambience, voice and interface",
        ));
    };
    if let Some(to) = req.within("value", 0.0, 2.0)? {
        let seconds = req.within("fade", 0.0, 60.0)?.unwrap_or(0.0);
        let dt = w.dt;
        w.sounds.set_level(group, to, seconds, dt);
    }
    out.push_str("{\"v\":");
    write_f64(out, num(w.sounds.level(group)));
    out.push('}');
    Ok(())
}

/// The echo of the room, after changing it.
fn op_echo(w: &mut World, req: &Req, out: &mut String) -> Out {
    let seconds = req.within("seconds", 0.1, 8.0)?;
    let amount = req.within("amount", 0.0, 1.0)?;
    let echo = w.sounds.echo_mut();
    echo.seconds = seconds.unwrap_or(echo.seconds);
    echo.amount = amount.unwrap_or(echo.amount);
    if echo.amount > 0.0 && echo.seconds == 0.0 {
        echo.seconds = 1.0;
    }
    out.push_str(&format!(
        "{{\"seconds\":{},\"amount\":{}}}",
        echo.seconds, echo.amount
    ));
    Ok(())
}

/// What is heard, for tests and tools.
fn op_sounds(project: &Project, w: &World, out: &mut String) {
    let name = |h: AssetHandle| project.asset(h).map_or("", |a| a.id.as_str());
    out.push_str("{\"playing\":[");
    for (i, v) in w.sounds.voices().iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"sound\":");
        write_string(out, name(v.sound));
        if let Some(e) = v.entity {
            out.push_str(&format!(",\"entity\":{}", e.0));
        }
        out.push_str(&format!(
            ",\"time\":{},\"loudness\":{},\"side\":{},\"pitch\":{},\"ending\":{}}}",
            v.time,
            v.gain,
            v.pan,
            v.pitch,
            v.is_ending()
        ));
    }
    out.push(']');
    for (key, voice) in [
        ("music", w.sounds.music()),
        ("ambience", w.sounds.ambience()),
    ] {
        out.push_str(&format!(",\"{key}\":"));
        match voice {
            Some(v) => write_string(out, name(v.sound)),
            None => out.push_str("null"),
        }
    }
    out.push_str(",\"groups\":{");
    for (i, key) in GROUPS.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        let level = Group::named(key).map_or(1.0, |g| w.sounds.level(g));
        out.push_str(&format!("\"{key}\":{level}"));
    }
    let echo = w.sounds.echo();
    out.push_str(&format!(
        "}},\"echo\":{{\"seconds\":{},\"amount\":{}}}}}",
        echo.seconds, echo.amount
    ));
}

/// The sounds of the project by the numbers that the list of what is heard
/// has for them: `{"names":{"3":"slash"}}`.
fn op_sound_names(project: &Project, out: &mut String) {
    out.push_str("{\"names\":{");
    let mut first = true;
    for (i, a) in project.assets.iter().enumerate() {
        if a.sound.is_none() {
            continue;
        }
        if !first {
            out.push(',');
        }
        first = false;
        out.push_str(&format!("\"{}\":", i + 1));
        write_string(out, &a.id);
    }
    out.push_str("}}");
}

fn op_props(out: &mut String) -> Out {
    out.push_str("{\"props\":[");
    for (i, p) in PROPS.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push('[');
        write_string(out, p.name);
        out.push(',');
        write_string(out, p.ty.letter());
        out.push(',');
        out.push(if p.write { '1' } else { '0' });
        out.push(']');
    }
    out.push_str("]}");
    Ok(())
}

fn op_info(w: &World, e: Entity, out: &mut String) -> Out {
    out.push_str("{\"alive\":");
    if !w.is_alive(e) {
        out.push_str("false}");
        return Ok(());
    }
    out.push_str("true,\"name\":");
    write_string(out, w.name(e).unwrap_or(""));
    out.push_str(",\"parent\":");
    push_id(out, w.parent(e).unwrap_or(Entity(0)));
    out.push_str(",\"tags\":[");
    let mut first = true;
    if let Some(tags) = w.tags.get(e) {
        for t in tags {
            if let Some(name) = w.tag_names.get(t.0 as usize) {
                if !first {
                    out.push(',');
                }
                first = false;
                write_string(out, name);
            }
        }
    }
    out.push_str("]}");
    Ok(())
}

fn write_script_ref(project: &Project, s: &ScriptRef, out: &mut String) {
    out.push_str("\"script\":");
    write_string(out, project.asset(s.asset).map_or("", |a| a.id.as_str()));
    out.push_str(",\"props\":");
    out.push_str(&s.props);
}

fn op_spawn(project: &Project, w: &mut World, req: &Req, out: &mut String) -> Out {
    let id = req.str("prefab")?;
    let Some(index) = project.prefab_index(id) else {
        return Err(Fail(E_NOT_FOUND, "no such prefab"));
    };
    let name = req.opt_str("name")?;
    if name.is_some_and(|n| n.is_empty() || n.chars().count() > 128) {
        return Err(Fail(E_BAD_VALUE, "an entity name has 1 to 128 characters"));
    }
    let parent = req.opt_entity("parent")?;
    let comps = &project.prefabs[index].components;
    let position = match req.0.get("position") {
        None | Some(Value::Null) => None,
        Some(_) if comps.transform2d.is_some() => Some((Some(req.vector::<2>("position")?), None)),
        Some(_) if comps.transform3d.is_some() => Some((None, Some(req.vector::<3>("position")?))),
        Some(_) => return Err(Fail(E_BAD_VALUE, "the prefab has no transform to position")),
    };
    if let Some(p) = parent {
        let fits = w.is_alive(p)
            && (comps.transform2d.is_none() || w.transform2d.contains(p))
            && (comps.transform3d.is_none() || w.transform3d.contains(p))
            && comps.controller2d.is_none()
            && comps.controller3d.is_none();
        if !fits {
            return Err(Fail(E_BAD_VALUE, "the parent does not fit the prefab"));
        }
    }
    let Some(e) = w.instantiate(project, index, parent) else {
        return Err(Fail(E_LIMIT, "too many entities"));
    };
    if let Some(n) = name {
        w.names.insert(e, String::from(n));
    }
    if let Some((p2, p3)) = position {
        if let (Some([x, y]), Some(t)) = (p2, w.transform2d.get_mut(e)) {
            t.position = Vec2::new(x, y);
        }
        if let (Some([x, y, z]), Some(t)) = (p3, w.transform3d.get_mut(e)) {
            t.position = Vec3::new(x, y, z);
        }
    }
    out.push_str("{\"id\":");
    push_id(out, e);
    if let Some(s) = &comps.script {
        out.push(',');
        write_script_ref(project, s, out);
    }
    out.push('}');
    Ok(())
}

fn op_teleport(w: &mut World, req: &Req, out: &mut String) -> Out {
    let e = req.entity("id")?;
    if !w.is_alive(e) {
        return Err(Fail(E_NOT_FOUND, "no such entity"));
    }
    if w.transform2d.contains(e) {
        let [x, y] = req.vector::<2>("position")?;
        w.teleport2d(e, Vec2::new(x, y));
    } else if w.transform3d.contains(e) {
        let [x, y, z] = req.vector::<3>("position")?;
        w.teleport3d(e, Vec3::new(x, y, z));
    } else {
        return Err(Fail(E_BAD_VALUE, "the entity has no transform"));
    }
    out.push_str("{}");
    Ok(())
}

fn op_raycast(w: &World, req: &Req, out: &mut String) -> Out {
    let max = req.num("max")?;
    if !(max > 0.0 && max <= 1.0e6) {
        return Err(Fail(
            E_BAD_VALUE,
            "max distance must be between 0 and 1000000",
        ));
    }
    let mask = match req.opt_num("mask")? {
        None => u32::MAX,
        Some(m) if (0.0..=U32_MAX).contains(&m) && math::floor64(m) == m => m as u32,
        Some(_) => {
            return Err(Fail(E_BAD_VALUE, "mask must be an unsigned 32-bit integer"));
        }
    };
    let filter = RayFilter {
        mask,
        include_triggers: req.flag("triggers", false)?,
        ignore: req.opt_entity("ignore")?,
    };
    let max = max as f32;
    let dim = req.num("dim")?;
    out.push_str("{\"hit\":");
    if dim == 2.0 {
        let [ox, oy] = req.vector::<2>("origin")?;
        let [dx, dy] = req.vector::<2>("direction")?;
        match w.raycast2d(Vec2::new(ox, oy), Vec2::new(dx, dy), max, filter) {
            Some(h) => {
                out.push_str("{\"id\":");
                push_id(out, h.entity);
                out.push_str(",\"distance\":");
                write_f64(out, f64::from(h.distance));
                out.push_str(",\"point\":");
                push_vec(out, [h.point.x, h.point.y]);
                out.push_str(",\"normal\":");
                push_vec(out, [h.normal.x, h.normal.y]);
                out.push('}');
            }
            None => out.push_str("null"),
        }
    } else if dim == 3.0 {
        let [ox, oy, oz] = req.vector::<3>("origin")?;
        let [dx, dy, dz] = req.vector::<3>("direction")?;
        match w.raycast3d(Vec3::new(ox, oy, oz), Vec3::new(dx, dy, dz), max, filter) {
            Some(h) => {
                out.push_str("{\"id\":");
                push_id(out, h.entity);
                out.push_str(",\"distance\":");
                write_f64(out, f64::from(h.distance));
                out.push_str(",\"point\":");
                push_vec(out, [h.point.x, h.point.y, h.point.z]);
                out.push_str(",\"normal\":");
                push_vec(out, [h.normal.x, h.normal.y, h.normal.z]);
                out.push('}');
            }
            None => out.push_str("null"),
        }
    } else {
        return Err(Fail(E_BAD_VALUE, "dim must be 2 or 3"));
    }
    out.push('}');
    Ok(())
}

fn push_numbers(out: &mut String, list: &[f64]) {
    out.push('[');
    for (i, x) in list.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        write_f64(out, *x);
    }
    out.push(']');
}

/// For Jolt, once in every step: who walks where, and what there is that is solid or loose, unless nothing of it has
/// changed since `seen`: then what has come, moved and gone. A long list comes in parts, `from` where the last one said `next`.
fn op_bodies(w: &World, req: &Req, out: &mut String) -> Out {
    let clock = w.body_clock();
    out.push_str("{\"clock\":");
    write_f64(out, f64::from(clock));
    out.push_str(",\"walkers\":");
    push_numbers(out, &w.tell_walkers());
    let from = req.within("from", 0.0, 1.0e6)?;
    let seen = req.within("seen", 0.0, f32::MAX)?;
    let seen = seen.and(req.opt_num("seen")?).map(|n| n as u32);
    if seen != Some(clock) {
        let told = w.tell_bodies(seen, from.unwrap_or(0.0) as usize);
        if told.anew {
            out.push_str(",\"anew\":true");
        }
        let lists = [
            (",\"gone\":", &told.gone),
            (",\"solids\":", &told.solids),
            (",\"bodies\":", &told.bodies),
        ];
        for (name, list) in lists {
            out.push_str(name);
            push_numbers(out, list);
        }
        if let Some(next) = told.next {
            out.push_str(",\"next\":");
            write_f64(out, next as f64);
        }
    }
    out.push('}');
    Ok(())
}

/// Where Jolt has moved the loose things: `at` holds id, place and turn of each, eight numbers.
fn op_bodies_set(w: &mut World, req: &Req, out: &mut String) -> Out {
    let list = req.numbers("at")?;
    if list.len() % 8 != 0 {
        return Err(bad("at holds eight numbers for each body"));
    }
    for one in list.chunks_exact(8) {
        let v = |i: usize| one[i] as f32;
        let q = Quat {
            x: v(4),
            y: v(5),
            z: v(6),
            w: v(7),
        };
        let long = q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w;
        let place = Vec3::new(v(1), v(2), v(3));
        let far = 1.0e6;
        let near = |x: f32| (-far..=far).contains(&x);
        if !(0.9..=1.1).contains(&long)
            || !(near(place.x) && near(place.y) && near(place.z))
            || !(0.0..=U32_MAX).contains(&one[0])
        {
            return Err(Fail(E_BAD_VALUE, "a body cannot be there"));
        }
        w.move_body(Entity(one[0] as u32), place, q);
    }
    out.push_str("{}");
    Ok(())
}

/// The shortest way over the surface of the scene.
fn op_path(project: &Project, world: &World, req: &Req, out: &mut String) -> Out {
    let [ax, ay, az] = req.vector::<3>("from")?;
    let [bx, by, bz] = req.vector::<3>("to")?;
    let Some(scene) = project.scenes.get(world.scene()) else {
        return Err(Fail(E_NOT_FOUND, "no scene"));
    };
    if scene.navigation.is_empty() {
        return Err(Fail(
            E_UNSUPPORTED,
            "this scene has no navigation; `retro32 navigation` makes it",
        ));
    }
    let way = scene
        .navigation
        .way(Vec3::new(ax, ay, az), Vec3::new(bx, by, bz));
    match way {
        Some(way) => {
            out.push_str("{\"points\":[");
            for (i, p) in way.points.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                push_vec(out, p.to_array());
            }
            out.push_str("],\"reaches\":");
            out.push_str(if way.reaches { "true" } else { "false" });
            out.push('}');
        }
        None => out.push_str("{\"points\":null}"),
    }
    Ok(())
}

fn cinematic_id(project: &Project, index: usize) -> &str {
    project.cinematics.get(index).map_or("", |c| c.id.as_str())
}

/// The cinematic that plays, one that begins (`play`), or the end of it (`skip`).
fn op_cinematic(project: &Project, world: &mut World, req: &Req, out: &mut String) -> Out {
    if let Some(id) = req.opt_str("play")? {
        let Some(i) = project.cinematic_index(id) else {
            return Err(Fail(E_NOT_FOUND, "no such cinematic"));
        };
        yes_no(out, world.play_cinematic(project, i));
        return Ok(());
    }
    if req.flag("skip", false)? {
        yes_no(out, world.skip_cinematic());
        return Ok(());
    }
    match world.cinematic() {
        None => out.push_str("{\"v\":null}"),
        Some((i, t)) => {
            out.push_str("{\"v\":{\"id\":");
            write_string(out, cinematic_id(project, i));
            out.push_str(",\"time\":");
            write_f64(out, f64::from(t));
            out.push_str(",\"seconds\":");
            let seconds = project.cinematics.get(i).map_or(0.0, |c| c.seconds);
            write_f64(out, f64::from(seconds));
            out.push_str(if world.cinematic_is_armed() {
                ",\"armed\":true}}"
            } else {
                "}}"
            });
        }
    }
    Ok(())
}

fn op_events(
    project: &Project,
    world: &World,
    events: &[Event],
    req: &Req,
    out: &mut String,
) -> Out {
    let from = req.index("from")?;
    out.push('{');
    if world.film.is_some() {
        // Scripts wait while a cinematic plays.
        out.push_str("\"film\":true,");
    }
    out.push_str(&format!("\"n\":{},\"ev\":[", events.len()));
    for (i, ev) in events.iter().skip(from).take(PAGE).enumerate() {
        if i > 0 {
            out.push(',');
        }
        match *ev {
            Event::TriggerEnter(a, b) | Event::TriggerExit(a, b) => {
                out.push_str(if ev.is_enter() {
                    "[\"enter\","
                } else {
                    "[\"exit\","
                });
                push_id(out, a);
                out.push(',');
                push_id(out, b);
                out.push(']');
            }
            Event::Dialogue(e, m) => {
                out.push_str("[\"dialogue\",");
                push_id(out, e);
                out.push(',');
                write_string(out, project.marker_name(m).unwrap_or(""));
                out.push(']');
            }
            Event::Cinematic(i, m) => {
                out.push_str(&format!("[\"cinematic\",{i},"));
                write_string(out, project.marker_name(m).unwrap_or(""));
                out.push(',');
                write_string(out, cinematic_id(project, i as usize));
                out.push(']');
            }
            Event::CinematicEnd(i) => {
                out.push_str(&format!("[\"cinematicEnd\",{i},"));
                write_string(out, cinematic_id(project, i as usize));
                out.push(']');
            }
            Event::DialogueEnd(e, at) => {
                out.push_str("[\"dialogueEnd\",");
                push_id(out, e);
                out.push(',');
                write_string(out, project.dialogue_at(at));
                out.push(']');
            }
            Event::Marker(e, m) => {
                out.push_str("[\"marker\",");
                push_id(out, e);
                out.push(',');
                write_string(out, project.marker_name(m).unwrap_or(""));
                out.push(']');
            }
            Event::SpriteFinished(e) => {
                out.push_str("[\"sprite\",");
                push_id(out, e);
                out.push(']');
            }
            Event::AnimationFinished(e) => {
                out.push_str("[\"animation\",");
                push_id(out, e);
                out.push(']');
            }
        }
    }
    out.push_str("]}");
    Ok(())
}

fn op_var_set(w: &mut World, req: &Req, out: &mut String) -> Out {
    let key = req.str("key")?;
    let value = match req.0.get("value") {
        Some(Value::Number(n)) => Var::Num(*n),
        Some(Value::Bool(b)) => Var::Bool(*b),
        Some(Value::String(s)) => Var::Text(s.clone()),
        Some(Value::Array(items)) => {
            if items.len() > MAX_VAR_NUMS {
                return Err(Fail(E_LIMIT, VarError::TooLong.message()));
            }
            let mut nums = Vec::with_capacity(items.len());
            for item in items {
                let Value::Number(n) = item else {
                    return Err(bad("a list variable holds numbers"));
                };
                nums.push(*n);
            }
            Var::Nums(nums)
        }
        _ => {
            return Err(bad(
                "a variable is a number, boolean, string or list of numbers",
            ));
        }
    };
    match w.vars.set(key, value) {
        Ok(()) => {
            out.push_str("{}");
            Ok(())
        }
        Err(VarError::TooMany) => Err(Fail(E_LIMIT, VarError::TooMany.message())),
        Err(e) => Err(Fail(E_BAD_VALUE, e.message())),
    }
}

/// A name that the project does not declare is a mistake in the script also
/// when it is only read: nothing would ever be there.
fn declared<'a>(w: &World, key: &'a str) -> Result<&'a str, Fail> {
    if w.vars.known(key) {
        return Ok(key);
    }
    Err(Fail(E_BAD_VALUE, VarError::Undeclared.message()))
}

/// Room kept free in a page of attachments for one more entry.
const ATTACHMENT_ROOM: usize = MAX_SCRIPT_PROPS_BYTES + 256;

fn op_scripts(project: &Project, w: &World, req: &Req, out: &mut String) -> Out {
    let from = req.index("from")?;
    out.push_str(&format!("{{\"n\":{},\"s\":[", w.scripts.len()));
    let mut first = true;
    for (e, s) in w.scripts.iter().skip(from).take(PAGE) {
        // Stay under the reply limit; the host asks again for the rest.
        if out.len() + ATTACHMENT_ROOM > MAX_REPLY_BYTES {
            break;
        }
        if !first {
            out.push(',');
        }
        first = false;
        out.push_str("{\"id\":");
        push_id(out, e);
        out.push(',');
        write_script_ref(project, s, out);
        out.push('}');
    }
    out.push_str("]}");
    Ok(())
}

fn op_project(project: &Project, w: &World, out: &mut String) {
    out.push_str("{\"id\":");
    write_string(out, &project.id);
    out.push_str(&format!(
        ",\"stepHz\":{},\"seed\":{},\"sceneIndex\":{},\"scene\":",
        project.simulation.fixed_step_hz,
        project.simulation.seed,
        w.scene()
    ));
    write_string(
        out,
        project.scenes.get(w.scene()).map_or("", |s| s.id.as_str()),
    );
    out.push_str(",\"scenes\":[");
    for (i, s) in project.scenes.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        write_string(out, &s.id);
    }
    out.push_str("],\"prefabs\":[");
    for (i, p) in project.prefabs.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        write_string(out, &p.id);
    }
    out.push_str("],\"buttons\":[");
    for (i, a) in project.actions.iter().filter(|a| !a.axis).enumerate() {
        if i > 0 {
            out.push(',');
        }
        write_string(out, &a.name);
    }
    out.push_str(&format!("],\"pointer\":{}}}", project.pointer));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project;
    use crate::{NoRules, RawInput};
    use alloc::boxed::Box;

    fn coin_run() -> Engine {
        let bytes = include_bytes!("../../../../examples/coin-run/project.json");
        let p = project::load(bytes).unwrap();
        Engine::new(p, Box::new(NoRules))
    }

    fn call(e: &mut Engine, req: &str) -> (bool, String) {
        let mut out = String::new();
        let ok = e.script_call(req.as_bytes(), &mut out);
        (ok, out)
    }

    #[test]
    fn property_table_is_consistent() {
        let mut names: Vec<&str> = PROPS.iter().map(|p| p.name).collect();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), PROPS.len(), "names are unique");
        // Landmarks: the indices used by get_prop and set_prop.
        for (i, name) in [
            (0, "transform2d.position.x"),
            (5, "world2d.position.x"),
            (8, "transform3d.position.x"),
            (11, "transform3d.yaw"),
            (15, "world3d.position.x"),
            (18, "sprite.frame"),
            (22, "sprite.flipX"),
            (24, "sprite.visible"),
            (25, "mesh.tint"),
            (27, "controller2d.enabled"),
            (30, "controller2d.grounded"),
            (38, "controller2d.coyoteTime"),
            (39, "controller3d.enabled"),
            (43, "controller3d.grounded"),
            (45, "controller3d.yaw"),
            (52, "controller3d.coyoteTime"),
            (53, "camera2d.zoom"),
            (56, "camera3d.fovY"),
            (59, "camera3d.offset.z"),
            (60, "tilemap2d.cell.x"),
            (64, "tilemap2d.tint"),
            (65, "parallax2d.factor.x"),
            (68, "parallax2d.scroll.y"),
            (69, "text2d.layer"),
            (75, "text2d.width"),
            (76, "dialogue.playing"),
            (77, "dialogue.freeze"),
            (78, "animation.playing"),
            (81, "animation.blend"),
            (82, "environment.clearColor"),
            (85, "environment.fogFar"),
            (86, "light.color"),
            (90, "light.direction.z"),
            (91, "controller3d.stepHeight"),
            (95, "environment.light"),
            (96, "light.range"),
            (98, "look.glow"),
            (102, "look.fadeColor"),
            (103, "particles.playing"),
            (105, "particles.burst"),
            (106, "environment.wetness"),
            (108, "trail.playing"),
            (109, "light.ground"),
            (110, "body3d.mass"),
            (92, "sound.playing"),
            (94, "sound.pitch"),
        ] {
            assert_eq!(PROPS[i].name, name, "index {i}");
        }
        assert_eq!(PROPS.len(), 111);
    }

    #[test]
    fn the_sky_and_the_fog_belong_to_no_entity() {
        let mut e = coin_run();
        let (_, world, _) = e.parts_mut();
        let nobody = Entity(0);
        for (prop, value) in [
            (82, f64::from(0x1020_30ff_u32)),
            (83, 0.0),
            (84, 2.5),
            (85, 9.0),
            (95, f64::from(0x4050_60ff_u32)),
            (98, 0.5),
            (101, 1.0),
            (102, f64::from(0xff00_00ff_u32)),
        ] {
            assert_eq!(set_prop(world, nobody, prop, value), SET_OK);
            assert_eq!(get_prop(world, nobody, prop), Some(value));
        }
        assert_eq!(
            world.environment.clear_color.to_le_bytes(),
            [0x10, 0x20, 0x30, 0xff]
        );
        assert_eq!(set_prop(world, nobody, 85, -1.0), SET_BAD_VALUE);
        assert_eq!(set_prop(world, nobody, 86, 0.0), SET_NO_ENTITY);
        assert_eq!(get_prop(world, nobody, 86), None);
    }

    #[test]
    fn reads_and_writes_follow_the_table() {
        let mut e = coin_run();
        let (_, world, _) = e.parts_mut();
        let player = world.find("Player").unwrap();
        let x = get_prop(world, player, 0).unwrap();
        assert!(x.is_finite());
        assert_eq!(set_prop(world, player, 0, x + 1.0), SET_OK);
        assert_eq!(get_prop(world, player, 0), Some(x + 1.0));
        assert_eq!(set_prop(world, player, 32, 1.0), SET_READ_ONLY);
        // Colours are 0xRRGGBBAA for scripts, whatever the order of the bytes in the engine.
        assert_eq!(
            set_prop(world, player, 21, f64::from(0x1122_33ff_u32)),
            SET_OK
        );
        assert_eq!(
            get_prop(world, player, 21),
            Some(f64::from(0x1122_33ff_u32))
        );
        assert_eq!(
            world.sprite.get(player).unwrap().tint,
            crate::rgba(0x11, 0x22, 0x33, 0xff)
        );
        assert_eq!(set_prop(world, player, 30, 0.0), SET_OK);
        assert_eq!(get_prop(world, player, 30), Some(0.0));
        assert_eq!(set_prop(world, player, 43, 0.0), SET_NO_COMPONENT);
        assert_eq!(set_prop(world, player, 10, 1.0), SET_NO_COMPONENT);
        assert_eq!(get_prop(world, player, 10), None);
        assert_eq!(set_prop(world, player, 0, f64::NAN), SET_BAD_VALUE);
        assert_eq!(set_prop(world, player, 0, f64::INFINITY), SET_BAD_VALUE);
        assert_eq!(set_prop(world, player, 0, 1.0e39), SET_BAD_VALUE);
        assert_eq!(set_prop(world, player, 22, 2.0), SET_BAD_VALUE);
        // Layers go below zero: that is where backgrounds are.
        assert_eq!(set_prop(world, player, 19, -32768.0), SET_OK);
        assert_eq!(get_prop(world, player, 19), Some(-32768.0));
        assert_eq!(set_prop(world, player, 19, -32769.0), SET_BAD_VALUE);
        assert_eq!(get_prop(world, player, 19), Some(-32768.0));
        assert_eq!(set_prop(world, player, 19, 1.5), SET_BAD_VALUE);
        assert_eq!(set_prop(world, player, 19, 70_000.0), SET_BAD_VALUE);
        assert_eq!(set_prop(world, player, 36, 1.0e9), SET_BAD_VALUE);
        assert_eq!(set_prop(world, player, 999, 1.0), SET_BAD_PROP);
        assert_eq!(set_prop(world, Entity(999_999), 0, 1.0), SET_NO_ENTITY);
        assert_eq!(get_prop(world, Entity(999_999), 0), None);
        assert_eq!(get_prop(world, player, 999), None);
        assert_eq!(
            get_prop(world, player, 0),
            Some(x + 1.0),
            "failed writes changed nothing"
        );
    }

    #[test]
    fn requests_are_validated() {
        let mut e = coin_run();
        for (req, code) in [
            ("not json", E_BAD_REQUEST),
            ("{}", E_BAD_REQUEST),
            ("{\"op\":7}", E_BAD_REQUEST),
            ("{\"op\":\"nope\"}", E_UNKNOWN_OP),
            ("{\"op\":\"find\"}", E_BAD_REQUEST),
            ("{\"op\":\"info\",\"id\":0}", E_BAD_REQUEST),
            ("{\"op\":\"info\",\"id\":-1}", E_BAD_REQUEST),
            ("{\"op\":\"info\",\"id\":1.5}", E_BAD_REQUEST),
            ("{\"op\":\"info\",\"id\":\"1\"}", E_BAD_REQUEST),
            ("{\"op\":\"info\",\"id\":4294967296}", E_BAD_REQUEST),
            ("{\"op\":\"despawn\",\"id\":999999}", E_NOT_FOUND),
            ("{\"op\":\"spawn\",\"prefab\":\"none\"}", E_NOT_FOUND),
            ("{\"op\":\"scene\",\"id\":\"none\"}", E_NOT_FOUND),
            ("{\"op\":\"events\",\"from\":-1}", E_BAD_VALUE),
            (
                "{\"op\":\"varSet\",\"key\":\"tick\",\"value\":1}",
                E_BAD_VALUE,
            ),
            (
                "{\"op\":\"varSet\",\"key\":\"a\",\"value\":null}",
                E_BAD_REQUEST,
            ),
            (
                "{\"op\":\"varSet\",\"key\":\"a\",\"value\":[\"x\"]}",
                E_BAD_REQUEST,
            ),
            (
                "{\"op\":\"raycast\",\"dim\":2,\"origin\":[0,0],\"direction\":[1,0],\"max\":0}",
                E_BAD_VALUE,
            ),
            (
                "{\"op\":\"raycast\",\"dim\":4,\"origin\":[0,0],\"direction\":[1,0],\"max\":1}",
                E_BAD_VALUE,
            ),
            (
                "{\"op\":\"raycast\",\"dim\":2,\"origin\":[0],\"direction\":[1,0],\"max\":1}",
                E_BAD_REQUEST,
            ),
        ] {
            let (ok, reply) = call(&mut e, req);
            assert!(!ok, "{req} -> {reply}");
            assert!(
                reply.starts_with(&format!("{{\"e\":{code},")),
                "{req} -> {reply}"
            );
        }
        let big = alloc::vec![b' '; MAX_REQUEST_BYTES + 1];
        let mut out = String::new();
        assert!(!e.script_call(&big, &mut out));
        assert!(out.contains("16 KiB"));
    }

    #[test]
    fn finds_reads_and_changes_the_world() {
        let mut e = coin_run();
        let (ok, r) = call(&mut e, "{\"op\":\"find\",\"name\":\"Player\"}");
        assert!(ok, "{r}");
        assert!(r.starts_with("{\"id\":") && !r.contains("\"id\":0"));
        let (_, r) = call(&mut e, "{\"op\":\"withTag\",\"tag\":\"coin\"}");
        assert!(r.starts_with("{\"ids\":[") && r.contains(','), "{r}");
        let (_, r) = call(&mut e, "{\"op\":\"withTag\",\"tag\":\"no-such-tag\"}");
        assert_eq!(r, "{\"ids\":[]}");
        let (_, r) = call(&mut e, "{\"op\":\"project\"}");
        assert!(
            r.contains("\"id\":\"coin-run\"") && r.contains("\"buttons\":[\"jump\""),
            "{r}"
        );
        let (_, r) = call(&mut e, "{\"op\":\"props\"}");
        assert!(r.contains("[\"sprite.flipX\",\"b\",1]"), "{r}");
        let (_, r) = call(
            &mut e,
            "{\"op\":\"varSet\",\"key\":\"collected\",\"value\":7}",
        );
        assert_eq!(r, "{}");
        let (_, r) = call(&mut e, "{\"op\":\"vars\"}");
        assert_eq!(r, "{\"vars\":{\"collected\":7}}");
        assert!(e.status_json().contains("\"collected\":7"));
        let (_, r) = call(
            &mut e,
            "{\"op\":\"varSet\",\"key\":\"collected\",\"value\":[1,2]}",
        );
        assert!(
            r.contains("another kind of value"),
            "it is declared as a whole number: {r}"
        );
        let before = e.state_hash();
        let world_before = e.world_hash();
        call(
            &mut e,
            "{\"op\":\"varSet\",\"key\":\"collected\",\"value\":8}",
        );
        assert_ne!(
            e.state_hash(),
            before,
            "variables are part of the state hash"
        );
        assert_eq!(e.world_hash(), world_before, "but not of the world hash");
        let (_, r) = call(&mut e, "{\"op\":\"varDelete\",\"key\":\"collected\"}");
        assert_eq!(r, "{\"v\":true}");
    }

    #[test]
    fn steps_in_two_halves_like_one_step() {
        let mut a = coin_run();
        let mut b = coin_run();
        for i in 0..90 {
            let input = RawInput {
                buttons: u32::from(i % 40 == 5),
                move_axis: [if i < 70 { 127 } else { 0 }, 0],
                ..RawInput::default()
            };
            a.step(input);
            b.step_begin(input);
            assert!(!b.step_end());
            assert_eq!(a.world_hash(), b.world_hash(), "step {i}");
        }
    }

    #[test]
    fn math_matches_the_engine_and_draws_from_the_world_generator() {
        let mut e = coin_run();
        let (_, w, _) = e.parts_mut();
        assert_eq!(
            script_math(w, MATH_SIN, 1.0, 0.0),
            f64::from(math::sin(1.0))
        );
        assert_eq!(
            script_math(w, MATH_ATAN2, 1.0, 2.0),
            f64::from(math::atan2(1.0, 2.0))
        );
        assert_eq!(
            script_math(w, MATH_SQRT, 2.0, 0.0),
            f64::from(math::sqrt(2.0))
        );
        assert!(script_math(w, 99, 0.0, 0.0).is_nan());
        let before = w.rng.state();
        let r = script_math(w, RNG_FLOAT, 0.0, 0.0);
        assert!((0.0..1.0).contains(&r));
        assert_ne!(
            w.rng.state(),
            before,
            "the draw advanced the world generator"
        );
        for _ in 0..200 {
            assert!(script_math(w, RNG_BELOW, 6.0, 0.0) < 6.0);
        }
        assert_eq!(script_math(w, RNG_BELOW, -3.0, 0.0), 0.0);
        assert_eq!(script_math(w, RNG_BELOW, f64::NAN, 0.0), 0.0);
        let (mut one, mut other) = (w.rng, w.rng);
        assert_eq!(script_math(w, RNG_STIR, 1.0, 0.0), 0.0);
        one.stir(1.0f64.to_bits());
        other.stir(2.0f64.to_bits());
        assert_eq!(w.rng, one);
        assert_ne!(w.rng, other);
    }
}
