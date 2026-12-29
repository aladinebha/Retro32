//! retro32 WebAssembly exports (ABI version 7).
//!
//! The surface is intentionally narrow: plain C-ABI functions taking and
//! returning integers and floats. Byte data crosses the boundary through
//! buffers owned by the module: the host writes a project into the buffer
//! from `r32_alloc`, and copies packets, status and error text out through
//! the pointer/length pairs before its next call. Nothing here can panic
//! across the boundary: the release profile uses `panic = "abort"` and all
//! fallible paths return error codes.
//!
//! Two independent parts:
//! - `r32_game_*`: the engine. Load a project (JSON bytes), step it with one
//!   input snapshot per fixed step (in one call, or in two halves with
//!   gameplay code in between), build interpolated frame packets, read the
//!   state hash and a status object. Hand in what was kept of earlier games,
//!   begin from the start or where the game was saved, and take out what is to
//!   be kept.
//! - `r32_s_*`: what scripts may ask of the engine (see the engine's `script`
//!   module). A JSON request/reply pair through two buffers, numeric reads
//!   and writes of component fields, and platform-independent math. The
//!   caller is untrusted: every argument is validated in the engine.
//! - `r32_demo_*` and friends: the Phase 1 deterministic demo scenes, kept
//!   for the renderer demo page and its golden images.

mod demo;
mod math;

use retro32_engine::math::Vec2;
use retro32_engine::packet::Look;
use retro32_engine::save::{self, Record};
use retro32_engine::script::{self, MAX_REQUEST_BYTES};
use retro32_engine::world::View2D;
use retro32_engine::{Engine, Entity, RawInput, RawPointer, project};
use std::cell::RefCell;

pub use demo::{DemoState, Style3D};

pub const ABI_VERSION: u32 = 7;

thread_local! {
    static STATE: RefCell<DemoState> = RefCell::new(DemoState::new());
    static GAME: RefCell<Game> = RefCell::new(Game::default());
}

/// Engine session state behind the `r32_game_*` exports.
#[derive(Default)]
struct Game {
    engine: Option<Engine>,
    /// Host-written input (project JSON), sized by `r32_alloc`.
    input: Vec<u8>,
    error: String,
    status: String,
    /// Location of the latest packet inside the engine's packet writer.
    packet: (usize, usize),
    /// Script request written by the host (`r32_s_in_ptr`).
    script_in: Vec<u8>,
    /// Script reply (`r32_s_out_ptr`).
    script_out: String,
    /// Where the latest list of sounds is (`r32_game_sounds`).
    sounds: usize,
    /// What was kept of earlier games (`r32_game_record_put`).
    record: Record,
    /// The latest text of what is to be kept (`r32_game_record`).
    record_out: String,
}

/// Game rules for a project. Games are scripted, so the shipped build runs
/// none; the `reference-rules` feature adds the Rust rules of the two sample
/// games, which the equivalence tests compare the scripts with.
#[cfg(feature = "reference-rules")]
fn rules_for(id: &str) -> Box<dyn retro32_engine::Rules> {
    retro32_samples::rules_for(id)
}

#[cfg(not(feature = "reference-rules"))]
fn rules_for(_id: &str) -> Box<dyn retro32_engine::Rules> {
    Box::new(retro32_engine::NoRules)
}

fn with_game<T>(fallback: T, f: impl FnOnce(&mut Game) -> T) -> T {
    GAME.with(|g| match g.try_borrow_mut() {
        Ok(mut g) => f(&mut g),
        Err(_) => fallback,
    })
}

/// Reserves `len` bytes for the host to write a project into and returns
/// their address (valid until the next `r32_alloc`), or null when `len` is
/// larger than the biggest project the loader accepts.
#[unsafe(no_mangle)]
pub extern "C" fn r32_alloc(len: u32) -> *mut u8 {
    with_game(std::ptr::null_mut(), |g| {
        let len = len as usize;
        if len > project::MAX_PROJECT_BYTES {
            return std::ptr::null_mut();
        }
        g.input.clear();
        g.input.resize(len, 0);
        g.input.as_mut_ptr()
    })
}

/// Loads the project from the first `len` bytes of the `r32_alloc` buffer
/// and starts its entry scene, replacing any running game. Returns 0, or -1
/// with a message available through `r32_error_ptr`/`r32_error_len`.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_load(len: u32) -> i32 {
    with_game(-1, |g| {
        g.engine = None;
        g.packet = (0, 0);
        g.record = Record::default();
        let Some(bytes) = g.input.get(..len as usize) else {
            g.error = String::from("project length exceeds the r32_alloc buffer");
            return -1;
        };
        match project::load(bytes) {
            Ok(p) => {
                let rules = rules_for(&p.id);
                g.engine = Some(Engine::new(p, rules));
                g.error.clear();
                g.script_in.clear();
                g.script_in.resize(MAX_REQUEST_BYTES, 0);
                g.script_out.clear();
                0
            }
            Err(e) => {
                g.error = e.to_string();
                -1
            }
        }
    })
}

/// Reads what a host has kept of earlier games from the first `len` bytes of
/// the `r32_alloc` buffer, for the next `r32_game_begin`. Writes what came of
/// it as JSON (`Reading::to_json` in the engine) and returns the length of
/// that; read it through `r32_game_status_ptr`. Returns 0 when no game is
/// loaded or `len` exceeds the buffer.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_record_put(len: u32) -> u32 {
    with_game(0, |g| {
        let (Some(e), Some(bytes)) = (g.engine.as_ref(), g.input.get(..len as usize)) else {
            return 0;
        };
        let reading = save::read(e.project(), bytes);
        g.status = reading.to_json(e.project());
        g.record = reading.record;
        u32::try_from(g.status.len()).unwrap_or(0)
    })
}

/// Begins the loaded game again, with what `r32_game_record_put` has read:
/// where it was saved if `go_on` is not 0, and else from the start. Returns 1
/// when it goes on, 0 when it begins from the start, -1 when no game is loaded.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_begin(go_on: u32) -> i32 {
    with_game(-1, |g| {
        g.packet = (0, 0);
        match g.engine.as_mut() {
            Some(e) => i32::from(e.begin(g.record.clone(), go_on != 0)),
            None => -1,
        }
    })
}

/// Writes the text that a host is to keep when it has changed since the last
/// call, and returns its length; read it through `r32_game_record_ptr`.
/// Returns 0 when it has not changed. A negative number is the length of a
/// text that is too long to be kept: it is not there.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_record() -> i32 {
    with_game(0, |g| {
        let length = |n: usize| i32::try_from(n).unwrap_or(i32::MAX);
        match g.engine.as_mut().and_then(Engine::take_record) {
            None => 0,
            Some(Ok(text)) => {
                g.record_out = text;
                length(g.record_out.len())
            }
            Some(Err(size)) => -length(size),
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn r32_game_record_ptr() -> *const u8 {
    with_game(std::ptr::null(), |g| g.record_out.as_ptr())
}

/// Advances the game by one fixed step. `buttons` has bit i set while the
/// i-th button action is held; axes are in [-127, 127] (+x right, +y up).
/// `pointer` is 0 without a mouse or finger on the picture, 1 with one and 2
/// while it is pressed; it is at pixel (`pointer_x`, `pointer_y`) of the
/// picture. Returns 0, or -1 when no game is loaded.
#[allow(clippy::too_many_arguments)] // Plain numbers are what crosses to JavaScript without memory.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_step(
    buttons: u32,
    move_x: i32,
    move_y: i32,
    look_x: i32,
    look_y: i32,
    pointer_x: i32,
    pointer_y: i32,
    pointer: i32,
) -> i32 {
    with_game(-1, |g| match g.engine.as_mut() {
        Some(e) => {
            e.step(RawInput {
                buttons,
                move_axis: [move_x, move_y],
                look_axis: [look_x, look_y],
                pointer: RawPointer::new(pointer_x, pointer_y, pointer),
            });
            0
        }
        None => -1,
    })
}

/// First half of a step (input, controllers, animation, triggers). Gameplay
/// code may then read events and change the world through `r32_s_*` until
/// `r32_game_step_end`. Returns 0, or -1 when no game is loaded.
#[allow(clippy::too_many_arguments)] // As in `r32_game_step`.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_step_begin(
    buttons: u32,
    move_x: i32,
    move_y: i32,
    look_x: i32,
    look_y: i32,
    pointer_x: i32,
    pointer_y: i32,
    pointer: i32,
) -> i32 {
    with_game(-1, |g| match g.engine.as_mut() {
        Some(e) => {
            e.step_begin(RawInput {
                buttons,
                move_axis: [move_x, move_y],
                look_axis: [look_x, look_y],
                pointer: RawPointer::new(pointer_x, pointer_y, pointer),
            });
            0
        }
        None => -1,
    })
}

/// Second half of a step. Returns 0, 1 when a scene was loaded (scripts must
/// start again), or -1 when no game is loaded.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_step_end() -> i32 {
    with_game(-1, |g| match g.engine.as_mut() {
        Some(e) => i32::from(e.step_end()),
        None => -1,
    })
}

/// Hash of the entities and components alone, without script variables and
/// rules state (0 when no game is loaded).
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_world_hash() -> u64 {
    with_game(0, |g| g.engine.as_ref().map_or(0, Engine::world_hash))
}

/// Address of the buffer for script requests, `r32_s_in_cap` bytes (null
/// when no game is loaded). Valid until the next `r32_game_load`.
#[unsafe(no_mangle)]
pub extern "C" fn r32_s_in_ptr() -> *mut u8 {
    with_game(std::ptr::null_mut(), |g| {
        if g.engine.is_some() {
            g.script_in.as_mut_ptr()
        } else {
            std::ptr::null_mut()
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn r32_s_in_cap() -> u32 {
    u32::try_from(MAX_REQUEST_BYTES).unwrap_or(0)
}

/// Runs the JSON request in the first `len` bytes of the request buffer and
/// returns the length of the JSON reply (read it through `r32_s_out_ptr`
/// before the next call). Error replies start with `{"e":`. Returns -1 when
/// no game is loaded or `len` exceeds the buffer.
#[unsafe(no_mangle)]
pub extern "C" fn r32_s_call(len: u32) -> i32 {
    with_game(-1, |g| {
        let Game {
            engine,
            script_in,
            script_out,
            ..
        } = g;
        let (Some(e), Some(req)) = (engine.as_mut(), script_in.get(..len as usize)) else {
            return -1;
        };
        e.script_call(req, script_out);
        i32::try_from(script_out.len()).unwrap_or(-1)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn r32_s_out_ptr() -> *const u8 {
    with_game(std::ptr::null(), |g| g.script_out.as_ptr())
}

/// 1 when the entity is alive in the current scene, else 0.
#[unsafe(no_mangle)]
pub extern "C" fn r32_s_alive(entity: u32) -> u32 {
    with_game(0, |g| {
        g.engine
            .as_ref()
            .map_or(0, |e| u32::from(e.world().is_alive(Entity(entity))))
    })
}

/// Reads a component property (see `PROPS` in the engine's `script` module).
/// NaN when the entity, the component or the property does not exist.
#[unsafe(no_mangle)]
pub extern "C" fn r32_s_get(entity: u32, prop: u32) -> f64 {
    with_game(f64::NAN, |g| {
        g.engine
            .as_ref()
            .and_then(|e| script::get_prop(e.world(), Entity(entity), prop as usize))
            .unwrap_or(f64::NAN)
    })
}

/// Writes a component property. Returns 0, or a negative code: -1 no such
/// entity, -2 the entity lacks the component, -3 read-only, -4 value out of
/// range or not finite, -5 unknown property, -6 no game loaded.
#[unsafe(no_mangle)]
pub extern "C" fn r32_s_set(entity: u32, prop: u32, value: f64) -> i32 {
    with_game(-6, |g| match g.engine.as_mut() {
        Some(e) => e.script_set(Entity(entity), prop as usize, value),
        None => -6,
    })
}

/// The tile in a cell of an entity's tile map: the number of its frame, -1
/// for none, -2 when the entity has no tile map, -4 when the column or row is
/// not a whole number, -6 when no game is loaded.
#[unsafe(no_mangle)]
pub extern "C" fn r32_s_tile(entity: u32, column: f64, row: f64) -> i32 {
    with_game(-6, |g| {
        g.engine.as_ref().map_or(-6, |e| {
            script::get_tile(e.world(), Entity(entity), column, row)
        })
    })
}

/// Puts a tile into a cell of an entity's tile map (-1 takes it out). Returns
/// 0, or a negative code: -1 no such entity, -2 the entity has no tile map,
/// -4 not a cell or not a frame of the sheet, -6 no game loaded, -7 the cell
/// is too far out, -8 too many parts of tile maps were changed.
#[unsafe(no_mangle)]
pub extern "C" fn r32_s_set_tile(entity: u32, column: f64, row: f64, tile: f64) -> i32 {
    with_game(-6, |g| match g.engine.as_mut() {
        Some(e) => e.script_set_tile(Entity(entity), column, row, tile),
        None => -6,
    })
}

/// Platform-independent math and seeded random draws for scripts (operations
/// are listed in the engine's `script` module). NaN for unknown operations.
#[unsafe(no_mangle)]
pub extern "C" fn r32_s_math(op: u32, a: f64, b: f64) -> f64 {
    with_game(f64::NAN, |g| match g.engine.as_mut() {
        Some(e) => e.script_math(op, a, b),
        None => f64::NAN,
    })
}

/// Remembers where a packet is, or why there is none; returns its length.
fn keep_packet(
    g: &mut Game,
    build: impl FnOnce(&mut Engine) -> Result<(usize, usize), String>,
) -> u32 {
    let made = match g.engine.as_mut() {
        Some(e) => build(e),
        None => Err(String::from("no game loaded")),
    };
    match made {
        Ok(p) => {
            g.packet = p;
            u32::try_from(p.1).unwrap_or(0)
        }
        Err(e) => {
            g.packet = (0, 0);
            g.error = e;
            0
        }
    }
}

fn place(p: Result<&[u8], retro32_frame_packet::WriteError>) -> Result<(usize, usize), String> {
    match p {
        Ok(p) => Ok((p.as_ptr() as usize, p.len())),
        Err(e) => Err(format!("packet: {e:?}")),
    }
}

/// Builds the frame packet for the current step, blended `alpha` (0..1) of
/// the way from the previous step. Returns its length, or 0 on error.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_packet(alpha: f32) -> u32 {
    with_game(0, |g| keep_packet(g, |e| place(e.build_packet(alpha))))
}

/// Fine things are drawn only from `near` (0.1 to 1) times as far as the game
/// says, for a device that is too slow for them. It changes the packets, and
/// nothing in the game.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_set_near(near: f32) {
    with_game((), |g| {
        if let Some(e) = g.engine.as_mut() {
            e.set_near(near);
        }
    });
}

/// Builds the frame packet for the current step with the tiles that a view of
/// `width` by `height` pixels shows, whose middle is at (`x`, `y`) in the
/// world: for a host that puts its own camera into the packet, as the editor
/// does. `snap` says that sprites will be put on whole pixels. Returns the
/// packet's length, or 0 on error.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_packet_for(
    x: f32,
    y: f32,
    zoom: f32,
    width: u32,
    height: u32,
    snap: u32,
) -> u32 {
    with_game(0, |g| {
        let side = |v: u32| u16::try_from(v).ok().filter(|v| (1..=4096).contains(v));
        let fine = x.is_finite() && y.is_finite() && zoom.is_finite() && zoom > 0.0;
        let (true, Some(width), Some(height)) = (fine, side(width), side(height)) else {
            g.packet = (0, 0);
            g.error = String::from("the view is not valid");
            return 0;
        };
        let look = Look {
            view: View2D {
                centre: Vec2::new(x, y),
                zoom,
                rotation: 0.0,
            },
            width,
            height,
            snap: snap != 0,
        };
        keep_packet(g, |e| place(e.build_packet_for(look)))
    })
}

/// Shows second `seconds` of cinematic `index` of the project, in a new game:
/// for whoever works on it. Returns 0, or -1 when there is no such cinematic.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_show_cinematic(index: u32, seconds: f32) -> i32 {
    with_game(-1, |g| {
        let Some(e) = g.engine.as_mut().filter(|_| seconds.is_finite()) else {
            return -1;
        };
        i32::from(e.show_cinematic(index as usize, seconds)) - 1
    })
}

/// 1 when the last game packet had to leave tiles out, because more were in
/// view than a frame can hold, else 0.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_left_out() -> u32 {
    with_game(0, |g| {
        g.engine.as_ref().map_or(0, |e| u32::from(e.left_out()))
    })
}

/// Address of the latest game packet; valid until the next `r32_game_*` call
/// that builds a packet or loads a project.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_packet_ptr() -> *const u8 {
    with_game(std::ptr::null(), |g| g.packet.0 as *const u8)
}

/// Writes the list of what there is to hear after the latest step, and
/// returns how many doubles it has: none in a game without sounds. Read it
/// through `r32_game_sounds_ptr` before the next call. `World::take_sounds`
/// in the engine says what is in it.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_sounds() -> u32 {
    with_game(0, |g| {
        let Some(e) = g.engine.as_mut() else {
            return 0;
        };
        let list = e.take_sounds();
        g.sounds = list.as_ptr() as usize;
        u32::try_from(list.len()).unwrap_or(0)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn r32_game_sounds_ptr() -> *const f64 {
    with_game(std::ptr::null(), |g| g.sounds as *const f64)
}

/// State hash after the latest step (0 when no game is loaded).
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_hash() -> u64 {
    with_game(0, |g| g.engine.as_ref().map_or(0, Engine::state_hash))
}

/// Steps taken since the project was loaded (saturating).
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_tick() -> u32 {
    with_game(0, |g| {
        g.engine
            .as_ref()
            .map_or(0, |e| u32::try_from(e.world().tick).unwrap_or(u32::MAX))
    })
}

/// The project's fixed step rate and catch-up limit (0 when no game is loaded).
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_step_hz() -> u32 {
    with_game(0, |g| {
        g.engine
            .as_ref()
            .map_or(0, |e| e.project().simulation.fixed_step_hz)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn r32_game_max_steps() -> u32 {
    with_game(0, |g| {
        g.engine
            .as_ref()
            .map_or(0, |e| e.project().simulation.max_steps_per_frame)
    })
}

/// Writes the status object (JSON) and returns its length; read it through
/// `r32_game_status_ptr`.
#[unsafe(no_mangle)]
pub extern "C" fn r32_game_status() -> u32 {
    with_game(0, |g| {
        g.status = g
            .engine
            .as_ref()
            .map_or_else(|| String::from("{}"), Engine::status_json);
        u32::try_from(g.status.len()).unwrap_or(0)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn r32_game_status_ptr() -> *const u8 {
    with_game(std::ptr::null(), |g| g.status.as_ptr())
}

/// UTF-8 text of the last error.
#[unsafe(no_mangle)]
pub extern "C" fn r32_error_ptr() -> *const u8 {
    with_game(std::ptr::null(), |g| g.error.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn r32_error_len() -> u32 {
    with_game(0, |g| u32::try_from(g.error.len()).unwrap_or(0))
}

#[unsafe(no_mangle)]
pub extern "C" fn r32_abi_version() -> u32 {
    ABI_VERSION
}

/// Frame packet format version as `major << 16 | minor`.
#[unsafe(no_mangle)]
pub extern "C" fn r32_packet_version() -> u32 {
    (u32::from(retro32_frame_packet::VERSION_MAJOR) << 16)
        | u32::from(retro32_frame_packet::VERSION_MINOR)
}

/// Registers a grid layout for an atlas so the core can resolve frame indices
/// to source rectangles. Returns 0 on success, -1 on invalid input.
#[unsafe(no_mangle)]
pub extern "C" fn r32_set_atlas_grid(
    atlas_id: u32,
    origin_x: u32,
    origin_y: u32,
    cell_w: u32,
    cell_h: u32,
    columns: u32,
    frames: u32,
) -> i32 {
    STATE.with(|s| match s.try_borrow_mut() {
        Ok(mut s) => s.set_atlas_grid(
            atlas_id, origin_x, origin_y, cell_w, cell_h, columns, frames,
        ),
        Err(_) => -1,
    })
}

/// Sets the rasterisation style of the 3D demo scene: vertex snap grid,
/// affine blend, colour bits per channel, dither mode (0 none, 1 Bayer 4x4)
/// and dither strength. Out-of-range values are clamped.
#[unsafe(no_mangle)]
pub extern "C" fn r32_set_style_3d(
    snap: f32,
    affine: f32,
    color_bits: u32,
    dither: u32,
    dither_strength: f32,
) -> i32 {
    STATE.with(|s| match s.try_borrow_mut() {
        Ok(mut s) => {
            let style = s
                .style()
                .with_raster(snap, affine, color_bits, dither, dither_strength);
            s.set_style(style)
        }
        Err(_) => -1,
    })
}

/// Sets scene-level 3D settings: fog (0/1), vertex lighting (0/1) and the
/// internal resolution of the standalone 3D scene (clamped to 16..=1024).
/// The hybrid scene always matches the 2D layer (320x224).
#[unsafe(no_mangle)]
pub extern "C" fn r32_set_scene_3d(fog: u32, lighting: u32, width: u32, height: u32) -> i32 {
    STATE.with(|s| match s.try_borrow_mut() {
        Ok(mut s) => {
            let style = s.style().with_scene(fog != 0, lighting != 0, width, height);
            s.set_style(style)
        }
        Err(_) => -1,
    })
}

/// Builds the packet for `frame` of demo scene `mode` (0 = 2D, 1 = 3D,
/// 2 = hybrid). Returns the packet length in bytes, or 0 on error.
#[unsafe(no_mangle)]
pub extern "C" fn r32_demo_frame(mode: u32, frame: u32) -> u32 {
    STATE.with(|s| match s.try_borrow_mut() {
        Ok(mut s) => s.build(mode, frame),
        Err(_) => 0,
    })
}

/// Pointer to the most recent demo packet (`r32_demo_frame`). Valid until
/// the next demo call.
#[unsafe(no_mangle)]
pub extern "C" fn r32_packet_ptr() -> *const u8 {
    STATE.with(|s| match s.try_borrow() {
        Ok(s) => s.packet().as_ptr(),
        Err(_) => std::ptr::null(),
    })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
    use super::*;

    fn load(json: &[u8]) -> i32 {
        let ptr = r32_alloc(json.len() as u32);
        assert!(!ptr.is_null());
        // SAFETY: r32_alloc returned a buffer of exactly json.len() bytes.
        unsafe { std::ptr::copy_nonoverlapping(json.as_ptr(), ptr, json.len()) };
        r32_game_load(json.len() as u32)
    }

    fn text(ptr: *const u8, len: u32) -> String {
        // SAFETY: the exports return a pointer to `len` bytes of module-owned UTF-8.
        let bytes = unsafe { std::slice::from_raw_parts(ptr, len as usize) };
        String::from_utf8(bytes.to_vec()).unwrap()
    }

    #[test]
    fn game_exports_match_the_engine() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../examples/coin-run/project.json"
        );
        let json = std::fs::read(path).unwrap();
        assert_eq!(load(&json), 0, "{}", text(r32_error_ptr(), r32_error_len()));
        assert_eq!((r32_game_step_hz(), r32_game_max_steps()), (60, 5));
        let p = project::load(&json).unwrap();
        let mut direct = Engine::new(p, rules_for("coin-run"));
        for i in 0..120 {
            let right = if i % 50 < 40 { 127 } else { 0 };
            let buttons = u32::from(i % 50 == 45);
            assert_eq!(r32_game_step(buttons, right, 0, 0, 0, 0, 0, 0), 0);
            direct.step(RawInput {
                buttons,
                move_axis: [right, 0],
                ..RawInput::default()
            });
        }
        assert_eq!(r32_game_hash(), direct.state_hash());
        assert_eq!(r32_game_tick(), 120);
        let len = r32_game_packet(0.5);
        assert!(len > 32);
        // SAFETY: the packet pointer stays valid until the next packet build.
        let packet =
            unsafe { std::slice::from_raw_parts(r32_game_packet_ptr(), len as usize) }.to_vec();
        assert_eq!(packet, direct.build_packet(0.5).unwrap());
        // Write the status first: the pointer refers to the latest one.
        let n = r32_game_status();
        let status = text(r32_game_status_ptr(), n);
        assert!(
            status.starts_with("{\"tick\":120,\"scene\":\"level-1\""),
            "{status}"
        );
    }

    fn reply(len: i32) -> String {
        assert!(len >= 0);
        text(r32_s_out_ptr(), len as u32)
    }

    fn call(request: &str) -> String {
        let ptr = r32_s_in_ptr();
        assert!(!ptr.is_null());
        assert!(request.len() <= r32_s_in_cap() as usize);
        // SAFETY: the request buffer holds r32_s_in_cap bytes.
        unsafe { std::ptr::copy_nonoverlapping(request.as_ptr(), ptr, request.len()) };
        reply(r32_s_call(request.len() as u32))
    }

    #[test]
    fn script_exports_reach_the_engine() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../examples/coin-run/project.json"
        );
        let json = std::fs::read(path).unwrap();
        assert_eq!(load(&json), 0, "{}", text(r32_error_ptr(), r32_error_len()));
        let found = call("{\"op\":\"find\",\"name\":\"Player\"}");
        let id: u32 = found
            .trim_start_matches("{\"id\":")
            .trim_end_matches('}')
            .parse()
            .unwrap();
        assert!(id > 0, "{found}");
        // Numeric access: transform2d.position.x is property 0.
        let x = r32_s_get(id, 0);
        assert!(x.is_finite());
        assert_eq!(r32_s_set(id, 0, x + 2.0), 0);
        assert_eq!(r32_s_get(id, 0), x + 2.0);
        assert_eq!(r32_s_set(id, 0, f64::NAN), -4);
        assert_eq!(r32_s_set(id, 999, 1.0), -5);
        assert_eq!(r32_s_set(999_999, 0, 1.0), -1);
        assert!(r32_s_get(999_999, 0).is_nan());
        assert!(r32_s_get(id, 999).is_nan());
        assert_eq!((r32_s_alive(id), r32_s_alive(999_999)), (1, 0));
        // Math and random draws.
        assert_eq!(r32_s_math(4, 4.0, 0.0), 2.0);
        assert!(r32_s_math(99, 0.0, 0.0).is_nan());
        // Errors come back in-band and the request buffer is bounds-checked.
        assert!(call("{\"op\":\"nope\"}").starts_with("{\"e\":-2,"));
        assert_eq!(r32_s_call(r32_s_in_cap() + 1), -1);
        // A step in two halves is a step.
        assert_eq!(r32_game_step_begin(0, 127, 0, 0, 0, 0, 0, 0), 0);
        assert_eq!(r32_game_step_end(), 0);
        assert_eq!(r32_game_tick(), 1);
        assert_ne!(r32_game_world_hash(), 0);
    }

    #[test]
    fn no_game_means_no_script_access() {
        assert_eq!(load(b"{}"), -1);
        assert!(r32_s_in_ptr().is_null());
        assert_eq!(r32_s_call(2), -1);
        assert!(r32_s_get(1, 0).is_nan());
        assert_eq!(r32_s_set(1, 0, 1.0), -6);
        assert!(r32_s_math(0, 1.0, 1.0).is_nan());
        assert_eq!(r32_game_step_begin(0, 0, 0, 0, 0, 0, 0, 0), -1);
        assert_eq!(r32_game_step_end(), -1);
        assert_eq!(r32_game_world_hash(), 0);
    }

    #[test]
    fn load_errors_are_reported() {
        assert_eq!(load(b"{}"), -1);
        let err = text(r32_error_ptr(), r32_error_len());
        assert!(
            err.contains("must have required property 'schemaVersion'"),
            "{err}"
        );
        assert_eq!(
            r32_game_step(0, 0, 0, 0, 0, 0, 0, 0),
            -1,
            "no game after a failed load"
        );
        assert_eq!(r32_game_packet(1.0), 0);
        assert!(
            r32_alloc(u32::MAX).is_null(),
            "oversized projects are refused"
        );
    }
}
