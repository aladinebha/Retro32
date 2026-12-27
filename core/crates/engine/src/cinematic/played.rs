//! Cinematics as they are played: watched, skipped and shown from a moment on.

use crate::hash::Fnv64;
use crate::input::{RawInput, RawPointer};
use crate::project;
use crate::vars::Var;
use crate::{Engine, Entity, Event, NoRules};
use alloc::boxed::Box;
use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec::Vec;

const ASSETS: &str = r#"
  { "id": "letters", "kind": "atlas", "source": "builtin:letters", "grid": { "cell": [8, 10], "columns": 8, "frames": 28 },
    "font": { "chars": "abcdefghijklmnopqrstuvwxyz :", "spacing": 0, "lineHeight": 12 } },
  { "id": "mia", "kind": "atlas", "source": "builtin:hero", "grid": { "cell": [32, 32], "columns": 4, "frames": 4 },
    "clips": { "idle": { "frames": [0, 1], "fps": 4 }, "wave": { "frames": [2, 3, 2], "fps": 8, "loop": false, "next": "idle", "events": [{ "frame": 1, "name": "hand-up" }] } } },
  { "id": "door", "kind": "sound", "source": "assets/door.wav", "seconds": 0.4 },
  { "id": "song", "kind": "sound", "source": "assets/song.mp3", "seconds": 60, "group": "music" }"#;

const FLAT: &str = r##"
  { "id": 1, "name": "Camera", "components": { "Transform2D": {}, "Camera2D": { "follow": 2 } } },
  { "id": 2, "name": "Mia", "components": { "Transform2D": { "position": [100, 100] }, "SpriteRenderer": { "atlas": "mia" }, "SpriteAnimator": { "clip": "idle" },
    "Collider2D": { "shape": "rect", "size": [8, 8] }, "CharacterController2D": { "gravity": 0, "speed": 60 }, "Tags": ["player"] } },
  { "id": 3, "name": "Gate", "components": { "Transform2D": { "position": [200, 100] }, "SpriteRenderer": { "atlas": "mia" } } },
  { "id": 4, "name": "Lamp", "parent": 3, "components": { "Transform2D": {}, "SpriteRenderer": { "atlas": "mia" } } },
  { "id": 5, "name": "Line", "components": { "Transform2D": {}, "Text2D": { "atlas": "letters", "space": "screen", "speed": 20 } } },
  { "id": 6, "name": "Name", "components": { "Transform2D": {}, "Text2D": { "atlas": "letters", "space": "screen" } } },
  { "id": 7, "name": "Skip", "components": { "Transform2D": {}, "Text2D": { "atlas": "letters", "space": "screen", "text": "again" } } },
  { "id": 8, "name": "Hearts", "components": { "Transform2D": {}, "SpriteRenderer": { "atlas": "mia", "space": "screen" } } },
  { "id": 9, "name": "Swing", "components": { "Transform2D": {}, "AnimationPlayer": { "clip": "still", "blend": 0.5, "clips": {
      "still": { "duration": 1, "loop": true, "tracks": [{ "property": "position.x", "keys": [[0, 0], [1, 8]] }] },
      "open": { "duration": 0.7, "loop": false, "next": "still", "tracks": [{ "property": "position.x", "keys": [[0, 0], [0.7, 30]] }], "events": [{ "time": 0.5, "name": "creak" }] } } } } }"##;

/// One track of every kind.
const TRACKS: &str = r##"
  { "id": "camera", "type": "camera", "back": 0.5, "shots": [
    { "time": 0, "keys": [{ "time": 0, "centre": [0, 0], "zoom": 1 }, { "time": 1, "centre": [100, 0], "zoom": 2, "rotation": 0.5 }] },
    { "time": 1.5, "blend": 0.5, "follow": 3, "shake": { "strength": 2 }, "keys": [{ "time": 0, "centre": [0, -10] }] },
    { "time": 2.5, "keys": [{ "time": 0, "centre": [500, 500] }] } ] },
  { "id": "walk", "type": "move", "entity": 2, "keys": [{ "time": 0, "position": [50, 100] }, { "time": 1, "position": [90, 100] }, { "time": 2, "position": [90, 160], "rotation": 1 }, { "time": 3, "rotation": 0 }] },
  { "id": "wave", "type": "clip", "entity": 2, "items": [{ "time": 0.5, "clip": "wave" }, { "time": 2, "clip": "wave" }] },
  { "id": "swing", "type": "clip", "entity": 9, "items": [{ "time": 0.2, "clip": "open", "blend": 0.3 }, { "time": 1.9, "clip": "open", "speed": 2 }] },
  { "id": "words", "type": "text", "entity": 5, "speaker": 6, "items": [
    { "id": "a", "time": 0, "seconds": 1, "who": "mia", "text": "hello" }, { "id": "b", "time": 1, "seconds": 0.5, "text": "nobody says this" }, { "id": "c", "time": 2, "seconds": 0.5, "who": "mia", "text": "bye" }] },
  { "id": "sounds", "type": "sound", "items": [{ "time": 0.1, "sound": "door", "entity": 3 }, { "time": 0.3, "sound": "song", "as": "music", "fade": 1 }, { "time": 2.9, "as": "music" }] },
  { "id": "gate", "type": "show", "entity": 3, "items": [{ "time": 0.4, "visible": false }] },
  { "id": "look", "type": "look", "keys": [{ "time": 0, "fade": 1 }, { "time": 0.5, "fade": 0, "light": "#808080" }, { "time": 3, "fade": 1, "light": "#404040", "clearColor": "#102030" }] },
  { "id": "story", "type": "event", "items": [{ "time": 0, "type": "event", "name": "begin" }, { "time": 1, "type": "set", "var": "met", "value": true }, { "time": 1, "type": "add", "var": "coins", "value": 3 }, { "time": 3, "type": "event", "name": "done" }] }"##;

fn text(film: &str, tracks: &str, more: &str) -> String {
    format!(
        r#"{{ "schemaVersion": 2, "engineVersion": "0.1.0", "id": "test", "name": "t", "kind": "2d",
        "settings": {{ "simulation": {{ "fixedStepHz": 60, "seed": 3 }}, "render2d": {{ "virtualWidth": 320, "virtualHeight": 240 }},
          "input": {{ "pointer": true, "actions": {{ "move": {{}}, "jump": {{ "keys": ["Space"] }}, "fire": {{ "keys": ["KeyX"] }} }} }} }},
        "variables": [ {{ "id": "met", "type": "bool" }}, {{ "id": "seen", "type": "bool" }}, {{ "id": "coins", "type": "number" }} ],
        "assets": [{ASSETS}],
        "story": {{ "characters": [ {{ "id": "mia", "name": "Mia" }} ], "dialogues": [ {{ "id": "d", "passages": [ {{ "id": "start", "steps": [
          {{ "type": "cinematic", "cinematic": "film" }}, {{ "type": "event", "name": "after" }} ] }} ] }} ] }},
        "scenes": [ {{ "id": "main", "name": "Main", "entities": [ {FLAT} {more} ] }}, {{ "id": "next", "name": "Next", "entities": [] }} ],
        "cinematics": [ {{ "id": "film", "scene": "main", "seconds": 3 {film}, "tracks": [ {tracks} ] }} ],
        "entryScene": "main" }}"#
    )
}

fn try_game(film: &str, tracks: &str, more: &str) -> Result<Engine, String> {
    let p = project::load(text(film, tracks, more).as_bytes()).map_err(|e| e.to_string())?;
    Ok(Engine::new(p, Box::new(NoRules)))
}

fn game(film: &str) -> Engine {
    try_game(film, TRACKS, "").unwrap()
}

const FIRE: RawInput = RawInput {
    buttons: 2,
    move_axis: [0; 2],
    look_axis: [0; 2],
    pointer: RawPointer {
        at: [0, 0],
        here: false,
        down: false,
    },
};

const JUMP: RawInput = RawInput { buttons: 1, ..FIRE };

fn idle() -> RawInput {
    RawInput::default()
}

/// Everything but how many steps it took.
fn state(e: &mut Engine) -> u64 {
    let (_, w, _) = e.parts_mut();
    let tick = core::mem::take(&mut w.tick);
    let mut h = Fnv64::new();
    w.hash_state(&mut h);
    w.vars.write_hash(&mut h);
    w.tick = tick;
    h.finish()
}

fn names(e: &Engine) -> Vec<String> {
    let name = |ev: &Event| match *ev {
        Event::Cinematic(_, m) | Event::Marker(_, m) | Event::Dialogue(_, m) => {
            e.project().marker_name(m).unwrap().to_string()
        }
        other => format!("{other:?}"),
    };
    e.events().iter().map(name).collect()
}

#[test]
fn who_skips_goes_on_in_the_same_world_as_who_watches() {
    let run = |press: Option<u32>| {
        let mut e = game(r#", "opens": true, "once": "seen", "skipHint": 7"#);
        let mut said = Vec::new();
        for i in 0..400 {
            let input = match press {
                Some(p) if i == p || i == p + 4 => JUMP,
                _ => idle(),
            };
            e.step(input);
            said.extend(names(&e));
            if let Some(p) = press {
                let gone = i >= (p + 4).min(179);
                assert_eq!(e.world().cinematic().is_none(), gone, "{p}: {i}");
            }
            if e.world().cinematic().is_none() {
                break;
            }
        }
        // What the player holds down is let go before the game goes on.
        for _ in 0..40 {
            e.step(idle());
        }
        (
            state(&mut e),
            said,
            e.world().environment,
            e.world().effects,
        )
    };
    let watched = run(None);
    assert_eq!(watched.1.first().unwrap(), "begin");
    let last = &watched.1[watched.1.len() - 2..];
    assert_eq!(last, ["done", "CinematicEnd(0)"]);
    for press in [0, 1, 7, 13, 29, 40, 66, 95, 120, 131, 160, 174] {
        assert_eq!(run(Some(press)), watched, "skipped at step {press}");
    }
}

#[test]
fn any_moment_is_shown_as_it_is_when_it_is_watched() {
    let mut watched = game(r#", "opens": true"#);
    let mut shown = game("");
    for i in 0..180u32 {
        assert!(shown.show_cinematic(0, i as f32 / 60.0));
        assert_eq!(state(&mut shown), state(&mut watched), "step {i}");
        assert_eq!(shown.world().environment, watched.world().environment);
        assert_eq!(shown.world().effects, watched.world().effects);
        watched.step(idle());
    }
    assert!(!shown.show_cinematic(7, 0.0));
    assert!(shown.show_cinematic(0, 900.0));
}

#[test]
fn the_game_waits_until_the_cinematic_is_over() {
    let mut e = game(r#", "opens": true, "skippable": false"#);
    let go = RawInput {
        move_axis: [32767, 0],
        ..FIRE
    };
    for _ in 0..179 {
        e.step(go);
        assert!(e.world().cinematic().is_some());
        assert!(!e.world().input.is_down(1), "nobody fires");
    }
    let at = |e: &Engine| e.world().transform2d.get(Entity(2)).unwrap().position.x;
    assert!((at(&e) - 90.0).abs() < 0.01, "{}", at(&e));
    e.step(go);
    assert!(e.world().cinematic().is_none());
    e.step(idle());
    let before = at(&e);
    for _ in 0..20 {
        e.step(go);
    }
    assert!(at(&e) > before + 5.0, "and then it is played again");
}

#[test]
fn a_cinematic_opens_its_scene_until_it_was_seen() {
    let mut e = game(r#", "opens": true, "once": "seen""#);
    assert!(e.world().cinematic().is_some());
    for _ in 0..180 {
        e.step(idle());
    }
    assert_eq!(e.world().vars.get("seen"), Some(&Var::Bool(true)));
    assert_eq!(e.world().vars.get("met"), Some(&Var::Bool(true)));
    assert_eq!(e.world().vars.get("coins"), Some(&Var::Num(3.0)));
    e.parts_mut().1.request_reload();
    e.step(idle());
    assert!(e.world().cinematic().is_none());
    let mut again = game(r#", "opens": true"#);
    again.parts_mut().1.request_reload();
    again.step(idle());
    assert!(again.world().cinematic().is_some());
}

#[test]
fn a_dialogue_waits_for_its_cinematic() {
    let talk = r#", { "id": 20, "name": "Talk", "components": { "Transform2D": {}, "DialoguePlayer": { "dialogue": "d" } } }"#;
    let mut e = try_game("", TRACKS, talk).unwrap();
    e.step(idle());
    assert!(e.world().cinematic().is_some());
    for i in 0..180 {
        e.step(idle());
        assert!(!names(&e).contains(&"after".to_string()), "{i}");
    }
    e.step(idle());
    assert_eq!(names(&e)[0], "after");
}

#[test]
fn the_game_can_go_on_in_another_scene() {
    let mut e = game(r#", "opens": true, "next": { "scene": "next" }"#);
    for _ in 0..180 {
        assert_eq!(e.world().scene(), 0);
        e.step(idle());
    }
    assert_eq!(e.world().scene(), 1);
    assert!(e.world().cinematic().is_none());
}

#[test]
fn words_come_and_go_with_the_name_of_who_says_them() {
    let mut e = game(r#", "opens": true"#);
    let mut seen = Vec::new();
    for i in 0..180 {
        let w = e.world();
        let (line, name) = (
            w.text.get(Entity(5)).unwrap(),
            w.text.get(Entity(6)).unwrap(),
        );
        let now = format!(
            "{}{}",
            if name.visible { &*name.text } else { "" },
            if line.visible { &*line.text } else { "" }
        );
        if seen.last().is_none_or(|(_, last)| *last != now) {
            seen.push((i, now));
        }
        e.step(idle());
    }
    let words: Vec<(i32, &str)> = seen.iter().map(|(i, s)| (*i, s.as_str())).collect();
    let expected = [
        (0, "Miahello"),
        (60, "nobody says this"),
        (90, ""),
        (120, "Miabye"),
        (150, ""),
    ];
    assert_eq!(words, expected);
}

#[test]
fn cameras_cut_blend_follow_shake_and_go_back() {
    let mut e = game(r#", "opens": true"#);
    let mut views = Vec::new();
    for _ in 0..181 {
        let w = e.world();
        views.push((w.view2d().unwrap(), w.prev_view2d.unwrap()));
        e.step(idle());
    }
    assert_eq!(views[0].0.centre.x, 0.0);
    assert!((views[60].0.centre.x - 100.0).abs() < 0.01);
    assert!((views[60].0.zoom - 2.0).abs() < 0.01 && (views[60].0.rotation - 0.5).abs() < 0.01);
    // It goes over to the gate at 200, which it follows, and shakes a little.
    assert!(views[100].0.centre.x > 100.0 && views[100].0.centre.x < 200.0);
    let near: Vec<f32> = (125..149).map(|i| views[i].0.centre.x - 200.0).collect();
    assert!(near.iter().all(|d| d.abs() <= 2.0) && near.iter().any(|d| d.abs() > 0.2));
    // The cut is not drawn as a quick movement.
    assert_eq!(views[150].0.centre.x, 500.0);
    assert_eq!(views[150].0, views[150].1);
    assert_ne!(views[151].0.centre.x, 200.0);
    // Back to the game's own camera, which follows Mia, without a jump.
    let own = e.world().transform2d.get(Entity(2)).unwrap().position;
    assert!(
        (views[179].0.centre.x - own.x).abs() < 2.0,
        "{:?}",
        views[179]
    );
    assert_eq!(views[180].0.centre, own);
}

#[test]
fn a_first_press_asks_and_a_second_one_skips() {
    let mut e = game(r#", "opens": true, "skipHint": 7"#);
    let hint = |e: &Engine| e.world().text.get(Entity(7)).unwrap().visible;
    assert!(!hint(&e));
    e.step(FIRE);
    assert!(!hint(&e), "this button does nothing in dialogues either");
    e.step(JUMP);
    assert!(hint(&e) && e.world().cinematic().is_some());
    for _ in 0..200 {
        e.step(JUMP);
        if e.world().cinematic().is_none() {
            return;
        }
        assert!(e.world().cinematic().unwrap().1 < 3.0);
    }
    panic!("it never ended");
}

#[test]
fn how_to_skip_is_not_seen_when_nothing_plays() {
    let mut e = game(r#", "skipHint": 7"#);
    let hint = |e: &Engine| e.world().text.get(Entity(7)).unwrap().visible;
    e.step(idle());
    assert!(e.world().cinematic().is_none() && !hint(&e));
    e.step(JUMP);
    assert!(!hint(&e), "a press is for the game, not for a film");
}

#[test]
fn a_script_can_shake_the_camera() {
    let mut e = game("");
    let still = e.world().view2d().unwrap().centre;
    e.parts_mut().1.shake(10.0, 0.5);
    let mut far = 0.0f32;
    for _ in 0..30 {
        e.step(idle());
        far = far.max((e.world().view2d().unwrap().centre.x - still.x).abs());
    }
    assert!(far > 1.0 && far <= 10.0, "{far}");
    e.step(idle());
    assert_eq!(e.world().view2d().unwrap().centre, still);
}

#[test]
fn what_is_wrong_in_a_cinematic_is_said_where_it_is() {
    let bad = |film: &str, tracks: &str, says: &str| {
        let error = try_game(film, tracks, "").err().unwrap_or_default();
        assert!(error.contains(says), "{error}\nnot: {says}");
    };
    let track = |t: &str| format!(r#"{{ "id": "t", {t} }}"#);
    bad(
        r#", "once": "coins""#,
        "",
        "/cinematics/0/once: must be a variable that is true or false",
    );
    bad(r#", "once": "nobody""#, "", "is not declared");
    bad(
        r#", "next": { "scene": "moon" }"#,
        "",
        "/cinematics/0/next/scene: scene \"moon\" does not exist",
    );
    bad(
        r#", "skipHint": 99"#,
        "",
        "/cinematics/0/skipHint: entity 99 is not in scene \"main\"",
    );
    let same = format!("{0}, {0}", track(r#""type": "event", "items": []"#));
    bad(
        "",
        &same,
        "/cinematics/0/tracks/1/id: track id \"t\" is duplicated",
    );
    for (t, says) in [
        (r#""type": "dance""#, "/tracks/0/type: must be one of"),
        (
            r#""type": "camera", "shots": []"#,
            "/shots: must NOT have fewer than 1",
        ),
        (
            r#""type": "camera", "view": "3d", "shots": []"#,
            "the project has no such view",
        ),
        (
            r#""type": "camera", "shots": [{ "time": 0, "keys": [{ "time": 0, "zoom": 2 }] }]"#,
            "centre",
        ),
        (
            r#""type": "camera", "shots": [{ "time": 9, "keys": [] }]"#,
            "/shots/0/time",
        ),
        (
            r#""type": "move", "entity": 77, "keys": []"#,
            "/entity: entity 77 is not in scene",
        ),
        (
            r#""type": "move", "entity": 2, "keys": [{ "time": 1 }, { "time": 1 }]"#,
            "/keys/1/time: must be later",
        ),
        (
            r#""type": "clip", "entity": 2, "items": [{ "time": 1, "clip": "fly" }]"#,
            "entity 2 has no clip \"fly\"",
        ),
        (
            r#""type": "text", "entity": 2, "items": []"#,
            "must be an entity with Text2D",
        ),
        (
            r#""type": "text", "entity": 5, "items": [{ "time": 0, "seconds": 2, "text": "a" }, { "time": 1, "seconds": 1, "text": "b" }]"#,
            "/items/1/time: must not begin before",
        ),
        (
            r#""type": "text", "entity": 5, "items": [{ "time": 0, "seconds": 2, "text": "a", "who": "ben" }]"#,
            "character \"ben\" does not exist",
        ),
        (
            r#""type": "sound", "items": [{ "time": 0 }]"#,
            "must have required property 'sound'",
        ),
        (
            r#""type": "event", "items": [{ "time": 0, "type": "set", "var": "met", "value": 3 }]"#,
            "does not fit the type",
        ),
        (
            r#""type": "event", "items": [{ "time": 1, "type": "event", "name": "a" }, { "time": 0, "type": "event", "name": "a" }]"#,
            "must not be earlier",
        ),
    ] {
        bad("", &track(t), says);
    }
}

#[test]
fn an_empty_cinematic_and_one_of_the_shortest_length_do_no_harm() {
    let mut e = try_game(r#", "opens": true"#, "", "").unwrap();
    e.step(idle());
    e.parts_mut().1.skip_cinematic();
    e.step(idle());
    assert!(e.world().cinematic().is_none());
    // Whoever is directed may be gone by then.
    let mut e = game("");
    for id in [2, 3, 5, 6, 7, 9] {
        e.parts_mut().1.despawn(Entity(id));
    }
    let (p, w, _) = e.parts_mut();
    assert!(w.play_cinematic(p, 0));
    assert!(!w.play_cinematic(p, 0), "one at a time");
    for _ in 0..200 {
        e.step(idle());
        e.build_packet(0.5).unwrap();
    }
    assert!(e.world().cinematic().is_none());
}

#[test]
fn the_screen_belongs_to_the_cinematic_and_the_bars_come_in() {
    let mut e = game(r#", "bars": 0.25"#);
    let shown = |e: &mut Engine| e.build_packet(1.0).unwrap().to_vec();
    let before = shown(&mut e);
    let (p, w, _) = e.parts_mut();
    assert!(w.play_cinematic(p, 0));
    let bars: Vec<f32> = [0.0, 0.3, 0.6, 1.0, 2.7, 2.98]
        .map(|t| {
            e.show_cinematic(0, t);
            e.world().bars(e.project(), 1.0)
        })
        .to_vec();
    assert!(
        bars[0] < 0.01 && bars[1] > 0.1 && bars[1] < 0.15,
        "{bars:?}"
    );
    assert!((bars[2] - 0.25).abs() < 1e-4 && (bars[3] - 0.25).abs() < 1e-4);
    assert!(bars[4] < 0.2 && bars[5] < 0.02, "{bars:?}");
    // The hearts are the only thing of the game on the screen; the words are the cinematic's.
    assert_ne!(before, shown(&mut e));
    let film = e.world().film.as_ref().unwrap();
    assert!(film.hides && !film.kept.contains(&Entity(8)));
    assert!(film.kept.contains(&Entity(4)), "what is below the gate");
}

#[test]
fn two_minutes_with_eight_tracks_are_shown_at_any_moment() {
    let items = |f: &dyn Fn(usize) -> String| (0..100).map(f).collect::<Vec<_>>().join(",");
    let time = |i: usize| 1.2 * i as f32;
    let keys = items(&|i| format!(r#"{{ "time": {}, "position": [{i}, 9] }}"#, time(i)));
    let waves = items(&|i| format!(r#"{{ "time": {}, "clip": "wave" }}"#, time(i)));
    let words = items(&|i| format!(r#"{{ "time": {}, "seconds": 1, "text": "a" }}"#, time(i)));
    let shots = items(&|i| {
        format!(
            r#"{{ "time": {}, "keys": [{{ "time": 0, "centre": [{i}, 0] }}] }}"#,
            time(i)
        )
    });
    let tracks = format!(
        r#"{{ "id": "a", "type": "camera", "shots": [{shots}] }}, {{ "id": "b", "type": "move", "entity": 2, "keys": [{keys}] }},
        {{ "id": "c", "type": "move", "entity": 3, "keys": [{keys}] }}, {{ "id": "d", "type": "move", "entity": 9, "keys": [{keys}] }},
        {{ "id": "e", "type": "clip", "entity": 2, "items": [{waves}] }}, {{ "id": "f", "type": "text", "entity": 5, "items": [{words}] }},
        {{ "id": "g", "type": "event", "items": [] }}, {{ "id": "h", "type": "look", "keys": [] }}"#
    );
    let long = text("", &tracks, "").replace(r#""seconds": 3 "#, r#""seconds": 120 "#);
    let mut e = Engine::new(project::load(long.as_bytes()).unwrap(), Box::new(NoRules));
    assert!(e.show_cinematic(0, 119.0));
    assert_eq!(e.world().cinematic(), Some((0, 7140.0 * (1.0 / 60.0))));
    assert!((e.world().view2d().unwrap().centre.x - 99.0).abs() < 0.01);
}
