//! Game rules for the Phase 2 sample games, Coin Run (2D) and Gem Garden
//! (3D). They exercise the engine end to end until Phase 3 replaces Rust
//! rules with scripts. Everything else about the games (levels, art
//! references, physics tuning, animation) lives in their project files under
//! `examples/`.
#![no_std]
#![cfg_attr(test, allow(clippy::panic, clippy::unwrap_used, clippy::expect_used))]

extern crate alloc;

mod coin_run;
mod gem_garden;

use alloc::boxed::Box;
use retro32_engine::{Entity, NoRules, Rules, World};

pub use coin_run::CoinRun;
pub use gem_garden::GemGarden;

/// Rules for a project, chosen by project ID; projects without game logic
/// get [`NoRules`].
pub fn rules_for(project_id: &str) -> Box<dyn Rules> {
    match project_id {
        "coin-run" => Box::new(CoinRun::default()),
        "gem-garden" => Box::new(GemGarden::default()),
        _ => Box::new(NoRules),
    }
}

/// Sets a HUD digit sprite (font frames 0-9 are the digits).
fn set_digit(world: &mut World, e: Option<Entity>, value: u32) {
    if let Some(s) = e.and_then(|e| world.sprite.get_mut(e)) {
        s.frame = value.min(9);
    }
}

fn set_visible(world: &mut World, e: Option<Entity>, visible: bool) {
    if let Some(s) = e.and_then(|e| world.sprite.get_mut(e)) {
        s.visible = visible;
    }
}
