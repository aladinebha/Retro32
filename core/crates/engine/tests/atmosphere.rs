//! Looks, lamps, particles and fades: what the loader takes and how what it
//! is told comes together, that none of it but a scene that goes changes the
//! game, and that nothing of it grows without end.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use retro32_engine::input::RawInput;
use retro32_engine::look::Shadows;
use retro32_engine::{Engine, Entity, NoRules, project, script};
use retro32_frame_packet::{PassKind, draw3d_flags, pass_flags, rgba};

const SHEET: &str = r#"{ "id": "dots", "kind": "atlas", "source": "builtin:particles", "grid": { "cell": [16, 16], "columns": 8, "frames": 8 } }"#;
const CUBE: &str = r#"{ "id": "cube", "kind": "mesh", "source": "builtin:cube" }"#;

fn try_load(settings: &str, scenes: &[&str]) -> Result<project::Project, String> {
    let scenes: Vec<String> = scenes
        .iter()
        .enumerate()
        .map(|(i, s)| format!(r#"{{ "id": "s{i}", "name": "S", {s} }}"#))
        .collect();
    let text = format!(
        r#"{{ "schemaVersion": 2, "engineVersion": "0.1.0", "id": "test", "name": "t", "kind": "hybrid",
        "settings": {{ "simulation": {{ "fixedStepHz": 60, "seed": 3 }}, "render2d": {{ "virtualWidth": 320, "virtualHeight": 224 }}, "render3d": "authentic-3d-retro"{settings} }},
        "assets": [{SHEET}, {CUBE}], "scenes": [{}], "entryScene": "s0" }}"#,
        scenes.join(",")
    );
    project::load(text.as_bytes()).map_err(|e| e.to_string())
}

fn engine(settings: &str, scenes: &[&str]) -> Engine {
    let p = try_load(settings, scenes).unwrap_or_else(|e| panic!("{e}"));
    Engine::new(p, Box::new(NoRules))
}

fn run(e: &mut Engine, steps: usize) {
    for _ in 0..steps {
        e.step(RawInput::default());
    }
}

/// The kind and the flags of every pass.
fn passes(e: &mut Engine) -> Vec<(u16, u16)> {
    let bytes = e.build_packet(1.0).unwrap();
    let half = |at: usize| u16::from_le_bytes([bytes[at], bytes[at + 1]]);
    let word = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
    let count = word(16);
    (0..count)
        .map(|i| (half(32 + i * 32), half(32 + i * 32 + 2)))
        .collect()
}

const EMPTY: &str = r#""entities": []"#;

#[test]
fn what_a_scene_does_not_say_is_as_the_project_says_it() {
    let p = try_load(
        r##", "look": { "preset": "ps1", "grain": 0.2, "palette": { "colors": ["#000000", "#ffffff"] } }"##,
        &[
            EMPTY,
            r#""look": { "affine": 0, "shadows": "hard", "palette": "none" }, "entities": []"#,
            r#""look": { "preset": "modern", "lines": 100 }, "entities": []"#,
        ],
    )
    .unwrap();
    let [a, b, c] = [&p.scenes[0].look, &p.scenes[1].look, &p.scenes[2].look];
    assert_eq!(a, &p.look);
    assert_eq!(
        (a.style.affine, a.style.color_bits, a.effects.grain),
        (1.0, 5, 0.2)
    );
    assert_eq!(
        (b.style.affine, b.style.color_bits, b.effects.grain),
        (0.0, 5, 0.2)
    );
    assert_eq!((a.palette.colors.len(), b.palette.colors.len()), (2, 0));
    assert_eq!((a.shadows, b.shadows), (Shadows::Off, Shadows::Hard));
    // A preset begins anew: nothing of the look of the project is left.
    assert!(c.window && c.smooth && c.palette.colors.is_empty());
    assert_eq!((c.effects.grain, c.lines), (0.0, 100));
    // The size of the picture is no part of a preset.
    assert_eq!(c.style.internal_width, a.style.internal_width);
}

#[test]
fn a_project_without_a_look_has_the_pictures_it_always_had() {
    let mut e = engine("", &[EMPTY]);
    let was = [
        (
            PassKind::Scene3D as u16,
            pass_flags::CLEAR_COLOR | pass_flags::CLEAR_DEPTH,
        ),
        (PassKind::Sprites2D as u16, 0),
    ];
    assert_eq!(passes(&mut e), was);
}

#[test]
fn the_passes_say_what_the_look_asks_for() {
    let night = r##""environment": { "light": "#203040" }, "look": { "output": "window", "textures": "smooth", "glow": 1, "grain": 0.1 }, "entities": [
        { "id": 1, "name": "Words", "components": { "Transform2D": {}, "SpriteRenderer": { "atlas": "dots", "space": "screen" } } } ]"##;
    let mut e = engine("", &[night]);
    let kinds: Vec<u16> = passes(&mut e).iter().map(|p| p.0).collect();
    // The glow is under the words of the screen, the grain is over them.
    let expected = [
        PassKind::Scene3D,
        PassKind::Sprites2D,
        PassKind::Lights2D,
        PassKind::Finish,
        PassKind::Sprites2D,
        PassKind::Finish,
    ];
    assert_eq!(kinds, expected.map(|k| k as u16));
    let fine = pass_flags::WINDOW | pass_flags::SMOOTH;
    let flags: Vec<u16> = passes(&mut e).iter().map(|p| p.1 & fine).collect();
    assert_eq!(flags, [fine, fine, 0, 0, pass_flags::WINDOW, 0]);
}

#[test]
fn a_scene_that_fades_goes_a_while_after_it_was_asked_to() {
    let mut e = engine(
        "",
        &[
            EMPTY,
            r#""fade": { "seconds": 0.5 }, "entities": []"#,
            EMPTY,
        ],
    );
    run(&mut e, 5);
    let ask = |e: &mut Engine, i: usize| {
        e.step_begin(RawInput::default());
        let request = format!(r#"{{"op":"scene","id":"s{i}"}}"#);
        let mut out = String::new();
        e.script_call(request.as_bytes(), &mut out);
        assert!(!out.contains("\"e\""), "{out}");
        e.step_end()
    };
    assert!(!ask(&mut e, 1));
    // Nobody can ask for another one until it is there.
    for _ in 0..14 {
        assert!(!ask(&mut e, 2));
    }
    assert_eq!(e.world().scene(), 0);
    assert!(ask(&mut e, 2));
    assert_eq!(e.world().scene(), 1);
    // The second scene has no fade: it is there at once.
    assert!(ask(&mut e, 2));
    assert_eq!(e.world().scene(), 2);
}

const SNOW: &str = r#"{ "id": 7, "name": "Snow", "components": { "Transform2D": { "position": [100, 100] },
    "ParticleEmitter": { "atlas": "dots", "rate": 1000, "burst": 500, "life": [2, 3], "spin": [0, 90], "spread": 180 } } }"#;

#[test]
fn how_things_look_does_not_change_the_game() {
    let plain = r#""entities": [{ "id": 7, "name": "Snow", "components": { "Transform2D": { "position": [100, 100] } } }]"#;
    let snow = format!(r#""look": {{ "preset": "modern", "glow": 1 }}, "entities": [{SNOW}]"#);
    let mut a = engine("", &[plain]);
    let mut b = engine("", &[&snow]);
    let mut c = engine("", &[&snow]);
    for _ in 0..100 {
        run(&mut a, 1);
        run(&mut b, 1);
        run(&mut c, 1);
        assert_eq!(a.state_hash(), b.state_hash());
    }
    // It is the same every time all the same.
    assert_eq!(b.build_packet(0.5).unwrap(), c.build_packet(0.5).unwrap());
}

#[test]
fn particles_have_a_limit_for_each_emitter_and_for_all() {
    let one = SNOW.to_string();
    let many: Vec<String> = (1..=6)
        .map(|i| SNOW.replace("\"id\": 7", &format!("\"id\": {i}")))
        .collect();
    let alive = |e: &mut Engine| {
        let mut out = String::new();
        e.script_call(br#"{"op":"inspect","has":"ParticleEmitter"}"#, &mut out);
        out.split("\"alive\":")
            .skip(1)
            .map(|s| s.split('}').next().unwrap().parse::<u32>().unwrap())
            .collect::<Vec<u32>>()
    };
    let mut e = engine("", &[&format!(r#""entities": [{one}]"#)]);
    run(&mut e, 90);
    assert_eq!(alive(&mut e), [1000]);
    let mut e = engine("", &[&format!(r#""entities": [{}]"#, many.join(","))]);
    run(&mut e, 90);
    assert_eq!(alive(&mut e).iter().sum::<u32>(), 4000);
    assert!(e.build_packet(1.0).is_ok());
}

#[test]
fn a_picture_has_the_sixteen_lamps_that_are_nearest() {
    let lamps: Vec<String> = (1..=20)
        .map(|i| {
            format!(
                r#"{{ "id": {i}, "name": "L", "components": {{ "Transform3D": {{ "position": [0, 0, {}] }}, "Light": {{ "kind": "lamp", "range": 1 }} }} }}"#,
                i * 10
            )
        })
        .collect();
    let mut e = engine("", &[&format!(r#""entities": [{}]"#, lamps.join(","))]);
    let bytes = e.build_packet(1.0).unwrap();
    let word = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
    let payload = word(32 + 24) as usize;
    assert_eq!(word(payload + 192), 16);
}

/// The lamps of a picture: how far along z each is, and how bright.
fn shining(e: &mut Engine) -> Vec<(f32, f32)> {
    let bytes = e.build_packet(1.0).unwrap();
    let word = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
    let payload = word(32 + 24) as usize;
    let (draws, lamps) = (word(payload + 184) as usize, word(payload + 192) as usize);
    let first = payload + 232 + draws * 92;
    let number = |at: usize| f32::from_bits(word(at));
    (0..lamps)
        .map(|i| first + i * 48)
        .map(|at| (number(at + 8), number(at + 36)))
        .collect()
}

/// Lamps along a street, one every ten metres away from a camera.
fn street(from: i32, to: i32) -> Engine {
    let lamps = (from..=to).enumerate().map(|(i, z)| {
        format!(
            r#"{{ "id": {}, "name": "L", "components": {{ "Transform3D": {{ "position": [0, 0, {}] }}, "Light": {{ "kind": "lamp", "range": 1 }} }} }}"#,
            i + 10,
            -z * 10
        )
    });
    let camera = r#"{ "id": 1, "name": "C", "components": { "Transform3D": {}, "Camera3D": { "follow": 2, "offset": [0, 0, 0], "lookOffset": [0, 0, -5] } } }, { "id": 2, "name": "Who", "components": { "Transform3D": {} } }"#;
    let all: Vec<String> = [camera.to_string()].into_iter().chain(lamps).collect();
    let mut e = engine("", &[&format!(r#""entities": [{}]"#, all.join(","))]);
    run(&mut e, 200);
    e
}

#[test]
fn the_last_lamps_of_a_long_street_fade() {
    let few = shining(&mut street(1, 16));
    assert_eq!(few.len(), 16);
    assert!(few.iter().all(|&(_, bright)| bright == 1.0), "{few:?}");
    let many = shining(&mut street(1, 30));
    assert_eq!(many.len(), 16);
    assert_eq!(many[0], (-10.0, 1.0));
    assert!(
        many.windows(2).all(|w| w[1].1 <= w[0].1) && many[15].1 < 0.25 && many[15].1 > 0.0,
        "{many:?}"
    );
}

#[test]
fn a_lamp_that_shines_only_behind_the_camera_takes_no_place() {
    let seen = shining(&mut street(-8, 4));
    let mut at: Vec<f32> = seen.iter().map(|&(z, _)| z).collect();
    at.sort_by(f32::total_cmp);
    assert_eq!(at, [-40.0, -30.0, -20.0, -10.0, 0.0]);
}

#[test]
fn a_thing_can_be_for_near_or_for_far_away() {
    let thing = |id: u32, z: i32, range: &str| {
        format!(
            r#"{{ "id": {id}, "name": "T", "components": {{ "Transform3D": {{ "position": [0, 0, {z}] }}, "MeshRenderer": {{ "mesh": "cube"{range} }} }} }}"#
        )
    };
    let near = r#", "range": [0, 20]"#;
    let far = r#", "range": [20, 100]"#;
    let all = [
        r#"{ "id": 1, "name": "C", "components": { "Transform3D": {}, "Camera3D": { "follow": 2, "offset": [0, 0, 0], "lookOffset": [0, 0, -5] } } }, { "id": 2, "name": "Who", "components": { "Transform3D": {} } }"#.to_string(),
        thing(3, -10, near),
        thing(4, -10, far),
        thing(5, -30, near),
        thing(6, -30, far),
        thing(7, -300, far),
        thing(8, -300, ""),
    ];
    let mut e = engine("", &[&format!(r#""entities": [{}]"#, all.join(","))]);
    let seen = |e: &mut Engine| -> Vec<f32> {
        run(e, 200);
        let bytes = e.build_packet(1.0).unwrap();
        let word = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
        let payload = word(32 + 24) as usize;
        (0..word(payload + 184) as usize)
            .map(|i| f32::from_bits(word(payload + 232 + i * 92 + 8 + 56)))
            .collect()
    };
    assert_eq!(seen(&mut e), [-10.0, -30.0, -300.0]);
    // It stays a little longer than it takes to come: no flicker at the edge.
    let mut walk = |to: f32| {
        let mut out = String::new();
        let ask = format!(r#"{{ "op": "teleport", "id": 2, "position": [0, 0, {to}] }}"#);
        assert!(e.script_call(ask.as_bytes(), &mut out), "{out}");
        seen(&mut e)
    };
    assert_eq!(walk(-9.9), [-10.0, -30.0, -300.0], "20.1 m: the far one");
    assert_eq!(walk(-10.2), [-10.0, -30.0, -30.0, -300.0], "19.8 m: both");
    assert_eq!(
        walk(-9.9),
        [-10.0, -30.0, -30.0, -300.0],
        "20.1 m: still both"
    );
    assert_eq!(walk(-9.0), [-10.0, -30.0, -300.0], "21 m: the far one");
    assert_eq!(walk(-11.0), [-10.0, -30.0, -300.0], "19 m: the near one");
    // A slow device changes sooner to what is for far away, and misses nothing.
    walk(0.0);
    e.set_near(0.4);
    assert_eq!(
        seen(&mut e),
        [-10.0, -30.0, -300.0],
        "the far one, from 8 m"
    );
    let draws = |e: &mut Engine| e.build_packet(1.0).unwrap().to_vec();
    let slow = draws(&mut e);
    e.set_near(1.0);
    seen(&mut e);
    e.set_near(0.05);
    let odd = draws(&mut e);
    e.set_near(1.0);
    assert_eq!(odd, draws(&mut e), "nonsense changes nothing");
    assert_ne!(slow, odd);
}

#[test]
fn scripts_can_light_a_lamp_but_not_move_the_sun() {
    let mut e = engine(
        "",
        &[r#""entities": [
        { "id": 1, "name": "Sun", "components": { "Light": {} } },
        { "id": 2, "name": "Lamp", "components": { "Transform2D": {}, "Light": { "kind": "lamp" } } }]"#],
    );
    let at = |name: &str| script::PROPS.iter().position(|p| p.name == name).unwrap();
    let range = at("light.range");
    assert_eq!(script::get_prop(e.world(), Entity(1), range), Some(0.0));
    assert_eq!(
        e.script_set(Entity(1), range, 5.0),
        script::SET_NO_COMPONENT
    );
    assert_eq!(script::get_prop(e.world(), Entity(2), range), Some(64.0));
    assert_eq!(e.script_set(Entity(2), range, 5.0), script::SET_OK);
    assert_eq!(e.script_set(Entity(2), range, 0.0), script::SET_BAD_VALUE);
}

#[test]
fn what_makes_no_sense_is_refused_where_it_stands() {
    let thing =
        |c: &str| format!(r#""entities": [{{ "id": 1, "name": "T", "components": {{ {c} }} }}]"#);
    for (scene, why) in [
        (
            r#""look": { "preset": "gba" }, "entities": []"#.to_string(),
            "/look/preset",
        ),
        (
            r##""look": { "palette": { "colors": ["#fff000"] } }, "entities": []"##.to_string(),
            "2 to 32",
        ),
        (
            r#""look": { "glow": 9 }, "entities": []"#.to_string(),
            "/look/glow",
        ),
        (
            r#""look": { "blur": 1 }, "entities": []"#.to_string(),
            "/look",
        ),
        (
            r#""fade": { "seconds": 11 }, "entities": []"#.to_string(),
            "/fade/seconds",
        ),
        (thing(r#""Light": { "kind": "lamp" }"#), "a lamp needs"),
        (thing(r#""Light": { "range": 4 }"#), "range"),
        (
            thing(r#""Transform2D": {}, "Light": { "kind": "lamp", "cone": 40 }"#),
            "cone",
        ),
        (
            thing(r#""ParticleEmitter": { "atlas": "dots" }"#),
            "needs a Transform2D",
        ),
        (
            thing(
                r#""Transform3D": {}, "ParticleEmitter": { "atlas": "dots", "direction": [0, 1] }"#,
            ),
            "exactly 3",
        ),
        (
            thing(r#""Transform3D": {}, "ParticleEmitter": { "atlas": "dots", "layer": 1 }"#),
            "needs a Transform2D",
        ),
        (
            thing(
                r#""Transform2D": {}, "ParticleEmitter": { "atlas": "dots", "frame": 5, "frames": 4 }"#,
            ),
            "/frame",
        ),
        (
            thing(
                r#""Transform2D": {}, "ParticleEmitter": { "atlas": "dots", "direction": [0, 0] }"#,
            ),
            "zero",
        ),
        (
            thing(r#""Transform2D": {}, "ParticleEmitter": { "atlas": "dots", "life": [0, 1] }"#),
            "/life/0",
        ),
        (
            r#""environment": { "wet": { "puddles": 2 } }, "entities": []"#.to_string(),
            "/environment/wet/puddles",
        ),
        (
            thing(r#""Transform2D": {}, "Trail": {}"#),
            "needs a Transform3D",
        ),
        (
            thing(r#""Transform3D": {}, "Trail": { "seconds": 3 }"#),
            "/seconds",
        ),
    ] {
        let e = try_load("", &[&scene]).expect_err(&scene);
        assert!(e.contains(why), "{scene}: {e}");
    }
}

/// A wet street with a swinging bar, and the 3D pass that shows it: its
/// header and its records.
fn wet_street(more: &str) -> Engine {
    engine(
        "",
        &[&format!(
            r##""environment": {{ "wet": {{ "height": 0.5, "strength": 0.6 }} }}, "entities": [
        {{ "id": 1, "name": "bar", "components": {{ "Transform3D": {{ "scale": [2, 2, 2] }},
           "Trail": {{ "from": [0, 1, 0], "to": [0, 2, 0], "seconds": 0.1, "color": "#80a0ffff"{more} }} }} }} ]"##
        )],
    )
}

#[test]
fn a_wet_scene_says_so_and_can_dry() {
    let mut e = wet_street("");
    run(&mut e, 1);
    let at = |e: &mut Engine| {
        let bytes = e.build_packet(1.0).unwrap();
        let pass = u32::from_le_bytes(bytes[32 + 24..32 + 28].try_into().unwrap()) as usize;
        let height = f32::from_le_bytes(bytes[pass + 216..pass + 220].try_into().unwrap());
        (height, bytes[pass + 220], bytes[pass + 221])
    };
    assert_eq!(at(&mut e), (0.5, 153, 102));
    let wetness = script::PROPS
        .iter()
        .position(|p| p.name == "environment.wetness")
        .unwrap();
    assert_eq!(e.script_set(Entity(0), wetness, 0.0), script::SET_OK);
    assert_eq!(at(&mut e).1, 0);
}

#[test]
fn a_trail_is_only_to_be_seen() {
    let edges = |e: &mut Engine| {
        let bytes = e.build_packet(1.0).unwrap();
        let pass = u32::from_le_bytes(bytes[32 + 24..32 + 28].try_into().unwrap()) as usize;
        u16::from_le_bytes([bytes[pass + 210], bytes[pass + 211]])
    };
    let mut e = wet_street("");
    let mut off = wet_street(r#", "playing": false"#);
    run(&mut e, 20);
    run(&mut off, 20);
    // It stays for a tenth of a second: six steps.
    assert_eq!(edges(&mut e), 5 * 4 + 1);
    assert_eq!(edges(&mut off), 0);
    // How it looks is nothing that the game knows.
    let mut long = wet_street(r#", "blend": "alpha""#);
    run(&mut long, 20);
    assert_eq!(e.state_hash(), long.state_hash());
}

/// The light in the shade from above and from below, and the flags of the
/// first thing that is drawn.
fn shade(e: &mut Engine) -> (u32, u32, u32) {
    let bytes = e.build_packet(1.0).unwrap();
    let word = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
    let at = word(32 + 24) as usize;
    (word(at + 148), word(at + 224), word(at + 232 + 76))
}

#[test]
fn the_shade_has_a_light_from_below_and_a_sky_has_no_fog() {
    let street = |sun: &str, sky: &str| {
        engine(
            "",
            &[&format!(
                r##""entities": [
        {{ "id": 1, "name": "Sun", "components": {{ "Light": {{ "ambient": "#405060"{sun} }} }} }},
        {{ "id": 2, "name": "Sky", "components": {{ "Transform3D": {{ "position": [0, 0, -5] }},
           "MeshRenderer": {{ "mesh": "cube", "unlit": true{sky} }} }} }} ]"##
            )],
        )
    };
    let mut plain = street("", "");
    let blue = rgba(0x40, 0x50, 0x60, 255);
    let (above, below, flags) = shade(&mut plain);
    assert_eq!((above, below), (blue, blue), "the same from all sides");
    assert_eq!(flags & draw3d_flags::CLEAR, 0);
    let mut warm = street(r##", "ground": "#604020""##, r#", "fog": false"#);
    let (above, below, flags) = shade(&mut warm);
    assert_eq!((above, below), (blue, rgba(0x60, 0x40, 0x20, 255)));
    assert_eq!(flags & draw3d_flags::CLEAR, draw3d_flags::CLEAR);
    assert_ne!(plain.state_hash(), warm.state_hash());

    // As long as it says nothing about it, it is what comes from above.
    let ground = script::PROPS
        .iter()
        .position(|p| p.name == "light.ground")
        .unwrap();
    let read = |e: &Engine| script::get_prop(e.world(), Entity(1), ground);
    assert_eq!(read(&plain), Some(f64::from(0x4050_60ff_u32)));
    let brown = f64::from(0x3020_10ff_u32);
    assert_eq!(plain.script_set(Entity(1), ground, brown), script::SET_OK);
    assert_eq!(read(&plain), Some(brown));
    assert_eq!(shade(&mut plain).1, rgba(0x30, 0x20, 0x10, 255));
}
