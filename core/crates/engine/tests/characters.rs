//! Characters: bones are entities, one clip of the character moves all of
//! them by their names, and one clip turns into the next.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use retro32_engine::anim::{sample, sample_smooth, sample_step};
use retro32_engine::input::RawInput;
use retro32_engine::{Engine, Entity, NoRules, project, script};

fn try_load(assets: &str, entities: &str) -> Result<project::Project, String> {
    let text = format!(
        r#"{{ "schemaVersion": 1, "engineVersion": "0.1.0", "id": "test", "name": "t", "kind": "3d",
        "settings": {{ "simulation": {{ "fixedStepHz": 60, "seed": 3 }}, "render3d": "authentic-3d-retro" }},
        "assets": [{assets}],
        "scenes": [{{ "id": "main", "name": "Main", "entities": [{entities}] }}], "entryScene": "main" }}"#
    );
    project::load(text.as_bytes()).map_err(|e| e.to_string())
}

fn engine(entities: &str) -> Engine {
    let p = try_load("", entities).unwrap_or_else(|e| panic!("{e}"));
    Engine::new(p, Box::new(NoRules))
}

fn bone(id: u32, parent: u32, name: &str, at: [f32; 3]) -> String {
    let [x, y, z] = at;
    format!(
        r#"{{ "id": {id}, "parent": {parent}, "name": "{name}", "components": {{ "Transform3D": {{ "position": [{x}, {y}, {z}] }}, "Bone": {{ "tip": [0, -0.5, 0] }} }} }}"#
    )
}

/// The root of a character with these clips, and what else its player says.
fn root(id: u32, clips: &str, more: &str) -> String {
    format!(
        r#"{{ "id": {id}, "name": "Hero {id}", "components": {{ "Transform3D": {{ "position": [0, 0, 0] }}, "AnimationPlayer": {{ "clips": {{ {clips} }}, {more} }} }} }}"#
    )
}

fn turn(target: &str, property: &str, to: f32) -> String {
    format!(r#"{{ "target": "{target}", "property": "{property}", "keys": [[0, 0], [1, {to}]] }}"#)
}

/// A leg that hangs from a hip one metre above the ground, and the foot.
fn leg() -> String {
    [
        bone(2, 1, "Thigh", [0.0, 1.0, 0.0]),
        bone(3, 2, "Shin", [0.0, -0.5, 0.0]),
        bone(4, 3, "Foot", [0.0, -0.5, 0.0]),
    ]
    .join(",")
}

fn at(e: &Engine, id: u32) -> [f32; 3] {
    e.world()
        .world_transform3d(Entity(id))
        .unwrap()
        .position
        .to_array()
}

fn near(a: [f32; 3], b: [f32; 3]) -> bool {
    a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1e-5)
}

fn run(e: &mut Engine, steps: usize) {
    for _ in 0..steps {
        e.step(RawInput::default());
    }
}

/// Asks for something as a script does.
fn ask(e: &mut Engine, request: &str) -> String {
    let mut reply = String::new();
    assert!(e.script_call(request.as_bytes(), &mut reply), "{reply}");
    reply
}

fn play(e: &mut Engine, clip: &str, keep: bool) -> bool {
    let request =
        format!(r#"{{ "op": "playAnimation", "id": 1, "clip": "{clip}", "keep": {keep} }}"#);
    ask(e, &request) == r#"{"v":true}"#
}

fn remove(e: &mut Engine, id: u32) {
    ask(e, &format!(r#"{{ "op": "despawn", "id": {id} }}"#));
}

const QUARTER: f32 = core::f32::consts::FRAC_PI_2;

#[test]
fn a_clip_for_one_bone_plays_over_the_other() {
    let clips = format!(
        r#""walk": {{ "duration": 1, "tracks": [{}, {}] }},
           "kick": {{ "duration": 1, "loop": false, "over": "Shin", "tracks": [{}, {}] }}"#,
        turn("Thigh", "rotation.x", 0.0),
        turn("Shin", "rotation.x", 0.0),
        turn("Thigh", "rotation.x", QUARTER),
        turn("Shin", "rotation.x", QUARTER)
    );
    let mut e = engine(&[root(1, &clips, r#""clip": "walk""#), leg()].join(","));
    let stop = r#"{ "op": "stopAnimation", "id": 1, "clip": "kick" }"#;
    assert_eq!(ask(&mut e, stop), r#"{"v":false}"#);
    assert!(play(&mut e, "kick", true));
    run(&mut e, 30);
    assert!(
        play(&mut e, "kick", true),
        "it goes on, and does not begin again"
    );
    assert_eq!(
        ask(&mut e, r#"{ "op": "clip", "id": 1 }"#),
        r#"{"v":"walk"}"#
    );
    run(&mut e, 29);
    // The thigh does what the walk says; the shin points forward.
    assert!(near(at(&e, 3), [0.0, 0.5, 0.0]), "{:?}", at(&e, 3));
    let foot = at(&e, 4);
    assert!(foot[2] < -0.45 && foot[1] > 0.45, "{foot:?}");
    run(&mut e, 3);
    let p = e.world().animation.get(Entity(1)).unwrap();
    assert!(p.layers.is_empty() && p.playing, "it ends by itself");
}

#[test]
fn one_clip_turns_every_bone_and_what_hangs_from_it() {
    let clip = format!(
        r#""kick": {{ "duration": 1, "loop": false, "tracks": [{}, {}] }}"#,
        turn("Thigh", "rotation.x", QUARTER),
        turn("Shin", "rotation.x", -QUARTER)
    );
    let mut e = engine(&[root(1, &clip, r#""clip": "kick""#), leg()].join(","));
    assert!(near(at(&e, 3), [0.0, 0.5, 0.0]), "the leg hangs down");
    assert!(near(at(&e, 4), [0.0, 0.0, 0.0]));
    run(&mut e, 60);
    // Turned a quarter about +x, a leg points forward, which is -z. The knee is
    // bent back by as much, so the shin hangs down again.
    assert!(near(at(&e, 3), [0.0, 1.0, -0.5]), "{:?}", at(&e, 3));
    assert!(near(at(&e, 4), [0.0, 0.5, -0.5]), "{:?}", at(&e, 4));
    // Nothing was written into the bones themselves.
    let own = e.world().transform3d.get(Entity(3)).unwrap();
    assert_eq!(own.position.to_array(), [0.0, -0.5, 0.0]);
    assert_eq!(own.rotation.w, 1.0);
}

#[test]
fn a_bone_is_rolled_then_pitched_then_turned() {
    let foot = |tracks: &[(&str, f32)]| {
        let tracks: Vec<_> = tracks
            .iter()
            .map(|(p, v)| {
                format!(r#"{{ "target": "Thigh", "property": "{p}", "keys": [[0, {v}]] }}"#)
            })
            .collect();
        let clip = format!(
            r#""pose": {{ "duration": 1, "tracks": [{}] }}"#,
            tracks.join(",")
        );
        let e = engine(&[root(1, &clip, r#""clip": "pose""#), leg()].join(","));
        let p = at(&e, 4);
        [p[0], p[1] - 1.0, p[2]]
    };
    assert!(near(foot(&[("rotation.x", QUARTER)]), [0.0, 0.0, -1.0]));
    assert!(near(foot(&[("rotation.z", QUARTER)]), [1.0, 0.0, 0.0]));
    // Forward, and then a quarter to the left.
    let both = [("rotation.x", QUARTER), ("rotation.y", QUARTER)];
    assert!(near(foot(&both), [-1.0, 0.0, 0.0]));
    assert_eq!(foot(&both), foot(&[both[0], ("yaw", QUARTER)]));
    // To the side; the pitch turns about the way the leg points now; then forward.
    let all = [
        ("rotation.z", QUARTER),
        ("rotation.x", QUARTER),
        ("rotation.y", QUARTER),
    ];
    assert!(near(foot(&all), [0.0, 0.0, -1.0]));
    // The order of the tracks in the file does not matter.
    assert_eq!(foot(&all), foot(&[all[2], all[0], all[1]]));
}

#[test]
fn position_and_scale_can_be_moved_along_each_axis() {
    let clip = r#""squash": { "duration": 1, "tracks": [
        { "target": "Thigh", "property": "position.x", "keys": [[0, 2]] },
        { "target": "Thigh", "property": "scale.y", "keys": [[0, 0.5]] },
        { "target": "Thigh", "property": "scale", "keys": [[0, 3]] },
        { "property": "position.y", "keys": [[0, 10]] }] }"#;
    let e = engine(&[root(1, clip, r#""clip": "squash""#), leg()].join(","));
    // The root is lifted by 10, the hip goes 2 to the side, and the leg below it is 1.5 times as long.
    assert!(near(at(&e, 2), [2.0, 11.0, 0.0]), "{:?}", at(&e, 2));
    assert!(near(at(&e, 4), [2.0, 9.5, 0.0]), "{:?}", at(&e, 4));
    let thigh = e.world().world_transform3d(Entity(2)).unwrap();
    assert_eq!(thigh.scale.to_array(), [3.0, 1.5, 3.0]);
}

#[test]
fn a_name_means_the_nearest_entity_that_has_it_and_never_one_of_another_character() {
    let nod = |to: f32| {
        format!(
            r#""nod": {{ "duration": 1, "tracks": [{{ "target": "Head", "property": "position.z", "keys": [[0, {to}]] }}, {{ "target": "Nobody", "property": "scale", "keys": [[0, 9]] }}] }}"#
        )
    };
    let rider = root(10, &nod(-7.0), r#""clip": "nod""#)
        .replace(r#""name": "Hero 10""#, r#""parent": 2, "name": "Rider""#);
    let horse = [
        root(1, &nod(-1.0), r#""clip": "nod""#),
        bone(2, 1, "Back", [0.0, 0.0, 0.0]),
        // The one with the lower ID is deeper in the tree.
        bone(3, 2, "Head", [0.0, 0.0, 0.0]),
        bone(4, 1, "Head", [0.0, 0.0, 0.0]),
        rider,
        bone(11, 10, "Head", [0.0, 0.0, 0.0]),
    ]
    .join(",");
    let e = engine(&horse);
    assert_eq!(at(&e, 4), [0.0, 0.0, -1.0], "the head next to the root");
    assert_eq!(
        at(&e, 3),
        [0.0, 0.0, 0.0],
        "the one deeper down is left alone"
    );
    assert_eq!(
        at(&e, 11),
        [0.0, 0.0, -7.0],
        "the rider nods for themselves"
    );
}

#[test]
fn when_a_bone_is_gone_its_name_finds_the_next_one_or_nobody() {
    let clip = r#""nod": { "duration": 1, "tracks": [{ "target": "Head", "property": "position.y", "keys": [[0, 1]] }] }"#;
    let mut e = engine(
        &[
            root(1, clip, r#""clip": "nod""#),
            bone(2, 1, "Head", [0.0, 0.0, 0.0]),
            bone(3, 1, "Neck", [0.0, 0.0, 0.0]),
            bone(4, 3, "Head", [0.0, 0.0, 0.0]),
        ]
        .join(","),
    );
    assert_eq!((at(&e, 2)[1], at(&e, 4)[1]), (1.0, 0.0));
    remove(&mut e, 2);
    run(&mut e, 1);
    assert_eq!(at(&e, 4)[1], 1.0);
    remove(&mut e, 3);
    run(&mut e, 2);
    assert!(!e.world().is_alive(Entity(4)));
}

/// Two clips that hold the foot 0 and 1 metres to the side, one that goes on
/// from 1 to 3, and one that ends in the first.
const SIDES: &str = r#""left": { "duration": 1, "tracks": [{ "target": "Foot", "property": "position.x", "keys": [[0, 0]] }] },
    "right": { "duration": 1, "tracks": [{ "target": "Foot", "property": "position.x", "keys": [[0, 1]] }] },
    "walk": { "duration": 1, "tracks": [{ "target": "Foot", "property": "position.x", "keys": [[0, 1], [1, 3]] }] },
    "hop": { "duration": 0.1, "loop": false, "next": "left", "tracks": [{ "target": "Foot", "property": "position.x", "keys": [[0, 1]] }] }"#;

fn side(more: &str) -> Engine {
    engine(&[root(1, SIDES, more), leg()].join(","))
}

#[test]
fn a_clip_turns_into_the_next_one_without_a_jump() {
    let mut e = side(r#""clip": "left", "blend": 0.5"#);
    assert_eq!(at(&e, 4)[0], 0.0, "a game does not begin with a blend");
    assert!(play(&mut e, "right", true));
    let mut path = vec![at(&e, 4)[0]];
    for _ in 0..40 {
        run(&mut e, 1);
        path.push(at(&e, 4)[0]);
    }
    assert!(
        path.windows(2).all(|w| w[0] <= w[1] && w[1] - w[0] < 0.06),
        "{path:?}"
    );
    // 30 steps are half a second: half of the way after 15 of them, slow at both ends.
    assert!((path[15] - 0.5).abs() < 1e-3, "{}", path[15]);
    assert!(path[2] < 0.02 && path[28] > 0.98 && path[28] < 1.0);
    assert!(path[30..].iter().all(|&x| x == 1.0), "{path:?}");
}

#[test]
fn a_blend_that_is_interrupted_goes_on_from_where_it_was() {
    let mut e = side(r#""clip": "left", "blend": 0.5"#);
    play(&mut e, "right", true);
    run(&mut e, 15);
    let half = at(&e, 4)[0];
    play(&mut e, "left", true);
    run(&mut e, 1);
    let next = at(&e, 4)[0];
    assert!(half > 0.4 && (next - half).abs() < 0.02, "{half} {next}");
    run(&mut e, 30);
    assert_eq!(at(&e, 4)[0], 0.0);
}

#[test]
fn a_clip_that_follows_another_one_is_blended_too() {
    let mut e = side(r#""clip": "hop", "blend": 0.2"#);
    run(&mut e, 6);
    let start = at(&e, 4)[0];
    assert_eq!(start, 1.0, "the hop is over and the next one starts");
    run(&mut e, 6);
    let x = at(&e, 4)[0];
    assert!(x > 0.3 && x < 0.7, "{x}");
    run(&mut e, 7);
    assert_eq!(at(&e, 4)[0], 0.0);
}

#[test]
fn without_a_blend_the_next_clip_is_there_at_once() {
    let mut e = side(r#""clip": "left""#);
    play(&mut e, "right", true);
    run(&mut e, 1);
    assert_eq!(at(&e, 4)[0], 1.0);
}

#[test]
fn a_clip_that_plays_already_goes_on_unless_it_is_started_again() {
    let mut e = side(r#""clip": "walk""#);
    let time = |e: &Engine| e.world().animation.get(Entity(1)).unwrap().time;
    run(&mut e, 30);
    assert!(play(&mut e, "walk", true));
    run(&mut e, 1);
    assert!((time(&e) - 31.0 / 60.0).abs() < 1e-4);
    assert!(play(&mut e, "walk", false));
    run(&mut e, 1);
    assert!((time(&e) - 1.0 / 60.0).abs() < 1e-6);
    assert!(!play(&mut e, "swim", true));
}

#[test]
fn a_player_can_be_fast_slow_or_stopped() {
    let x = |speed: &str| {
        let mut e = side(&format!(r#""clip": "walk", "speed": {speed}"#));
        run(&mut e, 15);
        at(&e, 4)[0]
    };
    assert!((x("1") - 1.5).abs() < 1e-4);
    assert!((x("2") - 2.0).abs() < 1e-4);
    assert!((x("0.5") - 1.25).abs() < 1e-4);
    assert_eq!(x("0"), 1.0);
}

#[test]
fn the_state_of_a_blend_is_part_of_the_hash() {
    let hash = |steps: usize| {
        let mut e = side(r#""clip": "left", "blend": 0.5"#);
        run(&mut e, steps);
        play(&mut e, "right", true);
        run(&mut e, 40);
        e.state_hash()
    };
    // The same clip and time, but no longer ago than the blend takes, or longer.
    assert_eq!(hash(3), hash(3));
    let still = |blend: &str| side(&format!(r#""clip": "left", "blend": {blend}"#)).state_hash();
    assert_ne!(still("0.5"), still("0.25"));
}

#[test]
fn a_smooth_track_goes_through_its_keys_and_never_beyond_them() {
    let keys = [
        (0.0, 0.0),
        (0.2, 1.0),
        (0.3, 1.0),
        (0.7, -2.0),
        (0.8, 0.5),
        (1.0, 0.0),
    ];
    for round in [None, Some(1.0)] {
        for &(t, v) in &keys {
            assert!((sample_smooth(&keys, t, round) - v).abs() < 1e-6);
        }
        for w in keys.windows(2) {
            let ((t0, v0), (t1, v1)) = (w[0], w[1]);
            let mut last = v0;
            for i in 0..=100 {
                let v = sample_smooth(&keys, t0 + (t1 - t0) * i as f32 / 100.0, round);
                assert!(v >= v0.min(v1) && v <= v0.max(v1), "{v} at {i}");
                // On the way from one key to the next it does not turn back.
                assert!((v - last) * (v1 - v0) >= -1e-5, "{last} {v}");
                last = v;
            }
        }
    }
}

#[test]
fn a_smooth_track_has_no_corners_not_even_where_a_loop_begins_again() {
    let keys = [
        (0.0, 0.0),
        (0.25, 1.0),
        (0.5, 0.0),
        (0.75, -1.0),
        (1.0, 0.0),
    ];
    let slope = |t: f32, round| {
        let d = 1.0 / 1024.0;
        let (a, b) = (t.rem_euclid(1.0), (t + d).rem_euclid(1.0));
        (sample_smooth(&keys, if b == 0.0 { 1.0 } else { b }, round)
            - sample_smooth(&keys, a, round))
            / d
    };
    // Just before and just after each key.
    for t in [0.25, 0.5, 0.75, 1.0] {
        let (before, after) = (slope(t - 1.0 / 1024.0, Some(1.0)), slope(t, Some(1.0)));
        assert!((before - after).abs() < 0.2, "{before} {after} at {t}");
    }
    // It rises by 4 a second before the seam and after it, so by 4 on it.
    let seam = slope(0.0, Some(1.0));
    assert!((seam - 4.0).abs() < 0.05, "{seam}");
    assert!(
        slope(0.0, None) < 0.1,
        "a clip that plays once begins slowly"
    );
    // By hand, a quarter of the way up: 3/16 - 2/64 of it when it begins at
    // rest, and 9/64 more when it comes from below with a slope of 4.
    assert_eq!(sample(&keys, 0.0625), 0.25);
    assert_eq!(sample_smooth(&keys, 0.0625, None), 0.15625);
    assert_eq!(sample_smooth(&keys, 0.0625, Some(1.0)), 0.296875);
}

#[test]
fn a_step_track_holds_every_key_until_the_next_one() {
    let keys = [(0.25, 1.0), (0.5, 2.0)];
    let got: Vec<_> = [0.0, 0.25, 0.49, 0.5, 9.0]
        .iter()
        .map(|&t| sample_step(&keys, t))
        .collect();
    assert_eq!(got, [1.0, 1.0, 1.0, 2.0, 2.0]);
    assert_eq!(sample_step(&[], 1.0), 0.0);
    let clip = r#""tick": { "duration": 1, "interpolation": "step", "tracks": [{ "property": "position.y", "keys": [[0, 0], [0.5, 4], [1, 0]] }] }"#;
    let mut e = engine(&root(1, clip, r#""clip": "tick""#));
    run(&mut e, 29);
    assert_eq!(at(&e, 1)[1], 0.0);
    run(&mut e, 2);
    assert_eq!(at(&e, 1)[1], 4.0);
}

#[test]
fn curves_stay_finite_whatever_the_keys_are() {
    let big = f32::MAX;
    for keys in [
        [(0.0, -big), (1.0e-38, big), (0.5, -big), (1.0, -big)],
        [(0.0, 0.0), (1.0e-45, big), (2.0e-45, 0.0), (1.0, 0.0)],
        [
            (0.0, 1.0e-45),
            (0.1, 2.0e-45),
            (0.2, 3.0e-45),
            (1.0, 1.0e-45),
        ],
    ] {
        for round in [None, Some(1.0)] {
            for i in 0..=50 {
                for t in [i as f32 / 50.0, i as f32 * 1.0e-39] {
                    let v = sample_smooth(&keys, t, round);
                    assert!(v.is_finite(), "{keys:?} at {t}: {v}");
                }
            }
        }
    }
}

#[test]
fn what_is_wrong_with_a_character_is_said() {
    let track = r#""tracks": [{ "target": "Head", "property": "rotation.x", "keys": [[0, 0]] }]"#;
    let clip = |c: &str| {
        root(
            1,
            &format!(r#""a": {{ "duration": 1, {c} }}"#),
            r#""clip": "a""#,
        )
    };
    let err = |assets: &str, entities: &str| try_load(assets, entities).unwrap_err();
    let refused = [
        (clip(&track.replace("rotation.x", "rotation.w")), "must be one of \"position.x\""),
        (clip(&track.replace("\"Head\"", "\"\"")), "must be a string of 1 to 128 characters"),
        (clip(&track.replace("\"Head\"", "7")), "must be string"),
        (clip(&format!(r#""interpolation": "wavy", {track}"#)), "must be one of \"linear\", \"smooth\", \"step\""),
        (root(1, &format!(r#""a": {{ "duration": 1, {track} }}"#), r#""clip": "a", "speed": -1"#), "/speed"),
        (root(1, &format!(r#""a": {{ "duration": 1, {track} }}"#), r#""clip": "a", "blend": 11"#), "/blend"),
        (r#"{ "id": 1, "name": "b", "components": { "Bone": {} } }"#.to_string(), "Bone needs Transform3D"),
        (r#"{ "id": 1, "name": "b", "components": { "Transform2D": {}, "Bone": {} } }"#.to_string(), "Bone needs Transform3D"),
        (r#"{ "id": 1, "name": "b", "components": { "Transform3D": {}, "Bone": { "tip": [0, 1] } } }"#.to_string(), "must have exactly 3 items"),
    ];
    for (entities, want) in &refused {
        let got = err("", entities);
        assert!(got.contains(want), "{got}\nand not {want}");
    }
    let many = |n: usize| {
        let tracks: Vec<_> = (0..n)
            .map(|i| format!(r#"{{ "target": "b{i}", "property": "scale", "keys": [[0, 1]] }}"#))
            .collect();
        clip(&format!(r#""tracks": [{}]"#, tracks.join(",")))
    };
    assert!(try_load("", &many(256)).is_ok());
    assert!(err("", &many(257)).contains("must move at most 256 other entities"));
    let same: Vec<_> = (0..1025)
        .map(|_| r#"{ "property": "scale", "keys": [[0, 1]] }"#)
        .collect();
    assert!(
        err("", &clip(&format!(r#""tracks": [{}]"#, same.join(","))))
            .contains("must have 1 to 1024 tracks")
    );
}

#[test]
fn a_mesh_may_say_how_it_is_shaped_and_nothing_else_may() {
    let mesh = |shape: &str| {
        format!(
            r#"{{ "id": "arm", "kind": "mesh", "source": "builtin:cylinder", "shape": {shape} }}"#
        )
    };
    let full = r##"{ "size": [0.2, 0.6, 0.2], "segments": 6, "taper": [0.7, 0.7], "smooth": true, "colors": ["#ffffff", "#80808080"] }"##;
    assert!(try_load(&mesh(full), "").is_ok());
    assert!(try_load(&mesh("{}"), "").is_ok());
    for (shape, want) in [
        (r#"{ "size": [0, 1, 1] }"#, "/shape/size"),
        (r#"{ "size": [1, 1] }"#, "must have exactly 3 items"),
        (r#"{ "segments": 2 }"#, "/shape/segments"),
        (r#"{ "segments": 33 }"#, "/shape/segments"),
        (r#"{ "segments": 6.5 }"#, "/shape/segments"),
        (r#"{ "taper": 0.5 }"#, "/shape/taper"),
        (r#"{ "taper": [-1, 0] }"#, "/shape/taper"),
        (r#"{ "smooth": 1 }"#, "/shape/smooth"),
        (r#"{ "colors": [] }"#, "must have 1 or 2 items"),
        (r#"{ "colors": ["red"] }"#, "/shape/colors/0"),
        (r#"{ "holes": 3 }"#, "holes"),
        ("7", "/shape"),
    ] {
        let got = try_load(&mesh(shape), "").unwrap_err();
        assert!(got.contains(want), "{got}\nand not {want}");
    }
    let texture = r#"{ "id": "t", "kind": "texture", "source": "builtin:crate", "shape": {} }"#;
    assert!(
        try_load(texture, "")
            .unwrap_err()
            .contains("only meshes have a shape")
    );
}

#[test]
fn scripts_find_a_bone_by_its_name_and_steer_the_player() {
    let mut e = engine(
        &[
            root(1, SIDES, r#""clip": "walk""#),
            leg(),
            root(5, SIDES, r#""clip": "left""#),
            bone(6, 5, "Knee", [0.0, 0.0, 0.0]),
            bone(8, 6, "Foot", [0.0, 0.0, 0.0]),
            bone(9, 5, "Foot", [0.0, 0.0, 0.0]),
            bone(7, 6, "Foot", [0.0, 0.0, 0.0]),
        ]
        .join(","),
    );
    let find = |e: &mut Engine, under: u32, name: &str| {
        ask(
            e,
            &format!(r#"{{ "op": "find", "name": "{name}", "under": {under} }}"#),
        )
    };
    assert_eq!(find(&mut e, 1, "Foot"), r#"{"id":4}"#);
    assert_eq!(find(&mut e, 5, "Foot"), r#"{"id":9}"#, "the nearest");
    assert_eq!(find(&mut e, 6, "Foot"), r#"{"id":7}"#, "the first of two");
    assert_eq!(find(&mut e, 9, "Foot"), r#"{"id":0}"#, "not itself");
    assert_eq!(find(&mut e, 1, "Knee"), r#"{"id":0}"#, "of the other one");
    assert_eq!(
        ask(&mut e, r#"{ "op": "clip", "id": 1 }"#),
        r#"{"v":"walk"}"#
    );
    assert_eq!(ask(&mut e, r#"{ "op": "clip", "id": 2 }"#), r#"{"v":""}"#);
    let prop = |name: &str| script::PROPS.iter().position(|p| p.name == name).unwrap();
    let (time, speed, blend) = (
        prop("animation.time"),
        prop("animation.speed"),
        prop("animation.blend"),
    );
    assert_eq!(e.script_set(Entity(1), time, 0.5), script::SET_OK);
    assert_eq!(e.script_set(Entity(1), speed, 0.0), script::SET_OK);
    run(&mut e, 5);
    assert_eq!(
        at(&e, 4)[0],
        2.0,
        "it stands still in the middle of the step"
    );
    // Beyond the end is the end.
    assert_eq!(e.script_set(Entity(1), time, 50.0), script::SET_OK);
    assert_eq!(script::get_prop(e.world(), Entity(1), time), Some(1.0));
    for (prop, value) in [(time, -1.0), (speed, 17.0), (blend, 11.0)] {
        assert_eq!(e.script_set(Entity(1), prop, value), script::SET_BAD_VALUE);
    }
    assert_eq!(
        e.script_set(Entity(2), speed, 1.0),
        script::SET_NO_COMPONENT
    );
}

const BODY: &str =
    r#"{ "id": "body", "kind": "mesh", "source": "assets/body.glb", "joints": ["Shin", "Thigh"] }"#;

fn body(id: u32, parent: u32) -> String {
    format!(
        r#"{{ "id": {id}, "parent": {parent}, "name": "Body", "components": {{ "Transform3D": {{ "position": [9, 9, 9] }}, "MeshRenderer": {{ "mesh": "body" }} }} }}"#
    )
}

/// The flags of every draw, and the bones, of which only the places are kept.
fn bent(e: &mut Engine, alpha: f32) -> (Vec<u32>, Vec<[f32; 3]>) {
    let p = e.build_packet(alpha).unwrap().to_vec();
    let word = |at: usize| u32::from_le_bytes(p[at..at + 4].try_into().unwrap());
    let number = |at: usize| f32::from_bits(word(at));
    let pass = word(56) as usize;
    let (draws, bones) = (word(pass + 184) as usize, word(pass + 212) as usize);
    let end = pass + word(60) as usize;
    (
        (0..draws).map(|i| word(pass + 232 + i * 92 + 76)).collect(),
        (0..bones)
            .map(|i| end - (bones - i) * 48)
            .map(|b| [number(b + 12), number(b + 28), number(b + 44)])
            .collect(),
    )
}

#[test]
fn a_body_bends_with_the_bones_that_it_names() {
    let clips = format!(
        r#""a": {{ "duration": 1, "tracks": [{}] }}"#,
        turn("Thigh", "position.x", 1.0)
    );
    let entities = [root(1, &clips, r#""clip": "a""#), leg(), body(5, 1)].join(",");
    let mut e = Engine::new(try_load(BODY, &entities).unwrap(), Box::new(NoRules));
    run(&mut e, 6);
    let (flags, bones) = bent(&mut e, 1.0);
    assert_eq!(flags, [4], "it bends, from the first bone on");
    // In the order of its joints, and wherever the body itself is.
    assert!(near(bones[0], [0.1, 0.5, 0.0]), "{bones:?}");
    assert!(near(bones[1], [0.1, 1.0, 0.0]), "{bones:?}");
    let (_, between) = bent(&mut e, 0.5);
    assert!(near(between[1], [0.55 / 6.0, 1.0, 0.0]), "{between:?}");
    // A body without one of its bones is not drawn, and nothing else happens.
    ask(&mut e, r#"{ "op": "despawn", "id": 3 }"#);
    run(&mut e, 1);
    assert_eq!(bent(&mut e, 1.0), (vec![], vec![]));
}

/// A model with two movements, one with an event, and a figure that has them.
fn with_moves(more: &str) -> Result<project::Project, String> {
    let model = BODY.replace(
        r#""kind": "mesh""#,
        &format!(
            r#""kind": "mesh", "moves": {{ "a": {{ "duration": 1, "tracks": [{}] }}, "b": {{ "duration": 1, "loop": false, "next": "a", "tracks": [{}], "events": [{{ "time": 0.5, "name": "step" }}] }} }}"#,
            turn("Thigh", "position.x", 1.0),
            turn("Shin", "position.y", 1.0),
        ),
    );
    let figure = |id: u32, more: &str| {
        format!(
            r#"{{ "id": {id}, "name": "Hero {id}", "components": {{ "Transform3D": {{ "position": [0, 0, 0] }}, "AnimationPlayer": {{ "model": "body", {more} }} }} }}"#
        )
    };
    let entities = [
        figure(1, more),
        leg(),
        body(5, 1),
        figure(11, r#""clip": "b""#),
        bone(12, 11, "Thigh", [0.0, 1.0, 0.0]),
        bone(13, 12, "Shin", [0.0, -0.5, 0.0]),
    ];
    try_load(&model, &entities.join(","))
}

#[test]
fn every_figure_of_a_model_has_its_movements() {
    let mut e = Engine::new(
        with_moves(r#""clip": "a""#).unwrap_or_else(|e| panic!("{e}")),
        Box::new(NoRules),
    );
    run(&mut e, 30);
    assert!(near(at(&e, 2), [0.5, 1.0, 0.0]), "{:?}", at(&e, 2));
    assert!(near(at(&e, 13), [0.0, 1.0, 0.0]), "{:?}", at(&e, 13));
    let said = ask(&mut e, r#"{ "op": "clip", "id": 11 }"#);
    assert_eq!(said, r#"{"v":"b"}"#);
    run(&mut e, 31);
    let then = ask(&mut e, r#"{ "op": "clip", "id": 11 }"#);
    assert_eq!(then, r#"{"v":"a"}"#, "it goes on with the next one");
    assert!(play(&mut e, "b", false) && !play(&mut e, "c", false));
    // The movements are there once, however many figures have them.
    let moves = |id: u32| &e.world().animation.get(Entity(id)).unwrap().moves;
    assert!(std::rc::Rc::ptr_eq(moves(1), moves(11)));
}

#[test]
fn an_own_movement_goes_before_that_of_the_model() {
    let own = format!(
        r#""clip": "a", "clips": {{ "a": {{ "duration": 1, "tracks": [{}, {}] }}, "c": {{ "duration": 1, "loop": false, "next": "b", "tracks": [{}] }} }}"#,
        turn("Foot", "position.z", 2.0),
        turn("Thigh", "position.x", -1.0),
        turn("Shin", "position.x", 4.0),
    );
    let mut e = Engine::new(with_moves(&own).unwrap(), Box::new(NoRules));
    run(&mut e, 30);
    assert!(near(at(&e, 2), [-0.5, 1.0, 0.0]), "{:?}", at(&e, 2));
    assert!(near(at(&e, 4), [-0.5, 0.0, 1.0]), "{:?}", at(&e, 4));
    assert!(play(&mut e, "c", false));
    run(&mut e, 91);
    let said = ask(&mut e, r#"{ "op": "clip", "id": 1 }"#);
    assert_eq!(said, r#"{"v":"b"}"#, "from an own one to one of the model");
    assert!(near(at(&e, 3), [0.0, 1.0, 0.0]), "{:?}", at(&e, 3));
}

#[test]
fn what_is_wrong_with_shared_movements_is_said() {
    let err = |more: &str| with_moves(more).unwrap_err();
    assert!(err(r#""clip": "z""#).contains("clip \"z\" does not exist"));
    let lost = r#""clip": "a", "clips": { "c": { "duration": 1, "loop": false, "next": "z", "tracks": [{ "property": "scale", "keys": [[0, 1]] }] } }"#;
    assert!(err(lost).contains("/clips/c/next: clip \"z\" does not exist"));
    let entities = r#"{ "id": 1, "name": "x", "components": { "Transform3D": {}, "AnimationPlayer": { "model": "body", "clip": "a" } } }"#;
    let said = try_load(BODY, entities).unwrap_err();
    assert!(
        said.contains("/model: must be a model with moves"),
        "{said}"
    );
    let on_a_picture =
        r#"{ "id": "p", "kind": "texture", "source": "builtin:crate", "moves": {} }"#;
    let said = try_load(on_a_picture, "").unwrap_err();
    assert!(said.contains("/moves: only meshes have moves"), "{said}");
}

#[test]
fn a_rider_bends_with_its_own_bones() {
    let entities = [
        root(1, "", "").replace(r#", "AnimationPlayer": { "clips": {  },  }"#, ""),
        leg(),
        body(5, 1),
        bone(6, 2, "Rider", [0.0, 0.0, 1.0]),
        bone(7, 6, "Thigh", [0.0, 0.0, 1.0]),
        bone(8, 7, "Shin", [0.0, 0.0, 1.0]),
        body(9, 6),
    ]
    .join(",");
    let mut e = Engine::new(try_load(BODY, &entities).unwrap(), Box::new(NoRules));
    let (flags, bones) = bent(&mut e, 1.0);
    assert_eq!(flags, [4, 4 | (2 << 8)]);
    assert!(near(bones[2], [0.0, 1.0, 3.0]), "{bones:?}");
    // Its bones do not count for the horse.
    let without = entities.replace(
        r#""name": "Shin", "components": { "Transform3D": { "position": [0, -0.5"#,
        r#""name": "Other", "components": { "Transform3D": { "position": [0, -0.5"#,
    );
    assert_ne!(without, entities);
    let said = try_load(BODY, &without).err().unwrap();
    assert!(said.contains("bends with the bone \"Shin\""), "{said}");
}
