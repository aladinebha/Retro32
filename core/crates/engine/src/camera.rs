//! Cameras. The active camera of each kind is the live entity with the
//! lowest ID that has the component.
//!
//! `Camera2D` centres the view on its followed entity (or on itself) plus
//! `offset`, then keeps the view inside `bounds` when given (a view larger
//! than the bounds is centred on them). `Camera3D` looks from the followed
//! entity's position plus `offset` at its position plus `lookOffset`; without
//! `follow` it looks along its own -z axis. A cinematic has cameras of its own
//! (`crate::cinematic`), which begin and end with these.

use crate::math::{self, Vec2, Vec3};
use crate::project::Project;
use crate::world::{View2D, View3D, World};

impl World {
    pub(crate) fn update_cameras(&mut self, project: &Project) {
        let own = (self.compute_view2d(project), self.compute_view3d());
        let (mut flat, mut deep, cut) = self.film_views(project, own.0, own.1);
        self.tremble(&mut flat, &mut deep);
        self.view2d = flat;
        self.view3d = deep;
        if cut | core::mem::take(&mut self.cut) {
            self.prev_view2d = self.view2d;
            self.prev_view3d = self.view3d;
        }
        // A camera following a teleported entity jumps with it.
        let jumped = |follow: Option<u32>, w: &World| {
            follow.is_some_and(|id| w.no_interp.iter().any(|e| e.0 == id))
        };
        if self
            .camera2d
            .iter()
            .next()
            .is_some_and(|(_, c)| jumped(c.follow, self))
        {
            self.prev_view2d = self.view2d;
        }
        if self
            .camera3d
            .iter()
            .next()
            .is_some_and(|(_, c)| jumped(c.follow, self))
        {
            self.prev_view3d = self.view3d;
        }
    }

    fn compute_view2d(&self, project: &Project) -> Option<View2D> {
        let (e, cam) = self.camera2d.iter().next()?;
        let own = self.world2d.get(e).copied().unwrap_or_default();
        let base = match cam
            .follow
            .and_then(|id| self.world2d.get(crate::ecs::Entity(id)))
        {
            Some(t) => t.position,
            None => own.position,
        };
        let mut centre = base + cam.offset;
        if let (Some(b), Some(r)) = (cam.bounds, project.render2d) {
            let half = Vec2::new(
                f32::from(r.width) * 0.5 / cam.zoom,
                f32::from(r.height) * 0.5 / cam.zoom,
            );
            centre.x = fit(centre.x, b[0], b[2], half.x);
            centre.y = fit(centre.y, b[1], b[3], half.y);
        }
        Some(View2D {
            centre,
            zoom: cam.zoom,
            rotation: own.rotation,
        })
    }

    fn compute_view3d(&self) -> Option<View3D> {
        let (e, cam) = self.camera3d.iter().next()?;
        let own = self.world3d.get(e).copied().unwrap_or_default();
        let (eye, target) = match cam
            .follow
            .and_then(|id| self.world3d.get(crate::ecs::Entity(id)))
        {
            Some(t) => (t.position + cam.offset, t.position + cam.look_offset),
            None => {
                let forward = own.rotation.rotate(Vec3::new(0.0, 0.0, -1.0));
                (own.position, own.position + forward)
            }
        };
        Some(View3D {
            eye,
            target,
            fov_y: cam.fov_y,
            near: cam.near,
            far: cam.far,
            roll: 0.0,
        })
    }
}

/// Clamps a view centre so `[c - half, c + half]` stays inside `[lo, hi]`.
fn fit(c: f32, lo: f32, hi: f32, half: f32) -> f32 {
    if hi - lo <= 2.0 * half {
        (lo + hi) * 0.5
    } else {
        math::clamp(c, lo + half, hi - half)
    }
}

#[cfg(test)]
mod tests {
    use super::fit;

    #[test]
    fn views_stay_inside_bounds() {
        assert_eq!(fit(0.0, 0.0, 1000.0, 160.0), 160.0);
        assert_eq!(fit(500.0, 0.0, 1000.0, 160.0), 500.0);
        assert_eq!(fit(990.0, 0.0, 1000.0, 160.0), 840.0);
        assert_eq!(
            fit(50.0, 0.0, 200.0, 160.0),
            100.0,
            "narrow bounds centre the view"
        );
    }
}
