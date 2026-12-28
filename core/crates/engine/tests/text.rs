//! Texts and the pointer: what the loader takes, which letters come into the
//! picture and where, letters that appear one after the other, what scripts
//! read and change, and what the pointer is on.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use retro32_engine::input::{RawInput, RawPointer};
use retro32_engine::json::{self, Value};
use retro32_engine::vars::Var;
use retro32_engine::{Engine, Entity, NoRules, project};

/// A sheet of 8 by 10 pixel letters: a to z, a space and a question mark. An `i` is 2 wide.
fn font() -> String {
    let chars = "abcdefghijklmnopqrstuvwxyz ?";
    let widths: Vec<String> = chars
        .chars()
        .map(|c| if c == 'i' { "2" } else { "6" }.to_string())
        .collect();
    format!(
        r#"{{ "id": "letters", "kind": "atlas", "source": "builtin:letters", "grid": {{ "cell": [8, 10], "columns": 8, "frames": 28 }},
        "font": {{ "chars": "{chars}", "widths": [{}], "spacing": 1, "lineHeight": 12 }} }}"#,
        widths.join(",")
    )
}

fn try_load(assets: &str, entities: &[String]) -> Result<project::Project, String> {
    let text = format!(
        r#"{{ "schemaVersion": 1, "engineVersion": "0.1.0", "id": "test", "name": "t", "kind": "2d",
        "settings": {{ "simulation": {{ "fixedStepHz": 60, "seed": 3 }}, "render2d": {{ "virtualWidth": 320, "virtualHeight": 224, "displayAspect": "square" }},
          "input": {{ "pointer": true, "actions": {{ "go": {{ "keys": ["Space"], "pointer": true }} }} }} }},
        "assets": [{assets}, {{ "id": "hero", "kind": "atlas", "source": "builtin:hero", "grid": {{ "cell": [32, 32], "columns": 4, "frames": 4 }} }}],
        "scenes": [{{ "id": "main", "name": "Main", "entities": [{}] }}], "entryScene": "main" }}"#,
        entities.join(",")
    );
    project::load(text.as_bytes()).map_err(|e| e.to_string())
}

fn engine(entities: &[String]) -> Engine {
    let p = try_load(&font(), entities).unwrap_or_else(|e| panic!("{e}"));
    Engine::new(p, Box::new(NoRules))
}

fn entity(id: u32, transform: &str, components: &str) -> String {
    format!(
        r#"{{ "id": {id}, "name": "e{id}", "components": {{ "Transform2D": {{ {transform} }}, {components} }} }}"#
    )
}

fn text(id: u32, at: [i32; 2], text: &str, more: &str) -> String {
    entity(
        id,
        &format!(r#""position": [{}, {}]"#, at[0], at[1]),
        &format!(r#""Text2D": {{ "atlas": "letters", "text": "{text}"{more} }}"#),
    )
}

/// Frame, place on the picture before it is scaled and turned, and colour of each sprite of pass `n`.
fn drawn(e: &mut Engine, n: usize) -> Vec<(u16, [f32; 2], u32)> {
    let packet = e.build_packet(1.0).unwrap();
    let u32_at = |o: usize| u32::from_le_bytes(packet[o..o + 4].try_into().unwrap());
    let u16_at = |o: usize| u16::from_le_bytes(packet[o..o + 2].try_into().unwrap());
    let f32_at = |o: usize| f32::from_le_bytes(packet[o..o + 4].try_into().unwrap());
    if u32_at(16) as usize <= n {
        return Vec::new();
    }
    let pass = u32_at(32 + n * 32 + 24) as usize;
    let count = u32_at(pass + 24) as usize;
    (0..count)
        .map(|i| {
            let o = pass + 32 + i * 56;
            let frame = u16_at(o + 4) / 8 + u16_at(o + 6) / 10 * 8;
            (
                frame,
                [
                    f32_at(o + 12) - f32_at(o + 32),
                    f32_at(o + 16) - f32_at(o + 36),
                ],
                u32_at(o + 40),
            )
        })
        .collect()
}

fn places(e: &mut Engine, pass: usize) -> Vec<(char, i32, i32)> {
    drawn(e, pass)
        .iter()
        .map(|(f, [x, y], _)| {
            (
                char::from(b'a' + u8::try_from(*f).unwrap()),
                *x as i32,
                *y as i32,
            )
        })
        .collect()
}

fn call(e: &mut Engine, request: &str) -> Value {
    let mut out = String::new();
    let ok = e.script_call(request.as_bytes(), &mut out);
    assert!(ok, "{request}: {out}");
    json::parse(out.as_bytes()).unwrap()
}

fn point(x: i32, y: i32, state: i32) -> RawInput {
    RawInput {
        pointer: RawPointer::new(x, y, state),
        ..RawInput::default()
    }
}

fn is_over(e: &mut Engine, id: u32) -> bool {
    call(e, &format!(r#"{{"op":"over","id":{id}}}"#)).get("v") == Some(&Value::Bool(true))
}

#[test]
fn letters_are_drawn_from_whole_pixels_on_the_screen_and_in_the_world() {
    let mut e = engine(&[
        text(1, [100, 50], "hi\\nab", r#", "space": "screen""#),
        text(
            2,
            [10, 20],
            "abi",
            r#", "align": "right", "valign": "bottom""#,
        ),
    ]);
    e.step(RawInput::default());
    // h is 6 wide and there is 1 between two letters; the second line is 12 below.
    assert_eq!(
        places(&mut e, 1),
        [
            ('h', 100, 50),
            ('i', 107, 50),
            ('a', 100, 62),
            ('b', 107, 62)
        ]
    );
    // "abi" is 6 + 1 + 6 + 1 + 2 = 16 wide.
    assert_eq!(places(&mut e, 0), [('a', -6, 8), ('b', 1, 8), ('i', 8, 8)]);
}

#[test]
fn a_box_a_shadow_and_a_text_are_drawn_in_that_order() {
    let sprite = r#""SpriteRenderer": { "atlas": "hero", "layer": 3, "space": "screen" }"#;
    let mut e = engine(&[
        text(
            1,
            [0, 0],
            "a b",
            r##", "layer": 3, "space": "screen", "tint": "#010203", "shadow": "#000000""##,
        ),
        entity(2, r#""position": [0, 0]"#, sprite),
        text(3, [0, 0], "c", r#", "layer": 2, "space": "screen""#),
        text(4, [0, 0], "d", r#", "visible": false"#),
        text(5, [0, 0], "", r#", "layer": 9"#),
    ]);
    e.step(RawInput::default());
    let list = drawn(&mut e, 1);
    let black = 0xff00_0000;
    assert_eq!(
        list.iter().map(|l| (l.0, l.2)).collect::<Vec<_>>(),
        [
            (2, 0xffff_ffff),
            (0, 0xffff_ffff),
            (0, black),
            (0, 0xff03_0201),
            (1, black),
            (1, 0xff03_0201)
        ]
    );
    assert_eq!(list[2].1, [1.0, 1.0], "one pixel to the right and below");
    assert!(drawn(&mut e, 0).is_empty(), "nothing in the world");

    // Large letters need a shadow that lies further away, and their font says how far.
    let font = font().replace(r#""lineHeight": 12"#, r#""lineHeight": 12, "shadow": 3"#);
    let words = text(
        1,
        [0, 0],
        "a",
        r##", "space": "screen", "shadow": "#000000""##,
    );
    let far = try_load(&font, &[words]).unwrap_or_else(|e| panic!("{e}"));
    let mut e = Engine::new(far, Box::new(NoRules));
    e.step(RawInput::default());
    assert_eq!(drawn(&mut e, 1)[0].1, [3.0, 3.0]);
}

#[test]
fn letters_appear_one_after_the_other_and_the_lines_stay() {
    let mut e = engine(&[text(
        1,
        [0, 0],
        "ab cd",
        r#", "space": "screen", "width": 30, "speed": 30"#,
    )]);
    let whole = {
        let mut other = engine(&[text(
            1,
            [0, 0],
            "ab cd",
            r#", "space": "screen", "width": 30"#,
        )]);
        places(&mut other, 1)
    };
    assert_eq!(
        whole.last(),
        Some(&('d', 7, 12)),
        "the second word is on the second line"
    );
    assert!(places(&mut e, 1).is_empty());
    let mut counts = Vec::new();
    for _ in 0..12 {
        e.step(RawInput::default());
        let now = places(&mut e, 1);
        assert_eq!(
            now,
            whole[..now.len()],
            "a letter never moves once it is there"
        );
        counts.push(now.len());
    }
    // 30 letters a second are one every two steps; the space counts as one.
    assert_eq!(counts, [0, 1, 1, 2, 2, 2, 2, 3, 3, 4, 4, 4]);
}

#[test]
fn scripts_read_change_and_finish_a_text() {
    let mut e = engine(&[
        text(1, [0, 0], "score {n}", r#", "speed": 60"#),
        entity(
            2,
            r#""position": [0, 0]"#,
            r#""SpriteRenderer": { "atlas": "hero" }"#,
        ),
    ]);
    e.step(RawInput::default());
    let now = |e: &mut Engine, more: &str| {
        let v = call(e, &format!(r#"{{"op":"text","id":1{more}}}"#));
        let n = |k: &str| match v.get(k) {
            Some(Value::Number(n)) => *n as u32,
            other => panic!("{other:?}"),
        };
        let Some(Value::String(t)) = v.get("text") else {
            panic!("{v:?}")
        };
        (t.clone(), n("length"), n("shown"))
    };
    assert_eq!(now(&mut e, ""), ("score {n}".into(), 9, 1));
    call(&mut e, r#"{"op":"varSet","key":"n","value":12}"#);
    assert_eq!(now(&mut e, "").1, 8);
    let asked = call(&mut e, r#"{"op":"text","id":1,"box":true}"#);
    let Some(Value::Array(place)) = asked.get("box") else {
        panic!("{asked:?}")
    };
    let place: Vec<f64> = place
        .iter()
        .map(|v| match v {
            Value::Number(n) => *n,
            other => panic!("{other:?}"),
        })
        .collect();
    // Eight letters, and the pixels between them, on one line.
    assert_eq!((place[0], place[1]), (0.0, 0.0));
    assert!(place[2] > 30.0 && place[3] >= 8.0, "{place:?}");
    assert_eq!(now(&mut e, r#","finish":true"#).2, 8);
    e.step(RawInput::default());
    assert_eq!(now(&mut e, "").2, 8, "it stays finished");
    assert_eq!(
        now(&mut e, r#","set":"score {n}""#).2,
        8,
        "the same text goes on"
    );
    assert_eq!(now(&mut e, r#","set":"ab""#), ("ab".into(), 2, 0));
    e.step(RawInput::default());
    assert_eq!(now(&mut e, "").2, 1);

    let mut out = String::new();
    let long = "x".repeat(2001);
    for bad in [
        r#"{"op":"text","id":2}"#.to_string(),
        r#"{"op":"text","id":9}"#.to_string(),
        r#"{"op":"text","id":1,"set":5}"#.to_string(),
        format!(r#"{{"op":"text","id":1,"set":"{long}"}}"#),
        r#"{"op":"over","id":9}"#.to_string(),
    ] {
        assert!(!e.script_call(bad.as_bytes(), &mut out), "{bad}");
    }
    assert_eq!(now(&mut e, "").0, "ab");
}

#[test]
fn a_text_and_a_pointer_are_part_of_the_state_and_nothing_else_is_for_games_without_them() {
    let hash = |entities: &[String], input: RawInput| {
        let mut e = engine(entities);
        e.step(input);
        e.state_hash()
    };
    let none = RawInput::default();
    let one = [text(1, [0, 0], "ab", "")];
    let other = [text(1, [0, 0], "ac", "")];
    assert_ne!(hash(&one, none), hash(&other, none));
    assert_eq!(hash(&one, none), hash(&one, none));
    assert_ne!(hash(&one, none), hash(&one, point(1, 1, 1)));
    assert_ne!(hash(&one, point(1, 1, 1)), hash(&one, point(1, 1, 2)));
    assert_eq!(
        hash(&one, none),
        hash(&one, point(9, 9, 0)),
        "a pointer that is nowhere"
    );
}

#[test]
fn the_pointer_is_on_what_is_seen() {
    let hero =
        |more: &str| format!(r#""SpriteRenderer": {{ "atlas": "hero", "pivot": [0, 0]{more} }}"#);
    let mut e = engine(&[
        // The camera looks at (500, 400), twice as large.
        entity(1, r#""position": [500, 400]"#, r#""Camera2D": { "zoom": 2 }"#),
        entity(2, r#""position": [500, 400]"#, &hero("")),
        entity(3, r#""position": [0, 0]"#, &hero(r#", "space": "screen""#)),
        text(4, [200, 100], "ab", r#", "space": "screen", "align": "center""#),
        entity(
            5,
            r#""position": [460, 380]"#,
            r#""Collider2D": { "shape": "circle", "radius": 5 }"#,
        ),
        entity(
            6,
            r#""position": [450, 400]"#,
            r#""Tilemap2D": { "atlas": "hero", "cell": [8, 8], "chunks": [{ "at": [0, 0], "tiles": [TILES] }] }"#
                .replace("TILES", &format!("-1, 2{}", ", -1".repeat(254)))
                .as_str(),
        ),
        entity(7, r#""position": [500, 400], "rotation": 1.5707964, "scale": [2, 1]"#, &hero(r#", "flipX": true"#)),
        entity(8, r#""position": [0, 0]"#, &hero(r#", "space": "screen", "visible": false"#)),
    ]);
    e.step(RawInput::default());
    let mut found = |x: i32, y: i32| {
        e.step(point(x, y, 1));
        (1..=8)
            .filter(|&i| is_over(&mut e, i))
            .collect::<Vec<u32>>()
    };
    // The middle of the picture is (500, 400): one pixel is half a unit.
    assert_eq!(found(160, 112), [2]);
    assert_eq!(found(160 + 63, 112 + 63), [2]);
    assert!(found(160 + 64, 112).is_empty());
    assert_eq!(found(0, 0), [3], "on the screen, wherever the camera is");
    assert!(found(32, 5).is_empty());
    // "ab" is 13 wide: from 194 to 207, one line of 12.
    assert_eq!(found(194, 100), [4]);
    assert_eq!(found(206, 111), [4]);
    assert!(found(193, 100).is_empty() && found(207, 100).is_empty());
    assert_eq!(found(160 - 80, 112 - 40), [5]);
    assert!(
        found(160 - 80 + 9, 112 - 40 + 9).is_empty(),
        "a circle has no corners"
    );
    // The map starts at (450, 400): its second cell is pixels 76 to 91.
    assert!(found(60 + 10, 112 + 2).is_empty(), "an empty cell");
    assert_eq!(found(60 + 17, 112 + 2), [6]);
    // Turned a quarter, twice as wide and mirrored: 64 units up and 32 to the left.
    assert_eq!(found(160 - 2, 112 - 2), [7]);
    assert_eq!(found(160 - 63, 0), [7]);
    assert!(found(160 - 66, 100).is_empty());
}

#[test]
fn a_finger_is_still_on_a_button_when_it_is_lifted_and_scripts_get_its_place_in_the_world() {
    let mut e = engine(&[
        entity(
            1,
            r#""position": [500, 400]"#,
            r#""Camera2D": { "zoom": 2 }"#,
        ),
        text(4, [200, 100], "ab", r#", "space": "screen""#),
    ]);
    e.step(point(203, 104, 2));
    e.step(point(203, 104, 2));
    assert!(is_over(&mut e, 4));
    e.step(point(0, 0, 0));
    assert!(is_over(&mut e, 4), "in the step in which it was lifted");
    let v = call(&mut e, r#"{"op":"input"}"#);
    let p = v.get("pointer").unwrap();
    assert_eq!(p.get("released"), Some(&Value::Bool(true)));
    assert_eq!(p.get("here"), Some(&Value::Bool(false)));
    let Some(Value::Array(at)) = p.get("world") else {
        panic!("{p:?}")
    };
    // 500 + (203.5 - 160) / 2 and 400 + (104.5 - 112) / 2.
    assert_eq!(at[..], [Value::Number(521.75), Value::Number(396.25)]);
    e.step(point(0, 0, 0));
    assert!(!is_over(&mut e, 4));
}

#[test]
fn a_press_anywhere_is_also_the_button_that_is_bound_to_it() {
    let mut e = engine(&[text(1, [0, 0], "ab", "")]);
    let mut buttons = |input: RawInput| {
        e.step(input);
        let v = call(&mut e, r#"{"op":"input"}"#);
        ["down", "pressed", "released"].map(|k| match v.get(k) {
            Some(Value::Number(n)) => *n as u32,
            other => panic!("{k}: {other:?}"),
        })
    };
    assert_eq!(buttons(point(5, 5, 1)), [0, 0, 0], "a mouse that is there");
    assert_eq!(buttons(point(5, 5, 2)), [1, 1, 0]);
    assert_eq!(buttons(point(9, 5, 2)), [1, 0, 0]);
    let mut key = point(9, 5, 1);
    key.buttons = 1;
    assert_eq!(buttons(key), [1, 0, 0], "the key holds it as well");
    assert_eq!(buttons(point(9, 5, 1)), [0, 0, 1]);
    let v = call(&mut e, r#"{"op":"project"}"#);
    assert_eq!(v.get("pointer"), Some(&Value::Bool(true)));
}

#[test]
fn the_loader_says_what_is_wrong_with_a_font_or_a_text() {
    let cases: &[(&str, &str, &str)] = &[
        (
            r#""chars": "aa""#,
            "{}",
            "/assets/0/font/chars: has a character twice",
        ),
        (r#""chars": """#, "{}", "/assets/0/font/chars"),
        (r#""spacing": 1"#, "{}", "chars"),
        (
            r#""chars": "abcde""#,
            "{}",
            "names 5 characters, but the sheet has frames for 4",
        ),
        (
            r#""chars": "ab", "widths": [1]"#,
            "{}",
            "must have 2 items, one for each character",
        ),
        (
            r#""chars": "ab", "widths": [1, 1025]"#,
            "{}",
            "/assets/0/font/widths/1",
        ),
        (
            r#""chars": "ab", "spacing": 65"#,
            "{}",
            "/assets/0/font/spacing",
        ),
        (
            r#""chars": "ab", "lineHeight": 0"#,
            "{}",
            "/assets/0/font/lineHeight",
        ),
        (
            r#""chars": "ab", "shadow": 0"#,
            "{}",
            "/assets/0/font/shadow",
        ),
        (r#""chars": "ab", "size": 3"#, "{}", "size"),
        (
            r#""chars": "ab""#,
            r#""atlas": "hero""#,
            "is a sheet without a font",
        ),
        (
            r#""chars": "ab""#,
            r#""atlas": "f", "align": "middle""#,
            "must be one of \"left\", \"center\", \"right\"",
        ),
        (
            r#""chars": "ab""#,
            r#""atlas": "f", "valign": "left""#,
            "must be one of \"top\", \"middle\", \"bottom\"",
        ),
        (
            r#""chars": "ab""#,
            r#""atlas": "f", "speed": -1"#,
            "/Text2D/speed",
        ),
        (
            r#""chars": "ab""#,
            r#""atlas": "f", "width": 4097"#,
            "/Text2D/width",
        ),
        (
            r#""chars": "ab""#,
            r#""atlas": "f", "text": 5"#,
            "/Text2D/text",
        ),
        (
            r#""chars": "ab""#,
            r#""atlas": "f", "space": "hud""#,
            "/Text2D/space",
        ),
        (
            r#""chars": "ab""#,
            r#""atlas": "f", "letters": 5"#,
            "letters",
        ),
    ];
    for (font, text, wrong) in cases {
        let asset = format!(
            r#"{{ "id": "f", "kind": "atlas", "source": "builtin:letters", "grid": {{ "cell": [8, 10], "columns": 4, "frames": 4 }}, "font": {{ {font} }} }}"#
        );
        let entities = match *text {
            "{}" => vec![],
            t => vec![entity(1, "", &format!(r#""Text2D": {{ {t} }}"#))],
        };
        let got = try_load(&asset, &entities).err().unwrap_or_default();
        assert!(
            got.contains(wrong),
            "{font} {text}: expected {wrong:?}, got {got:?}"
        );
    }
    let bare = r#"{ "id": 1, "name": "x", "components": { "Text2D": { "atlas": "letters" } } }"#;
    let got = try_load(&font(), &[bare.to_string()])
        .err()
        .unwrap_or_default();
    assert!(got.contains("Text2D needs Transform2D"), "{got}");
    let long = "x".repeat(2001);
    assert!(try_load(&font(), &[text(1, [0, 0], &long, "")]).is_err());
    assert!(try_load(&font(), &[text(1, [0, 0], &long[1..], "")]).is_ok());
}

#[test]
fn a_text_that_names_variables_follows_them_without_a_script_that_writes_it() {
    let mut e = engine(&[text(1, [0, 0], "{who}", r#", "space": "screen""#)]);
    e.step(RawInput::default());
    assert_eq!(
        places(&mut e, 1).len(),
        5,
        "the name and its braces, as question marks"
    );
    let mut out = String::new();
    assert!(e.script_call(br#"{"op":"varSet","key":"who","value":"abc"}"#, &mut out));
    assert_eq!(e.world().vars.get("who"), Some(&Var::Text("abc".into())));
    assert_eq!(
        places(&mut e, 1).iter().map(|p| p.0).collect::<String>(),
        "abc"
    );
    assert_eq!(
        e.world().text.get(Entity(1)).unwrap().text.as_ref(),
        "{who}"
    );
}
