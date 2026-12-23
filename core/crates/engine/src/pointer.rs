//! What the pointer (the mouse or a finger) is on.
//!
//! The pointer is given in pixels of the game's picture. Things with
//! `space: "screen"` are in the same pixels; for the world, the point goes
//! back through the 2D camera as it was in the last picture, so a tap finds
//! what the player saw.

use crate::components::{Shape2D, Space, Transform2D};
use crate::ecs::Entity;
use crate::math::{self, Vec2};
use crate::packet::Look;
use crate::project::Project;
use crate::tiles::EMPTY;
use crate::world::World;
use alloc::string::String;
use alloc::vec::Vec;

/// The middle of the pointer's pixel.
fn on_screen(w: &World) -> Vec2 {
    let [x, y] = w.input.pointer.at;
    Vec2::new(x as f32 + 0.5, y as f32 + 0.5)
}

/// The place in the world that is under the pointer.
pub(crate) fn in_world(project: &Project, w: &World) -> Vec2 {
    Look::of_game(project, w, 1.0).world_point(on_screen(w))
}

/// Whether the pointer is on something of an entity that is to be seen: its
/// sprite, the block of its text, a tile of its map, or its collider. True
/// also in the step in which a finger is lifted from it.
pub(crate) fn over(project: &Project, w: &World, e: Entity) -> bool {
    let p = &w.input.pointer;
    let Some(t) = w.world2d.get(e) else {
        return false;
    };
    if !p.here && !p.released {
        return false;
    }
    let screen = on_screen(w);
    let mut world = in_world(project, w);
    if let Some(layer) = w.carriers.get(e).and_then(|c| w.parallax.get(*c)) {
        // The picture of such a layer is not where the layer is.
        let look = Look::of_game(project, w, 1.0);
        world = world - Look::shift(project, w, 1.0, layer, look);
    }
    let point = |space: Space| match space {
        Space::Screen => screen,
        Space::World => world,
    };
    let mut on_the_screen = false;
    if let Some(s) = w.sprite.get(e) {
        on_the_screen |= s.space == Space::Screen;
        let sheet = project.asset(s.atlas).and_then(|a| a.sheet.as_ref());
        if let Some(sheet) = sheet.filter(|_| s.visible) {
            let pivot = if s.sheet_pivot {
                sheet.pivot(s.frame)
            } else {
                s.pivot
            };
            let [_, _, wide, high] = sheet.frame_rect(s.frame).map(f32::from);
            let flip = |yes: bool, v: f32| if yes { -v } else { v };
            if let Some(at) = local(t, point(s.space)) {
                let x = flip(s.flip_x, at.x) + pivot.x;
                let y = flip(s.flip_y, at.y) + pivot.y;
                if x >= 0.0 && y >= 0.0 && x < wide && y < high {
                    return true;
                }
            }
        }
    }
    if let Some(text) = w.text.get(e) {
        on_the_screen |= text.space == Space::Screen;
        if text.visible
            && let Some(at) = local(t, point(text.space))
            && let Some(b) = text_box(project, w, e)
            && at.x >= b[0]
            && at.y >= b[1]
            && at.x < b[2]
            && at.y < b[3]
        {
            return true;
        }
    }
    if let Some(m) = w.tilemap.get(e).filter(|m| m.visible) {
        let (column, row) = m.cell_at(t.position, world);
        if m.get(column, row) != EMPTY {
            return true;
        }
    }
    if let Some(c) = w.collider2d.get(e).filter(|_| !on_the_screen) {
        let d = world - (t.position + c.offset);
        return match c.shape {
            Shape2D::Rect { half } => d.x.abs() <= half.x && d.y.abs() <= half.y,
            Shape2D::Circle { radius } => d.length() <= radius,
        };
    }
    false
}

/// A point as something with this transform sees it; none when it is scaled to nothing.
fn local(t: &Transform2D, p: Vec2) -> Option<Vec2> {
    if t.scale.x == 0.0 || t.scale.y == 0.0 {
        return None;
    }
    let d = p - t.position;
    let (s, c) = math::sin_cos(t.rotation);
    Some(Vec2::new(
        (d.x * c + d.y * s) / t.scale.x,
        (d.y * c - d.x * s) / t.scale.y,
    ))
}

/// The rectangle around an entity's text, from its position and before it is
/// turned and scaled: min x, min y, max x, max y.
pub(crate) fn text_box(project: &Project, w: &World, e: Entity) -> Option<[f32; 4]> {
    let text = w.text.get(e)?;
    let sheet = project.asset(text.atlas)?.sheet.as_ref()?;
    let font = sheet.font.as_ref()?;
    let mut words = String::new();
    let mut lines = Vec::new();
    crate::text::expand(&text.text, &w.vars, &mut words);
    font.lay_out(&words, text.width, &mut lines);
    Some(text.frame(font, &lines).map(|v| v as f32))
}
