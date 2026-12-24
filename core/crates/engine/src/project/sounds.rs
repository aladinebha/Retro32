//! Sounds in a project: files, and recipes that hosts make sounds from.
//!
//! The engine never hears a sound. It keeps how long each one is, how loud and
//! what group it belongs to, and checks recipes so far that no host has to
//! doubt them: every number is in its range, and every note can be read.

use super::*;
use crate::sound::{Echo, Group, Reach, SceneSound, SoundDef, SoundSource};

/// Longest sound in seconds: a file, a tone and a tune.
const MAX_FILE_SECONDS: f32 = 600.0;
const MAX_TONE_SECONDS: f32 = 30.0;
const MAX_TUNE_SECONDS: f32 = 300.0;
const MIN_SECONDS: f32 = 0.01;
const MAX_LAYERS: usize = 8;
const MAX_INSTRUMENTS: usize = 16;
const MAX_TRACKS: usize = 16;
/// Lines of notes in a track, characters in a line, and steps in a track.
const MAX_LINES: usize = 256;
const MAX_LINE: usize = 512;
const MAX_STEPS: usize = 4096;
/// Notes that sound together in one step of a track.
const MAX_CHORD: usize = 6;
/// Events that start sounds in one component.
const MAX_ON: usize = 32;

/// The members that only sounds have.
pub(super) const KEYS: [&str; 8] = [
    "seconds", "group", "volume", "loop", "loopFrom", "vary", "tone", "tune",
];

const SOURCE: &str = "must be a sound of the project such as \"assets/hit.wav\" (or .mp3, .ogg; lowercase letters, digits, - and _), or \"builtin:tone\" or \"builtin:tune\" with its recipe";

pub(super) fn source_ok(source: &str, path: &str) -> R<()> {
    let file = [".wav", ".mp3", ".ogg"]
        .iter()
        .any(|ending| file_source_ok(source, "assets/", ending));
    if file || source == "builtin:tone" || source == "builtin:tune" {
        Ok(())
    } else {
        fail(path, SOURCE)
    }
}

pub(super) fn load(o: &Obj, source: &str) -> R<SoundDef> {
    for (key, of) in [("tone", "builtin:tone"), ("tune", "builtin:tune")] {
        if (source == of) != o.get(key).is_some() {
            return fail(
                &o.path,
                format!("\"source\": \"{of}\" and \"{key}\" go together"),
            );
        }
    }
    let seconds = if let Some(v) = o.get("tone") {
        tone(v, &o.at("tone"))?
    } else if let Some(v) = o.get("tune") {
        tune(v, &o.at("tune"))?
    } else {
        float(
            o.req("seconds")?,
            &o.at("seconds"),
            MIN_SECONDS,
            MAX_FILE_SECONDS,
        )?
    };
    if !source.starts_with("assets/") && o.get("seconds").is_some() {
        return fail(
            &o.at("seconds"),
            "only sounds from files say how long they are",
        );
    }
    let group = match o.get("group") {
        Some(v) => group(v, &o.at("group"))?,
        None => Group::Effects,
    };
    let looping = opt_bool(o, "loop", matches!(group, Group::Music | Group::Ambience))?;
    let loop_from = opt_float(o, "loopFrom", 0.0, 0.0, MAX_FILE_SECONDS)?;
    if loop_from > 0.0 && (!looping || loop_from > seconds - MIN_SECONDS) {
        return fail(
            &o.at("loopFrom"),
            "must be before the end of a sound that loops",
        );
    }
    Ok(SoundDef {
        seconds,
        group,
        volume: opt_float(o, "volume", 1.0, 0.0, 2.0)?,
        looping,
        loop_from,
        vary: opt_float(o, "vary", 0.0, 0.0, 0.5)?,
    })
}

fn group(v: &Value, path: &str) -> R<Group> {
    match Group::named(string(v, path, 16)?) {
        Some(g) => Ok(g),
        None => fail(
            path,
            "must be one of \"effects\", \"music\", \"ambience\", \"voice\", \"interface\"",
        ),
    }
}

/// Checks the recipe of a sound and says how long it is.
fn tone(v: &Value, path: &str) -> R<f32> {
    let o = Obj::new(v, path)?;
    o.allow(&["layers", "bits", "rate"])?;
    let seconds = layers(&o)?;
    if !(MIN_SECONDS..=MAX_TONE_SECONDS).contains(&seconds) {
        return fail(
            path,
            format!("must be {MIN_SECONDS} to {MAX_TONE_SECONDS} seconds long"),
        );
    }
    Ok(seconds)
}

/// The layers of a tone, and how coarse it is.
fn layers(o: &Obj) -> R<f32> {
    if let Some(v) = o.get("bits") {
        int(v, &o.at("bits"), 1, 16)?;
    }
    opt_float(o, "rate", 32_000.0, 500.0, 32_000.0)?;
    let path = o.at("layers");
    let list = array(o.req("layers")?, &path)?;
    if list.is_empty() || list.len() > MAX_LAYERS {
        return fail(&path, format!("must have 1 to {MAX_LAYERS} layers"));
    }
    let mut longest = 0.0;
    for (i, item) in list.iter().enumerate() {
        let l = Obj::new(item, &format!("{path}/{i}"))?;
        l.allow(&[
            "wave", "from", "to", "at", "attack", "hold", "fall", "volume", "duty", "vibrato",
            "low", "lowTo", "high",
        ])?;
        match string(l.req("wave")?, &l.at("wave"), 16)? {
            "sine" | "triangle" | "saw" | "square" | "noise" | "string" => {}
            _ => {
                return fail(
                    &l.at("wave"),
                    "must be one of \"sine\", \"triangle\", \"saw\", \"square\", \"noise\", \"string\"",
                );
            }
        }
        for key in ["from", "to", "low", "lowTo", "high"] {
            opt_float(&l, key, 440.0, 10.0, 16_000.0)?;
        }
        opt_float(&l, "volume", 0.5, 0.0, 1.0)?;
        opt_float(&l, "duty", 0.5, 0.05, 0.95)?;
        if let Some(v) = l.get("vibrato") {
            floats::<2>(v, &l.at("vibrato"), 0.0, 50.0)?;
        }
        let long = opt_float(&l, "at", 0.0, 0.0, 10.0)?
            + opt_float(&l, "attack", 0.005, 0.0, 10.0)?
            + opt_float(&l, "hold", 0.0, 0.0, 10.0)?
            + opt_float(&l, "fall", 0.2, 0.0, 10.0)?;
        longest = math::max(longest, long);
    }
    Ok(longest)
}

/// Checks a piece of music and says how long it is.
fn tune(v: &Value, path: &str) -> R<f32> {
    let o = Obj::new(v, path)?;
    o.allow(&["tempo", "steps", "swing", "instruments", "tracks"])?;
    let tempo = float(o.req("tempo")?, &o.at("tempo"), 20.0, 400.0)?;
    let per_beat = match o.get("steps") {
        Some(v) => int(v, &o.at("steps"), 1, 16)?,
        None => 4,
    };
    opt_float(&o, "swing", 0.0, 0.0, 0.75)?;
    let at = o.at("instruments");
    let Value::Object(instruments) = o.req("instruments")? else {
        return fail(&at, "must be object");
    };
    if instruments.is_empty() || instruments.len() > MAX_INSTRUMENTS {
        return fail(&at, format!("must have 1 to {MAX_INSTRUMENTS} instruments"));
    }
    for (name, v) in instruments {
        let at = format!("{at}/{name}");
        if !id_pattern(name, b"_-") {
            return fail(&at, "must match pattern \"^[a-z0-9][a-z0-9_-]{0,63}$\"");
        }
        let i = Obj::new(v, &at)?;
        i.allow(&["layers", "bits", "rate", "sustain"])?;
        layers(&i)?;
        opt_bool(&i, "sustain", false)?;
    }
    let at = o.at("tracks");
    let tracks = array(o.req("tracks")?, &at)?;
    if tracks.is_empty() || tracks.len() > MAX_TRACKS {
        return fail(&at, format!("must have 1 to {MAX_TRACKS} tracks"));
    }
    let mut longest = 0;
    for (i, item) in tracks.iter().enumerate() {
        let t = Obj::new(item, &format!("{at}/{i}"))?;
        t.allow(&["instrument", "volume", "pan", "notes"])?;
        let name = string(t.req("instrument")?, &t.at("instrument"), 64)?;
        if !instruments.iter().any(|(n, _)| n == name) {
            return fail(
                &t.at("instrument"),
                format!("instrument \"{name}\" does not exist"),
            );
        }
        opt_float(&t, "volume", 1.0, 0.0, 1.0)?;
        opt_float(&t, "pan", 0.0, -1.0, 1.0)?;
        longest = longest.max(notes(t.req("notes")?, &t.at("notes"))?);
    }
    let seconds = longest as f32 * 60.0 / (tempo * per_beat as f32);
    if !(MIN_SECONDS..=MAX_TUNE_SECONDS).contains(&seconds) {
        return fail(
            path,
            format!("must be at most {MAX_TUNE_SECONDS} seconds long and have a step"),
        );
    }
    Ok(seconds)
}

/// Checks the notes of a track and counts its steps.
fn notes(v: &Value, path: &str) -> R<usize> {
    let lines = array(v, path)?;
    if lines.len() > MAX_LINES {
        return fail(path, format!("must NOT have more than {MAX_LINES} items"));
    }
    let mut steps = 0;
    for (i, line) in lines.iter().enumerate() {
        let at = format!("{path}/{i}");
        let line = string(line, &at, MAX_LINE)?;
        for word in line.split(' ').filter(|w| !w.is_empty() && *w != "|") {
            let fine =
                matches!(word, "." | "-") || word.split(',').take(MAX_CHORD + 1).all(is_note);
            if !fine || word.split(',').count() > MAX_CHORD {
                return fail(&at, format!("\"{word}\" is not a note"));
            }
            steps += 1;
        }
    }
    if steps > MAX_STEPS {
        return fail(path, format!("at most {MAX_STEPS} steps"));
    }
    Ok(steps)
}

/// `x` for a drum, or a letter with `#`, `b`, `t` (half sharp) or `d` (half
/// flat) and an octave: `C4`, `Eb3`, `Bd4`. A `!` makes it loud, a `?` soft.
fn is_note(s: &str) -> bool {
    let s = s.strip_suffix(['!', '?']).unwrap_or(s);
    let b = s.as_bytes();
    matches!(
        b,
        [b'x'] | [b'A'..=b'G', b'0'..=b'8'] | [b'A'..=b'G', b'#' | b'b' | b't' | b'd', b'0'..=b'8']
    )
}

/// `sound` of a scene.
pub(super) fn load_scene_sound(p: &Project, v: &Value, path: &str) -> R<SceneSound> {
    let o = Obj::new(v, path)?;
    o.allow(&["music", "ambience", "echo"])?;
    let sound = |key: &str| match o.get(key) {
        Some(_) => asset_ref(p, &o, key, AssetKind::Sound),
        None => Ok(0),
    };
    let echo = match o.get("echo") {
        Some(v) => {
            let e = Obj::new(v, &o.at("echo"))?;
            e.allow(&["seconds", "amount"])?;
            Echo {
                seconds: opt_float(&e, "seconds", 1.0, 0.1, 8.0)?,
                amount: opt_float(&e, "amount", 0.25, 0.0, 1.0)?,
            }
        }
        None => Echo::default(),
    };
    Ok(SceneSound {
        music: sound("music")?,
        ambience: sound("ambience")?,
        echo,
    })
}

pub(super) fn load_source(
    p: &Project,
    markers: &mut MarkerTable,
    v: &Value,
    path: &str,
    deep: bool,
) -> R<SoundSource> {
    let o = Obj::new(v, path)?;
    o.allow(&[
        "sound", "playing", "volume", "pitch", "space", "near", "far", "on",
    ])?;
    let sound = match o.get("sound") {
        Some(_) => asset_ref(p, &o, "sound", AssetKind::Sound)?,
        None => 0,
    };
    let usual = p.usual_reach(deep);
    let mut near = opt_float(&o, "near", usual.near, 0.0, 1.0e5)?;
    let far = opt_float(&o, "far", math::max(usual.far, near * 2.0), 0.1, 1.0e6)?;
    if o.get("near").is_none() {
        near = math::min(near, far * 0.4);
    }
    if far <= near {
        return fail(&o.at("far"), "must be greater than near");
    }
    let playing = opt_bool(&o, "playing", true)? && sound != 0;
    let mut s = SoundSource::new(sound, playing, Reach { near, far });
    s.volume = opt_float(&o, "volume", 1.0, 0.0, 2.0)?;
    s.pitch = opt_float(&o, "pitch", 1.0, 0.25, 4.0)?;
    s.space = space(&o)?;
    if let Some(v) = o.get("on") {
        let path = o.at("on");
        let Value::Object(entries) = v else {
            return fail(&path, format!("must be object, found {}", v.type_name()));
        };
        if entries.len() > MAX_ON {
            return fail(
                &path,
                format!("must NOT have more than {MAX_ON} properties"),
            );
        }
        let on = Obj::new(v, &path)?;
        let mut list = Vec::with_capacity(entries.len());
        for (name, _) in entries {
            if !id_pattern(name, b"_-") {
                return fail(
                    &on.at(name),
                    "event names must match \"^[a-z0-9][a-z0-9_-]{0,63}$\"",
                );
            }
            let sound = asset_ref(p, &on, name, AssetKind::Sound)?;
            list.push((markers.intern(name), sound));
        }
        s.on = Rc::new(list);
    }
    Ok(s)
}

impl Project {
    /// What is known about a sound.
    pub fn sound(&self, handle: AssetHandle) -> Option<&SoundDef> {
        self.asset(handle)?.sound.as_ref()
    }

    /// How far a sound carries when nobody says: in 2D as far as the picture
    /// shows, and a little more softly beyond it.
    pub fn usual_reach(&self, deep: bool) -> Reach {
        if deep {
            return Reach {
                near: 4.0,
                far: 30.0,
            };
        }
        let width = self.render2d.map_or(320.0, |r| f32::from(r.width));
        Reach {
            near: width * 0.6,
            far: width * 1.5,
        }
    }
}
