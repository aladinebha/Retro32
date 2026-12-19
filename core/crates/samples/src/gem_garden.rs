//! Gem Garden: collect every gem in a small 3D arena. Falling off the edge
//! returns the player to the start. A blob shadow follows the player on
//! whatever surface a downward raycast finds.

use crate::{set_digit, set_visible};
use retro32_engine::hash::Fnv64;
use retro32_engine::input::mask;
use retro32_engine::math::{self, Vec3};
use retro32_engine::physics::RayFilter;
use retro32_engine::{Entity, Event, Project, Rules, Status, Tag, World};

const SHADOW_LIFT: f32 = 0.02;
const SHADOW_RANGE: f32 = 20.0;

#[derive(Default)]
pub struct GemGarden {
    player: Option<Entity>,
    shadow: Option<Entity>,
    shadow_scale: f32,
    spawn: Vec3,
    gem: Option<Tag>,
    hazard: Option<Tag>,
    hud_collected: Option<Entity>,
    hud_total: Option<Entity>,
    hud_clear: Option<Entity>,
    hud_press: Option<Entity>,
    confirm: u32,
    collected: u32,
    total: u32,
    falls: u32,
    won: bool,
}

impl GemGarden {
    fn refresh_hud(&self, world: &mut World) {
        set_digit(world, self.hud_collected, self.collected);
        set_digit(world, self.hud_total, self.total);
        set_visible(world, self.hud_clear, self.won);
        set_visible(world, self.hud_press, self.won);
    }

    /// Puts the shadow where a ray straight down from the player lands; it
    /// shrinks with height and hides when nothing is below.
    fn place_shadow(&self, world: &mut World, player: Entity) {
        let Some(shadow) = self.shadow else {
            return;
        };
        let Some(t) = world.world_transform3d(player) else {
            return;
        };
        let filter = RayFilter {
            ignore: Some(player),
            ..RayFilter::default()
        };
        let hit = world.raycast3d(
            t.position + Vec3::new(0.0, 0.1, 0.0),
            Vec3::new(0.0, -1.0, 0.0),
            SHADOW_RANGE,
            filter,
        );
        if let Some(m) = world.mesh.get_mut(shadow) {
            m.visible = hit.is_some();
        }
        if let (Some(h), Some(st)) = (hit, world.transform3d.get_mut(shadow)) {
            st.position = h.point + Vec3::new(0.0, SHADOW_LIFT, 0.0);
            let s = self.shadow_scale * math::clamp(1.0 - h.distance * 0.25, 0.4, 1.0);
            st.scale = Vec3::new(s, 1.0, s);
        }
    }
}

impl Rules for GemGarden {
    fn start(&mut self, project: &Project, world: &mut World) {
        *self = GemGarden {
            confirm: mask(project.button_bit("confirm")),
            gem: world.tag("gem"),
            hazard: world.tag("hazard"),
            shadow: world.find("Player shadow"),
            hud_collected: world.find("HUD collected"),
            hud_total: world.find("HUD total"),
            hud_clear: world.find("HUD clear"),
            hud_press: world.find("HUD press"),
            ..GemGarden::default()
        };
        self.shadow_scale = self
            .shadow
            .and_then(|s| world.transform3d.get(s))
            .map_or(1.0, |t| t.scale.x);
        self.player = world
            .tag("player")
            .and_then(|t| world.with_tag(t).first().copied());
        self.spawn = self
            .player
            .and_then(|p| world.transform3d.get(p))
            .map_or(Vec3::ZERO, |t| t.position);
        self.total = self.gem.map_or(0, |t| {
            u32::try_from(world.with_tag(t).len()).unwrap_or(u32::MAX)
        });
        if let Some(p) = self.player {
            self.place_shadow(world, p);
        }
        self.refresh_hud(world);
    }

    fn update(&mut self, _project: &Project, world: &mut World, events: &[Event]) {
        let Some(player) = self.player else {
            return;
        };
        for ev in events.iter().filter(|e| e.is_enter()) {
            let Some(other) = ev.other(player) else {
                continue;
            };
            if !world.is_alive(other) {
                continue;
            }
            if self.gem.is_some_and(|t| world.has_tag(other, t)) {
                self.collected += 1;
                world.despawn(other);
                if self.collected == self.total && !self.won {
                    self.won = true;
                    if let Some(c) = world.controller3d.get_mut(player) {
                        c.enabled = false;
                    }
                }
            } else if self.hazard.is_some_and(|t| world.has_tag(other, t)) {
                self.falls += 1;
                world.teleport3d(player, self.spawn);
                if let Some(c) = world.controller3d.get_mut(player) {
                    c.velocity = Vec3::ZERO;
                    c.grounded = false;
                    c.coyote = 0.0;
                }
                if let Some(s) = self.shadow {
                    world.skip_interpolation(s);
                }
            }
        }
        self.place_shadow(world, player);
        self.refresh_hud(world);
        if self.won && world.input.was_pressed(self.confirm) {
            world.request_reload();
        }
    }

    fn hash(&self, h: &mut Fnv64) {
        h.u32(self.player.map_or(0, |e| e.0));
        h.u32(self.shadow.map_or(0, |e| e.0));
        h.f32(self.shadow_scale);
        h.vec3(self.spawn);
        h.u32(self.collected);
        h.u32(self.total);
        h.u32(self.falls);
        h.bool(self.won);
    }

    fn status(&self, world: &World, out: &mut Status) {
        out.int("collected", i64::from(self.collected));
        out.int("total", i64::from(self.total));
        out.int("falls", i64::from(self.falls));
        out.boolean("won", self.won);
        if let Some(t) = self.player.and_then(|p| world.world_transform3d(p)) {
            out.nums("player", &[t.position.x, t.position.y, t.position.z]);
        }
    }
}
