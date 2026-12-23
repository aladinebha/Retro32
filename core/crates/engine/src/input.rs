//! Input as the simulation sees it: one latched snapshot per fixed step.
//!
//! Hosts map devices (keyboard, gamepad, touch) to the project's actions and
//! pass, for each step, a bitmask of held button actions (bit `i` is the
//! `i`-th button action in declaration order, see `Project::button_bit`) and
//! the `move` and `look` axes quantised to integers in `[-127, 127]`, +x
//! right and +y up. Integers keep replays exact. The latch derives
//! pressed/released edges from consecutive snapshots.
//!
//! The pointer is the mouse or a finger, in whole pixels of the game's
//! picture from its top-left corner. A finger that is not on the screen is
//! nowhere; a mouse is there without a button held.

use crate::math::Vec2;

pub const AXIS_MAX: i32 = 127;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct RawInput {
    pub buttons: u32,
    pub move_axis: [i32; 2],
    pub look_axis: [i32; 2],
    pub pointer: RawPointer,
}

/// Where the mouse or the finger is.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct RawPointer {
    pub at: [i32; 2],
    /// It is on the picture; without this, `at` and `down` say nothing.
    pub here: bool,
    pub down: bool,
}

impl RawPointer {
    pub const NOWHERE: RawPointer = RawPointer {
        at: [0, 0],
        here: false,
        down: false,
    };

    /// `state` is 0 for no pointer, 1 for one that is there and 2 for one that is pressed.
    pub fn new(x: i32, y: i32, state: i32) -> RawPointer {
        RawPointer {
            at: [x, y],
            here: state > 0,
            down: state > 1,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PointerState {
    /// Where it is, or where it was last.
    pub at: [i32; 2],
    pub here: bool,
    pub down: bool,
    pub pressed: bool,
    pub released: bool,
    /// This press was used up; nothing is seen of it until the finger is lifted.
    pub taken: bool,
    /// This press is on a button of the game (something with the tag "button"),
    /// so it is the game's own: no dialogue hears it or uses it up.
    pub kept: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct InputState {
    pub down: u32,
    pub pressed: u32,
    pub released: u32,
    pub move_axis: [i32; 2],
    pub look_axis: [i32; 2],
    pub pointer: PointerState,
    /// Buttons that are held down but used up (by a dialogue): the game does
    /// not see them until they are let go and pressed again.
    pub taken: u32,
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
    /// Takes the next snapshot. Bits outside `valid` (undeclared actions) are
    /// dropped; the buttons `by_pointer` are also held by a pressed pointer.
    pub fn latch(&mut self, raw: RawInput, valid: u32, by_pointer: u32) {
        let pressed = raw.pointer.here && raw.pointer.down;
        let held = (raw.buttons | if pressed { by_pointer } else { 0 }) & valid;
        self.taken &= held;
        let down = held & !self.taken;
        self.pressed = down & !self.down;
        self.released = self.down & !down;
        self.down = down;
        self.move_axis = [axis(raw.move_axis[0]), axis(raw.move_axis[1])];
        self.look_axis = [axis(raw.look_axis[0]), axis(raw.look_axis[1])];
        let p = &mut self.pointer;
        p.taken &= pressed;
        // For as long as it lasts, and in the step in which it is let go.
        p.kept &= p.down;
        let down = pressed && !p.taken;
        p.pressed = down && !p.down;
        p.released = p.down && !down;
        p.down = down;
        p.here = raw.pointer.here;
        if p.here {
            // No picture is larger than this.
            p.at = raw.pointer.at.map(|v| v.clamp(0, 4095));
        }
    }

    /// Uses up the presses of `buttons` and of the pointer that began in this
    /// step, so that nothing after this sees them.
    pub fn take_presses(&mut self, buttons: u32) {
        let used = self.pressed & buttons;
        self.taken |= used;
        self.down &= !used;
        self.pressed &= !used;
        let p = &mut self.pointer;
        if p.pressed && !p.kept {
            p.taken = true;
            p.down = false;
            p.pressed = false;
        }
    }

    /// Uses up everything: the game gets no input in this step, and what is
    /// held down stays unseen until it is let go.
    pub fn take_all(&mut self) {
        self.taken |= self.down;
        self.down = 0;
        self.pressed = 0;
        self.released = 0;
        self.move_axis = [0; 2];
        self.look_axis = [0; 2];
        let p = &mut self.pointer;
        if p.kept {
            return;
        }
        p.taken |= p.down;
        p.down = false;
        p.pressed = false;
        p.released = false;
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
                ..RawInput::default()
            },
            0b011,
            0,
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
            0,
        );
        assert!(s.is_down(jump) && !s.was_pressed(jump));
        s.latch(RawInput::default(), 0b011, 0);
        assert!(!s.is_down(jump) && s.was_released(jump));
        assert_eq!(mask(None), 0);
        assert_eq!(mask(Some(40)), 0);
    }

    #[test]
    fn a_press_that_was_used_up_is_not_seen_again() {
        let mut s = InputState::default();
        let press = |buttons, state| RawInput {
            buttons,
            pointer: RawPointer::new(1, 2, state),
            ..RawInput::default()
        };
        s.latch(press(0b01, 2), 0b11, 0);
        assert!(s.was_pressed(1) && s.pointer.pressed);
        s.take_presses(0b01);
        assert_eq!((s.down, s.pressed, s.pointer.down), (0, 0, false));
        // Held down all the while: still nothing, and another button counts.
        s.latch(press(0b11, 2), 0b11, 0);
        assert_eq!((s.down, s.pressed), (0b10, 0b10));
        assert!(!s.pointer.down && !s.pointer.pressed && s.pointer.here);
        s.latch(press(0b10, 1), 0b11, 0);
        assert_eq!((s.down, s.released), (0b10, 0), "nothing was let go");
        s.latch(press(0b11, 2), 0b11, 0);
        assert!(s.was_pressed(1) && s.pointer.pressed, "a new press counts");
        s.take_all();
        s.latch(press(0b11, 2), 0b11, 0);
        assert_eq!((s.down, s.pointer.down), (0, false));
    }

    #[test]
    fn a_finger_leaves_its_place_behind() {
        let mut s = InputState::default();
        let mut step = |x, y, state| {
            s.latch(
                RawInput {
                    pointer: RawPointer::new(x, y, state),
                    ..RawInput::default()
                },
                0b11,
                0b10,
            );
            assert_eq!(
                s.down,
                if state == 2 { 0b10 } else { 0 },
                "a tap is a button"
            );
            let p = s.pointer;
            (p.at, p.here, p.down, p.pressed, p.released)
        };
        assert_eq!(step(5, 6, 0), ([0, 0], false, false, false, false));
        assert_eq!(step(5, 6, 1), ([5, 6], true, false, false, false));
        assert_eq!(step(7, 8, 2), ([7, 8], true, true, true, false));
        assert_eq!(step(9, 9999, 2), ([9, 4095], true, true, false, false));
        assert_eq!(step(0, 0, 0), ([9, 4095], false, false, false, true));
        assert_eq!(step(0, 0, 0), ([9, 4095], false, false, false, false));
    }
}
