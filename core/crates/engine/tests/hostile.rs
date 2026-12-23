//! Hostile project files: inputs near the loader's size limits that used to
//! cost seconds to minutes (quadratic or cubic checks) must load, or fail,
//! quickly and with the right message, and the world must stay cheap to run.
//!
//! The time bounds are deliberately loose (debug builds, slow machines): the
//! old algorithms took tens of seconds to minutes on these sizes, the current
//! ones take milliseconds.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::float_cmp
)]

use retro32_engine::math::Vec2;
use retro32_engine::physics::MAX_TRIGGER_PAIRS;
use retro32_engine::{Engine, Entity, NoRules, RawInput, RawPointer, World, project};
use std::boxed::Box;
use std::time::{Duration, Instant};

const BOUND: Duration = Duration::from_secs(10);

fn project_text(input: &str, entities: &str) -> String {
    format!(
        r#"{{"schemaVersion":1,"engineVersion":"0.1.0","id":"hostile","name":"h","kind":"2d",
"settings":{{"simulation":{{"fixedStepHz":60,"seed":1}},"render2d":{{"virtualWidth":320,"virtualHeight":240}}{input}}},
"scenes":[{{"id":"s","name":"s","entities":[{entities}]}}],"entryScene":"s"}}"#
    )
}

/// Runs `f`, checks it finished within [`BOUND`], and returns its result.
fn timed<T>(what: &str, f: impl FnOnce() -> T) -> T {
    let start = Instant::now();
    let out = f();
    let took = start.elapsed();
    assert!(took < BOUND, "{what} took {took:?}");
    out
}

fn load_err(text: &str) -> String {
    match project::load(text.as_bytes()) {
        Ok(_) => panic!("expected an error"),
        Err(e) => e.to_string(),
    }
}

#[test]
fn objects_with_many_keys_are_checked_for_duplicates_quickly() {
    let n = 60_000;
    let mut text = String::from("{");
    for i in 0..n {
        text.push_str(&format!("\"k{i:06}\":0,"));
    }
    // One duplicate, at the very end.
    text.push_str("\"k000123\":1}");
    let err = timed("duplicate-key scan", || load_err(&text));
    assert!(err.contains("duplicate key"), "{err}");
}

#[test]
fn deep_parent_chains_load_and_cycles_are_found() {
    let n: u32 = 5_000;
    let chain = |cycle: bool| {
        (1..=n)
            .map(|i| {
                let parent = if i < n {
                    format!(",\"parent\":{}", i + 1)
                } else if cycle {
                    ",\"parent\":1".to_string()
                } else {
                    String::new()
                };
                format!(
                    "{{\"id\":{i},\"name\":\"e\"{parent},\"components\":{{\"Transform2D\":{{}}}}}}"
                )
            })
            .collect::<Vec<_>>()
            .join(",")
    };
    let text = project_text("", &chain(false));
    let p = timed("deep chain load", || {
        project::load(text.as_bytes()).unwrap()
    });
    let mut e = timed("deep chain engine", || Engine::new(p, Box::new(NoRules)));
    timed("deep chain step", || e.step(RawInput::default()));
    assert_eq!(e.world().entities().len(), n as usize);

    let err = timed("cycle check", || load_err(&project_text("", &chain(true))));
    assert!(err.contains("parent cycle"), "{err}");
}

#[test]
fn long_tag_and_key_lists_are_checked_for_duplicates_quickly() {
    let n = 60_000;
    let mut tags: Vec<String> = (0..n).map(|i| format!("\"t{i}\"")).collect();
    let entity = |tags: &[String]| {
        format!(
            "{{\"id\":1,\"name\":\"e\",\"components\":{{\"Tags\":[{}]}}}}",
            tags.join(",")
        )
    };
    let text = project_text("", &entity(&tags));
    let p = timed("long tag list", || project::load(text.as_bytes()).unwrap());
    let e = timed("long tag list engine", || Engine::new(p, Box::new(NoRules)));
    let w = e.world();
    let last = w.tag(&format!("t{}", n - 1)).unwrap();
    assert!(w.has_tag(Entity(1), last));
    tags.push("\"t17\"".to_string());
    let err = timed("duplicate tag", || {
        load_err(&project_text("", &entity(&tags)))
    });
    assert!(err.contains("duplicate items"), "{err}");

    let mut keys: Vec<String> = (0..n).map(|i| format!("\"k{i}\"")).collect();
    let input = |keys: &[String]| {
        format!(
            ",\"input\":{{\"actions\":{{\"jump\":{{\"keys\":[{}]}}}}}}",
            keys.join(",")
        )
    };
    let text = project_text(&input(&keys), "");
    timed("long key list", || project::load(text.as_bytes()).unwrap());
    keys.push("\"k5\"".to_string());
    let err = timed("duplicate key binding", || {
        load_err(&project_text(&input(&keys), ""))
    });
    assert!(err.contains("duplicate items"), "{err}");
}

#[test]
fn removing_and_teleporting_large_hierarchies_is_linear() {
    let n: u32 = 8_000;
    let entities: Vec<String> = (1..=n)
        .map(|i| {
            let parent = if i > 1 {
                format!(",\"parent\":{}", i - 1)
            } else {
                String::new()
            };
            format!("{{\"id\":{i},\"name\":\"e\"{parent},\"components\":{{\"Transform2D\":{{}}}}}}")
        })
        .collect();
    let mut extra = entities.clone();
    extra.push(format!(
        "{{\"id\":{},\"name\":\"other\",\"components\":{{\"Transform2D\":{{}}}}}}",
        n + 1
    ));
    let p = project::load(project_text("", &extra.join(",")).as_bytes()).unwrap();
    let mut w = World::new(&p);
    w.load_scene(&p, 0);
    timed("teleport chain", || {
        w.teleport2d(Entity(1), Vec2::new(5.0, 5.0))
    });
    timed("despawn chain", || w.despawn(Entity(1)));
    assert_eq!(
        w.entities(),
        [Entity(n + 1)],
        "the whole chain goes, nothing else"
    );
    assert_eq!(w.spawn("next"), Some(Entity(n + 2)));
}

#[test]
fn many_characters_with_many_names_are_put_together_quickly() {
    // Every player moves 64 names in 256 tracks, and only the last few of the
    // 9,000 entities below them have one of those names.
    let track = |i: usize| {
        let name = format!("{}{:03}", "x".repeat(100), i % 64);
        format!("{{\"target\":\"{name}\",\"property\":\"rotation.x\",\"keys\":[[0,0],[1,1]]}}")
    };
    let tracks: Vec<String> = (0..256).map(track).collect();
    let player = format!(
        "\"AnimationPlayer\":{{\"clip\":\"a\",\"blend\":1,\"clips\":{{\"a\":{{\"duration\":1,\"interpolation\":\"smooth\",\"tracks\":[{}]}}}}}}",
        tracks.join(",")
    );
    let players: u32 = 40;
    let mut entities: Vec<String> = (1..=players)
        .map(|i| {
            format!(
                "{{\"id\":{i},\"name\":\"p\",\"components\":{{\"Transform2D\":{{}},{player}}}}}"
            )
        })
        .collect();
    for i in 0..9_000_u32 {
        let name = format!("{}{:03}", "x".repeat(100), 63 + i % 2);
        entities.push(format!(
            "{{\"id\":{},\"parent\":{},\"name\":\"{name}\",\"components\":{{\"Transform2D\":{{}}}}}}",
            players + 1 + i,
            1 + i % players
        ));
    }
    let text = project_text("", &entities.join(","));
    let p = timed("load", || project::load(text.as_bytes()).unwrap());
    let mut e = Engine::new(p, Box::new(NoRules));
    timed("60 steps with a new entity in each", || {
        for i in 0..60 {
            let mut out = String::new();
            let gone = players + 1 + i;
            assert!(e.script_call(
                format!("{{\"op\":\"despawn\",\"id\":{gone}}}").as_bytes(),
                &mut out
            ));
            e.step(RawInput::default());
        }
    });
}

#[test]
fn trigger_pairs_are_capped_and_counted() {
    // 400 coincident triggers overlap in 79,800 pairs.
    let entities: Vec<String> = (1..=400)
        .map(|i| {
            format!(
                "{{\"id\":{i},\"name\":\"t\",\"components\":{{\"Transform2D\":{{\"position\":[10,10]}},\
                 \"Collider2D\":{{\"shape\":\"circle\",\"radius\":4,\"trigger\":true}}}}}}"
            )
        })
        .collect();
    let p = project::load(project_text("", &entities.join(",")).as_bytes()).unwrap();
    let mut e = Engine::new(p, Box::new(NoRules));
    for _ in 0..3 {
        timed("crowded trigger step", || e.step(RawInput::default()));
    }
    assert_eq!(e.world().overlapping_pairs().len(), MAX_TRIGGER_PAIRS);
    assert_eq!(e.world().trigger_overflow_steps, 3);
}

/// As many tiles as a file can hold: thousands of full chunks, in maps that
/// lie on top of each other, with a crowd of characters and triggers in them.
#[test]
fn a_file_full_of_tiles_loads_and_runs() {
    let tiles = "0,".repeat(255) + "0";
    let chunk = |i: usize| format!("{{\"at\":[{},{}],\"tiles\":[{tiles}]}}", i % 32, i / 32);
    let chunks = (0..1024).map(chunk).collect::<Vec<_>>().join(",");
    let map = |id: u32| {
        format!(
            "{{\"id\":{id},\"name\":\"m\",\"components\":{{\"Transform2D\":{{}},\"Tilemap2D\":{{\"atlas\":\"a\",\"chunks\":[{chunks}]}}}}}}"
        )
    };
    let mut entities: Vec<String> = (1..=6).map(map).collect();
    for i in 0..2_000 {
        let what = if i % 2 == 0 {
            "\"Collider2D\":{\"shape\":\"rect\",\"size\":[12,20]},\"CharacterController2D\":{}"
        } else {
            "\"Collider2D\":{\"shape\":\"rect\",\"size\":[9000,9000],\"trigger\":true}"
        };
        entities.push(format!(
            "{{\"id\":{},\"name\":\"c\",\"components\":{{\"Transform2D\":{{\"position\":[{},{}]}},{what}}}}}",
            100 + i,
            i * 4,
            i
        ));
    }
    let asset = r#"{"id":"a","kind":"atlas","source":"builtin:hero","grid":{"cell":[16,16],"columns":4,"frames":4},"bounds":[0,0,16,16]}"#;
    let text = project_text("", &entities.join(",")).replacen(
        "\"scenes\":",
        &format!("\"assets\":[{asset}],\"scenes\":"),
        1,
    );
    assert!(text.len() > 3_000_000, "{} bytes", text.len());
    let p = timed("tiles load", || project::load(text.as_bytes()).unwrap());
    let mut e = timed("tiles engine", || Engine::new(p, Box::new(NoRules)));
    timed("tiles steps", || {
        for _ in 0..3 {
            e.step(RawInput::default());
        }
    });
    let n = timed("tiles packet", || e.build_packet(1.0).unwrap().len());
    assert!(n > 100 * 56, "{n} bytes");
}

/// As many words as a file can hold, each one letter wide and full of game
/// variables, with a font that goes backwards and a pointer that is nowhere
/// near the picture.
#[test]
fn a_file_full_of_words_loads_and_runs() {
    let words = "{a} ".repeat(500);
    let entities: Vec<String> = (1..=1_800)
        .map(|id| {
            let space = if id % 2 == 0 { "screen" } else { "world" };
            let width = [0, 1, 4096][id % 3];
            format!(
                "{{\"id\":{id},\"name\":\"t\",\"components\":{{\"Transform2D\":{{\"scale\":[-1000,0.0001]}},\"Text2D\":{{\"atlas\":\"a\",\"text\":\"{words}\",\"width\":{width},\"space\":\"{space}\",\"align\":\"center\",\"shadow\":\"#000000\",\"speed\":1000}}}}}}"
            )
        })
        .collect();
    let asset = r#"{"id":"a","kind":"atlas","source":"builtin:hero","grid":{"cell":[16,16],"columns":4,"frames":4},"font":{"chars":"aBc ","widths":[0,1,1024,0],"spacing":-64,"lineHeight":1}}"#;
    let input = r#","input":{"pointer":true}"#;
    let text = project_text(input, &entities.join(",")).replacen(
        "\"scenes\":",
        &format!("\"assets\":[{asset}],\"scenes\":"),
        1,
    );
    assert!(text.len() > 3_500_000, "{} bytes", text.len());
    let p = timed("words load", || project::load(text.as_bytes()).unwrap());
    let mut e = timed("words engine", || Engine::new(p, Box::new(NoRules)));
    let long = "abc ".repeat(32);
    let mut out = String::new();
    let set = format!(r#"{{"op":"varSet","key":"a","value":"{long}"}}"#);
    assert!(e.script_call(set.as_bytes(), &mut out), "{out}");
    timed("words steps", || {
        for at in [i32::MIN, -1, i32::MAX] {
            e.step(RawInput {
                pointer: RawPointer::new(at, at, at),
                ..RawInput::default()
            });
        }
    });
    timed("words under the pointer", || {
        for id in 1..=100 {
            let ask = format!(r#"{{"op":"over","id":{id}}}"#);
            assert!(e.script_call(ask.as_bytes(), &mut out), "{out}");
        }
    });
    let n = timed("words packet", || e.build_packet(1.0).unwrap().len());
    assert!(n > 100 * 56, "{n} bytes");
}

/// A game with this story and these entities. The sheet `a` has two frames, the clips `x` and `y` and letters.
fn with_story(steps: &str, entities: &[String]) -> String {
    let asset = r#"{"id":"a","kind":"atlas","source":"builtin:hero","grid":{"cell":[16,16],"columns":4,"frames":2},"clips":{"x":{"frames":[0],"fps":1},"y":{"frames":[1],"fps":1}},"font":{"chars":"ab"}}"#;
    let story = format!(
        r#"{{"characters":[{{"id":"m","name":"{{a}}","atlas":"a"}}],"dialogues":[{{"id":"d","passages":[{{"id":"s","steps":[{steps}]}}]}}]}}"#
    );
    project_text(r#","input":{"pointer":true}"#, &entities.join(",")).replacen(
        "\"scenes\":",
        &format!("\"assets\":[{asset}],\"story\":{story},\"scenes\":"),
        1,
    )
}

/// Stories that go round in circles, in as many players as fit, and one player
/// with thousands of parts whose picture changes in every step.
#[test]
fn dialogues_without_an_end_load_and_run() {
    let when = vec![r#"{"var":"b","gt":1}"#; 63].join(",");
    let circle = format!(
        r#"{{"type":"add","var":"n","value":1e30}},{{"type":"event","name":"e"}},{{"type":"if","when":{{"any":[{when}]}},"then":[]}},{{"type":"go","to":"s"}}"#
    );
    let player = |id: usize, name: &str| {
        format!(
            r#"{{"id":{id},"name":"{name}","components":{{"Transform2D":{{}},"DialoguePlayer":{{"dialogue":"d","freeze":false}}}}}}"#
        )
    };
    let players: Vec<String> = (1..=10_000).map(|id| player(id, "p")).collect();
    let text = with_story(&circle, &players);
    let p = timed("circles load", || project::load(text.as_bytes()).unwrap());
    let mut e = timed("circles engine", || Engine::new(p, Box::new(NoRules)));
    timed("circles steps", || {
        for _ in 0..3 {
            e.step(RawInput::default());
        }
    });
    assert!(e.events().len() <= 10_000, "{} events", e.events().len());

    let flicker = r#"{"type":"background","atlas":"a","clip":"x"},{"type":"show","who":"m","at":"left"},{"type":"wait","seconds":0},
      {"type":"background","atlas":"a","clip":"y"},{"type":"say","who":"m","text":"a b a b"},{"type":"choose","choices":[{"text":"a"}]},{"type":"go","to":"s"}"#;
    let names = [
        "Background",
        "Choice 1",
        "Choice 2",
        "Line",
        "Left",
        "Name",
        "Face",
    ];
    let mut parts = vec![player(1, "p")];
    for id in 2..=10_000 {
        let name = names[id % names.len()];
        parts.push(format!(
            r#"{{"id":{id},"name":"{name}","parent":1,"components":{{"Transform2D":{{"scale":[0,1]}},"SpriteRenderer":{{"atlas":"a","space":"screen"}},"Text2D":{{"atlas":"a","speed":1000}}}}}}"#
        ));
    }
    let text = with_story(flicker, &parts);
    let p = timed("parts load", || project::load(text.as_bytes()).unwrap());
    let mut e = timed("parts engine", || Engine::new(p, Box::new(NoRules)));
    timed("parts steps", || {
        for i in 0..60 {
            e.step(RawInput {
                buttons: i % 2,
                pointer: RawPointer::new(8, 8, i as i32 % 3),
                ..RawInput::default()
            });
        }
    });
    timed("parts packet", || e.build_packet(1.0).unwrap().len());
}
