//! Dialogue: lines that are written and read, choices, characters and
//! backgrounds, conditions, what reaches the rest of the game, what scripts
//! can do, and which stories the loader refuses.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use retro32_engine::input::{RawInput, RawPointer};
use retro32_engine::json::{self, Value};
use retro32_engine::vars::Var;
use retro32_engine::{Engine, Entity, Event, NoRules, project};

const ASSETS: &str = r#"
  { "id": "letters", "kind": "atlas", "source": "builtin:letters", "grid": { "cell": [8, 10], "columns": 8, "frames": 28 },
    "font": { "chars": "abcdefghijklmnopqrstuvwxyz ?", "spacing": 0, "lineHeight": 12 } },
  { "id": "mia", "kind": "atlas", "source": "builtin:hero", "grid": { "cell": [32, 32], "columns": 4, "frames": 4 },
    "clips": { "sad": { "frames": [3], "fps": 1 }, "normal": { "frames": [0], "fps": 1 },
      "happy": { "frames": [1], "fps": 1 }, "happy-talk": { "frames": [2, 1], "fps": 10 } } },
  { "id": "ben", "kind": "atlas", "source": "builtin:hero", "grid": { "cell": [32, 32], "columns": 4, "frames": 2 } },
  { "id": "garden", "kind": "atlas", "source": "builtin:sky", "grid": { "cell": [160, 60], "columns": 1, "frames": 2 },
    "clips": { "rain": { "frames": [1], "fps": 1 } } },
  { "id": "chirp", "kind": "sound", "source": "builtin:tone", "group": "voice", "tone": { "layers": [{ "wave": "square", "fall": 0.05 }] } },
  { "id": "door", "kind": "sound", "source": "assets/door.wav", "seconds": 0.4 },
  { "id": "song", "kind": "sound", "source": "assets/song.mp3", "seconds": 60, "group": "music" }"#;

const CHARACTERS: &str = r##"
  { "id": "mia", "name": "Mia", "color": "#ff8000", "atlas": "mia" },
  { "id": "ben", "name": "Ben", "atlas": "ben" },
  { "id": "voice", "name": "{hero}" },
  { "id": "eli", "name": "Eli", "voice": "chirp" }"##;

/// Loads a game that plays `passages` (the dialogue `d`) in the scene `main`, with `player` as the settings of its player.
fn try_game(passages: &str, player: &str) -> Result<project::Project, String> {
    let text = |id: u32, name: &str, y: i32, more: &str| {
        format!(
            r#"{{ "id": {id}, "name": "{name}", "parent": 1, "components": {{ "Transform2D": {{ "position": [10, {y}] }},
            "Text2D": {{ "atlas": "letters", "space": "screen"{more} }} }} }}"#
        )
    };
    let picture = |id: u32, name: &str, x: i32| {
        format!(
            r#"{{ "id": {id}, "name": "{name}", "parent": 1, "components": {{ "Transform2D": {{ "position": [{x}, 160] }},
            "SpriteRenderer": {{ "atlas": "ben", "space": "screen" }} }} }}"#
        )
    };
    let mut parts = vec![
        picture(2, "Background", 0),
        picture(3, "Left", 60),
        picture(4, "Middle", 160),
        picture(5, "Right", 260),
        picture(6, "Box", 0),
        picture(7, "Face", 20),
        text(8, "Name", 170, ""),
        text(9, "Line", 190, r#", "width": 80, "speed": 60"#),
        picture(10, "Next", 300),
        picture(11, "Frame", 0),
    ];
    for i in 1..=6 {
        parts.push(text(20 + i, &format!("Choice {i}"), 20 * i as i32, ""));
    }
    parts.push(
        r#"{ "id": 40, "name": "Menu", "components": { "Transform2D": { "position": [300, 40] },
            "SpriteRenderer": { "atlas": "ben", "space": "screen" }, "Tags": ["button"] } }"#
            .to_string(),
    );
    let text = format!(
        r#"{{ "schemaVersion": 1, "engineVersion": "0.1.0", "id": "test", "name": "t", "kind": "2d",
        "settings": {{ "simulation": {{ "fixedStepHz": 60, "seed": 3 }}, "render2d": {{ "virtualWidth": 320, "virtualHeight": 240, "displayAspect": "square" }},
          "input": {{ "pointer": true, "actions": {{ "move": {{}}, "jump": {{ "keys": ["Space"] }}, "fire": {{ "keys": ["KeyX"] }} }} }} }},
        "assets": [{ASSETS}],
        "story": {{ "characters": [{CHARACTERS}],
          "dialogues": [ {{ "id": "d", "passages": [{passages}] }}, {{ "id": "other", "passages": [ {{ "id": "start", "steps": [ {{ "type": "say", "text": "elsewhere" }} ] }} ] }} ] }},
        "scenes": [ {{ "id": "main", "name": "Main", "entities": [
          {{ "id": 1, "name": "Talk", "components": {{ "Transform2D": {{}}, "DialoguePlayer": {{ {player} }} }} }}, {} ] }},
          {{ "id": "next", "name": "Next", "entities": [] }} ],
        "entryScene": "main" }}"#,
        parts.join(",")
    );
    project::load(text.as_bytes()).map_err(|e| e.to_string())
}

fn game_with(passages: &str, player: &str) -> Engine {
    let p = try_game(passages, player).unwrap_or_else(|e| panic!("{e}"));
    Engine::new(p, Box::new(NoRules))
}

/// A game whose dialogue has one passage with these steps.
fn game(steps: &str) -> Engine {
    game_with(
        &format!(r#"{{ "id": "start", "steps": [{steps}] }}"#),
        r#""dialogue": "d""#,
    )
}

const JUMP: u32 = 1;
const FIRE: u32 = 2;

fn press(buttons: u32) -> RawInput {
    RawInput {
        buttons,
        ..RawInput::default()
    }
}

fn stick(y: i32) -> RawInput {
    RawInput {
        move_axis: [0, y],
        ..RawInput::default()
    }
}

fn point(x: i32, y: i32, state: i32) -> RawInput {
    RawInput {
        pointer: RawPointer::new(x, y, state),
        ..RawInput::default()
    }
}

fn idle(e: &mut Engine, steps: u32) {
    for _ in 0..steps {
        e.step(RawInput::default());
    }
}

/// Presses the button for one step and lets it go.
fn tap(e: &mut Engine) {
    e.step(press(JUMP));
    e.step(RawInput::default());
}

fn call(e: &mut Engine, request: &str) -> Value {
    let mut out = String::new();
    e.script_call(request.as_bytes(), &mut out);
    json::parse(out.as_bytes()).unwrap_or_else(|_| panic!("{out}"))
}

/// `moment who: line [choices]`, as a script reads it.
fn now(e: &mut Engine) -> String {
    let v = call(e, r#"{"op":"dialogue","id":1}"#);
    let text = |key: &str| match v.get(key) {
        Some(Value::String(s)) => s.clone(),
        other => panic!("{key}: {other:?}"),
    };
    let mut out = format!("{} {}: {}", text("moment"), text("who"), text("line"));
    if let Some(Value::Array(choices)) = v.get("choices")
        && !choices.is_empty()
    {
        let words: Vec<&str> = choices
            .iter()
            .map(|c| match c {
                Value::String(s) => s.as_str(),
                _ => panic!(),
            })
            .collect();
        let selected = match v.get("selected") {
            Some(Value::Number(n)) => *n,
            _ => panic!(),
        };
        out += &format!(" [{}] {selected}", words.join("|"));
    }
    out
}

/// The words of a part, or nothing when it is hidden.
fn words(e: &Engine, id: u32) -> Option<String> {
    let t = e.world().text.get(Entity(id)).unwrap();
    t.visible.then(|| t.text.to_string())
}

/// The sheet and the frame of a part, or nothing when it is hidden.
fn picture(e: &Engine, id: u32) -> Option<(String, u32)> {
    let s = e.world().sprite.get(Entity(id)).unwrap();
    let id = &e.project().asset(s.atlas).unwrap().id;
    s.visible.then(|| (id.clone(), s.frame))
}

/// The colour with which a part is drawn, found by its place in the picture.
fn drawn_tint(e: &mut Engine, x: f32, y: f32) -> Option<[u8; 4]> {
    let packet = e.build_packet(1.0).unwrap();
    let u32_at = |o: usize| u32::from_le_bytes(packet[o..o + 4].try_into().unwrap());
    let f32_at = |o: usize| f32::from_le_bytes(packet[o..o + 4].try_into().unwrap());
    (0..u32_at(16) as usize).find_map(|pass| {
        let pass = u32_at(32 + pass * 32 + 24) as usize;
        let count = u32_at(pass + 24) as usize;
        (0..count).find_map(|i| {
            let o = pass + 32 + i * 56;
            (f32_at(o + 12) == x && f32_at(o + 16) == y).then(|| u32_at(o + 40).to_le_bytes())
        })
    })
}

fn names(e: &Engine) -> Vec<String> {
    e.events()
        .iter()
        .map(|ev| match ev {
            Event::Dialogue(_, m) => e.project().marker_name(*m).unwrap().to_string(),
            Event::DialogueEnd(_, at) => format!("end of {}", e.project().dialogue_at(*at)),
            other => format!("{other:?}"),
        })
        .collect()
}

#[test]
fn a_line_is_written_letter_by_letter_and_waits_until_it_is_read() {
    let mut e = game(
        r#"{ "type": "say", "who": "mia", "text": "hi there" }, { "type": "note", "text": "a pause" }, { "type": "say", "text": "it is dark" }"#,
    );
    // Before the first step there is nothing to see yet.
    assert_eq!((words(&e, 8), words(&e, 9)), (None, None));
    assert_eq!((picture(&e, 6), picture(&e, 3)), (None, None));
    e.step(RawInput::default());
    assert_eq!(now(&mut e), "line mia: hi there");
    assert_eq!(words(&e, 8).unwrap(), "Mia");
    assert_eq!(words(&e, 9).unwrap(), "hi there");
    assert!(picture(&e, 6).is_some() && picture(&e, 11).is_some());
    assert_eq!(picture(&e, 10), None, "it is not written yet");
    // Sixty letters a second: one in each step.
    idle(&mut e, 3);
    let shown = |e: &mut Engine| match call(e, r#"{"op":"text","id":9}"#).get("shown") {
        Some(Value::Number(n)) => *n,
        _ => panic!(),
    };
    assert_eq!(shown(&mut e), 3.0);
    // The first press writes the rest, the second one goes on.
    tap(&mut e);
    assert_eq!(
        (shown(&mut e), now(&mut e)),
        (8.0, "line mia: hi there".into())
    );
    assert!(picture(&e, 10).is_some(), "now the game waits");
    idle(&mut e, 300);
    assert_eq!(now(&mut e), "line mia: hi there", "for as long as it takes");
    tap(&mut e);
    assert_eq!(now(&mut e), "line : it is dark");
    assert_eq!(words(&e, 8), None, "nobody says it");
    tap(&mut e);
    e.step(press(JUMP));
    assert_eq!(names(&e), ["end of d"]);
    assert_eq!(now(&mut e), "idle : ");
    for id in [6, 7, 10, 11] {
        assert_eq!(picture(&e, id), None, "{id}");
    }
    assert_eq!(words(&e, 9), None);
}

#[test]
fn the_name_has_the_colour_of_the_character_and_may_be_a_variable() {
    let mut e = game(
        r#"{ "type": "set", "var": "hero", "value": "Zoe" }, { "type": "say", "who": "mia", "text": "a" }, { "type": "say", "who": "voice", "text": "b" }"#,
    );
    e.step(RawInput::default());
    assert_eq!(drawn_tint(&mut e, 10.0, 170.0), Some([255, 128, 0, 255]));
    idle(&mut e, 2);
    tap(&mut e);
    assert_eq!(words(&e, 8).unwrap(), "{hero}");
    assert_eq!(drawn_tint(&mut e, 10.0, 170.0), Some([255; 4]));
    assert_eq!(now(&mut e), "line voice: b");
}

const QUESTION: &str = r#"
  { "type": "say", "who": "mia", "text": "tea?" },
  { "type": "choose", "choices": [
    { "text": "yes", "steps": [ { "type": "say", "text": "good" } ] },
    { "text": "gold", "when": { "var": "coins", "gte": 5 }, "steps": [ { "type": "add", "var": "coins", "value": -5 } ] },
    { "text": "no", "steps": [ { "type": "set", "var": "sad", "value": true } ] } ] },
  { "type": "say", "text": "after" }"#;

#[test]
fn choices_come_when_the_question_is_written_and_only_those_that_hold() {
    let mut e = game(QUESTION);
    idle(&mut e, 4);
    assert_eq!(now(&mut e), "line mia: tea?");
    idle(&mut e, 2);
    assert_eq!(now(&mut e), "choice mia: tea? [yes|no] 0");
    assert_eq!(words(&e, 9).unwrap(), "tea?", "the question stays");
    // Two choices are in the two places in the middle.
    let shown: Vec<Option<String>> = (21..=26).map(|id| words(&e, id)).collect();
    let here = |s: &str| Some(s.to_string());
    assert_eq!(shown, [None, None, here("yes"), here("no"), None, None]);
    // The one that is selected is as bright as it was made, the other is not.
    assert_eq!(drawn_tint(&mut e, 10.0, 60.0), Some([255; 4]));
    assert_eq!(
        drawn_tint(&mut e, 10.0, 80.0),
        Some([0x99, 0x99, 0xa8, 255])
    );
    idle(&mut e, 10);
    tap(&mut e);
    assert_eq!(now(&mut e), "line : good");
    tap(&mut e);
    tap(&mut e);
    assert_eq!(now(&mut e), "line : after", "it goes on below the choices");
}

#[test]
fn the_stick_moves_through_the_choices_and_round() {
    let mut e = game(&format!(
        r#"{{ "type": "set", "var": "coins", "value": 7 }}, {QUESTION}"#
    ));
    idle(&mut e, 20);
    assert_eq!(now(&mut e), "choice mia: tea? [yes|gold|no] 0");
    let mut selected = Vec::new();
    for y in [-127, -127, 0, -100, 0, -127, 0, 127, 0, 127] {
        e.step(stick(y));
        selected.push(now(&mut e).chars().last().unwrap());
    }
    assert_eq!(String::from_iter(selected), "1112200221", "held is once");
    tap(&mut e);
    assert_eq!(now(&mut e), "line : after");
    assert_eq!(e.world().vars.get("coins"), Some(&Var::Num(2.0)));
}

#[test]
fn a_tap_picks_a_choice_and_the_mouse_selects() {
    let mut e = game(QUESTION);
    // Somebody who taps on through the question does not pick a choice by accident.
    for _ in 0..6 {
        e.step(point(12, 65, 2));
        e.step(point(12, 65, 1));
    }
    assert_eq!(now(&mut e), "choice mia: tea? [yes|no] 0");
    idle(&mut e, 5);
    // The mouse on the second choice, then the stick goes back up while the mouse lies still.
    e.step(point(12, 85, 1));
    assert_eq!(now(&mut e), "choice mia: tea? [yes|no] 1");
    let mut up = point(12, 85, 1);
    up.move_axis = [0, 127];
    e.step(up);
    assert_eq!(now(&mut e), "choice mia: tea? [yes|no] 0");
    // A tap beside the choices is not an answer.
    e.step(point(300, 200, 2));
    e.step(point(300, 200, 1));
    assert_eq!(now(&mut e), "choice mia: tea? [yes|no] 0");
    e.step(point(12, 85, 2));
    assert_eq!(now(&mut e), "line : after");
    assert_eq!(e.world().vars.get("sad"), Some(&Var::Bool(true)));
}

#[test]
fn without_a_choice_that_holds_the_story_goes_on() {
    let mut e = game(
        r#"{ "type": "choose", "choices": [ { "text": "a", "when": { "var": "key", "equals": true } } ] }, { "type": "say", "text": "on" }"#,
    );
    e.step(RawInput::default());
    assert_eq!(now(&mut e), "line : on");
}

#[test]
fn characters_come_change_their_face_and_leave() {
    let mut e = game(
        r#"{ "type": "show", "who": "mia", "at": "left" }, { "type": "show", "who": "ben", "at": "right" },
           { "type": "say", "who": "mia", "face": "happy", "text": "abcdefghijkl" }, { "type": "say", "who": "ben", "text": "a" },
           { "type": "show", "who": "mia", "at": "middle" }, { "type": "say", "text": "b" },
           { "type": "hide", "who": "mia" }, { "type": "say", "who": "mia", "text": "c" }, { "type": "hide" }, { "type": "say", "text": "d" }"#,
    );
    e.step(RawInput::default());
    // They come in slowly, and whoever only listens is darker.
    let mia = drawn_tint(&mut e, 60.0, 160.0).unwrap();
    let ben = drawn_tint(&mut e, 260.0, 160.0).unwrap();
    assert_eq!((mia, ben), ([255, 255, 255, 0], [0x99, 0x99, 0xa8, 0]));
    // The mouth moves while the words are written: frames 2 and 1 in turn.
    let mias = |frame: u32| Some(("mia".to_string(), frame));
    let bens = Some(("ben".to_string(), 0));
    assert_eq!((picture(&e, 3), picture(&e, 5)), (mias(2), bens.clone()));
    assert_eq!(picture(&e, 7), mias(2), "the face in the box");
    idle(&mut e, 6);
    assert_eq!(picture(&e, 3), mias(1));
    let mia = drawn_tint(&mut e, 60.0, 160.0).unwrap();
    assert!(mia[3] > 100 && mia[3] < 200, "{mia:?}");
    idle(&mut e, 6);
    assert_eq!(picture(&e, 3), mias(1), "still, once it is written");
    assert_eq!(drawn_tint(&mut e, 60.0, 160.0), Some([255; 4]));
    tap(&mut e);
    assert_eq!(
        drawn_tint(&mut e, 60.0, 160.0),
        Some([0x99, 0x99, 0xa8, 255])
    );
    assert_eq!(drawn_tint(&mut e, 260.0, 160.0), Some([255; 4]));
    idle(&mut e, 2);
    tap(&mut e);
    // She went to the middle and kept her face; nobody talks, so both are bright.
    assert_eq!((picture(&e, 3), picture(&e, 4)), (None, mias(1)));
    assert_eq!(drawn_tint(&mut e, 260.0, 160.0), Some([255; 4]));
    idle(&mut e, 2);
    tap(&mut e);
    // She leaves slowly, and her voice does not make the others darker.
    assert_eq!(now(&mut e), "line mia: c");
    assert!(picture(&e, 4).is_some());
    assert_eq!(drawn_tint(&mut e, 260.0, 160.0), Some([255; 4]));
    idle(&mut e, 14);
    assert_eq!(picture(&e, 4), None);
    assert_eq!(picture(&e, 7), mias(0), "her usual face again");
    tap(&mut e);
    idle(&mut e, 14);
    assert_eq!((picture(&e, 4), picture(&e, 5)), (None, None));
}

#[test]
fn a_face_that_is_not_drawn_yet_looks_as_usual() {
    let mut e = game(
        r#"{ "type": "show", "who": "mia", "face": "angry" }, { "type": "say", "who": "voice", "face": "sad", "text": "a" }, { "type": "note", "text": "" }"#,
    );
    e.step(RawInput::default());
    assert_eq!(picture(&e, 4), Some(("mia".into(), 0)));
    assert_eq!(
        (now(&mut e), picture(&e, 7)),
        ("line voice: a".into(), None)
    );
}

#[test]
fn a_character_without_a_place_takes_a_free_one() {
    let mut e = game(
        r#"{ "type": "show", "who": "mia", "face": "sad" }, { "type": "show", "who": "ben" }, { "type": "say", "text": "a" }"#,
    );
    e.step(RawInput::default());
    assert_eq!(picture(&e, 4), Some(("mia".into(), 3)));
    assert_eq!(picture(&e, 3), Some(("ben".into(), 0)));
}

#[test]
fn a_background_fills_the_screen_and_gets_light() {
    let mut e = game(
        r#"{ "type": "background", "atlas": "garden", "clip": "rain" }, { "type": "say", "text": "a" }, { "type": "background" }, { "type": "say", "text": "b" }"#,
    );
    e.step(RawInput::default());
    assert_eq!(picture(&e, 2), Some(("garden".into(), 1)));
    // 160 by 60 pixels on 320 by 240: four times as large, and centred. Its
    // pivot is in the middle of its lower edge.
    let t = *e.world().transform2d.get(Entity(2)).unwrap();
    assert_eq!((t.scale.x, t.scale.y), (4.0, 4.0));
    assert_eq!((t.position.x, t.position.y), (160.0, 240.0));
    assert_eq!(drawn_tint(&mut e, 160.0, 240.0), Some([0, 0, 0, 255]));
    idle(&mut e, 24);
    assert_eq!(drawn_tint(&mut e, 160.0, 240.0), Some([255; 4]));
    tap(&mut e);
    assert_eq!(picture(&e, 2), None);
}

#[test]
fn a_long_text_comes_in_pages() {
    // Ten letters a line, three lines a page.
    let mut e = game(
        r#"{ "type": "set", "var": "n", "value": "bird" }, { "type": "say", "text": "one two\nthree {n}s four\nfive six seven" }, { "type": "choose", "choices": [ { "text": "ok" } ] }"#,
    );
    e.step(RawInput::default());
    assert_eq!(
        words(&e, 9).unwrap(),
        "one two\nthree\nbirds four".replace("three\n", "three ")
    );
    assert_eq!(
        now(&mut e),
        "line : one two\nthree birds four\nfive six seven"
    );
    idle(&mut e, 60);
    assert!(now(&mut e).starts_with("line"), "there is more to read");
    tap(&mut e);
    assert_eq!(words(&e, 9).unwrap(), "five six seven");
    tap(&mut e);
    idle(&mut e, 1);
    assert_eq!(
        now(&mut e),
        "choice : one two\nthree birds four\nfive six seven [ok] 0"
    );
    // A box without a limit takes everything.
    let passage = r#"{ "id": "start", "steps": [ { "type": "say", "text": "a\nb\nc\nd" } ] }"#;
    let mut e = game_with(passage, r#""dialogue": "d", "lines": 0"#);
    e.step(RawInput::default());
    assert_eq!(words(&e, 9).unwrap(), "a\nb\nc\nd");
}

#[test]
fn variables_are_compared_as_people_expect() {
    // Set: n = 3, t = "red", yes = true. Everything else was never set.
    let cases = [
        (r#"{ "var": "n", "equals": 3 }"#, true),
        (r#"{ "var": "n", "notEquals": 3 }"#, false),
        (r#"{ "var": "n", "gt": 2 }"#, true),
        (r#"{ "var": "n", "lt": 3 }"#, false),
        (r#"{ "var": "n", "lte": 3 }"#, true),
        (r#"{ "var": "n", "equals": true }"#, true),
        (r#"{ "var": "never", "equals": 0 }"#, true),
        (r#"{ "var": "never", "gte": 1 }"#, false),
        (r#"{ "var": "never", "equals": false }"#, true),
        (r#"{ "var": "never", "equals": "" }"#, true),
        (r#"{ "var": "never", "equals": "red" }"#, false),
        (r#"{ "var": "t", "equals": "red" }"#, true),
        (r#"{ "var": "t", "notEquals": "blue" }"#, true),
        (r#"{ "var": "t", "gt": 0 }"#, false),
        (r#"{ "var": "t", "notEquals": 0 }"#, true),
        (r#"{ "var": "yes", "equals": 1 }"#, true),
        (r#"{ "not": { "var": "yes", "equals": true } }"#, false),
        (
            r#"{ "all": [ { "var": "yes", "equals": true }, { "var": "n", "gt": 5 } ] }"#,
            false,
        ),
        (
            r#"{ "any": [ { "var": "yes", "equals": false }, { "var": "n", "gt": 1 } ] }"#,
            true,
        ),
    ];
    for (when, holds) in cases {
        let mut e = game(&format!(
            r#"{{ "type": "set", "var": "n", "value": 3 }}, {{ "type": "set", "var": "t", "value": "red" }}, {{ "type": "set", "var": "yes", "value": true }},
            {{ "type": "if", "when": {when}, "then": [ {{ "type": "say", "text": "holds" }} ], "else": [ {{ "type": "say", "text": "not" }} ] }}"#
        ));
        e.step(RawInput::default());
        let want = if holds { "line : holds" } else { "line : not" };
        assert_eq!(now(&mut e), want, "{when}");
    }
}

#[test]
fn a_story_jumps_between_passages_and_dialogues() {
    let mut e = game_with(
        r#"{ "id": "start", "steps": [ { "type": "if", "when": { "var": "again", "equals": true }, "then": [ { "type": "go", "to": "other/start" } ] },
             { "type": "say", "text": "a" }, { "type": "go", "to": "b" }, { "type": "say", "text": "never" } ] },
           { "id": "b", "steps": [ { "type": "say", "text": "b" }, { "type": "set", "var": "again", "value": true },
             { "type": "choose", "choices": [ { "text": "back", "go": "start" }, { "text": "out", "steps": [ { "type": "end" } ] } ] }, { "type": "say", "text": "never" } ] }"#,
        r#""dialogue": "d", "passage": "b""#,
    );
    e.step(RawInput::default());
    assert_eq!(now(&mut e), "line : b");
    let place = |e: &mut Engine| {
        let v = call(e, r#"{"op":"dialogue","id":1}"#);
        match (v.get("dialogue"), v.get("passage")) {
            (Some(Value::String(d)), Some(Value::String(p))) => format!("{d}/{p}"),
            _ => panic!(),
        }
    };
    assert_eq!(place(&mut e), "d/b");
    tap(&mut e);
    tap(&mut e);
    idle(&mut e, 12);
    tap(&mut e);
    assert_eq!(now(&mut e), "line : elsewhere");
    assert_eq!(place(&mut e), "other/start");
    idle(&mut e, 10);
    e.step(press(JUMP));
    assert_eq!(names(&e), ["end of other"]);
    assert_eq!(place(&mut e), "/");
}

#[test]
fn pauses_events_and_scenes() {
    let mut e = game(
        r#"{ "type": "event", "name": "bell" }, { "type": "say", "text": "a" }, { "type": "event", "name": "door" }, { "type": "wait", "seconds": 0.5 },
           { "type": "event", "name": "after" }, { "type": "scene", "to": "next" }, { "type": "say", "text": "never" }"#,
    );
    e.step(RawInput::default());
    assert_eq!(names(&e), ["bell"]);
    idle(&mut e, 2);
    e.step(press(JUMP));
    assert_eq!(names(&e), ["door"]);
    assert_eq!(now(&mut e), "wait : ");
    assert_eq!((words(&e, 9), picture(&e, 6)), (None, None));
    assert!(picture(&e, 11).is_some(), "the rest of it stays");
    idle(&mut e, 29);
    assert_eq!(now(&mut e), "wait : ");
    idle(&mut e, 1);
    assert_eq!(names(&e), ["after", "end of d"]);
    assert_eq!(e.world().scene(), 1);
    assert!(e.status_json().contains(r#""scene":"next""#));
}

#[test]
fn the_game_gets_no_input_while_somebody_talks() {
    let mut e = game(r#"{ "type": "say", "text": "a" }"#);
    let mut all = press(JUMP | FIRE);
    all.move_axis = [100, 0];
    all.pointer = RawPointer::new(5, 5, 2);
    e.step(all);
    let input = e.world().input;
    assert_eq!((input.down, input.pressed, input.move_axis), (0, 0, [0, 0]));
    assert!(!input.pointer.down && !input.pointer.pressed);
    // Everything stays held down while the line is read. It is not a press,
    // so the line stays too.
    for _ in 0..20 {
        e.step(all);
    }
    assert_eq!(now(&mut e), "line : a");
    all.buttons = FIRE;
    all.pointer = RawPointer::new(5, 5, 1);
    e.step(all);
    all.buttons = JUMP | FIRE;
    e.step(all);
    assert_eq!(now(&mut e), "idle : ");
    assert_eq!(e.world().input.pressed, 0, "the press that ended the talk");
    // The stick is back at once; the buttons when they are pressed again.
    e.step(all);
    let input = e.world().input;
    assert_eq!(
        (input.down, input.pressed, input.move_axis),
        (0, 0, [100, 0])
    );
    e.step(press(0));
    e.step(press(JUMP));
    assert_eq!(e.world().input.pressed, JUMP);
}

#[test]
fn a_game_that_goes_on_only_loses_the_presses_that_were_used() {
    let mut e = game_with(
        r#"{ "id": "start", "steps": [ { "type": "say", "text": "a" }, { "type": "say", "text": "b" } ] }"#,
        r#""dialogue": "d", "freeze": false"#,
    );
    idle(&mut e, 3);
    let mut both = press(JUMP | FIRE);
    both.move_axis = [100, 0];
    e.step(both);
    let input = e.world().input;
    assert_eq!(now(&mut e), "line : b");
    assert_eq!(
        (input.down, input.pressed, input.move_axis),
        (FIRE, FIRE, [100, 0])
    );
}

#[test]
fn a_press_on_a_button_of_the_game_is_not_for_the_one_who_talks() {
    let lines = r#"{ "id": "start", "steps": [ { "type": "say", "text": "a" }, { "type": "say", "text": "b" } ] }"#;
    for freeze in [true, false] {
        let mut e = game_with(lines, &format!(r#""dialogue": "d", "freeze": {freeze}"#));
        idle(&mut e, 5);
        let pointer = |e: &Engine| {
            let p = e.world().input.pointer;
            (p.down, p.pressed, p.released)
        };
        // The menu is at 300, 40. Its press is seen for as long as it lasts.
        e.step(point(300, 30, 2));
        assert_eq!(pointer(&e), (true, true, false), "freeze: {freeze}");
        e.step(point(300, 30, 2));
        assert_eq!(pointer(&e), (true, false, false));
        // Also when the finger slips off it.
        e.step(point(100, 100, 2));
        assert_eq!(pointer(&e), (true, false, false));
        assert_eq!(now(&mut e), "line : a", "nobody goes on");
        e.step(point(100, 100, 1));
        assert_eq!(pointer(&e), (false, false, true));
        // A press beside it is one for the dialogue.
        e.step(point(100, 100, 2));
        assert_eq!(pointer(&e), (false, false, false));
        assert_eq!(now(&mut e), "line : b");
    }
}

#[test]
fn a_story_that_goes_in_circles_does_not_stop_the_game() {
    let mut e = game(
        r#"{ "type": "add", "var": "n", "value": 1 }, { "type": "event", "name": "x" }, { "type": "go", "to": "start" }"#,
    );
    let rounds = |e: &Engine| match e.world().vars.get("n") {
        Some(Var::Num(n)) => *n,
        _ => panic!(),
    };
    e.step(RawInput::default());
    let first = rounds(&e);
    assert!(first > 100.0 && first < 1000.0, "{first}");
    e.step(RawInput::default());
    assert!(rounds(&e) > first && e.events().len() < 1000);
    assert_eq!(e.world().tick, 2);
}

#[test]
fn scripts_start_stop_and_answer() {
    let passages = format!(r#"{{ "id": "start", "steps": [{QUESTION}] }}"#);
    let mut e = game_with(&passages, r#""dialogue": "d", "autoplay": false"#);
    idle(&mut e, 5);
    assert_eq!(now(&mut e), "idle : ");
    let playing = |e: &mut Engine| {
        let v = call(e, r#"{"op":"dialogue","id":1}"#);
        v.get("playing") == Some(&Value::Bool(true))
    };
    call(&mut e, r#"{"op":"dialogue","id":1,"do":"play"}"#);
    assert!(playing(&mut e));
    idle(&mut e, 10);
    assert_eq!(now(&mut e), "choice mia: tea? [yes|no] 0");
    // Too large a number is no answer; a right one counts at once.
    call(
        &mut e,
        r#"{"op":"dialogue","id":1,"do":"choose","choice":2}"#,
    );
    e.step(RawInput::default());
    assert_eq!(now(&mut e), "choice mia: tea? [yes|no] 0");
    call(
        &mut e,
        r#"{"op":"dialogue","id":1,"do":"choose","choice":1}"#,
    );
    e.step(RawInput::default());
    assert_eq!(now(&mut e), "line : after");
    for _ in 0..2 {
        call(&mut e, r#"{"op":"dialogue","id":1,"do":"next"}"#);
        e.step(RawInput::default());
    }
    assert!(!playing(&mut e));
    call(
        &mut e,
        r#"{"op":"dialogue","id":1,"do":"play","dialogue":"other","passage":"start"}"#,
    );
    e.step(RawInput::default());
    assert_eq!(now(&mut e), "line : elsewhere");
    call(&mut e, r#"{"op":"dialogue","id":1,"do":"stop"}"#);
    e.step(RawInput::default());
    assert!(!playing(&mut e) && e.events().is_empty());
    assert_eq!(picture(&e, 6), None);
    for (request, code) in [
        (r#"{"op":"dialogue","id":9}"#, -3.0),
        (
            r#"{"op":"dialogue","id":1,"do":"play","dialogue":"x"}"#,
            -3.0,
        ),
        (
            r#"{"op":"dialogue","id":1,"do":"play","dialogue":"d","passage":"x"}"#,
            -3.0,
        ),
        (r#"{"op":"dialogue","id":1,"do":"dance"}"#, -1.0),
        (
            r#"{"op":"dialogue","id":1,"do":"choose","choice":-1}"#,
            -6.0,
        ),
    ] {
        assert_eq!(
            call(&mut e, request).get("e"),
            Some(&Value::Number(code)),
            "{request}"
        );
    }
    let mut e = game_with(&passages, "");
    let v = call(&mut e, r#"{"op":"dialogue","id":1,"do":"play"}"#);
    assert_eq!(v.get("e"), Some(&Value::Number(-6.0)));
}

#[test]
fn the_state_hash_knows_what_was_chosen() {
    let play = |y: i32| {
        let mut e = game(QUESTION);
        idle(&mut e, 20);
        e.step(stick(y));
        let selected = e.state_hash();
        tap(&mut e);
        (selected, e.state_hash())
    };
    let (yes, no) = (play(0), play(-127));
    assert_ne!(yes.0, no.0);
    assert_ne!(yes.1, no.1);
    assert_eq!(yes, play(0));
}

/// Scripts can fill the store of variables, but not the room of the story: what the player did in a dialogue is never lost without a word.
#[test]
fn a_story_can_set_its_variables_however_many_scripts_have_set() {
    let mut e = game(
        r#"{ "type": "say", "text": "a" }, { "type": "set", "var": "saved_the_village", "value": true },
        { "type": "add", "var": "friends", "value": 1 }, { "type": "say", "text": "b" }"#,
    );
    idle(&mut e, 5);
    let mut refused = Vec::new();
    for i in 0..64 {
        let reply = call(
            &mut e,
            &format!(r#"{{"op":"varSet","key":"mine_{i}","value":{i}}}"#),
        );
        if let Some(why) = reply.get("m") {
            refused.push(format!("{i}: {why:?}"));
        }
    }
    assert_eq!(refused.len(), 2, "{refused:?}");
    assert!(refused[0].contains("62: "), "{refused:?}");
    assert!(
        refused[0].contains("with the ones that the story sets"),
        "the script is told why: {refused:?}"
    );
    tap(&mut e);
    tap(&mut e);
    let vars = &e.world().vars;
    assert_eq!(vars.get("saved_the_village"), Some(&Var::Bool(true)));
    assert_eq!(vars.get("friends"), Some(&Var::Num(1.0)));
    assert_eq!(vars.len(), 64);
}

/// Stories that cannot be played, and what the loader says about them.
#[test]
fn a_story_that_cannot_be_played_is_refused() {
    let when = r#"{ "var": "a", "gt": 1 }"#;
    let deep = |n: usize| {
        let say = r#"{ "type": "say", "text": "a" }"#.to_string();
        (0..n).fold(say, |inner, _| {
            format!(r#"{{ "type": "if", "when": {when}, "then": [{inner}] }}"#)
        })
    };
    let nots = |n: usize| {
        let when = (0..n).fold(when.to_string(), |c, _| format!(r#"{{ "not": {c} }}"#));
        format!(r#"{{ "type": "if", "when": {when}, "then": [] }}"#)
    };
    let many = |n: usize| {
        let all = vec![when; n].join(",");
        format!(r#"{{ "type": "if", "when": {{ "all": [{all}] }}, "then": [] }}"#)
    };
    let vars = |n: usize| {
        let all: Vec<String> = (0..n)
            .map(|i| format!(r#"{{ "type": "set", "var": "v{i}", "value": 1 }}"#))
            .collect();
        all.join(",")
    };
    let passage = |step: &str| format!(r#"{{ "id": "start", "steps": [{step}] }}"#);
    for ok in [deep(8), nots(8), many(64), vars(64)] {
        try_game(&passage(&ok), "").unwrap();
    }
    let step = "/story/dialogues/0/passages/0/steps/0";
    for (json, message) in [
        (r#""type": "sing""#, "/type: must be one of \"say\""),
        (r#""text": "a""#, ": must have required property 'type'"),
        (
            r#""type": "say", "text": """#,
            "/text: must be a string of 1",
        ),
        (
            r#""type": "say", "text": "a", "go": "b""#,
            ": unknown property \"go\"",
        ),
        (
            r#""type": "say", "who": "zoe", "text": "a""#,
            "/who: character \"zoe\" does not exist",
        ),
        (
            r#""type": "say", "face": "sad", "text": "a""#,
            "/face: needs a character",
        ),
        (
            r#""type": "choose", "choices": []"#,
            "/choices: must have 1 to 6 choices",
        ),
        (
            r#""type": "choose", "choices": [ { "text": "a", "go": "x" } ]"#,
            "/choices/0/go: passage \"x\" does not exist",
        ),
        (
            r#""type": "go", "to": "x/start""#,
            "/to: dialogue \"x\" does not exist",
        ),
        (
            r#""type": "go", "to": "other/x""#,
            "/to: passage \"other/x\" does not exist",
        ),
        (
            r#""type": "set", "var": "has-key", "value": 1"#,
            "/var: variable names match",
        ),
        (
            r#""type": "set", "var": "a", "value": [1]"#,
            "/value: must be number, boolean or string",
        ),
        (
            r#""type": "add", "var": "a", "value": "1""#,
            "/value: must be number",
        ),
        (
            r#""type": "wait", "seconds": 61"#,
            "/seconds: must be between 0 and 60",
        ),
        (
            r#""type": "show", "who": "mia", "at": "top""#,
            "/at: must be one of",
        ),
        (r#""type": "show""#, ": must have required property 'who'"),
        (
            r#""type": "background", "atlas": "none""#,
            "/atlas: asset \"none\" does not exist",
        ),
        (
            r#""type": "background", "atlas": "garden", "clip": "snow""#,
            "/clip: clip \"snow\" does not exist",
        ),
        (
            r#""type": "scene", "to": "moon""#,
            "/to: scene \"moon\" does not exist",
        ),
        (
            r#""type": "if", "when": { "var": "a" }, "then": []"#,
            "/when: must be a variable with one of",
        ),
        (
            r#""type": "if", "when": { "var": "a", "gt": 1, "lt": 3 }, "then": []"#,
            "/when: must be a variable with one of",
        ),
        (
            r#""type": "if", "when": { "all": [] }, "then": []"#,
            "/when/all: must NOT have fewer than 1 items",
        ),
    ] {
        let error = try_game(&passage(&format!("{{ {json} }}")), "").expect_err(json);
        let message = format!("{step}{message}");
        assert!(error.contains(&message), "{json}\n  {error}\n  {message}");
    }
    for (steps, message) in [
        (deep(9), "steps are at most 8 deep in others"),
        (nots(9), "conditions are at most 8 deep in others"),
        (many(65), "a condition has at most 64 comparisons"),
        (
            vars(65),
            "/story: sets 65 variables, but a game has at most 64",
        ),
    ] {
        let error = try_game(&passage(&steps), "").unwrap_err();
        assert!(error.contains(message), "{error}\n  {message}");
    }
    let start = passage("");
    let twice = format!("{start}, {start}");
    for (passages, player, message) in [
        (
            twice.as_str(),
            "",
            "/story/dialogues/0/passages/1/id: passage id \"start\" is duplicated",
        ),
        (
            "",
            "",
            "/story/dialogues/0/passages: must NOT have fewer than 1 items",
        ),
        (
            &start,
            r#""dialogue": "x""#,
            "/DialoguePlayer/dialogue: dialogue \"x\" does not exist",
        ),
        (
            &start,
            r#""dialogue": "d", "passage": "x""#,
            "/DialoguePlayer/passage: passage \"x\" does not exist",
        ),
        (
            &start,
            r#""passage": "start""#,
            "/DialoguePlayer/passage: needs a dialogue",
        ),
        (
            &start,
            r#""lines": 21"#,
            "/DialoguePlayer/lines: must be between 0 and 20",
        ),
    ] {
        let error = try_game(passages, player).unwrap_err();
        assert!(error.contains(message), "{error}\n  {message}");
    }
}

/// What is heard: the names of the sounds that play.
fn heard(e: &Engine) -> Vec<&str> {
    let name = |v: &retro32_engine::sound::Voice| e.project().asset(v.sound).map_or("", |a| &a.id);
    e.world().sounds.voices().iter().map(name).collect()
}

#[test]
fn a_story_starts_sounds_and_changes_the_music() {
    let mut e = game(
        r#"{ "type": "music", "sound": "song" }, { "type": "sound", "sound": "door" }, { "type": "say", "text": "hello" },
        { "type": "music", "fade": 0 }, { "type": "say", "text": "quiet" }"#,
    );
    idle(&mut e, 1);
    assert_eq!(heard(&e), ["song", "door"]);
    idle(&mut e, 30);
    assert_eq!(heard(&e), ["song"]);
    tap(&mut e);
    assert!(heard(&e).is_empty());
    let wrong = |step: &str| {
        try_game(&format!(r#"{{ "id": "start", "steps": [{step}] }}"#), "").unwrap_err()
    };
    assert!(
        wrong(r#"{ "type": "sound", "sound": "mia" }"#).contains("asset \"mia\" is not a sound")
    );
    assert!(wrong(r#"{ "type": "music", "sound": "none" }"#).contains("does not exist"));
}

#[test]
fn a_character_with_a_voice_is_heard_while_the_words_come() {
    // Sixty letters a second: one in every step, and a sound for every three.
    let mut e = game(
        r#"{ "type": "say", "who": "eli", "text": "aaaaaa   aaa" }, { "type": "say", "who": "mia", "text": "aaaaaa" }"#,
    );
    let mut began = Vec::new();
    for step in 0..20 {
        e.step(RawInput::default());
        let list = e.take_sounds();
        if list.get(1).is_some_and(|n| *n > 0.0) {
            began.push(step);
        }
    }
    assert_eq!(began, [1, 4, 10], "not for the gap between the words");
    tap(&mut e);
    idle(&mut e, 10);
    assert_eq!(e.take_sounds()[1], 0.0, "the other one has no voice");
}

#[test]
fn a_recorded_line_is_heard_as_long_as_its_words_are_there() {
    let mut e = game(
        r#"{ "type": "say", "who": "eli", "text": "aaaaaaaaaaaa", "voice": "door" },
           { "type": "say", "who": "eli", "text": "bb", "voice": "song" },
           { "type": "choose", "choices": [{ "text": "yes" }] },
           { "type": "say", "text": "c" }"#,
    );
    idle(&mut e, 8);
    // The letters of whoever has a recording make no sound of their own.
    assert_eq!(heard(&e), ["door"]);
    // Whoever reads faster than the voice speaks cuts it off, and the next line begins.
    tap(&mut e);
    tap(&mut e);
    assert_eq!(heard(&e), ["door", "song"]);
    idle(&mut e, 10);
    assert_eq!(heard(&e), ["song"]);
    assert!(now(&mut e).starts_with("choice eli: bb"), "{}", now(&mut e));
    idle(&mut e, 60);
    assert_eq!(heard(&e), ["song"], "it goes on while there are choices");
    tap(&mut e);
    idle(&mut e, 10);
    assert!(now(&mut e).ends_with(": c"), "{}", now(&mut e));
    assert!(heard(&e).is_empty());

    let mut e = game(r#"{ "type": "say", "text": "a", "voice": "song" }"#);
    idle(&mut e, 5);
    assert_eq!(heard(&e), ["song"]);
    tap(&mut e);
    idle(&mut e, 10);
    assert!(heard(&e).is_empty(), "the end of the dialogue ends it");
    call(&mut e, r#"{"op":"dialogue","id":1,"do":"play"}"#);
    idle(&mut e, 5);
    call(&mut e, r#"{"op":"dialogue","id":1,"do":"stop"}"#);
    idle(&mut e, 10);
    assert!(heard(&e).is_empty(), "and so does a script that stops it");

    let wrong = try_game(
        r#"{ "id": "start", "steps": [{ "type": "say", "text": "a", "voice": "mia" }] }"#,
        "",
    );
    assert!(wrong.unwrap_err().contains("asset \"mia\" is not a sound"));
}
