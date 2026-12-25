//! Reads what a project and its scenes look like (`crate::look`).

use super::*;
use crate::look::{Fade, Palette, SceneLook, Shadows};
use retro32_frame_packet::{MAX_PALETTE, PaletteMode};

const FIELDS: [&str; 20] = [
    "preset",
    "output",
    "lines",
    "textures",
    "antialias",
    "lighting",
    "shadows",
    "shadowDistance",
    "fog",
    "vertexSnap",
    "affine",
    "colorBits",
    "dither",
    "ditherStrength",
    "palette",
    "glow",
    "grain",
    "vignette",
    "glowThreshold",
    "glowSize",
];

/// Reads a look over `was`: what it does not name stays as it was.
pub(crate) fn load(v: &Value, path: &str, was: &SceneLook) -> R<SceneLook> {
    let o = Obj::new(v, path)?;
    o.allow(&FIELDS)?;
    let mut l = was.clone();
    let word = |key: &str, words: &[&str]| -> R<Option<usize>> {
        let Some(v) = o.get(key) else {
            return Ok(None);
        };
        let s = string(v, &o.at(key), 16)?;
        match words.iter().position(|w| *w == s) {
            Some(i) => Ok(Some(i)),
            None => fail(
                &o.at(key),
                format!("must be one of \"{}\"", words.join("\", \"")),
            ),
        }
    };
    const PRESETS: [&str; 3] = ["modern", "ps1", "game-boy"];
    if let Some(i) = word("preset", &PRESETS)? {
        l = SceneLook::preset(PRESETS[i], was).unwrap_or(l);
    }
    if let Some(i) = word("output", &["pixels", "window"])? {
        l.window = i == 1;
    }
    if let Some(i) = word("textures", &["sharp", "smooth"])? {
        l.smooth = i == 1;
    }
    if let Some(i) = word("lighting", &["vertex", "pixel", "unlit"])? {
        l.style.lighting = i != 2;
        l.pixel_light = i == 1;
    }
    if let Some(i) = word("shadows", &["off", "hard", "soft"])? {
        l.shadows = [Shadows::Off, Shadows::Hard, Shadows::Soft][i];
    }
    if let Some(i) = word("dither", &["none", "bayer4"])? {
        l.style.dither = i as u8;
    }
    if let Some(v) = o.get("lines") {
        l.lines = whole(v, &o.at("lines"), 16, 2160)?;
    }
    if let Some(v) = o.get("colorBits") {
        l.style.color_bits = whole(v, &o.at("colorBits"), 0, 8)?;
    }
    for (key, on) in [("antialias", &mut l.antialias), ("fog", &mut l.style.fog)] {
        if let Some(v) = o.get(key) {
            *on = boolean(v, &o.at(key))?;
        }
    }
    for (key, value, lo, hi) in [
        ("shadowDistance", &mut l.shadow_distance, 1.0, 1000.0),
        ("vertexSnap", &mut l.style.vertex_snap, 0.0, 16.0),
        ("affine", &mut l.style.affine, 0.0, 1.0),
        ("ditherStrength", &mut l.style.dither_strength, 0.0, 4.0),
        ("glow", &mut l.effects.glow, 0.0, 4.0),
        ("glowThreshold", &mut l.glow_threshold, 0.0, 1.0),
        ("glowSize", &mut l.glow_size, 0.0, 0.25),
        ("grain", &mut l.effects.grain, 0.0, 1.0),
        ("vignette", &mut l.effects.vignette, 0.0, 1.0),
    ] {
        if let Some(v) = o.get(key) {
            *value = float(v, &o.at(key), lo, hi)?;
        }
    }
    if let Some(v) = o.get("palette") {
        l.palette = load_palette(v, &o.at("palette"))?;
    }
    Ok(l)
}

fn load_palette(v: &Value, path: &str) -> R<Palette> {
    let mut p = SceneLook::new(None).palette;
    if let Value::String(s) = v {
        if s == "none" {
            return Ok(p);
        }
        return fail(path, "must be \"none\" or an object with colours");
    }
    let o = Obj::new(v, path)?;
    o.allow(&["colors", "match", "dither"])?;
    let list = array(o.req("colors")?, &o.at("colors"))?;
    if list.len() < 2 || list.len() > MAX_PALETTE {
        return fail(
            &o.at("colors"),
            format!("must have 2 to {MAX_PALETTE} colours"),
        );
    }
    for (i, c) in list.iter().enumerate() {
        p.colors
            .push(color(c, &format!("{path}/colors/{i}"))? | 0xff00_0000);
    }
    if let Some(v) = o.get("match") {
        p.mode = match string(v, &o.at("match"), 16)? {
            "brightness" => PaletteMode::Brightness,
            "nearest" => PaletteMode::Nearest,
            _ => {
                return fail(&o.at("match"), "must be one of \"brightness\", \"nearest\"");
            }
        };
    }
    if let Some(v) = o.get("dither") {
        p.dither = float(v, &o.at("dither"), 0.0, 4.0)?;
    }
    Ok(p)
}

pub(crate) fn load_fade(v: &Value, path: &str) -> R<Fade> {
    let o = Obj::new(v, path)?;
    o.allow(&["seconds", "color"])?;
    Ok(Fade {
        seconds: float(o.req("seconds")?, &o.at("seconds"), 0.0, 10.0)?,
        color: match o.get("color") {
            Some(v) => color(v, &o.at("color"))?,
            None => Fade::default().color,
        },
    })
}
