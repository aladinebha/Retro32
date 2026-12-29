//! A read-only view of the running world for hosts, tests and agents
//! (`{"op":"inspect"}`, one of the script requests; the script API does not
//! expose it, only hosts that build requests themselves).
//!
//! The reply lists live entities in ascending ID order. Every entity has its
//! `id`, `name`, `parent` and `tags` and a `components` object whose members are
//! named and shaped like the project file's components, so a value read here
//! can be compared with the value that was authored. Runtime fields that the
//! file does not have are added to the components that change while the game
//! runs (controllers: `velocity`, `grounded`; animators: `playing`, `finished`,
//! `time`). Units are the file's, except that sizes of colliders are full
//! extents like `size` in the file, colours are `"#rrggbbaa"` strings and
//! `fovY` is in degrees rounded to 0.001.
//!
//! A reply holds at most `limit` entities (default 100, at most 500) and stops
//! early at [`BUDGET`] bytes, so it fits the 64 KiB messages hosts exchange.
//! `next` is then the ID of the last entity written: ask again with `after` set
//! to it. `total` counts every entity that matches the filters, whatever the
//! page.
//!
//! Nothing here changes the world, and nothing can panic: every number in the
//! request is checked and every list is bounded.

use crate::components::*;
use crate::ecs::Entity;
use crate::json::{self, Value, write_string};
use crate::math;
use crate::project::Project;
use crate::script::{E_BAD_VALUE, E_LIMIT, Fail, Out, bad};
use crate::world::World;
use alloc::string::String;
use alloc::vec::Vec;
use core::fmt::Write;

/// Largest page of entities.
pub const MAX_LIMIT: usize = 500;
const DEFAULT_LIMIT: usize = 100;
/// Entity IDs one request may name.
const MAX_IDS: usize = 64;
/// A reply stops adding entities once it is this long (hosts accept 64 KiB messages).
const BUDGET: usize = 48 * 1024;

/// The components that can be filtered and selected, in output order. A bit of
/// a `fields` mask is the index in this list.
const COMPONENTS: [&str; 23] = [
    "Transform2D",
    "Transform3D",
    "SpriteRenderer",
    "SpriteAnimator",
    "Camera2D",
    "Collider2D",
    "CharacterController2D",
    "MeshRenderer",
    "Camera3D",
    "Light",
    "Collider3D",
    "CharacterController3D",
    "AnimationPlayer",
    "Script",
    "Tilemap2D",
    "Parallax2D",
    "Text2D",
    "DialoguePlayer",
    "Bone",
    "SoundSource",
    "ParticleEmitter",
    "Trail",
    "Body3D",
];
const ALL: u32 = (1 << COMPONENTS.len()) - 1;

struct Query {
    ids: Vec<Entity>,
    name: Option<String>,
    tag: Option<String>,
    has: Option<usize>,
    mask: u32,
    after: u32,
    limit: usize,
}

fn component_index(name: &str) -> Result<usize, Fail> {
    COMPONENTS
        .iter()
        .position(|c| *c == name)
        .ok_or(bad("unknown component name"))
}

fn opt_string(v: &Value, key: &str) -> Result<Option<String>, Fail> {
    match v.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.len() <= 128 => Ok(Some(s.clone())),
        Some(Value::String(_)) => Err(Fail(E_BAD_VALUE, "a name is at most 128 bytes")),
        Some(_) => Err(bad("a string field has the wrong type")),
    }
}

fn whole(n: f64, min: f64, max: f64) -> Option<u32> {
    (n >= min && n <= max && math::floor64(n) == n).then_some(n as u32)
}

fn parse(v: &Value) -> Result<Query, Fail> {
    let mut q = Query {
        ids: Vec::new(),
        name: opt_string(v, "name")?,
        tag: opt_string(v, "tag")?,
        has: None,
        mask: ALL,
        after: 0,
        limit: DEFAULT_LIMIT,
    };
    match v.get("ids") {
        None | Some(Value::Null) => {}
        Some(Value::Array(items)) => {
            if items.len() > MAX_IDS {
                return Err(Fail(E_LIMIT, "at most 64 entity ids per request"));
            }
            for item in items {
                let Value::Number(n) = item else {
                    return Err(bad("an entity id must be a number"));
                };
                let id = whole(*n, 1.0, f64::from(u32::MAX))
                    .ok_or(bad("an entity id must be an integer from 1 to 4294967295"))?;
                q.ids.push(Entity(id));
            }
        }
        Some(_) => return Err(bad("ids must be an array")),
    }
    match v.get("has") {
        None | Some(Value::Null) => {}
        Some(Value::String(s)) => q.has = Some(component_index(s)?),
        Some(_) => return Err(bad("has must be a component name")),
    }
    match v.get("fields") {
        None | Some(Value::Null) => {}
        Some(Value::Array(items)) => {
            if items.len() > COMPONENTS.len() {
                return Err(Fail(E_LIMIT, "too many field names"));
            }
            q.mask = 0;
            for item in items {
                let Value::String(s) = item else {
                    return Err(bad("a field name must be a string"));
                };
                q.mask |= 1 << component_index(s)?;
            }
        }
        Some(_) => return Err(bad("fields must be an array of component names")),
    }
    match v.get("after") {
        None | Some(Value::Null) => {}
        Some(Value::Number(n)) => {
            q.after = whole(*n, 0.0, f64::from(u32::MAX))
                .ok_or(Fail(E_BAD_VALUE, "after is a non-negative integer"))?;
        }
        Some(_) => return Err(bad("after must be a number")),
    }
    match v.get("limit") {
        None | Some(Value::Null) => {}
        Some(Value::Number(n)) => {
            let l = whole(*n, 1.0, MAX_LIMIT as f64)
                .ok_or(Fail(E_BAD_VALUE, "limit is an integer from 1 to 500"))?;
            q.limit = l as usize;
        }
        Some(_) => return Err(bad("limit must be a number")),
    }
    Ok(q)
}

/// Whether `e` has the component at `index` of [`COMPONENTS`].
fn present(w: &World, e: Entity, index: usize) -> bool {
    match index {
        0 => w.transform2d.contains(e),
        1 => w.transform3d.contains(e),
        2 => w.sprite.contains(e),
        3 => w.sprite_animator.contains(e),
        4 => w.camera2d.contains(e),
        5 => w.collider2d.contains(e),
        6 => w.controller2d.contains(e),
        7 => w.mesh.contains(e),
        8 => w.camera3d.contains(e),
        9 => w.light.contains(e),
        10 => w.collider3d.contains(e),
        11 => w.controller3d.contains(e),
        12 => w.animation.contains(e),
        13 => w.scripts.contains(e),
        14 => w.tilemap.contains(e),
        15 => w.parallax.contains(e),
        16 => w.text.contains(e),
        17 => w.dialogue.contains(e),
        18 => w.bone.contains(e),
        19 => w.sound.contains(e),
        20 => w.emitter.contains(e),
        21 => w.trail.contains(e),
        22 => w.body3d.contains(e),
        _ => false,
    }
}

fn matches(w: &World, q: &Query, tag: Option<crate::world::Tag>, e: Entity) -> bool {
    if let Some(name) = &q.name
        && w.name(e) != Some(name.as_str())
    {
        return false;
    }
    if q.tag.is_some() && !tag.is_some_and(|t| w.has_tag(e, t)) {
        return false;
    }
    if let Some(i) = q.has
        && !present(w, e, i)
    {
        return false;
    }
    true
}

// -- Writing ---------------------------------------------------------------------

fn num(out: &mut String, v: f32) {
    if v.is_finite() {
        let _ = write!(out, "{v}");
    } else {
        out.push_str("null");
    }
}

fn vec<const N: usize>(out: &mut String, v: [f32; N]) {
    out.push('[');
    for (i, x) in v.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        num(out, *x);
    }
    out.push(']');
}

fn flag(out: &mut String, v: bool) {
    out.push_str(if v { "true" } else { "false" });
}

fn colour(out: &mut String, packed: u32) {
    // Packed so that the bytes in memory are r, g, b, a.
    let [r, g, b, a] = packed.to_le_bytes();
    let _ = write!(out, "\"#{r:02x}{g:02x}{b:02x}{a:02x}\"");
}

fn field(out: &mut String, key: &str) {
    out.push_str(",\"");
    out.push_str(key);
    out.push_str("\":");
}

fn asset_id(out: &mut String, project: &Project, handle: AssetHandle) {
    match project.asset(handle) {
        Some(a) => write_string(out, &a.id),
        None => out.push_str("null"),
    }
}

fn bits2(a: &Transform2D, b: &Transform2D) -> bool {
    a.position.x.to_bits() == b.position.x.to_bits()
        && a.position.y.to_bits() == b.position.y.to_bits()
        && a.rotation.to_bits() == b.rotation.to_bits()
        && a.scale.x.to_bits() == b.scale.x.to_bits()
        && a.scale.y.to_bits() == b.scale.y.to_bits()
}

fn bits3(a: &Transform3D, b: &Transform3D) -> bool {
    let p = |v: Vec3| [v.x.to_bits(), v.y.to_bits(), v.z.to_bits()];
    let q = |v: Quat| [v.x.to_bits(), v.y.to_bits(), v.z.to_bits(), v.w.to_bits()];
    p(a.position) == p(b.position) && q(a.rotation) == q(b.rotation) && p(a.scale) == p(b.scale)
}

use crate::math::{Quat, Vec3};

fn write_component(out: &mut String, project: &Project, w: &World, e: Entity, index: usize) {
    match index {
        0 => {
            let Some(t) = w.transform2d.get(e) else {
                return;
            };
            out.push_str("{\"position\":");
            vec(out, [t.position.x, t.position.y]);
            field(out, "rotation");
            num(out, t.rotation);
            field(out, "scale");
            vec(out, [t.scale.x, t.scale.y]);
            if let Some(world) = w.world_transform2d(e)
                && !bits2(&world, t)
            {
                out.push_str(",\"world\":{\"position\":");
                vec(out, [world.position.x, world.position.y]);
                field(out, "rotation");
                num(out, world.rotation);
                field(out, "scale");
                vec(out, [world.scale.x, world.scale.y]);
                out.push('}');
            }
            out.push('}');
        }
        1 => {
            let Some(t) = w.transform3d.get(e) else {
                return;
            };
            out.push_str("{\"position\":");
            vec(out, [t.position.x, t.position.y, t.position.z]);
            field(out, "rotation");
            vec(
                out,
                [t.rotation.x, t.rotation.y, t.rotation.z, t.rotation.w],
            );
            field(out, "scale");
            vec(out, [t.scale.x, t.scale.y, t.scale.z]);
            if let Some(world) = w.world_transform3d(e)
                && !bits3(&world, t)
            {
                let p = world.position;
                let r = world.rotation;
                let s = world.scale;
                out.push_str(",\"world\":{\"position\":");
                vec(out, [p.x, p.y, p.z]);
                field(out, "rotation");
                vec(out, [r.x, r.y, r.z, r.w]);
                field(out, "scale");
                vec(out, [s.x, s.y, s.z]);
                out.push('}');
            }
            out.push('}');
        }
        2 => {
            let Some(s) = w.sprite.get(e) else { return };
            out.push_str("{\"atlas\":");
            asset_id(out, project, s.atlas);
            let _ = write!(
                out,
                ",\"frame\":{},\"layer\":{},\"order\":{},\"tint\":",
                s.frame, s.layer, s.order
            );
            colour(out, s.tint);
            field(out, "flipX");
            flag(out, s.flip_x);
            field(out, "flipY");
            flag(out, s.flip_y);
            field(out, "visible");
            flag(out, s.visible);
            worn(out, project, s.atlas, s.palette);
            out.push('}');
        }
        3 => {
            let Some(a) = w.sprite_animator.get(e) else {
                return;
            };
            out.push_str("{\"clip\":");
            write_string(out, a.current().map_or("", |c| c.name.as_str()));
            field(out, "playing");
            flag(out, a.playing);
            field(out, "finished");
            flag(out, a.finished);
            field(out, "time");
            num(out, a.time);
            out.push('}');
        }
        4 => {
            let Some(c) = w.camera2d.get(e) else { return };
            out.push_str("{\"zoom\":");
            num(out, c.zoom);
            if let Some(f) = c.follow {
                let _ = write!(out, ",\"follow\":{f}");
            }
            field(out, "offset");
            vec(out, [c.offset.x, c.offset.y]);
            out.push('}');
        }
        5 => {
            let Some(c) = w.collider2d.get(e) else { return };
            match c.shape {
                Shape2D::Rect { half } => {
                    out.push_str("{\"shape\":\"rect\",\"size\":");
                    vec(out, [half.x * 2.0, half.y * 2.0]);
                }
                Shape2D::Circle { radius } => {
                    out.push_str("{\"shape\":\"circle\",\"radius\":");
                    num(out, radius);
                }
            }
            field(out, "offset");
            vec(out, [c.offset.x, c.offset.y]);
            field(out, "trigger");
            flag(out, c.trigger);
            let _ = write!(out, ",\"layer\":{},\"mask\":{}}}", c.layer, c.mask);
        }
        6 => {
            let Some(c) = w.controller2d.get(e) else {
                return;
            };
            out.push_str("{\"enabled\":");
            flag(out, c.enabled);
            field(out, "velocity");
            vec(out, [c.velocity.x, c.velocity.y]);
            field(out, "grounded");
            flag(out, c.grounded);
            field(out, "coyote");
            num(out, c.coyote);
            field(out, "facingLeft");
            flag(out, c.facing_left);
            out.push('}');
        }
        7 => {
            let Some(m) = w.mesh.get(e) else { return };
            out.push_str("{\"mesh\":");
            asset_id(out, project, m.mesh);
            if m.texture != 0 {
                out.push_str(",\"texture\":");
                asset_id(out, project, m.texture);
            }
            if m.texture_scale > 0.0 {
                field(out, "textureScale");
                num(out, m.texture_scale);
            }
            field(out, "tint");
            colour(out, m.tint);
            field(out, "unlit");
            flag(out, m.unlit);
            field(out, "doubleSided");
            flag(out, m.double_sided);
            field(out, "visible");
            flag(out, m.visible);
            if m.glow != 0 {
                field(out, "glow");
                asset_id(out, project, m.glow);
                field(out, "glowStrength");
                num(out, m.glow_strength);
            }
            if let Some(side) = m.other_side {
                field(out, "otherSide");
                write_string(
                    out,
                    match side {
                        OtherSide::Part => "part",
                        OtherSide::Window => "window",
                    },
                );
            }
            if !m.fog {
                field(out, "fog");
                flag(out, false);
            }
            let names = ["relief", "gloss", "metal", "sway", "edge"];
            for (name, x) in names.iter().zip(m.skin.into_iter().chain([m.edge])) {
                if x > 0.0 {
                    field(out, name);
                    num(out, x);
                }
            }
            if let Some(blend) = m.blend {
                field(out, "blend");
                write_string(
                    out,
                    match blend {
                        Through::Glass => "glass",
                        Through::Light => "light",
                    },
                );
            }
            out.push('}');
        }
        8 => {
            let Some(c) = w.camera3d.get(e) else { return };
            // Degrees with three decimals, like the file's `fovY`, not the radians the engine keeps.
            let degrees =
                math::floor64(f64::from(c.fov_y) * (180.0 / core::f64::consts::PI) * 1000.0 + 0.5)
                    / 1000.0;
            out.push_str("{\"fovY\":");
            json::write_f64(out, degrees);
            field(out, "near");
            num(out, c.near);
            field(out, "far");
            num(out, c.far);
            if let Some(f) = c.follow {
                let _ = write!(out, ",\"follow\":{f}");
            }
            field(out, "offset");
            vec(out, [c.offset.x, c.offset.y, c.offset.z]);
            field(out, "lookOffset");
            vec(out, [c.look_offset.x, c.look_offset.y, c.look_offset.z]);
            out.push('}');
        }
        9 => {
            let Some(l) = w.light.get(e) else { return };
            out.push_str("{\"direction\":");
            vec(out, [l.direction.x, l.direction.y, l.direction.z]);
            field(out, "color");
            colour(out, l.color);
            field(out, "ambient");
            colour(out, l.ambient);
            if let Some(ground) = l.ground {
                field(out, "ground");
                colour(out, ground);
            }
            if l.range > 0.0 {
                out.push_str(",\"kind\":\"lamp\"");
                field(out, "range");
                num(out, l.range);
                field(out, "intensity");
                num(out, l.intensity);
            }
            out.push('}');
        }
        10 => {
            let Some(c) = w.collider3d.get(e) else { return };
            match c.shape {
                Shape3D::Box { half } => {
                    out.push_str("{\"shape\":\"box\",\"size\":");
                    vec(out, [half.x * 2.0, half.y * 2.0, half.z * 2.0]);
                }
                Shape3D::Sphere { radius } => {
                    out.push_str("{\"shape\":\"sphere\",\"radius\":");
                    num(out, radius);
                }
            }
            field(out, "offset");
            vec(out, [c.offset.x, c.offset.y, c.offset.z]);
            field(out, "trigger");
            flag(out, c.trigger);
            let _ = write!(out, ",\"layer\":{},\"mask\":{}}}", c.layer, c.mask);
        }
        11 => {
            let Some(c) = w.controller3d.get(e) else {
                return;
            };
            out.push_str("{\"enabled\":");
            flag(out, c.enabled);
            field(out, "velocity");
            vec(out, [c.velocity.x, c.velocity.y, c.velocity.z]);
            field(out, "grounded");
            flag(out, c.grounded);
            field(out, "coyote");
            num(out, c.coyote);
            field(out, "yaw");
            num(out, c.yaw);
            out.push('}');
        }
        12 => {
            let Some(a) = w.animation.get(e) else { return };
            out.push_str("{\"clip\":");
            write_string(out, a.current().map_or("", |c| c.name.as_str()));
            field(out, "playing");
            flag(out, a.playing);
            field(out, "finished");
            flag(out, a.finished);
            field(out, "time");
            num(out, a.time);
            field(out, "speed");
            num(out, a.speed);
            field(out, "blend");
            num(out, a.blend);
            if !a.layers.is_empty() {
                field(out, "over");
                out.push('[');
                for (i, l) in a.layers.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write_string(out, a.get(l.clip).map_or("", |c| c.name.as_str()));
                }
                out.push(']');
            }
            out.push('}');
        }
        13 => {
            let Some(s) = w.scripts.get(e) else { return };
            out.push_str("{\"script\":");
            asset_id(out, project, s.asset);
            out.push_str(",\"props\":");
            // Stored as canonical JSON text; written again through the parser so that the reply is valid whatever is stored.
            match json::parse(s.props.as_bytes()) {
                Ok(v @ Value::Object(_)) => json::write_value(out, &v),
                _ => out.push_str("{}"),
            }
            out.push('}');
        }
        14 => {
            let Some(m) = w.tilemap.get(e) else { return };
            out.push_str("{\"atlas\":");
            asset_id(out, project, m.atlas);
            let _ = write!(
                out,
                ",\"cell\":[{},{}],\"layer\":{},\"order\":{},\"tint\":",
                m.cell[0], m.cell[1], m.layer, m.order
            );
            colour(out, m.tint);
            field(out, "visible");
            flag(out, m.visible);
            field(out, "solid");
            flag(out, m.solid);
            let _ = write!(out, ",\"tiles\":{}", m.tile_count());
            // Which cells have tiles; the tiles themselves are in the project file.
            if let Some((c0, r0, c1, r1)) = m.extent() {
                let _ = write!(out, ",\"columns\":[{c0},{c1}],\"rows\":[{r0},{r1}]");
            }
            worn(out, project, m.atlas, m.palette);
            out.push('}');
        }
        15 => {
            let Some(p) = w.parallax.get(e) else { return };
            out.push_str("{\"factor\":");
            vec(out, [p.factor.x, p.factor.y]);
            field(out, "repeat");
            vec(out, [p.repeat.x, p.repeat.y]);
            field(out, "scroll");
            vec(out, [p.scroll.x, p.scroll.y]);
            out.push('}');
        }
        16 => {
            let Some(t) = w.text.get(e) else { return };
            out.push_str("{\"atlas\":");
            asset_id(out, project, t.atlas);
            field(out, "text");
            write_string(out, &t.text);
            // What the player reads: with the variables, and as far as it is written.
            let mut words = String::new();
            crate::text::expand(&t.text, &w.vars, &mut words);
            let count = words.chars().count();
            let shown = t.shown(count as u32, project.simulation.fixed_step_hz) as usize;
            field(out, "shown");
            let end = words.char_indices().nth(shown).map_or(words.len(), |c| c.0);
            write_string(out, &words[..end]);
            field(out, "done");
            flag(out, shown >= count);
            let _ = write!(
                out,
                ",\"layer\":{},\"order\":{},\"tint\":",
                t.layer, t.order
            );
            colour(out, t.tint);
            field(out, "visible");
            flag(out, t.visible);
            out.push('}');
        }
        17 => {
            let Some(p) = w.dialogue.get(e) else { return };
            out.push('{');
            w.write_dialogue(project, p, out);
            field(out, "freeze");
            flag(out, p.freeze);
            out.push('}');
        }
        18 => {
            let Some(b) = w.bone.get(e) else { return };
            out.push_str("{\"tip\":");
            vec(out, [b.tip.x, b.tip.y, b.tip.z]);
            out.push('}');
        }
        19 => {
            let Some(s) = w.sound.get(e) else { return };
            out.push_str("{\"playing\":");
            flag(out, s.playing);
            if s.sound != 0 {
                field(out, "sound");
                asset_id(out, project, s.sound);
            }
            field(out, "volume");
            num(out, s.volume);
            field(out, "pitch");
            num(out, s.pitch);
            field(out, "space");
            write_string(
                out,
                if s.space == Space::Screen {
                    "screen"
                } else {
                    "world"
                },
            );
            field(out, "near");
            num(out, s.reach.near);
            field(out, "far");
            num(out, s.reach.far);
            out.push('}');
        }
        20 => {
            let Some(p) = w.emitter.get(e) else { return };
            out.push_str("{\"playing\":");
            flag(out, p.playing);
            field(out, "atlas");
            asset_id(out, project, p.atlas);
            field(out, "rate");
            num(out, p.rate);
            field(out, "alive");
            let cloud = w.particles.clouds.get(e);
            num(out, cloud.map_or(0, |c| c.all.len()) as f32);
            out.push('}');
        }
        21 => {
            let Some(t) = w.trail.get(e) else { return };
            out.push_str("{\"playing\":");
            flag(out, t.playing);
            field(out, "seconds");
            num(out, t.seconds);
            field(out, "color");
            colour(out, t.color);
            out.push('}');
        }
        22 => {
            let Some(b) = w.body3d.get(e) else { return };
            out.push_str("{\"mass\":");
            num(out, b.mass);
            field(out, "friction");
            num(out, b.friction);
            field(out, "bounce");
            num(out, b.bounce);
            out.push('}');
        }
        _ => {}
    }
}

fn write_entity(out: &mut String, project: &Project, w: &World, e: Entity, mask: u32) {
    let _ = write!(out, "{{\"id\":{}", e.0);
    out.push_str(",\"name\":");
    write_string(out, w.name(e).unwrap_or(""));
    if let Some(p) = w.parent(e) {
        let _ = write!(out, ",\"parent\":{}", p.0);
    }
    if let Some(tags) = w.tags.get(e)
        && !tags.is_empty()
    {
        out.push_str(",\"tags\":[");
        for (i, t) in tags.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            write_string(
                out,
                w.tag_names.get(t.0 as usize).map_or("", String::as_str),
            );
        }
        out.push(']');
    }
    out.push_str(",\"components\":{");
    let mut first = true;
    for (index, name) in COMPONENTS.iter().enumerate() {
        if mask & (1 << index) == 0 || !present(w, e, index) {
            continue;
        }
        if !first {
            out.push(',');
        }
        first = false;
        out.push('"');
        out.push_str(name);
        out.push_str("\":");
        write_component(out, project, w, e, index);
    }
    out.push_str("}}");
}

/// Runs `{"op":"inspect", ...}` (see the module documentation for the request and the reply).
pub(crate) fn op_inspect(project: &Project, w: &World, v: &Value, out: &mut String) -> Out {
    let q = parse(v)?;
    let tag = q.tag.as_deref().and_then(|t| w.tag(t));
    let scene = project.scenes.get(w.scene()).map_or("", |s| s.id.as_str());
    let _ = write!(out, "{{\"tick\":{},\"scene\":", w.tick);
    write_string(out, scene);
    out.push_str(",\"entities\":[");
    let mut total: usize = 0;
    let mut written: usize = 0;
    let mut last: u32 = 0;
    let mut more = false;
    let mut visit = |e: Entity, out: &mut String| {
        if !matches(w, &q, tag, e) {
            return;
        }
        total += 1;
        if e.0 <= q.after {
            return;
        }
        if written >= q.limit || out.len() >= BUDGET {
            more = true;
            return;
        }
        if written > 0 {
            out.push(',');
        }
        write_entity(out, project, w, e, q.mask);
        written += 1;
        last = e.0;
    };
    if q.ids.is_empty() {
        for &e in w.entities() {
            visit(e, out);
        }
    } else {
        // Named IDs, in ascending order and without repeats, whatever order and repeats the request has.
        let mut ids = q.ids.clone();
        ids.sort_unstable();
        ids.dedup();
        for e in ids {
            if w.is_alive(e) {
                visit(e, out);
            }
        }
    }
    let _ = write!(out, "],\"total\":{total}");
    if more {
        let _ = write!(out, ",\"next\":{last}");
    }
    out.push('}');
    Ok(())
}

/// The palette that a sprite or a map wears, if any.
fn worn(out: &mut String, project: &Project, atlas: u32, palette: u16) {
    let sheet = project.asset(atlas).and_then(|a| a.sheet.as_ref());
    let name = usize::from(palette)
        .checked_sub(1)
        .and_then(|i| sheet?.palettes.get(i));
    if let Some(name) = name {
        field(out, "palette");
        write_string(out, name);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::Engine;
    use crate::project;
    use crate::{NoRules, RawInput};
    use alloc::boxed::Box;
    use alloc::format;

    fn engine(bytes: &[u8]) -> Engine {
        Engine::new(project::load(bytes).unwrap(), Box::new(NoRules))
    }

    fn coin_run() -> Engine {
        engine(include_bytes!("../../../../examples/coin-run/project.json"))
    }

    fn gem_garden() -> Engine {
        engine(include_bytes!(
            "../../../../examples/gem-garden/project.json"
        ))
    }

    fn call(e: &mut Engine, req: &str) -> (bool, String) {
        let mut out = String::new();
        let ok = e.script_call(req.as_bytes(), &mut out);
        (ok, out)
    }

    fn parsed(e: &mut Engine, req: &str) -> Value {
        let (ok, text) = call(e, req);
        assert!(ok, "{req} failed: {text}");
        json::parse(text.as_bytes()).unwrap_or_else(|err| panic!("invalid JSON ({err:?}): {text}"))
    }

    fn array<'a>(v: &'a Value, key: &str) -> &'a [Value] {
        match v.get(key) {
            Some(Value::Array(a)) => a,
            other => panic!("{key} is not an array: {other:?}"),
        }
    }

    fn number(v: &Value, key: &str) -> f64 {
        match v.get(key) {
            Some(Value::Number(n)) => *n,
            other => panic!("{key} is not a number: {other:?}"),
        }
    }

    fn ids(v: &Value) -> Vec<u32> {
        array(v, "entities")
            .iter()
            .map(|e| number(e, "id") as u32)
            .collect()
    }

    fn step(e: &mut Engine, n: usize) {
        for _ in 0..n {
            e.step(RawInput::default());
        }
    }

    #[test]
    fn lists_every_entity_of_both_games_as_valid_json() {
        for mut e in [coin_run(), gem_garden()] {
            step(&mut e, 5);
            let live = e.world().entities().len();
            let v = parsed(&mut e, "{\"op\":\"inspect\",\"limit\":500}");
            assert_eq!(number(&v, "total") as usize, live);
            let list = ids(&v);
            assert_eq!(list.len(), live.min(MAX_LIMIT));
            assert!(list.windows(2).all(|w| w[0] < w[1]), "ascending ids");
            assert_eq!(number(&v, "tick") as u64, 5);
            assert!(matches!(v.get("scene"), Some(Value::String(s)) if !s.is_empty()));
        }
    }

    #[test]
    fn values_agree_with_the_property_table() {
        let mut e = coin_run();
        step(&mut e, 12);
        let player = e.world().find("Player").unwrap();
        let x = crate::script::get_prop(e.world(), player, 0).unwrap();
        let y = crate::script::get_prop(e.world(), player, 1).unwrap();
        let v = parsed(&mut e, "{\"op\":\"inspect\",\"name\":\"Player\"}");
        let list = array(&v, "entities");
        assert_eq!(list.len(), 1);
        let t = list[0]
            .get("components")
            .unwrap()
            .get("Transform2D")
            .unwrap();
        let Some(Value::Array(p)) = t.get("position") else {
            panic!("no position")
        };
        assert_eq!(p[0], Value::Number(x));
        assert_eq!(p[1], Value::Number(y));
        let c = list[0]
            .get("components")
            .unwrap()
            .get("CharacterController2D")
            .unwrap();
        assert!(matches!(c.get("grounded"), Some(Value::Bool(_))));
        assert!(matches!(c.get("velocity"), Some(Value::Array(a)) if a.len() == 2));
    }

    #[test]
    fn filters_select_by_name_tag_component_and_id() {
        let mut e = coin_run();
        let all = parsed(&mut e, "{\"op\":\"inspect\",\"limit\":500}");
        let total = number(&all, "total");
        let coins = parsed(
            &mut e,
            "{\"op\":\"inspect\",\"tag\":\"coin\",\"fields\":[]}",
        );
        let n = number(&coins, "total");
        assert!(
            n >= 1.0 && n < total,
            "a tag selects some entities, got {n} of {total}"
        );
        for ent in array(&coins, "entities") {
            assert!(
                matches!(ent.get("components"), Some(Value::Object(m)) if m.is_empty()),
                "fields [] selects no components"
            );
            let Some(Value::Array(tags)) = ent.get("tags") else {
                panic!("coins have tags")
            };
            assert!(tags.contains(&Value::String("coin".into())));
        }
        let none = parsed(&mut e, "{\"op\":\"inspect\",\"tag\":\"no-such-tag\"}");
        assert_eq!(number(&none, "total"), 0.0);
        let animators = parsed(
            &mut e,
            "{\"op\":\"inspect\",\"has\":\"SpriteAnimator\",\"fields\":[\"SpriteAnimator\"]}",
        );
        for ent in array(&animators, "entities") {
            assert!(
                ent.get("components")
                    .unwrap()
                    .get("SpriteAnimator")
                    .is_some()
            );
        }
        let some = ids(&all);
        let (a, b) = (some[2], some[0]);
        let named = parsed(
            &mut e,
            &format!("{{\"op\":\"inspect\",\"ids\":[{a},{b},{a},999999]}}"),
        );
        assert_eq!(
            ids(&named),
            [b.min(a), b.max(a)],
            "sorted, no repeats, dead ids skipped"
        );
    }

    #[test]
    fn pages_cover_every_entity_exactly_once() {
        let mut e = gem_garden();
        let all = ids(&parsed(
            &mut e,
            "{\"op\":\"inspect\",\"limit\":500,\"fields\":[]}",
        ));
        assert!(all.len() > 7, "the test needs several pages");
        let mut seen: Vec<u32> = Vec::new();
        let mut after = 0u32;
        loop {
            let v = parsed(
                &mut e,
                &format!("{{\"op\":\"inspect\",\"limit\":7,\"after\":{after},\"fields\":[]}}"),
            );
            assert_eq!(
                number(&v, "total") as usize,
                all.len(),
                "total ignores paging"
            );
            seen.extend(ids(&v));
            match v.get("next") {
                Some(Value::Number(n)) => after = *n as u32,
                _ => break,
            }
        }
        assert_eq!(seen, all);
    }

    #[test]
    fn a_reply_stays_inside_the_byte_budget() {
        let mut e = coin_run();
        // Many entities with long names, each with its components.
        let mut spawned = 0;
        for i in 0..900 {
            let (ok, text) = call(
                &mut e,
                &format!(
                    "{{\"op\":\"spawn\",\"prefab\":\"sparkle\",\"name\":\"spawned-entity-with-a-rather-long-name-{i}\"}}"
                ),
            );
            assert!(ok, "{text}");
            spawned += 1;
        }
        assert_eq!(spawned, 900);
        let (ok, text) = call(&mut e, "{\"op\":\"inspect\",\"limit\":500}");
        assert!(ok);
        assert!(text.len() < 64 * 1024, "reply is {} bytes", text.len());
        let v = json::parse(text.as_bytes()).unwrap();
        let written = array(&v, "entities").len();
        assert!(
            written < 500,
            "the byte budget, not the limit, ended the page ({written} entities)"
        );
        assert!(written < number(&v, "total") as usize);
        let Some(Value::Number(next)) = v.get("next") else {
            panic!("a page that ended early says where to continue")
        };
        // The next page starts right after `next`.
        let more = parsed(
            &mut e,
            &format!("{{\"op\":\"inspect\",\"limit\":500,\"after\":{next}}}"),
        );
        assert_eq!(ids(&more)[0], ids(&v).last().copied().unwrap() + 1);
    }

    #[test]
    fn inspecting_changes_nothing_and_is_repeatable() {
        let mut e = gem_garden();
        step(&mut e, 30);
        let before = (e.state_hash(), e.world_hash());
        let (_, a) = call(&mut e, "{\"op\":\"inspect\",\"limit\":500}");
        let (_, b) = call(&mut e, "{\"op\":\"inspect\",\"limit\":500}");
        assert_eq!(a, b);
        assert_eq!((e.state_hash(), e.world_hash()), before);
        step(&mut e, 1);
        let (_, c) = call(&mut e, "{\"op\":\"inspect\",\"limit\":500}");
        assert_ne!(a, c, "a step changes the tick at least");
    }

    #[test]
    fn hostile_requests_are_refused() {
        let mut e = coin_run();
        let many: String = (1..=65).map(|i| format!("{i},")).collect::<String>() + "1";
        for (req, code) in [
            ("{\"op\":\"inspect\",\"limit\":0}".into(), E_BAD_VALUE),
            ("{\"op\":\"inspect\",\"limit\":501}".into(), E_BAD_VALUE),
            ("{\"op\":\"inspect\",\"limit\":1.5}".into(), E_BAD_VALUE),
            (
                "{\"op\":\"inspect\",\"limit\":\"9\"}".into(),
                crate::script::E_BAD_REQUEST,
            ),
            ("{\"op\":\"inspect\",\"after\":-1}".into(), E_BAD_VALUE),
            (
                "{\"op\":\"inspect\",\"has\":\"Nope\"}".into(),
                crate::script::E_BAD_REQUEST,
            ),
            (
                "{\"op\":\"inspect\",\"fields\":[\"Nope\"]}".into(),
                crate::script::E_BAD_REQUEST,
            ),
            (
                "{\"op\":\"inspect\",\"fields\":[1]}".into(),
                crate::script::E_BAD_REQUEST,
            ),
            (
                "{\"op\":\"inspect\",\"ids\":[0]}".into(),
                crate::script::E_BAD_REQUEST,
            ),
            (
                "{\"op\":\"inspect\",\"ids\":[\"1\"]}".into(),
                crate::script::E_BAD_REQUEST,
            ),
            (
                "{\"op\":\"inspect\",\"ids\":7}".into(),
                crate::script::E_BAD_REQUEST,
            ),
            (format!("{{\"op\":\"inspect\",\"ids\":[{many}]}}"), E_LIMIT),
            (
                "{\"op\":\"inspect\",\"name\":5}".into(),
                crate::script::E_BAD_REQUEST,
            ),
        ] as [(String, i32); 13]
        {
            let (ok, text) = call(&mut e, &req);
            assert!(!ok, "{req} should fail");
            assert!(
                text.starts_with(&format!("{{\"e\":{code},")),
                "{req}: {text}"
            );
        }
    }

    #[test]
    fn colours_and_units_match_the_file() {
        let mut e = gem_garden();
        let v = parsed(
            &mut e,
            "{\"op\":\"inspect\",\"has\":\"Camera3D\",\"fields\":[\"Camera3D\",\"Light\"]}",
        );
        let cam = array(&v, "entities")[0]
            .get("components")
            .unwrap()
            .get("Camera3D")
            .unwrap();
        let fov = number(cam, "fovY");
        assert!((10.0..=120.0).contains(&fov), "degrees, not radians: {fov}");
        let l = parsed(
            &mut e,
            "{\"op\":\"inspect\",\"has\":\"Light\",\"fields\":[\"Light\"]}",
        );
        let light = array(&l, "entities")[0]
            .get("components")
            .unwrap()
            .get("Light")
            .unwrap();
        let Some(Value::String(c)) = light.get("color") else {
            panic!("colour is a string")
        };
        assert_eq!(c.len(), 9);
        assert!(c.starts_with('#'));
    }
}
