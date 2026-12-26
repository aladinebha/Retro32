//! Coin Run: collect every coin, then touch the flag. Falling into a pit
//! returns the player to the start; collected coins stay collected.

use crate::{set_digit, set_visible};
use alloc::string::String;
use alloc::vec;
use alloc::vec::Vec;
use retro32_engine::components::*;
use retro32_engine::hash::Fnv64;
use retro32_engine::input::mask;
use retro32_engine::math::Vec2;
use retro32_engine::{Entity, Event, Project, Rules, Status, Tag, World, rgba};

/// Sparkle frame in the `tiles` atlas.
const SPARKLE_FRAME: u32 = 3;
/// Horizontal speed (px/s) above which the run cycle plays.
const RUN_THRESHOLD: f32 = 5.0;

#[derive(Default)]
pub struct CoinRun {
    player: Option<Entity>,
    spawn: Vec2,
    coin: Option<Tag>,
    goal: Option<Tag>,
    hazard: Option<Tag>,
    hud_collected: Option<Entity>,
    hud_total: Option<Entity>,
    hud_clear: Option<Entity>,
    hud_press: Option<Entity>,
    confirm: u32,
    tiles: u32,
    collected: u32,
    total: u32,
    falls: u32,
    won: bool,
    sparkles: Vec<Entity>,
}

impl CoinRun {
    fn spawn_sparkle(&mut self, world: &mut World, at: Vec2) {
        let Some(e) = world.spawn("Sparkle") else {
            return;
        };
        world.transform2d.insert(
            e,
            Transform2D {
                position: at,
                ..Transform2D::default()
            },
        );
        world.sprite.insert(
            e,
            SpriteRenderer {
                atlas: self.tiles,
                frame: SPARKLE_FRAME,
                palette: 0,
                layer: 4,
                order: 0,
                pivot: Vec2::new(8.0, 8.0),
                sheet_pivot: false,
                tint: rgba(255, 240, 120, 255),
                flip_x: false,
                flip_y: false,
                blend: Blend::Additive,
                space: Space::World,
                visible: true,
            },
        );
        world.animation.insert(
            e,
            AnimationPlayer::new(
                vec![AnimClip {
                    name: String::from("pop"),
                    duration: 0.3,
                    looping: false,
                    next: None,
                    over: None,
                    between: Between::Linear,
                    tracks: vec![AnimTrack {
                        slot: 0,
                        property: AnimProperty::Scale,
                        keys: vec![(0.0, 0.5), (0.15, 1.5), (0.3, 0.0)],
                    }],
                    events: Vec::new(),
                }],
                Vec::new(),
                0,
            ),
        );
        self.sparkles.push(e);
    }

    fn respawn(&mut self, world: &mut World, player: Entity) {
        self.falls += 1;
        world.teleport2d(player, self.spawn);
        if let Some(c) = world.controller2d.get_mut(player) {
            c.velocity = Vec2::ZERO;
            c.grounded = false;
            c.coyote = 0.0;
        }
    }

    fn refresh_hud(&self, world: &mut World) {
        set_digit(world, self.hud_collected, self.collected);
        set_digit(world, self.hud_total, self.total);
        set_visible(world, self.hud_clear, self.won);
        set_visible(world, self.hud_press, self.won);
    }
}

impl Rules for CoinRun {
    fn start(&mut self, project: &Project, world: &mut World) {
        *self = CoinRun {
            confirm: mask(project.button_bit("confirm")),
            tiles: project.asset_handle("tiles").unwrap_or(0),
            coin: world.tag("coin"),
            goal: world.tag("goal"),
            hazard: world.tag("hazard"),
            hud_collected: world.find("HUD collected"),
            hud_total: world.find("HUD total"),
            hud_clear: world.find("HUD clear"),
            hud_press: world.find("HUD press"),
            ..CoinRun::default()
        };
        self.player = world
            .tag("player")
            .and_then(|t| world.with_tag(t).first().copied());
        self.spawn = self
            .player
            .and_then(|p| world.transform2d.get(p))
            .map_or(Vec2::ZERO, |t| t.position);
        self.total = self.coin.map_or(0, |t| {
            u32::try_from(world.with_tag(t).len()).unwrap_or(u32::MAX)
        });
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
            if self.coin.is_some_and(|t| world.has_tag(other, t)) {
                self.collected += 1;
                if let Some(t) = world.world_transform2d(other) {
                    self.spawn_sparkle(world, t.position);
                }
                world.despawn(other);
            } else if self.hazard.is_some_and(|t| world.has_tag(other, t)) {
                self.respawn(world, player);
            } else if self.goal.is_some_and(|t| world.has_tag(other, t))
                && self.collected == self.total
                && !self.won
            {
                self.won = true;
                if let Some(c) = world.controller2d.get_mut(player) {
                    c.enabled = false;
                }
            }
        }
        // A sparkle goes when its pop clip finishes.
        for ev in events {
            if let Event::AnimationFinished(e) = *ev
                && self.sparkles.contains(&e)
            {
                world.despawn(e);
            }
        }
        self.sparkles.retain(|e| world.is_alive(*e));
        if let Some(c) = world.controller2d.get(player).copied() {
            let clip = if !c.grounded {
                "jump"
            } else if c.velocity.x.abs() > RUN_THRESHOLD {
                "run"
            } else {
                "idle"
            };
            world.play_sprite_clip(player, clip);
            if let Some(s) = world.sprite.get_mut(player) {
                s.flip_x = c.facing_left;
            }
        }
        self.refresh_hud(world);
        if self.won && world.input.was_pressed(self.confirm) {
            world.request_reload();
        }
    }

    fn hash(&self, h: &mut Fnv64) {
        h.u32(self.player.map_or(0, |e| e.0));
        h.vec2(self.spawn);
        h.u32(self.collected);
        h.u32(self.total);
        h.u32(self.falls);
        h.bool(self.won);
        h.usize(self.sparkles.len());
        for e in &self.sparkles {
            h.u32(e.0);
        }
    }

    fn status(&self, world: &World, out: &mut Status) {
        out.int("collected", i64::from(self.collected));
        out.int("total", i64::from(self.total));
        out.int("falls", i64::from(self.falls));
        out.boolean("won", self.won);
        if let Some(t) = self.player.and_then(|p| world.world_transform2d(p)) {
            out.nums("player", &[t.position.x, t.position.y]);
        }
    }
}
