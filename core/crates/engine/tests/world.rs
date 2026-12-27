//! World behaviour through the public API: hierarchy, spawning, triggers,
//! raycasts, controllers, animation, cameras and packets.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::float_cmp
)]

use retro32_engine::hash::Fnv64;
use retro32_engine::math::{PI, Vec2, Vec3, wrap_angle};
use retro32_engine::physics::RayFilter;
use retro32_engine::{
    Engine, Entity, Event, NoRules, Project, RawInput, RawPointer, Rules, Status, World, project,
};
use std::boxed::Box;

fn engine(kind: &str, assets: &str, entities: &str) -> Engine {
    engine_with(kind, assets, entities, Box::new(NoRules))
}

fn engine_with(kind: &str, assets: &str, entities: &str, rules: Box<dyn Rules>) -> Engine {
    let settings = match kind {
        "2d" => {
            r#""render2d": { "virtualWidth": 320, "virtualHeight": 224, "displayAspect": "square" }"#
        }
        _ => r#""render3d": "clean-3d-retro""#,
    };
    let text = format!(
        r#"{{ "schemaVersion": 1, "engineVersion": "0.1.0", "id": "test", "name": "t", "kind": "{kind}",
        "settings": {{ "simulation": {{ "fixedStepHz": 60, "seed": 3 }}, {settings} }},
        "assets": [{assets}],
        "scenes": [{{ "id": "main", "name": "Main", "entities": [{entities}] }}], "entryScene": "main" }}"#
    );
    let p = project::load(text.as_bytes()).unwrap_or_else(|e| panic!("{e}\n{text}"));
    Engine::new(p, rules)
}

/// Reads an f32 from a packet.
fn f32_at(p: &[u8], at: usize) -> f32 {
    f32::from_le_bytes(p[at..at + 4].try_into().unwrap())
}

/// Byte offset of the first pass's payload.
fn first_pass(p: &[u8]) -> usize {
    u32::from_le_bytes(p[56..60].try_into().unwrap()) as usize
}

const HERO: &str = r#"{ "id": "hero", "kind": "atlas", "source": "builtin:hero", "grid": { "cell": [32, 32], "columns": 4, "frames": 4 } }"#;
const RIGHT: RawInput = RawInput {
    buttons: 0,
    move_axis: [127, 0],
    look_axis: [0, 0],
    pointer: RawPointer::NOWHERE,
};
const IDLE: RawInput = RawInput {
    buttons: 0,
    move_axis: [0, 0],
    look_axis: [0, 0],
    pointer: RawPointer::NOWHERE,
};
const JUMP: RawInput = RawInput {
    buttons: 1,
    move_axis: [0, 0],
    look_axis: [0, 0],
    pointer: RawPointer::NOWHERE,
};

fn close(a: f32, b: f32) -> bool {
    (a - b).abs() < 1e-4
}

#[test]
fn children_follow_parent_rotation_and_scale() {
    let mut e = engine(
        "2d",
        "",
        r#"{ "id": 1, "name": "p", "components": { "Transform2D": { "position": [100, 50], "rotation": 1.5707963, "scale": [2, 2] } } },
           { "id": 2, "name": "c", "parent": 1, "components": { "Transform2D": { "position": [10, 0] } } }"#,
    );
    e.step(IDLE);
    let c = e.world().world_transform2d(Entity(2)).unwrap();
    // (10, 0) scaled by 2 and turned a quarter clockwise (y down) is (0, 20).
    assert!(
        close(c.position.x, 100.0) && close(c.position.y, 70.0),
        "{c:?}"
    );
    assert!(close(c.rotation, std::f32::consts::FRAC_PI_2) && c.scale == Vec2::new(2.0, 2.0));

    let mut e = engine(
        "3d",
        "",
        r#"{ "id": 1, "name": "p", "components": { "Transform3D": { "position": [1, 2, 3], "rotation": [0, 0.70710678, 0, 0.70710678] } } },
           { "id": 2, "name": "c", "parent": 1, "components": { "Transform3D": { "position": [0, 0, -1] } } },
           { "id": 3, "name": "g", "parent": 2, "components": { "Transform3D": { "position": [0, 1, 0], "scale": [2, 2, 2] } } }"#,
    );
    e.step(IDLE);
    let c = e.world().world_transform3d(Entity(2)).unwrap();
    // A quarter turn about +y maps -z (forward) to -x.
    assert!(
        close(c.position.x, 0.0) && close(c.position.y, 2.0) && close(c.position.z, 3.0),
        "{c:?}"
    );
    let g = e.world().world_transform3d(Entity(3)).unwrap();
    assert!(
        close(g.position.y, 3.0) && g.scale == Vec3::new(2.0, 2.0, 2.0),
        "{g:?}"
    );
}

#[test]
fn spawned_ids_are_fresh_and_despawn_takes_children() {
    let e = engine(
        "2d",
        "",
        r#"{ "id": 7, "name": "p", "components": { "Transform2D": {} } },
           { "id": 3, "name": "c", "parent": 7, "components": { "Transform2D": {} } }"#,
    );
    assert_eq!(
        e.world().entities(),
        [Entity(3), Entity(7)],
        "live entities are kept in ID order"
    );
    // Rules spawn and despawn through `&mut World`; build one the same way.
    let p = e.project().clone();
    let mut w = retro32_engine::World::new(&p);
    w.load_scene(&p, 0);
    let a = w.spawn("a").unwrap();
    assert_eq!(a, Entity(8), "above every existing ID");
    w.despawn(Entity(7));
    assert!(
        !w.is_alive(Entity(7)) && !w.is_alive(Entity(3)),
        "children go with their parent"
    );
    let b = w.spawn("b").unwrap();
    assert_eq!(b, Entity(9), "IDs are never reused");
    assert_eq!(w.find("b"), Some(b));
    // Reloading brings back the authored IDs, but spawning keeps counting.
    w.load_scene(&p, 0);
    assert_eq!(w.entities(), [Entity(3), Entity(7)]);
    assert_eq!(
        w.spawn("c"),
        Some(Entity(10)),
        "spawned IDs never repeat within a session, even across reloads"
    );
}

#[test]
fn triggers_report_enter_and_exit_in_order() {
    let mut e = engine(
        "2d",
        "",
        r#"{ "id": 1, "name": "mover", "components": { "Transform2D": { "position": [0, 0] },
              "Collider2D": { "shape": "rect", "size": [10, 10] },
              "AnimationPlayer": { "clip": "slide", "clips": { "slide": { "duration": 1, "loop": false,
                 "tracks": [{ "property": "position.x", "keys": [[0, 0], [1, 60]] }] } } } } },
           { "id": 2, "name": "zone-b", "components": { "Transform2D": { "position": [40, 0] }, "Collider2D": { "shape": "circle", "radius": 5, "trigger": true } } },
           { "id": 3, "name": "zone-a", "components": { "Transform2D": { "position": [20, 0] }, "Collider2D": { "shape": "rect", "size": [4, 4], "trigger": true } } },
           { "id": 4, "name": "masked", "components": { "Transform2D": { "position": [20, 0] }, "Collider2D": { "shape": "rect", "size": [4, 4], "trigger": true, "layer": 2, "mask": 4 } } }"#,
    );
    let mut log = Vec::new();
    for step in 1..=60 {
        e.step(IDLE);
        for ev in e.events() {
            log.push((step, *ev));
        }
    }
    let kinds: Vec<Event> = log.iter().map(|(_, ev)| *ev).collect();
    assert_eq!(
        kinds,
        [
            Event::TriggerEnter(Entity(1), Entity(3)),
            Event::TriggerExit(Entity(1), Entity(3)),
            Event::TriggerEnter(Entity(1), Entity(2)),
            Event::TriggerExit(Entity(1), Entity(2)),
        ],
        "entity 4 is on a layer the mover's default mask accepts, but its own mask excludes layer 0: {log:?}"
    );
    assert!(log.windows(2).all(|w| w[0].0 < w[1].0));
}

#[test]
fn raycasts_find_the_nearest_solid() {
    let e = engine(
        "3d",
        "",
        r#"{ "id": 1, "name": "floor", "components": { "Transform3D": {}, "Collider3D": { "shape": "box", "size": [10, 1, 10], "offset": [0, -0.5, 0] } } },
           { "id": 2, "name": "crate", "components": { "Transform3D": { "position": [0, 0.5, 0] }, "Collider3D": { "shape": "box", "size": [1, 1, 1] } } },
           { "id": 3, "name": "ball", "components": { "Transform3D": { "position": [3, 1, 0] }, "Collider3D": { "shape": "sphere", "radius": 0.5 } } },
           { "id": 4, "name": "ghost", "components": { "Transform3D": { "position": [0, 2, 0] }, "Collider3D": { "shape": "sphere", "radius": 0.5, "trigger": true } } },
           { "id": 5, "name": "far", "components": { "Transform3D": { "position": [-3, 1, 0] }, "Collider3D": { "shape": "box", "size": [1, 1, 1], "layer": 3 } } }"#,
    );
    let w = e.world();
    let down = Vec3::new(0.0, -1.0, 0.0);
    let hit = w
        .raycast3d(Vec3::new(0.0, 5.0, 0.0), down, 100.0, RayFilter::default())
        .unwrap();
    assert_eq!(
        hit.entity,
        Entity(2),
        "the trigger above the crate is skipped"
    );
    assert!(
        close(hit.distance, 4.0) && hit.normal == Vec3::new(0.0, 1.0, 0.0),
        "{hit:?}"
    );
    let with_triggers = RayFilter {
        include_triggers: true,
        ..RayFilter::default()
    };
    assert_eq!(
        w.raycast3d(Vec3::new(0.0, 5.0, 0.0), down, 100.0, with_triggers)
            .unwrap()
            .entity,
        Entity(4)
    );
    let ball = w
        .raycast3d(Vec3::new(3.0, 5.0, 0.0), down, 100.0, RayFilter::default())
        .unwrap();
    assert!(
        ball.entity == Entity(3) && close(ball.distance, 3.5) && close(ball.normal.y, 1.0),
        "{ball:?}"
    );
    assert!(
        w.raycast3d(Vec3::new(3.0, 5.0, 0.0), down, 3.0, RayFilter::default())
            .is_none(),
        "out of range"
    );
    let side = w
        .raycast3d(
            Vec3::new(-6.0, 1.0, 0.0),
            Vec3::new(1.0, 0.0, 0.0),
            100.0,
            RayFilter::default(),
        )
        .unwrap();
    assert!(
        side.entity == Entity(5)
            && close(side.distance, 2.5)
            && side.normal == Vec3::new(-1.0, 0.0, 0.0),
        "{side:?}"
    );
    let not_layer3 = RayFilter {
        mask: !(1 << 3),
        ..RayFilter::default()
    };
    assert_eq!(
        w.raycast3d(
            Vec3::new(-6.0, 1.0, 0.0),
            Vec3::new(1.0, 0.0, 0.0),
            100.0,
            not_layer3
        )
        .unwrap()
        .entity,
        Entity(2)
    );
    let inside = w
        .raycast3d(Vec3::new(0.0, 0.5, 0.0), down, 100.0, RayFilter::default())
        .unwrap();
    assert!(
        inside.entity == Entity(2) && inside.distance == 0.0,
        "rays starting inside hit at 0"
    );

    let e = engine(
        "2d",
        "",
        r#"{ "id": 1, "name": "wall", "components": { "Transform2D": { "position": [50, 0] }, "Collider2D": { "shape": "rect", "size": [10, 100] } } },
           { "id": 2, "name": "coin", "components": { "Transform2D": { "position": [20, 0] }, "Collider2D": { "shape": "circle", "radius": 4 } } }"#,
    );
    let hit = e
        .world()
        .raycast2d(Vec2::ZERO, Vec2::new(1.0, 0.0), 100.0, RayFilter::default())
        .unwrap();
    assert!(
        hit.entity == Entity(2) && close(hit.distance, 16.0) && close(hit.normal.x, -1.0),
        "{hit:?}"
    );
    let ignore = RayFilter {
        ignore: Some(Entity(2)),
        ..RayFilter::default()
    };
    let hit = e
        .world()
        .raycast2d(Vec2::ZERO, Vec2::new(1.0, 0.0), 100.0, ignore)
        .unwrap();
    assert!(
        hit.entity == Entity(1) && close(hit.distance, 45.0),
        "{hit:?}"
    );
}

const PLATFORMER: &str = r#"
    { "id": 1, "name": "player", "components": { "Transform2D": { "position": [50, 100] },
       "Collider2D": { "shape": "rect", "size": [10, 20], "offset": [0, -10] },
       "CharacterController2D": { "speed": 100, "acceleration": 100000, "jumpSpeed": 300, "gravity": 900, "maxFallSpeed": 400, "coyoteTime": 0.1 } } },
    { "id": 2, "name": "ground", "components": { "Transform2D": { "position": [0, 100] }, "Collider2D": { "shape": "rect", "size": [200, 20], "offset": [100, 10] } } },
    { "id": 3, "name": "wall", "components": { "Transform2D": { "position": [120, 60] }, "Collider2D": { "shape": "rect", "size": [20, 80] } } }"#;

#[test]
fn platformer_lands_stops_at_walls_and_jumps() {
    let mut e = engine("2d", "", PLATFORMER);
    e.step(IDLE);
    let c = *e.world().controller2d.get(Entity(1)).unwrap();
    assert!(c.grounded, "resting on the ground");
    assert_eq!(
        e.world().world_transform2d(Entity(1)).unwrap().position,
        Vec2::new(50.0, 100.0)
    );
    for _ in 0..120 {
        e.step(RIGHT);
    }
    let p = e.world().world_transform2d(Entity(1)).unwrap().position;
    // The wall's left side is at 110; the player is 10 wide.
    assert!(close(p.x, 105.0) && p.y == 100.0, "{p:?}");
    // A full jump rises about jumpSpeed^2 / (2 gravity) = 50 px.
    let mut peak = f32::MAX;
    e.step(JUMP);
    for _ in 0..60 {
        e.step(JUMP);
        peak = peak.min(e.world().world_transform2d(Entity(1)).unwrap().position.y);
    }
    assert!(
        (47.0..53.0).contains(&(100.0 - peak)),
        "full jump height {}",
        100.0 - peak
    );
    // Releasing right away halves the take-off speed: a much lower hop.
    for _ in 0..30 {
        e.step(IDLE);
    }
    let mut short_peak = f32::MAX;
    e.step(JUMP);
    for _ in 0..60 {
        e.step(IDLE);
        short_peak = short_peak.min(e.world().world_transform2d(Entity(1)).unwrap().position.y);
    }
    assert!(
        100.0 - short_peak < 20.0,
        "short hop height {}",
        100.0 - short_peak
    );
}

#[test]
fn coyote_time_allows_a_late_jump() {
    let ledge = r#"
        { "id": 1, "name": "player", "components": { "Transform2D": { "position": [95, 100] },
           "Collider2D": { "shape": "rect", "size": [10, 20], "offset": [0, -10] },
           "CharacterController2D": { "speed": 120, "acceleration": 100000, "jumpSpeed": 300, "gravity": 900, "coyoteTime": 0.1 } } },
        { "id": 2, "name": "ground", "components": { "Transform2D": { "position": [0, 100] }, "Collider2D": { "shape": "rect", "size": [100, 20], "offset": [50, 10] } } }"#;
    let run = |late: u32| {
        let mut e = engine("2d", "", ledge);
        e.step(IDLE);
        let mut steps_off = 0;
        while steps_off < late {
            e.step(RIGHT);
            if !e.world().controller2d.get(Entity(1)).unwrap().grounded {
                steps_off += 1;
            }
        }
        e.step(RawInput {
            buttons: 1,
            ..RIGHT
        });
        e.world().controller2d.get(Entity(1)).unwrap().velocity.y
    };
    assert!(
        run(3) < -200.0,
        "3 steps (0.05 s) after leaving the ledge still jumps"
    );
    assert!(
        run(8) > 0.0,
        "8 steps (0.13 s) is past the 0.1 s coyote time"
    );
}

#[test]
fn sprite_clips_and_keyframes_advance_with_the_clock() {
    let mut e = engine(
        "2d",
        HERO,
        r#"{ "id": 1, "name": "a", "components": { "Transform2D": { "position": [10, 10] }, "SpriteRenderer": { "atlas": "hero" },
              "SpriteAnimator": { "clip": "walk", "clips": { "walk": { "frames": [3, 2, 1], "fps": 10, "loop": false } } },
              "AnimationPlayer": { "clip": "grow", "clips": { "grow": { "duration": 1, "tracks": [{ "property": "scale", "keys": [[0, 1], [1, 3]] }] } } } } }"#,
    );
    assert_eq!(
        e.world().sprite.get(Entity(1)).unwrap().frame,
        3,
        "first frame at load"
    );
    let mut frames = Vec::new();
    for _ in 0..30 {
        e.step(IDLE);
        frames.push(e.world().sprite.get(Entity(1)).unwrap().frame);
    }
    // 10 fps at 60 Hz: six steps per frame, then the clip holds its last frame.
    assert_eq!(&frames[..5], &[3, 3, 3, 3, 3]);
    assert_eq!(frames[6], 2);
    assert_eq!(frames[12], 1);
    assert_eq!(frames[29], 1);
    assert!(e.world().sprite_animator.get(Entity(1)).unwrap().finished);
    let s = e.world().world_transform2d(Entity(1)).unwrap().scale;
    assert!(close(s.x, 2.0), "half-way through the grow clip: {s:?}");
    assert_eq!(
        e.world().transform2d.get(Entity(1)).unwrap().scale,
        Vec2::ONE,
        "authored transform untouched"
    );
}

#[test]
fn animation_events_arrive_in_the_documented_order() {
    let mut e = engine(
        "2d",
        HERO,
        r#"{ "id": 2, "name": "both", "components": { "Transform2D": {}, "SpriteRenderer": { "atlas": "hero" },
              "SpriteAnimator": { "clip": "hit", "clips": { "hit": { "frames": [0, 1, 2], "fps": 30, "loop": false,
                 "events": [{ "frame": 2, "name": "last-frame" }, { "frame": 0, "name": "first-frame" }] } } },
              "AnimationPlayer": { "clip": "bob", "clips": { "bob": { "duration": 0.1, "loop": false,
                 "tracks": [{ "property": "position.y", "keys": [[0, 0], [0.1, 4]] }],
                 "events": [{ "time": 0.05, "name": "halfway" }] } } } } },
           { "id": 1, "name": "looper", "components": { "Transform2D": {},
              "AnimationPlayer": { "clip": "spin", "clips": { "spin": { "duration": 0.5,
                 "tracks": [{ "property": "rotation", "keys": [[0, 0], [0.5, 1]] }],
                 "events": [{ "time": 0, "name": "lap" }] } } } } },
           { "id": 3, "name": "zone", "components": { "Transform2D": {}, "Collider2D": { "shape": "rect", "size": [8, 8], "trigger": true } } },
           { "id": 4, "name": "visitor", "components": { "Transform2D": {}, "Collider2D": { "shape": "rect", "size": [8, 8] } } }"#,
    );
    let project = e.project().clone();
    let name = |ev: &Event| match *ev {
        Event::Dialogue(..)
        | Event::DialogueEnd(..)
        | Event::Cinematic(..)
        | Event::CinematicEnd(_) => panic!("nobody talks here"),
        Event::Marker(who, m) => format!("{}:{}", who.0, project.marker_name(m).unwrap()),
        Event::SpriteFinished(who) => format!("{}:sprite-finished", who.0),
        Event::AnimationFinished(who) => format!("{}:animation-finished", who.0),
        Event::TriggerEnter(a, b) => format!("enter {}-{}", a.0, b.0),
        Event::TriggerExit(a, b) => format!("exit {}-{}", a.0, b.0),
    };
    let mut steps: Vec<Vec<String>> = Vec::new();
    for _ in 0..40 {
        e.step(IDLE);
        steps.push(e.events().iter().map(name).collect());
    }
    // Step 1: clip starts count frame 0 and time 0; animation events come
    // first, by entity, then trigger events.
    assert_eq!(steps[0], ["1:lap", "2:first-frame", "enter 3-4"]);
    let flat: Vec<&String> = steps[1..].iter().flatten().collect();
    assert_eq!(
        flat,
        [
            "2:halfway",
            "2:last-frame",
            "2:sprite-finished",
            "2:animation-finished",
            "1:lap"
        ],
        "{steps:?}"
    );
    // Both 0.1 s clips of entity 2 end in the same step: sprite first.
    let finish = steps
        .iter()
        .position(|s| s.iter().any(|n| n == "2:sprite-finished"))
        .unwrap();
    assert_eq!(steps[finish], ["2:sprite-finished", "2:animation-finished"]);
    // The looping clip's time-0 event fires again when it wraps after 0.5 s.
    let lap = 1 + steps[1..]
        .iter()
        .position(|s| s.iter().any(|n| n == "1:lap"))
        .unwrap();
    assert!((29..=31).contains(&lap), "wrapped at step {}", lap + 1);
    assert_eq!(
        project.marker("halfway").map(|m| project.marker_name(m)),
        Some(Some("halfway"))
    );
    assert_eq!(project.marker("nope"), None);
}

#[test]
fn shared_event_names_and_tags_have_one_handle() {
    let mut e = engine(
        "2d",
        HERO,
        r#"{ "id": 2, "name": "b", "components": { "Transform2D": {}, "Tags": ["enemy"], "SpriteRenderer": { "atlas": "hero" },
              "SpriteAnimator": { "clip": "w", "clips": { "w": { "frames": [0, 1], "fps": 30,
                 "events": [{ "frame": 0, "name": "step" }] } } } } },
           { "id": 1, "name": "a", "components": { "Transform2D": {}, "Tags": ["walker", "enemy"],
              "AnimationPlayer": { "clip": "c", "clips": { "c": { "duration": 0.1,
                 "tracks": [{ "property": "rotation", "keys": [[0, 0], [0.1, 1]] }],
                 "events": [{ "time": 0.05, "name": "beat" }, { "time": 0, "name": "step" }] } } } } }"#,
    );
    let project = e.project().clone();
    let step = project.marker("step").unwrap();
    let beat = project.marker("beat").unwrap();
    assert_ne!(step, beat);
    let mut seen = Vec::new();
    for _ in 0..12 {
        e.step(IDLE);
        for ev in e.events() {
            if let Event::Marker(who, m) = *ev {
                seen.push((who.0, m));
            }
        }
    }
    for want in [(1, step), (1, beat), (2, step)] {
        assert!(seen.contains(&want), "{want:?} not in {seen:?}");
    }
    assert!(
        seen.iter().all(|&(_, m)| m == step || m == beat),
        "{seen:?}"
    );

    let w = e.world();
    let enemy = w.tag("enemy").unwrap();
    let walker = w.tag("walker").unwrap();
    assert!(w.has_tag(Entity(1), enemy) && w.has_tag(Entity(2), enemy));
    assert!(w.has_tag(Entity(1), walker) && !w.has_tag(Entity(2), walker));
    assert_eq!(w.tag("nope"), None);
}

#[test]
fn camera_follows_within_bounds() {
    let mut e = engine(
        "2d",
        "",
        r#"{ "id": 1, "name": "cam", "components": { "Transform2D": {}, "Camera2D": { "follow": 2, "bounds": [0, 0, 1000, 224] } } },
           { "id": 2, "name": "target", "components": { "Transform2D": { "position": [30, 100] },
              "AnimationPlayer": { "clip": "go", "clips": { "go": { "duration": 1, "loop": false, "tracks": [{ "property": "position.x", "keys": [[0, 0], [1, 2000]] }] } } } } }"#,
    );
    let v = e.world().view2d().unwrap();
    assert_eq!(
        v.centre,
        Vec2::new(160.0, 112.0),
        "clamped to the left and vertically"
    );
    for _ in 0..30 {
        e.step(IDLE);
    }
    let v = e.world().view2d().unwrap();
    assert_eq!(v.centre.x, 840.0, "clamped to the right edge (1000 - 160)");
}

#[test]
fn packets_interpolate_between_steps() {
    let mut e = engine(
        "2d",
        HERO,
        r#"{ "id": 1, "name": "a", "components": { "Transform2D": { "position": [0, 0] }, "SpriteRenderer": { "atlas": "hero" },
              "AnimationPlayer": { "clip": "go", "clips": { "go": { "duration": 10, "tracks": [{ "property": "position.x", "keys": [[0, 0], [10, 600]] }] } } } } },
           { "id": 2, "name": "hud", "components": { "Transform2D": { "position": [5, 5] }, "SpriteRenderer": { "atlas": "hero", "space": "screen" } } }"#,
    );
    e.step(IDLE);
    let x_at = |e: &mut Engine, alpha: f32| {
        let p = e.build_packet(alpha).unwrap().to_vec();
        assert_eq!(&p[0..4], b"R32F");
        assert_eq!(
            u32::from_le_bytes(p[16..20].try_into().unwrap()),
            2,
            "world pass and HUD pass"
        );
        // First pass payload: 32-byte sprites header, then the first record; x is at +12.
        let offset = u32::from_le_bytes(p[56..60].try_into().unwrap()) as usize;
        f32::from_le_bytes(p[offset + 32 + 12..offset + 32 + 16].try_into().unwrap())
    };
    assert!(
        close(x_at(&mut e, 0.0), 0.0),
        "alpha 0 shows the previous step"
    );
    assert!(close(x_at(&mut e, 0.5), 0.5));
    assert!(
        close(x_at(&mut e, 1.0), 1.0),
        "alpha 1 shows the current step (60 px/s at 60 Hz)"
    );
    let before = e.state_hash();
    let _ = e.build_packet(0.25);
    assert_eq!(
        before,
        e.state_hash(),
        "building packets never changes the simulation"
    );
}

/// Turns entities 1 and 2 by 0.2 rad a step, wrapping into (-pi, pi] the way
/// atan2-based facing code does.
struct Spin;

impl Rules for Spin {
    fn start(&mut self, _: &Project, _: &mut World) {}
    fn update(&mut self, _: &Project, w: &mut World, _: &[Event]) {
        for id in [1, 2] {
            if let Some(t) = w.transform2d.get_mut(Entity(id)) {
                t.rotation = wrap_angle(t.rotation + 0.2);
            }
        }
    }
    fn hash(&self, _: &mut Fnv64) {}
    fn status(&self, _: &World, _: &mut Status) {}
}

#[test]
fn rotations_interpolate_across_the_half_turn_seam() {
    let mut e = engine_with(
        "2d",
        HERO,
        r#"{ "id": 1, "name": "sprite", "components": { "Transform2D": { "rotation": 3.0 }, "SpriteRenderer": { "atlas": "hero" } } },
           { "id": 2, "name": "camera", "components": { "Transform2D": { "rotation": 3.0 }, "Camera2D": {} } }"#,
        Box::new(Spin),
    );
    e.step(IDLE);
    let p = e.build_packet(0.5).unwrap().to_vec();
    let pass = first_pass(&p);
    let camera = f32_at(&p, pass + 20);
    let sprite = f32_at(&p, pass + 32 + 28);
    // 3.0 turned to 3.2, stored as 3.2 - 2pi. Halfway is 3.1 (mod 2pi);
    // blending the raw numbers would give about -0.04, half a turn off.
    for (what, angle) in [("sprite", sprite), ("camera", camera)] {
        assert!(
            (wrap_angle(angle) - 3.1).abs() < 1e-4,
            "{what} drawn at {angle}"
        );
    }
}

/// Scene-switching rules: load scene 1 in the second step, reload it in the
/// fourth, teleport the player in the sixth. Counts `start` calls.
#[derive(Default)]
struct Director {
    starts: u32,
}

impl Rules for Director {
    fn start(&mut self, _: &Project, _: &mut World) {
        self.starts += 1;
    }
    fn update(&mut self, _: &Project, w: &mut World, _: &[Event]) {
        match w.tick {
            1 => w.request_scene(1),
            3 => w.request_reload(),
            5 => {
                if let Some(p) = w.find("player") {
                    w.teleport2d(p, Vec2::new(500.0, 40.0));
                }
            }
            _ => {}
        }
    }
    fn hash(&self, h: &mut Fnv64) {
        h.u32(self.starts);
    }
    fn status(&self, _: &World, out: &mut Status) {
        out.int("starts", i64::from(self.starts));
    }
}

const TWO_SCENES: &str = r#"{ "schemaVersion": 1, "engineVersion": "0.1.0", "id": "test", "name": "t", "kind": "2d",
  "settings": { "simulation": { "fixedStepHz": 60, "seed": 3 }, "render2d": { "virtualWidth": 320, "virtualHeight": 224, "displayAspect": "square" } },
  "assets": [{ "id": "hero", "kind": "atlas", "source": "builtin:hero", "grid": { "cell": [32, 32], "columns": 4, "frames": 4 } }],
  "scenes": [
    { "id": "first", "name": "First", "entities": [
      { "id": 1, "name": "old", "components": { "Transform2D": { "position": [0, 0] }, "SpriteRenderer": { "atlas": "hero" } } } ] },
    { "id": "second", "name": "Second", "entities": [
      { "id": 5, "name": "player", "components": { "Transform2D": { "position": [200, 40] }, "SpriteRenderer": { "atlas": "hero" },
         "AnimationPlayer": { "clip": "drift", "clips": { "drift": { "duration": 100, "tracks": [{ "property": "position.x", "keys": [[0, 0], [100, 6000]] }] } } } } },
      { "id": 6, "name": "hat", "parent": 5, "components": { "Transform2D": { "position": [0, -20] }, "SpriteRenderer": { "atlas": "hero" } } },
      { "id": 7, "name": "camera", "components": { "Transform2D": {}, "Camera2D": { "follow": 5 } } } ] }
  ],
  "entryScene": "first" }"#;

/// x of each sprite and the camera centre x, from a packet built at `alpha`.
fn xs(e: &mut Engine, alpha: f32) -> (Vec<f32>, f32) {
    let p = e.build_packet(alpha).unwrap().to_vec();
    let pass = first_pass(&p);
    let count = u32::from_le_bytes(p[pass + 24..pass + 28].try_into().unwrap()) as usize;
    let sprites = (0..count)
        .map(|i| f32_at(&p, pass + 32 + i * 56 + 12))
        .collect();
    (sprites, f32_at(&p, pass + 8))
}

#[test]
fn scenes_switch_and_reload_cleanly() {
    let p = project::load(TWO_SCENES.as_bytes()).unwrap();
    let mut e = Engine::new(p, Box::new(Director::default()));
    let starts = |e: &Engine| {
        let status = retro32_engine::json::parse(e.status_json().as_bytes()).unwrap();
        match status.get("starts") {
            Some(retro32_engine::json::Value::Number(n)) => *n,
            other => panic!("{other:?}"),
        }
    };
    assert_eq!(starts(&e), 1.0, "rules start with the entry scene");
    e.step(IDLE);
    e.step(IDLE); // requests scene 1; it loads at the end of this step
    assert_eq!(e.world().scene(), 1);
    assert_eq!(e.world().entities(), [Entity(5), Entity(6), Entity(7)]);
    assert_eq!(e.world().tick, 2, "the tick carries over");
    assert_eq!(starts(&e), 2.0);
    // Nothing is blended with the old scene: alpha 0 already shows the new one.
    let (sprites, camera) = xs(&mut e, 0.0);
    assert_eq!(sprites, [200.0, 200.0]);
    assert_eq!(camera, 200.0);
    e.step(IDLE);
    e.step(IDLE); // requests a reload
    assert_eq!(e.world().scene(), 1);
    assert_eq!(starts(&e), 3.0);
    let t = e.world().world_transform2d(Entity(5)).unwrap();
    assert_eq!(
        t.position,
        Vec2::new(200.0, 40.0),
        "authored position again"
    );
    let (sprites, camera) = xs(&mut e, 0.0);
    assert_eq!(sprites, [200.0, 200.0], "and drawn there, not blended");
    assert_eq!(camera, 200.0);
}

#[test]
fn teleports_are_not_interpolated_for_children_or_the_camera() {
    let p = project::load(TWO_SCENES.as_bytes()).unwrap();
    let mut e = Engine::new(p, Box::new(Director::default()));
    for _ in 0..5 {
        e.step(IDLE);
    }
    // A normal step: the drift animation moves the player 1 px a step.
    let (moving, _) = xs(&mut e, 0.5);
    let (prev, _) = xs(&mut e, 0.0);
    assert!(
        moving[0] > prev[0] && moving[0] < prev[0] + 1.0,
        "{prev:?} -> {moving:?}"
    );
    e.step(IDLE); // teleports the player to x = 500 (plus its animation offset)
    let (at_half, camera_half) = xs(&mut e, 0.5);
    let (at_end, camera_end) = xs(&mut e, 1.0);
    assert!(at_end[0] > 500.0, "{at_end:?}");
    assert_eq!(at_half, at_end, "player and child drawn at the new place");
    assert_eq!(camera_half, camera_end, "the follow camera jumps with them");
    // The next step interpolates again.
    e.step(IDLE);
    let (a, _) = xs(&mut e, 0.0);
    let (b, _) = xs(&mut e, 0.5);
    assert!(b[0] > a[0], "{a:?} -> {b:?}");
}

#[test]
fn controller_3d_lands_walks_turns_and_jumps() {
    let mut e = engine(
        "3d",
        "",
        r#"{ "id": 1, "name": "hero", "components": { "Transform3D": { "position": [0, 2, 0] },
              "Collider3D": { "shape": "box", "size": [1, 2, 1], "offset": [0, 1, 0] },
              "CharacterController3D": { "speed": 5, "acceleration": 1000, "jumpSpeed": 8, "gravity": 20, "maxFallSpeed": 50, "turnSpeed": 100 } } },
           { "id": 2, "name": "floor", "components": { "Transform3D": { "position": [0, -1, 0] }, "Collider3D": { "shape": "box", "size": [40, 2, 40] } } },
           { "id": 3, "name": "wall", "components": { "Transform3D": { "position": [3, 1, 0] }, "Collider3D": { "shape": "box", "size": [1, 2, 10] } } }"#,
    );
    for _ in 0..60 {
        e.step(IDLE);
    }
    let pos = |e: &Engine| e.world().world_transform3d(Entity(1)).unwrap().position;
    let c = |e: &Engine| *e.world().controller3d.get(Entity(1)).unwrap();
    assert!(
        c(&e).grounded && pos(&e).y.abs() < 1e-4,
        "on the floor: {:?}",
        pos(&e)
    );
    for _ in 0..120 {
        e.step(RIGHT);
    }
    // The wall's near face is at x = 2.5; the hero is 1 wide.
    assert!(close(pos(&e).x, 2.0), "stopped by the wall: {:?}", pos(&e));
    assert!(
        close(c(&e).yaw, -std::f32::consts::FRAC_PI_2),
        "faces +x: {}",
        c(&e).yaw
    );
    // Full jump: about jumpSpeed^2 / (2 gravity) = 1.6 m.
    let mut peak = 0.0f32;
    for _ in 0..60 {
        e.step(JUMP);
        peak = peak.max(pos(&e).y);
    }
    assert!((1.5..1.7).contains(&peak), "full jump {peak}");
    for _ in 0..60 {
        e.step(IDLE);
    }
    // Releasing at once halves the take-off speed: about a quarter of the height.
    let mut hop = 0.0f32;
    e.step(JUMP);
    for _ in 0..60 {
        e.step(IDLE);
        hop = hop.max(pos(&e).y);
    }
    assert!(hop > 0.2 && hop < 0.6, "short hop {hop}");
}

/// A hero on a floor in front of stairs that lead away from the camera: four
/// steps of 0.25 m, and behind them a wall whose top is 0.4 m higher. `more` is
/// put into the hero's controller, `things` beside the stairs.
fn stairs(more: &str, things: &str) -> Engine {
    let mut entities = format!(
        r#"{{ "id": 1, "name": "hero", "components": {{ "Transform3D": {{ "position": [0, 0, 0] }},
              "Collider3D": {{ "shape": "box", "size": [0.5, 1.5, 0.5], "offset": [0, 0.75, 0] }},
              "CharacterController3D": {{ "speed": 3, "acceleration": 1000, "jumpSpeed": 6, "gravity": 18{more} }} }} }},
           {{ "id": 2, "name": "floor", "components": {{ "Transform3D": {{ "position": [0, -0.5, 0] }}, "Collider3D": {{ "shape": "box", "size": [40, 1, 40] }} }} }}"#
    );
    for i in 0..5 {
        let top = if i == 4 { 1.4 } else { 0.25 * (i + 1) as f32 };
        let (id, z) = (3 + i, -1.5 - 0.4 * i as f32);
        entities += &format!(
            r#", {{ "id": {id}, "name": "step", "components": {{ "Transform3D": {{ "position": [0, {y}, {z}] }}, "Collider3D": {{ "shape": "box", "size": [4, {top}, 0.4] }} }} }}"#,
            y = top / 2.0
        );
    }
    let mut e = engine("3d", "", &(entities + things));
    for _ in 0..5 {
        e.step(IDLE);
    }
    e
}

const AWAY: RawInput = RawInput {
    move_axis: [0, 127],
    ..IDLE
};
const BACK: RawInput = RawInput {
    move_axis: [0, -127],
    ..IDLE
};

fn hero_at(e: &Engine) -> (Vec3, bool) {
    let c = e.world().controller3d.get(Entity(1)).unwrap();
    (
        e.world().world_transform3d(Entity(1)).unwrap().position,
        c.grounded,
    )
}

#[test]
fn stairs_are_walked_up_and_down_without_a_jump() {
    let mut e = stairs(r#", "stepHeight": 0.3"#, "");
    let mut heights = std::vec::Vec::new();
    for _ in 0..90 {
        e.step(AWAY);
        let (at, grounded) = hero_at(&e);
        assert!(grounded, "never in the air: {at:?}");
        if heights.last().is_none_or(|y: &f32| !close(*y, at.y)) {
            heights.push(at.y);
        }
    }
    assert_eq!(
        heights,
        [0.0, 0.25, 0.5, 0.75, 1.0],
        "one step after the other"
    );
    assert!(
        close(hero_at(&e).0.z, -2.65),
        "the wall is too high: {:?}",
        hero_at(&e)
    );
    // Without losing the ground, back down.
    for _ in 0..90 {
        e.step(BACK);
        assert!(hero_at(&e).1, "{:?}", hero_at(&e));
    }
    assert!(close(hero_at(&e).0.y, 0.0) && hero_at(&e).0.z > 1.0);

    // Without the setting every edge stops the hero.
    let mut e = stairs("", "");
    for _ in 0..90 {
        e.step(AWAY);
    }
    let (at, _) = hero_at(&e);
    assert!(close(at.z, -1.05) && close(at.y, 0.0), "{at:?}");
}

#[test]
fn a_character_begins_facing_the_way_that_it_was_put() {
    // A quarter of a turn to the left, as the editor saves it.
    let entities = r#"{ "id": 1, "name": "hero", "components": {
          "Transform3D": { "position": [0, 0, 0], "rotation": [0, 0.707107, 0, 0.707107] },
          "Collider3D": { "shape": "box", "size": [0.5, 1.5, 0.5], "offset": [0, 0.75, 0] },
          "CharacterController3D": { "speed": 3, "acceleration": 1000, "jumpSpeed": 6, "gravity": 18, "turnSpeed": 6 } } },
        { "id": 2, "name": "floor", "components": { "Transform3D": { "position": [0, -0.5, 0] }, "Collider3D": { "shape": "box", "size": [40, 1, 40] } } }"#;
    let mut e = engine("3d", "", entities);
    let faces = |e: &Engine| {
        let turned = e.world().transform3d.get(Entity(1)).unwrap().rotation;
        let yaw = e.world().controller3d.get(Entity(1)).unwrap().yaw;
        assert!(close(turned.heading(), yaw), "the body and its controller");
        yaw
    };
    assert!(close(faces(&e), PI / 2.0));
    for _ in 0..30 {
        e.step(IDLE);
    }
    assert!(close(faces(&e), PI / 2.0), "nobody walked");
    e.step(AWAY);
    assert!(close(faces(&e), PI / 2.0 - 0.1), "it turns from there");
    for _ in 0..30 {
        e.step(AWAY);
    }
    assert!(close(faces(&e), 0.0));

    // A script turns it with the transform, like everything else.
    let yaw = retro32_engine::script::PROPS
        .iter()
        .position(|p| p.name == "transform3d.yaw")
        .unwrap();
    assert_eq!(e.script_set(Entity(1), yaw, -1.0), 0);
    e.step(IDLE);
    assert!(close(faces(&e), -1.0));
}

#[test]
fn a_step_is_not_walked_up_under_a_low_ceiling_or_in_the_air() {
    // 1.7 m of room over the first step would be enough for the floor, not for the step.
    let ceiling = r#", { "id": 20, "name": "beam", "components": { "Transform3D": { "position": [0, 2.1, -1.5] }, "Collider3D": { "shape": "box", "size": [4, 0.8, 0.4] } } }"#;
    let mut e = stairs(r#", "stepHeight": 0.3"#, ceiling);
    for _ in 0..60 {
        e.step(AWAY);
    }
    let (at, _) = hero_at(&e);
    assert!(close(at.z, -1.05) && close(at.y, 0.0), "no room: {at:?}");

    // Whoever jumps is in the air until the feet touch something again.
    let mut jumped = stairs(r#", "stepHeight": 0.3"#, "");
    let mut peak = 0.0f32;
    for _ in 0..40 {
        jumped.step(JUMP);
        let (at, grounded) = hero_at(&jumped);
        peak = peak.max(at.y);
        assert!(!grounded || at.y < 0.01, "in the air at {at:?}");
    }
    assert!(peak > 0.9, "a full jump: {peak}");
}

#[test]
fn a_texture_in_true_size_is_told_to_the_renderer() {
    const CRATE: &str = r#"{ "id": "crate", "kind": "texture", "source": "builtin:crate" }, { "id": "cube", "kind": "mesh", "source": "builtin:cube" }"#;
    let flags = |more: &str| {
        let mut e = engine(
            "3d",
            CRATE,
            &format!(
                r#"{{ "id": 1, "name": "a", "components": {{ "Transform3D": {{ "scale": [4, 1, 2] }}, "MeshRenderer": {{ "mesh": "cube", "texture": "crate"{more} }} }} }}"#
            ),
        );
        let p = e.build_packet(1.0).unwrap().to_vec();
        let at = first_pass(&p) + 232 + 76;
        (
            u32::from_le_bytes(p[at..at + 4].try_into().unwrap()),
            e.state_hash(),
        )
    };
    let (plain, before) = flags("");
    assert_eq!(plain, 0);
    let (two, after) = flags(r#", "textureScale": 2, "doubleSided": true"#);
    assert_eq!(two & 0xff, 2, "the other flags are where they were");
    assert_eq!(f64::from(two >> 8) / 65536.0, 0.5, "half a picture a metre");
    assert_ne!(before, after);
    let (tiny, _) = flags(r#", "textureScale": 1000"#);
    assert_eq!(tiny >> 8, 66, "a thousandth, and never nothing");
}

#[test]
fn example_packets_build_for_every_kind() {
    for name in [
        "empty-2d",
        "empty-3d",
        "empty-hybrid",
        "coin-run",
        "gem-garden",
    ] {
        let path = format!(
            "{}/../../../examples/{name}/project.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let p = project::load(&std::fs::read(path).unwrap()).unwrap();
        let kind = p.kind;
        let mut e = Engine::new(p, Box::new(NoRules));
        e.step(IDLE);
        let packet = e.build_packet(1.0).unwrap();
        let passes = u32::from_le_bytes(packet[16..20].try_into().unwrap());
        let expected = match (name, kind) {
            ("coin-run" | "gem-garden", _) => 2,
            (_, project::ProjectKind::Hybrid) => 2,
            _ => 1,
        };
        assert_eq!(passes, expected, "{name}");
    }
}

/// A character that is seen from above, a block with free space around it, and
/// a wall below.
const FROM_ABOVE: &str = r#"
    { "id": 1, "name": "player", "components": { "Transform2D": { "position": [50, 50] },
       "Collider2D": { "shape": "rect", "size": [12, 12] },
       "CharacterController2D": { "view": "top", "speed": 60, "acceleration": 100000, "jumpSpeed": 300, "gravity": 900 } } },
    { "id": 2, "name": "block", "components": { "Transform2D": { "position": [100, 50] }, "Collider2D": { "shape": "rect", "size": [20, 20] } } },
    { "id": 3, "name": "wall", "components": { "Transform2D": { "position": [100, 120] }, "Collider2D": { "shape": "rect", "size": [300, 20] } } }"#;

const fn stick(x: i32, y: i32) -> RawInput {
    RawInput {
        move_axis: [x, y],
        ..IDLE
    }
}

fn place(e: &Engine) -> Vec2 {
    e.world().world_transform2d(Entity(1)).unwrap().position
}

#[test]
fn from_above_the_stick_walks_in_every_direction_and_nothing_falls_or_jumps() {
    let mut e = engine("2d", "", FROM_ABOVE);
    for input in [IDLE, JUMP, IDLE] {
        for _ in 0..30 {
            e.step(input);
        }
        assert_eq!(place(&e), Vec2::new(50.0, 50.0));
    }
    // A second of each way is 60 pixels. Up on the stick is up on the screen.
    for (input, way) in [
        (stick(-127, 0), Vec2::new(-60.0, 0.0)),
        (stick(0, 127), Vec2::new(0.0, -60.0)),
        (stick(127, 0), Vec2::new(60.0, 0.0)),
        (stick(0, -127), Vec2::new(0.0, 60.0)),
    ] {
        let from = place(&e);
        for _ in 0..60 {
            e.step(input);
        }
        let moved = place(&e) - from;
        assert!(close(moved.x, way.x) && close(moved.y, way.y), "{moved:?}");
    }
    // Two keys at once are a direction, not twice the speed.
    let from = place(&e);
    for _ in 0..60 {
        e.step(stick(-127, 127));
    }
    let moved = place(&e) - from;
    assert!(close(moved.length(), 60.0), "{moved:?}");
    assert!(close(moved.x, moved.y), "{moved:?}");
    // Half of the stick is half of the speed.
    let from = place(&e);
    for _ in 0..60 {
        e.step(stick(-64, 0));
    }
    assert!((place(&e) - from).length() < 31.0);
}

#[test]
fn from_above_a_wall_stops_one_way_and_leaves_the_other() {
    let mut e = engine("2d", "", FROM_ABOVE);
    // Down and to the left, along the wall: its upper side is at 110.
    for _ in 0..90 {
        e.step(stick(-127, -127));
    }
    let p = place(&e);
    assert!(close(p.y, 104.0), "{p:?}");
    let slid = place(&e);
    e.step(stick(-127, -127));
    assert!(place(&e).x < slid.x, "it goes on along the wall");
    // It stands on nothing: from above there is no ground.
    let c = *e.world().controller2d.get(Entity(1)).unwrap();
    assert!(!c.grounded && c.coyote == 0.0);
}

#[test]
fn from_above_a_character_slips_around_a_corner_that_it_only_just_touches() {
    // The block reaches from 40 to 60, the character is 12 high.
    let walk = |y: f32| {
        let entities = FROM_ABOVE.replace("[50, 50] },\n", &format!("[50, {y}] }},\n"));
        assert_ne!(entities, FROM_ABOVE);
        let mut e = engine("2d", "", &entities);
        for _ in 0..90 {
            e.step(stick(127, 0));
        }
        place(&e)
    };
    // Up to six pixels over the edge: it gets past, above the block and below it.
    let above = walk(38.0);
    assert!(above.x > 110.0 && close(above.y, 34.0), "{above:?}");
    let below = walk(61.0);
    assert!(below.x > 110.0 && close(below.y, 66.0), "{below:?}");
    // In the middle of its side, it stops.
    let middle = walk(49.0);
    assert!(close(middle.x, 84.0) && middle.y == 49.0, "{middle:?}");
}
