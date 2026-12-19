//! Input as the simulation sees it: one latched snapshot per fixed step.
//!
//! Hosts map devices (keyboard, gamepad, touch) to the project's actions and
//! pass, for each step, a bitmask of held button actions (bit `i` is the
//! `i`-th button action in declaration order, see `Project::button_bit`) and
//! the `move` and `look` axes quantised to integers in `[-127, 127]`, +x
//! right and +y up. Integers keep replays exact. The latch derives
//! pressed/released edges from consecutive snapshots.

use crate::math::Vec2;

pub const AXIS_MAX: i32 = 127;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct RawInput {
    pub buttons: u32,
    pub move_axis: [i32; 2],
    pub look_axis: [i32; 2],
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct InputState {
    pub down: u32,
    pub pressed: u32,
    pub released: u32,
    pub move_axis: [i32; 2],
    pub look_axis: [i32; 2],
}

fn axis(v: i32) -> i32 {
    v.clamp(-AXIS_MAX, AXIS_MAX)
}

/// Bitmask for a button bit from `Project::button_bit`; 0 when the action does
/// not exist, so checks against it are simply false.
pub fn mask(bit: Option<u32>) -> u32 {
    bit.map_or(0, |b| 1u32.checked_shl(b).unwrap_or(0))
}

impl InputState {
    /// Takes the next snapshot. Bits outside `valid` (undeclared actions) are dropped.
    pub fn latch(&mut self, raw: RawInput, valid: u32) {
        let down = raw.buttons & valid;
        self.pressed = down & !self.down;
        self.released = self.down & !down;
        self.down = down;
        self.move_axis = [axis(raw.move_axis[0]), axis(raw.move_axis[1])];
        self.look_axis = [axis(raw.look_axis[0]), axis(raw.look_axis[1])];
    }
    pub fn is_down(&self, button: u32) -> bool {
        self.down & button != 0
    }
    pub fn was_pressed(&self, button: u32) -> bool {
        self.pressed & button != 0
    }
    pub fn was_released(&self, button: u32) -> bool {
        self.released & button != 0
    }
    /// `move` axis scaled to `[-1, 1]`, +y up.
    pub fn move_vec(&self) -> Vec2 {
        Vec2::new(
            self.move_axis[0] as f32 / AXIS_MAX as f32,
            self.move_axis[1] as f32 / AXIS_MAX as f32,
        )
    }
    pub fn look_vec(&self) -> Vec2 {
        Vec2::new(
            self.look_axis[0] as f32 / AXIS_MAX as f32,
            self.look_axis[1] as f32 / AXIS_MAX as f32,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn latch_derives_edges_and_clamps_axes() {
        let mut s = InputState::default();
        let jump = mask(Some(0));
        s.latch(
            RawInput {
                buttons: 0b101,
                move_axis: [500, -500],
                look_axis: [0, 0],
            },
            0b011,
        );
        assert!(s.is_down(jump) && s.was_pressed(jump));
        assert_eq!(s.down, 0b001, "undeclared bit 2 is dropped");
        assert_eq!(s.move_axis, [127, -127]);
        s.latch(
            RawInput {
                buttons: 0b001,
                ..RawInput::default()
            },
            0b011,
        );
        assert!(s.is_down(jump) && !s.was_pressed(jump));
        s.latch(RawInput::default(), 0b011);
        assert!(!s.is_down(jump) && s.was_released(jump));
        assert_eq!(mask(None), 0);
        assert_eq!(mask(Some(40)), 0);
    }
}
