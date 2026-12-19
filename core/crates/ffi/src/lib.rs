//! retro32 WebAssembly exports (ABI version 1).
//!
//! The surface is intentionally narrow: plain C-ABI functions taking and
//! returning integers and floats. Packets are written into a buffer owned by
//! the module; the host copies them out via `r32_packet_ptr`/length before the
//! next call. Nothing here can panic across the boundary: the release profile
//! uses `panic = "abort"` and all fallible paths return error codes.
//!
//! Phase 1 only exposes deterministic demo scenes that exercise the frame
//! packet. The real ECS/scene core replaces them in Phase 2.

mod demo;
mod math;

use std::cell::RefCell;

pub use demo::{DemoState, Style3D};

pub const ABI_VERSION: u32 = 1;

thread_local! {
    static STATE: RefCell<DemoState> = RefCell::new(DemoState::new());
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

/// Sets retro 3D rendering parameters for the demo scene. Out-of-range values
/// are clamped. `width`/`height` set the internal resolution of the standalone
/// 3D scene; the hybrid scene always matches the 2D layer (320x224).
#[unsafe(no_mangle)]
pub extern "C" fn r32_set_style_3d(
    snap: f32,
    affine: f32,
    color_bits: u32,
    dither: u32,
    fog: u32,
    width: u32,
    height: u32,
) -> i32 {
    STATE.with(|s| match s.try_borrow_mut() {
        Ok(mut s) => s.set_style(Style3D::sanitized(
            snap,
            affine,
            color_bits,
            dither,
            fog != 0,
            width,
            height,
        )),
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

/// Pointer to the most recent packet. Valid until the next `r32_*` call.
#[unsafe(no_mangle)]
pub extern "C" fn r32_packet_ptr() -> *const u8 {
    STATE.with(|s| match s.try_borrow() {
        Ok(s) => s.packet().as_ptr(),
        Err(_) => std::ptr::null(),
    })
}
