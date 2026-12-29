//! retro32 engine core.
//!
//! Everything a game needs between the project file and the frame packet:
//! project loading, entity/component storage, the fixed-step simulation
//! (input, character controllers, collision, triggers, animation, cameras),
//! the seeded random number generator, the state hash used by replays and the
//! frame-packet builder. The crate is `no_std` (with `alloc`) and has no
//! dependencies besides `retro32-frame-packet`, so it builds unchanged for
//! WebAssembly and for native tests, and both give bit-identical results
//! (see `math`).
#![no_std]
#![cfg_attr(test, allow(clippy::panic, clippy::unwrap_used, clippy::expect_used))]

extern crate alloc;

pub mod anim;
mod bodies;
pub mod body;
pub mod camera;
pub mod cinematic;
pub mod components;
pub mod ecs;
pub mod engine;
pub mod hash;
pub mod input;
pub mod inspect;
pub mod json;
pub mod look;
pub mod math;
pub mod nav;
pub mod packet;
pub mod particles;
pub mod physics;
mod pointer;
pub mod progress;
pub mod project;
pub mod rng;
pub mod save;
pub mod script;
mod sort;
pub mod sound;
pub mod state;
pub mod story;
pub mod text;
pub mod tiles;
pub mod trail;
pub mod vars;
pub mod world;

pub use ecs::Entity;
pub use engine::{Engine, NoRules, Rules, Status};
pub use input::{RawInput, RawPointer};
pub use project::{LoadError, Project};
pub use retro32_frame_packet::rgba;
pub use world::{Event, Tag, World};
