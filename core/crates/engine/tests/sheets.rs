//! Sheets: frames cut by a grid or by hand, pivots for each frame, clips that
//! belong to the sheet, clips that play there and back and clips that name
//! the next one.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use retro32_engine::input::RawInput;
use retro32_engine::{Engine, Entity, Event, NoRules, project};
use std::rc::Rc;

fn try_load(asset: &str, entities: &str) -> Result<project::Project, String> {
    let text = format!(
        r#"{{ "schemaVersion": 1, "engineVersion": "0.1.0", "id": "test", "name": "t", "kind": "2d",
        "settings": {{ "simulation": {{ "fixedStepHz": 60, "seed": 3 }}, "render2d": {{ "virtualWidth": 320, "virtualHeight": 224, "displayAspect": "square" }} }},
        "assets": [{{ "id": "hero", "kind": "atlas", "source": "builtin:hero", {asset} }}],
        "scenes": [{{ "id": "main", "name": "Main", "entities": [{entities}] }}], "entryScene": "main" }}"#
    );
    project::load(text.as_bytes()).map_err(|e| e.to_string())
}

fn engine(asset: &str, entities: &str) -> Engine {
    let p = try_load(asset, entities).unwrap_or_else(|e| panic!("{e}"));
    Engine::new(p, Box::new(NoRules))
}

const GRID: &str = r#""grid": { "cell": [32, 32], "columns": 4, "frames": 4 }"#;

fn sprite(id: u32, more: &str) -> String {
    format!(
        r#"{{ "id": {id}, "name": "e{id}", "components": {{ "Transform2D": {{ "position": [100, 100] }}, {more} }} }}"#
    )
}

/// Steps the engine `n` times; the frame shown and the events after each step.
fn play(e: &mut Engine, id: u32, n: usize) -> (Vec<u32>, Vec<String>) {
    let mut frames = Vec::new();
    let mut events = Vec::new();
    for i in 0..n {
        e.step(RawInput::default());
        frames.push(e.world().sprite.get(Entity(id)).unwrap().frame);
        for ev in e.events() {
            let text = match ev {
                Event::Marker(_, m) => e.project().marker_name(*m).unwrap().to_string(),
                Event::SpriteFinished(_) => "sprite finished".to_string(),
                Event::AnimationFinished(_) => "animation finished".to_string(),
                _ => continue,
            };
            events.push(format!("{i} {text}"));
        }
    }
    (frames, events)
}

fn current(e: &Engine, id: u32) -> String {
    let a = e.world().sprite_animator.get(Entity(id)).unwrap();
    a.current().unwrap().name.clone()
}

#[test]
fn animators_play_the_clips_of_their_sheet_and_their_own_first() {
    let asset = format!(
        r#"{GRID}, "clips": {{ "idle": {{ "frames": [0], "fps": 10 }}, "walk": {{ "frames": [1, 2], "fps": 60 }} }}"#
    );
    let on_sheet = r#""SpriteRenderer": { "atlas": "hero" }, "SpriteAnimator": { "clip": "walk" }"#;
    let own = r#""SpriteRenderer": { "atlas": "hero" }, "SpriteAnimator": { "clip": "walk", "clips": { "walk": { "frames": [3], "fps": 10 } } }"#;
    let entities = [sprite(1, on_sheet), sprite(2, own), sprite(3, on_sheet)].join(",");
    let mut e = engine(&asset, &entities);
    let (frames, _) = play(&mut e, 1, 4);
    assert_eq!(frames, [2, 1, 2, 1], "the sheet's walk");
    assert_eq!(
        e.world().sprite.get(Entity(2)).unwrap().frame,
        3,
        "its own walk"
    );
    // Everything on the sheet reads one list: a small file cannot be made to
    // take a copy of 64 clips for each of 10,000 entities.
    let w = e.world();
    let lists: Vec<_> = [1, 2, 3]
        .iter()
        .map(|&i| {
            w.sprite_animator
                .get(Entity(i))
                .unwrap()
                .sheet_clips
                .clone()
        })
        .collect();
    assert!(Rc::ptr_eq(&lists[0], &lists[1]) && Rc::ptr_eq(&lists[0], &lists[2]));
    // The own clip hides the sheet's clip of the same name, and only that one.
    let a = w.sprite_animator.get(Entity(2)).unwrap();
    assert_eq!(
        (a.find("walk"), a.find("idle"), a.find("run")),
        (Some(0), Some(1), None)
    );
}

#[test]
fn a_clip_plays_there_and_back() {
    let asset = format!(
        r#"{GRID}, "clips": {{ "sway": {{ "frames": [0, 1, 2, 3], "fps": 60, "loop": "pingpong",
            "events": [{{ "frame": 0, "name": "left" }}, {{ "frame": 2, "name": "a" }}, {{ "frame": 2, "name": "b" }}, {{ "frame": 3, "name": "right" }}] }} }}"#
    );
    let mut e = engine(
        &asset,
        &sprite(
            1,
            r#""SpriteRenderer": { "atlas": "hero" }, "SpriteAnimator": { "clip": "sway" }"#,
        ),
    );
    let (frames, events) = play(&mut e, 1, 12);
    assert_eq!(frames, [1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0]);
    assert_eq!(
        events,
        [
            "0 left", "1 a", "1 b", "2 right", "3 a", "3 b", "5 left", "7 a", "7 b", "8 right",
            "9 a", "9 b", "11 left"
        ],
        "events in the middle fire both ways, those at the ends once"
    );
}

#[test]
fn keyframes_play_there_and_back() {
    let entity = sprite(
        1,
        r#""SpriteRenderer": { "atlas": "hero" }, "AnimationPlayer": { "clip": "slide", "clips": { "slide": { "duration": 0.5, "loop": "pingpong",
            "tracks": [{ "property": "position.x", "keys": [[0, 0], [0.25, 10], [0.5, 40]] }], "events": [{ "time": 0.25, "name": "mid" }] } } }"#,
    );
    let mut e = engine(GRID, &entity);
    let x = |e: &Engine| e.world().world_transform2d(Entity(1)).unwrap().position.x - 100.0;
    let mut seen = Vec::new();
    let mut mids = 0;
    for i in 1..=60 {
        e.step(RawInput::default());
        mids += e.events().len();
        if i % 15 == 0 {
            seen.push((x(&e) * 100.0).round() / 100.0);
        }
    }
    assert_eq!(seen, [10.0, 40.0, 10.0, 0.0], "out and back in one second");
    assert_eq!(mids, 2, "the event in the middle fires on both ways");
}

#[test]
fn a_clip_that_plays_once_hands_over_to_the_next() {
    let asset = format!(
        r#"{GRID}, "clips": {{ "hit": {{ "frames": [2, 3], "fps": 60, "loop": false, "next": "idle" }},
            "idle": {{ "frames": [0, 1], "fps": 60, "events": [{{ "frame": 0, "name": "rest" }}] }} }}"#
    );
    let mut e = engine(
        &asset,
        &sprite(
            1,
            r#""SpriteRenderer": { "atlas": "hero" }, "SpriteAnimator": { "clip": "hit" }"#,
        ),
    );
    assert_eq!(e.world().sprite.get(Entity(1)).unwrap().frame, 2);
    let (frames, events) = play(&mut e, 1, 5);
    // Step 0 shows the last frame and finishes in the step after it.
    assert_eq!(frames, [3, 3, 1, 0, 1]);
    assert_eq!(events, ["1 sprite finished", "2 rest", "3 rest"]);
    assert_eq!(current(&e, 1), "idle");
    assert!(!e.world().sprite_animator.get(Entity(1)).unwrap().finished);
}

/// Source rectangle and pivot of the only sprite of the frame packet.
fn drawn(e: &mut Engine) -> ([u16; 4], [f32; 2]) {
    let p = e.build_packet(1.0).unwrap().to_vec();
    let u32_at = |at: usize| u32::from_le_bytes(p[at..at + 4].try_into().unwrap());
    let u16_at = |at: usize| u16::from_le_bytes(p[at..at + 2].try_into().unwrap());
    let f32_at = |at: usize| f32::from_le_bytes(p[at..at + 4].try_into().unwrap());
    // Packet header 32 bytes, pass descriptor 32 bytes, payload offset at 24.
    let sprite = u32_at(32 + 24) as usize + 32;
    (
        [4, 6, 8, 10].map(|o| u16_at(sprite + o)),
        [f32_at(sprite + 32), f32_at(sprite + 36)],
    )
}

#[test]
fn frames_cut_by_hand_have_their_own_size_and_pivot() {
    let asset = r#""rects": [[0, 0, 32, 32], [40, 2, 16, 20], [64, 0, 10, 30]], "frameData": [{ "frame": 2, "pivot": [3, 4] }]"#;
    let at = |frame: u32, more: &str| {
        let mut e = engine(
            asset,
            &sprite(
                1,
                &format!(r#""SpriteRenderer": {{ "atlas": "hero", "frame": {frame} {more} }}"#),
            ),
        );
        drawn(&mut e)
    };
    // The project's default pivot (bottom centre) follows each frame's size.
    assert_eq!(at(0, ""), ([0, 0, 32, 32], [16.0, 32.0]));
    assert_eq!(at(1, ""), ([40, 2, 16, 20], [8.0, 20.0]));
    assert_eq!(at(2, ""), ([64, 0, 10, 30], [3.0, 4.0]));
    // A pivot on the sprite wins.
    assert_eq!(at(2, r#", "pivot": [1, 2]"#).1, [1.0, 2.0]);
}

#[test]
fn the_pivot_follows_the_animation() {
    let asset = format!(
        r#"{GRID}, "pivot": [16, 31], "frameData": [{{ "frame": 1, "pivot": [10, 31] }}, {{ "frame": 3, "pivot": [20, 31] }}],
           "clips": {{ "walk": {{ "frames": [0, 1, 2, 3], "fps": 60 }} }}"#
    );
    let mut e = engine(
        &asset,
        &sprite(
            1,
            r#""SpriteRenderer": { "atlas": "hero" }, "SpriteAnimator": { "clip": "walk" }"#,
        ),
    );
    let mut xs = vec![drawn(&mut e).1[0]];
    for _ in 0..4 {
        e.step(RawInput::default());
        xs.push(drawn(&mut e).1[0]);
    }
    assert_eq!(xs, [16.0, 10.0, 16.0, 20.0, 16.0]);
}

#[test]
fn sheets_that_make_no_sense_are_refused_with_a_reason() {
    let clip = |c: &str| format!(r#"{GRID}, "clips": {{ "a": {c} }}"#);
    let cases = [
        (
            String::from(r#""pivot": [1, 1]"#),
            "must have required property 'grid' or 'rects'",
        ),
        (
            format!(r#"{GRID}, "rects": [[0, 0, 8, 8]]"#),
            "must NOT have both grid and rects",
        ),
        (
            String::from(r#""rects": []"#),
            "must have 1 to 4096 rectangles",
        ),
        (
            String::from(r#""rects": [[4000, 0, 97, 8]]"#),
            "beyond 4096x4096",
        ),
        (
            String::from(r#""rects": [[0, 0, 0, 8]]"#),
            "/assets/0/rects/0/2",
        ),
        (
            format!(r#"{GRID}, "frameData": [{{ "frame": 4 }}]"#),
            "/frameData/0/frame",
        ),
        (
            format!(r#"{GRID}, "frameData": [{{ "frame": 1 }}, {{ "frame": 1 }}]"#),
            "frames must increase",
        ),
        (
            format!(r#"{GRID}, "bounds": [0, 0, 0, 8]"#),
            "at least 0.01",
        ),
        (clip(r#"{ "frames": [4], "fps": 1 }"#), "/clips/a/frames/0"),
        (
            clip(r#"{ "frames": [0], "fps": 1, "loop": "bounce" }"#),
            "must be true, false or",
        ),
        (
            clip(r#"{ "frames": [0], "fps": 1, "next": "a" }"#),
            "only a clip that plays once",
        ),
        (
            clip(r#"{ "frames": [0], "fps": 1, "loop": false, "next": "b" }"#),
            "/clips/a/next: clip \"b\" does not exist",
        ),
    ];
    for (asset, want) in cases {
        let got = try_load(&asset, "").expect_err(&asset);
        assert!(got.contains(want), "{asset}\n got: {got}\nwant: {want}");
    }
    // Without clips anywhere there is nothing to play.
    let e = sprite(
        1,
        r#""SpriteRenderer": { "atlas": "hero" }, "SpriteAnimator": { "clip": "walk" }"#,
    );
    let got = try_load(GRID, &e).unwrap_err();
    assert!(got.contains("clip \"walk\" does not exist"), "{got}");
}
