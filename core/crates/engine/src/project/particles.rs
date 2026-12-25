//! Reads emitters of particles (`crate::particles`).

use super::*;
use crate::particles::{Emitter, MAX_OF_EMITTER};

const KEYS: [&str; 21] = [
    "atlas",
    "frame",
    "frames",
    "playing",
    "rate",
    "burst",
    "life",
    "speed",
    "direction",
    "spread",
    "pull",
    "area",
    "size",
    "color",
    "colorEnd",
    "spin",
    "blend",
    "space",
    "layer",
    "order",
    "warm",
];

/// Two or three numbers: in a 2D scene there is no third one.
fn place(v: &Value, path: &str, flat: bool) -> R<Vec3> {
    if flat {
        let v = vec2(v, path)?;
        return Ok(Vec3::new(v.x, v.y, 0.0));
    }
    vec3(v, path)
}

pub(super) fn load_emitter(p: &Project, v: &Value, path: &str, flat: bool) -> R<Emitter> {
    let o = Obj::new(v, path)?;
    o.allow(&KEYS)?;
    let pair = |key: &str, default: [f32; 2], lo: f32, hi: f32| -> R<[f32; 2]> {
        match o.get(key) {
            Some(v) => floats::<2>(v, &o.at(key), lo, hi),
            None => Ok(default),
        }
    };
    let spot = |key: &str| -> R<Vec3> {
        match o.get(key) {
            Some(v) => place(v, &o.at(key), flat),
            None => Ok(Vec3::ZERO),
        }
    };
    let direction = match o.get("direction") {
        Some(v) => place(v, &o.at("direction"), flat)?,
        None if flat => Vec3::new(0.0, -1.0, 0.0),
        None => Vec3::UP,
    };
    let long = direction.length();
    if long.is_nan() || long <= 1.0e-6 {
        return fail(&o.at("direction"), "must not be zero");
    }
    let frames: u32 = match o.get("frames") {
        Some(v) => whole(v, &o.at("frames"), 1, 4096)?,
        None => 1,
    };
    let atlas = asset_ref(p, &o, "atlas", AssetKind::Atlas)?;
    let Some(sheet) = p.asset(atlas).and_then(|a| a.sheet.as_ref()) else {
        return fail(&o.at("atlas"), "is not an atlas");
    };
    let last = i64::from(sheet.frames()) - i64::from(frames);
    if last < 0 {
        return fail(&o.at("frames"), "the atlas does not have so many frames");
    }
    let frame = match o.get("frame") {
        Some(v) => whole(v, &o.at("frame"), 0, last)?,
        None => 0,
    };
    for key in ["space", "layer", "order"] {
        if !flat && o.get(key).is_some() {
            return fail(&o.at(key), "needs a Transform2D");
        }
    }
    let number = |key: &str| -> R<i16> {
        match o.get(key) {
            Some(v) => whole(v, &o.at(key), LOWEST_LAYER, HIGHEST_LAYER),
            None => Ok(0),
        }
    };
    let color = tint_or_white(&o, "color")?;
    let life = pair("life", [1.0, 1.0], 0.02, 60.0)?;
    let degrees = PI / 180.0;
    let spin = pair("spin", [0.0, 0.0], -3600.0, 3600.0)?;
    let default_speed = if flat { [20.0, 40.0] } else { [0.5, 1.0] };
    let default_size = if flat { [1.0, 1.0] } else { [0.2, 0.2] };
    Ok(Emitter {
        atlas,
        frame,
        frames,
        playing: opt_bool(&o, "playing", true)?,
        rate: opt_float(&o, "rate", 10.0, 0.0, 1000.0)?,
        burst: match o.get("burst") {
            Some(v) => whole(v, &o.at("burst"), 0, MAX_OF_EMITTER as i64)?,
            None => 0,
        },
        life,
        speed: pair("speed", default_speed, -1.0e5, 1.0e5)?,
        direction: direction.normalize(),
        spread: opt_float(&o, "spread", 15.0, 0.0, 180.0)? * degrees,
        pull: spot("pull")?,
        area: spot("area")?.scale(0.5),
        size: pair("size", default_size, 0.0, 1.0e4)?,
        color: [
            color,
            match o.get("colorEnd") {
                Some(v) => super::color(v, &o.at("colorEnd"))?,
                None => color,
            },
        ],
        spin: [spin[0] * degrees, spin[1] * degrees],
        additive: match o.get("blend") {
            None => false,
            Some(v) => match string(v, &o.at("blend"), 16)? {
                "alpha" => false,
                "additive" => true,
                _ => return fail(&o.at("blend"), "must be one of \"alpha\", \"additive\""),
            },
        },
        on_screen: space(&o)? == Space::Screen,
        flat,
        layer: number("layer")?,
        order: number("order")?,
        warm: opt_bool(&o, "warm", false)?,
    })
}
