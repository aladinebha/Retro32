//! Tile maps and parallax layers: what the loader takes, how characters, rays
//! and triggers meet solid tiles, what scripts may change, and which tiles
//! and layers come into the picture.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use retro32_engine::input::{RawInput, mask};
use retro32_engine::math::Vec2;
use retro32_engine::packet::Look;
use retro32_engine::physics::RayFilter;
use retro32_engine::script;
use retro32_engine::tiles::{EMPTY, MAX_CHANGED_CHUNKS};
use retro32_engine::world::View2D;
use retro32_engine::{Engine, Entity, Event, NoRules, project};

/// Eight frames of 16 by 16: 0 is air with a picture, 1 is solid, 2 is the
/// lower half, 3 a wide tile whose solid part would reach out of its frame.
const TILES: &str = r##"{ "id": "tiles", "kind": "atlas", "source": "builtin:tiles",
    "grid": { "cell": [16, 16], "columns": 8, "frames": 8 },
    "frameData": [{ "frame": 1, "bounds": [0, 0, 16, 16] }, { "frame": 2, "bounds": [0, 8, 16, 8] }, { "frame": 3, "bounds": [-50, 4, 500, 500] },
        { "frame": 5, "clip": "water" }],
    "clips": { "water": { "frames": [5, 6, 7], "fps": 10 } },
    "palettes": { "night": { "#ffffff": "#8080ff" }, "autumn": { "#00ff00": "#c04000" } } }"##;
const HERO: &str = r##"{ "id": "hero", "kind": "atlas", "source": "builtin:hero", "grid": { "cell": [32, 32], "columns": 4, "frames": 4 }, "palettes": { "red": { "#0000ff": "#ff0000" } } }"##;

fn try_load(render: &str, entities: &[String]) -> Result<project::Project, String> {
    let text = format!(
        r#"{{ "schemaVersion": 1, "engineVersion": "0.1.0", "id": "test", "name": "t", "kind": "2d",
        "settings": {{ "simulation": {{ "fixedStepHz": 60, "seed": 3 }}, "render2d": {{ "virtualWidth": 320, "virtualHeight": 224, "displayAspect": "square"{render} }} }},
        "assets": [{TILES}, {HERO}],
        "scenes": [{{ "id": "main", "name": "Main", "entities": [{}] }}], "entryScene": "main" }}"#,
        entities.join(",")
    );
    project::load(text.as_bytes()).map_err(|e| e.to_string())
}

fn engine(entities: &[String]) -> Engine {
    let p = try_load("", entities).unwrap_or_else(|e| panic!("{e}"));
    Engine::new(p, Box::new(NoRules))
}

fn entity(id: u32, at: [f32; 2], components: &str) -> String {
    format!(
        r#"{{ "id": {id}, "name": "e{id}", "components": {{ "Transform2D": {{ "position": [{}, {}] }}, {components} }} }}"#,
        at[0], at[1]
    )
}

/// Chunks (as JSON) that hold these cells: (column, row, tile).
fn chunks(cells: &[(i32, i32, i32)]) -> String {
    let mut found: Vec<((i32, i32), Vec<i32>)> = Vec::new();
    for &(c, r, t) in cells {
        let at = (c.div_euclid(16), r.div_euclid(16));
        let i = found.iter().position(|f| f.0 == at).unwrap_or_else(|| {
            found.push((at, vec![-1; 256]));
            found.len() - 1
        });
        found[i].1[(r.rem_euclid(16) * 16 + c.rem_euclid(16)) as usize] = t;
    }
    let one = |((x, y), tiles): &((i32, i32), Vec<i32>)| {
        format!(r#"{{ "at": [{x}, {y}], "tiles": {tiles:?} }}"#)
    };
    format!("[{}]", found.iter().map(one).collect::<Vec<_>>().join(","))
}

fn map(id: u32, at: [f32; 2], cells: &[(i32, i32, i32)], more: &str) -> String {
    entity(
        id,
        at,
        &format!(
            r#""Tilemap2D": {{ "atlas": "tiles", "chunks": {}{more} }}"#,
            chunks(cells)
        ),
    )
}

/// A character 12 wide and 20 tall whose feet are at the entity's position.
fn hero(id: u32, at: [f32; 2]) -> String {
    entity(
        id,
        at,
        r#""Collider2D": { "shape": "rect", "size": [12, 20], "offset": [0, -10] }, "CharacterController2D": { "speed": 120, "acceleration": 100000 }"#,
    )
}

fn floor(row: i32, columns: std::ops::Range<i32>) -> Vec<(i32, i32, i32)> {
    columns.map(|c| (c, row, 1)).collect()
}

fn walk(x: i32) -> RawInput {
    RawInput {
        move_axis: [x, 0],
        ..RawInput::default()
    }
}

fn at(e: &Engine, id: u32) -> Vec2 {
    e.world().transform2d.get(Entity(id)).unwrap().position
}

fn grounded(e: &Engine, id: u32) -> bool {
    e.world().controller2d.get(Entity(id)).unwrap().grounded
}

#[derive(Debug, PartialEq)]
struct Drawn {
    atlas: u32,
    src: [u16; 4],
    at: [f32; 2],
    scale: [f32; 2],
    layer: i16,
}

/// The sprites of the packet's first pass.
fn drawn(packet: &[u8]) -> Vec<Drawn> {
    let u32_at = |o: usize| u32::from_le_bytes(packet[o..o + 4].try_into().unwrap());
    let u16_at = |o: usize| u16::from_le_bytes(packet[o..o + 2].try_into().unwrap());
    let f32_at = |o: usize| f32::from_le_bytes(packet[o..o + 4].try_into().unwrap());
    let pass = u32_at(32 + 24) as usize;
    let count = u32_at(pass + 24) as usize;
    (0..count)
        .map(|i| {
            let o = pass + 32 + i * 56;
            Drawn {
                atlas: u32_at(o),
                src: [u16_at(o + 4), u16_at(o + 6), u16_at(o + 8), u16_at(o + 10)],
                at: [f32_at(o + 12), f32_at(o + 16)],
                scale: [f32_at(o + 20), f32_at(o + 24)],
                // The packet's layers start at 0.
                layer: (u16_at(o + 44) ^ 0x8000) as i16,
            }
        })
        .collect()
}

#[test]
fn a_character_walks_over_tiles_as_over_one_floor() {
    // The same floor as 40 tiles and as one collider.
    let tiles = map(1, [0.0, 0.0], &floor(10, 0..40), "");
    let solid = entity(
        1,
        [320.0, 168.0],
        r#""Collider2D": { "shape": "rect", "size": [640, 16] }"#,
    );
    let mut runs = Vec::new();
    for ground in [tiles, solid] {
        let mut e = engine(&[ground, hero(2, [40.0, 120.0])]);
        let jump = mask(e.project().button_bit("jump"));
        let mut path = Vec::new();
        for i in 0..240 {
            let mut input = walk(if i < 30 { 0 } else { 127 });
            if (100..110).contains(&i) {
                input.buttons = jump;
            }
            e.step(input);
            path.push((at(&e, 2), grounded(&e, 2)));
        }
        runs.push(path);
    }
    assert_eq!(runs[0], runs[1], "a floor of tiles has no seams");
    let (end, on_ground) = runs[0][239];
    assert!(
        on_ground && end.y == 160.0,
        "it stands on the tiles: {end:?}"
    );
    assert!(end.x > 400.0, "it ran along: {end:?}");
    assert!(runs[0][100..140].iter().any(|p| p.0.y < 130.0), "it jumped");
}

#[test]
fn walls_and_ceilings_of_tiles_stop_a_character() {
    let mut cells = floor(10, 0..20);
    cells.extend((5..10).map(|r| (15, r, 1))); // a wall on the right
    cells.extend((5..10).map(|r| (0, r, 1))); // and on the left
    cells.extend((0..16).map(|c| (c, 7, 1))); // a ceiling 32 above the floor
    let mut e = engine(&[map(1, [0.0, 0.0], &cells, ""), hero(2, [100.0, 160.0])]);
    let jump = mask(e.project().button_bit("jump"));
    for _ in 0..120 {
        e.step(walk(127));
    }
    // Its right side is on the wall's left side, at 15 * 16.
    assert!((at(&e, 2).x - 234.0).abs() < 1.0e-3, "{:?}", at(&e, 2));
    let mut highest = f32::MAX;
    for i in 0..60 {
        let mut input = walk(127);
        if i < 20 {
            input.buttons = jump;
        }
        e.step(input);
        highest = highest.min(at(&e, 2).y);
    }
    // Its head (20 above the feet) touches the ceiling's lower side, at 8 * 16.
    assert!((highest - 148.0).abs() < 1.0e-3, "{highest}");
    assert!(grounded(&e, 2));
    for _ in 0..240 {
        e.step(walk(-127));
    }
    assert!((at(&e, 2).x - 22.0).abs() < 1.0e-3, "{:?}", at(&e, 2));
}

#[test]
fn half_tiles_maps_that_are_not_solid_and_masks() {
    let ground = |tile: i32| (0..20).map(|c| (c, 10, tile)).collect::<Vec<_>>();
    let rest = |entities: &[String]| {
        let mut e = engine(entities);
        for _ in 0..200 {
            e.step(RawInput::default());
        }
        at(&e, 2).y
    };
    let h = hero(2, [100.0, 100.0]);
    assert_eq!(
        rest(&[map(1, [0.0, 0.0], &ground(2), ""), h.clone()]),
        168.0
    );
    // Its solid part starts 4 below the top of the frame, and ends with the frame.
    assert_eq!(
        rest(&[map(1, [0.0, 0.0], &ground(3), ""), h.clone()]),
        164.0
    );
    let through = |more: &str| rest(&[map(1, [0.0, 0.0], &ground(1), more), h.clone()]) > 300.0;
    assert!(!through(""));
    assert!(through(r#", "solid": false"#), "a map for looks only");
    assert!(
        rest(&[map(1, [0.0, 0.0], &ground(0), ""), h.clone()]) > 300.0,
        "a frame that the sheet does not call solid"
    );
    // An invisible map is still there to stand on.
    assert!(!through(r#", "visible": false"#));
    // The map's place counts; its rotation and scale do not.
    let moved = r#"{ "id": 1, "name": "map", "components": { "Transform2D": { "position": [-64, 40.5], "rotation": 1, "scale": [3, 3] }, "Tilemap2D": { "atlas": "tiles", "chunks": "#
        .to_string()
        + &chunks(&ground(1))
        + " } } }";
    assert_eq!(rest(&[moved, h.clone()]), 200.5);
    // Tiles are on collision layer 0.
    let ghost = h.replace(
        r#""offset": [0, -10]"#,
        r#""offset": [0, -10], "mask": 4294967294"#,
    );
    assert!(rest(&[map(1, [0.0, 0.0], &ground(1), ""), ghost]) > 300.0);
}

#[test]
fn rays_meet_the_nearest_solid_tile() {
    let mut cells = floor(10, -40..40);
    cells.push((20, 9, 2));
    cells.push((25, 9, 1));
    cells.push((-30, 9, 1));
    let e = engine(&[
        map(1, [0.0, 0.0], &cells, ""),
        entity(
            5,
            [390.0, 152.0],
            r#""Collider2D": { "shape": "rect", "size": [4, 4] }"#,
        ),
    ]);
    let w = e.world();
    let ray = |from: [f32; 2], to: [f32; 2], max: f32, filter: RayFilter| {
        w.raycast2d(
            Vec2::new(from[0], from[1]),
            Vec2::new(to[0], to[1]),
            max,
            filter,
        )
        .map(|h| (h.entity.0, h.distance, h.normal))
    };
    let all = RayFilter::default();
    let up = Vec2::new(0.0, -1.0);
    assert_eq!(
        ray([100.0, 100.0], [0.0, 1.0], 500.0, all),
        Some((1, 60.0, up))
    );
    assert_eq!(ray([100.0, 100.0], [0.0, 1.0], 59.0, all), None);
    assert_eq!(ray([100.0, 100.0], [0.0, -1.0], f32::MAX, all), None);
    // Along the floor: over the half tile at column 20, into the full one at column 25;
    // the small collider in front of it is nearer.
    let left = Vec2::new(-1.0, 0.0);
    assert_eq!(
        ray([100.0, 150.0], [1.0, 0.0], f32::MAX, all),
        Some((5, 288.0, left))
    );
    let no_five = RayFilter {
        ignore: Some(Entity(5)),
        ..all
    };
    assert_eq!(
        ray([100.0, 150.0], [1.0, 0.0], f32::MAX, no_five),
        Some((1, 300.0, left))
    );
    assert_eq!(
        ray([100.0, 156.0], [2.0, 0.0], f32::MAX, no_five),
        Some((1, 220.0, left)),
        "the half tile"
    );
    // From far outside of the map, and to the other side.
    assert_eq!(
        ray([-100_000.0, 150.0], [1.0, 0.0], f32::MAX, all),
        Some((1, 99_520.0, left))
    );
    assert_eq!(
        ray([100.0, 150.0], [-1.0, 0.0], f32::MAX, all).map(|h| h.1),
        Some(564.0)
    );
    // A slanted one: 100 right and 60 down.
    let (id, distance, n) = ray([0.0, 100.0], [100.0, 60.0], f32::MAX, all).unwrap();
    assert_eq!((id, n), (1, up));
    assert!((distance - 100.0f32.hypot(60.0)).abs() < 0.01, "{distance}");
    // Inside a tile, without the tiles' layer, and without the map.
    assert_eq!(ray([4.0, 168.0], [0.0, 1.0], 10.0, all), Some((1, 0.0, up)));
    let other_layers = RayFilter { mask: !1, ..all };
    assert_eq!(ray([100.0, 100.0], [0.0, 1.0], 500.0, other_layers), None);
    let no_map = RayFilter {
        ignore: Some(Entity(1)),
        ..all
    };
    assert_eq!(ray([100.0, 100.0], [0.0, 1.0], 500.0, no_map), None);
}

/// Many rays through a scattered map, against a slow way to find the same.
#[test]
fn rays_find_what_small_steps_find() {
    let mut rng = retro32_engine::rng::Pcg32::new(21, 4);
    let mut cells = Vec::new();
    for _ in 0..260 {
        cells.push((rng.below(90) as i32 - 45, rng.below(70) as i32 - 35, 1));
    }
    let e = engine(&[map(1, [7.0, -3.0], &cells, "")]);
    let solid = |p: Vec2| {
        let m = e.world().tilemap.get(Entity(1)).unwrap();
        let (c, r) = m.cell_at(Vec2::new(7.0, -3.0), p);
        m.get(c, r) == 1
    };
    let mut hits = 0;
    for i in 0..400 {
        let from = Vec2::new(
            rng.below(1600) as f32 - 799.5,
            rng.below(1200) as f32 - 599.5,
        );
        let angle = i as f32 * 0.37;
        let d = Vec2::new(angle.cos(), angle.sin());
        let hit = e
            .world()
            .raycast2d(from, d, 700.0, RayFilter::default())
            .map(|h| (h.distance, h.point - h.normal.scale(0.01)));
        let slow = (0..2800)
            .map(|k| k as f32 * 0.25)
            .find(|&t| solid(from + d.scale(t)));
        match (hit, slow) {
            (Some((h, inside)), slow) => {
                hits += 1;
                assert!(solid(inside), "ray {i} met nothing at {h}");
                // The slow way may step over a corner that the ray clips, never the other way round.
                assert!(slow.is_none_or(|s| h <= s + 0.01), "ray {i}: {h}");
            }
            (None, Some(s)) => panic!("ray {i} missed a tile at {s}"),
            _ => {}
        }
    }
    assert!(hits > 100, "{hits}");
}

#[test]
fn a_trigger_that_touches_a_solid_tile_meets_the_map() {
    let bullet = |id: u32, x: f32, more: &str| {
        entity(
            id,
            [x, 100.0],
            &format!(
                r#""Collider2D": {{ "shape": "circle", "radius": 3, "trigger": true{more} }}, "AnimationPlayer": {{ "clip": "fly", "clips": {{ "fly": {{ "duration": 1, "loop": false, "tracks": [{{ "property": "position.y", "keys": [[0, 0], [1, 100]] }}] }} }} }}"#
            ),
        )
    };
    let mut e = engine(&[
        map(1, [0.0, 0.0], &floor(10, 0..20), ""),
        bullet(2, 40.0, ""),
        bullet(3, 60.0, r#", "mask": 2"#),
    ]);
    let mut log = Vec::new();
    for i in 0..70 {
        e.step(RawInput::default());
        for ev in e.events() {
            match ev {
                Event::TriggerEnter(a, b) => log.push((i, "in", a.0, b.0)),
                Event::TriggerExit(a, b) => log.push((i, "out", a.0, b.0)),
                _ => {}
            }
        }
    }
    // It flies 100 in a second: its edge is at 160 after 34.2 steps, and behind the row of tiles after 47.4.
    assert_eq!(log, [(34, "in", 1, 2), (47, "out", 1, 2)]);
}

#[test]
fn scripts_read_and_change_tiles_and_the_hash_notices() {
    let mut e = engine(&[
        map(1, [0.0, 0.0], &floor(10, 0..20), ""),
        hero(2, [100.0, 160.0]),
    ]);
    let id = Entity(1);
    let tile = |e: &Engine, c: f64, r: f64| script::get_tile(e.world(), id, c, r);
    assert_eq!(
        (
            tile(&e, 3.0, 10.0),
            tile(&e, 3.0, 9.0),
            tile(&e, 99.0, -4.0)
        ),
        (1, -1, -1)
    );
    assert_eq!(tile(&e, 0.5, 0.0), script::TILE_BAD_CELL);
    assert_eq!(tile(&e, f64::NAN, 0.0), script::TILE_BAD_CELL);
    assert_eq!(
        script::get_tile(e.world(), Entity(2), 0.0, 0.0),
        script::TILE_NO_MAP
    );
    let before = e.state_hash();
    // A hole under the character's feet.
    for c in 5..8 {
        assert_eq!(e.script_set_tile(id, f64::from(c), 10.0, -1.0), 0);
    }
    assert_ne!(e.state_hash(), before);
    for _ in 0..60 {
        e.step(RawInput::default());
    }
    assert!(at(&e, 2).y > 200.0, "it fell through the hole");
    for c in 5..8 {
        assert_eq!(e.script_set_tile(id, f64::from(c), 10.0, 1.0), 0);
    }
    for (c, r, t, code) in [
        (0.0, 0.0, 8.0, script::SET_BAD_VALUE),
        (0.0, 0.0, -2.0, script::SET_BAD_VALUE),
        (0.0, 0.0, 1.5, script::SET_BAD_VALUE),
        (0.0, 0.0, f64::NAN, script::SET_BAD_VALUE),
        (0.25, 0.0, 1.0, script::SET_BAD_VALUE),
        (0.0, 1.0e12, 1.0, script::SET_BAD_VALUE),
        (0.0, 16_384.0, 1.0, script::SET_TOO_FAR),
    ] {
        assert_eq!(e.script_set_tile(id, c, r, t), code, "{c} {r} {t}");
    }
    assert_eq!(
        e.script_set_tile(Entity(2), 0.0, 0.0, 1.0),
        script::SET_NO_COMPONENT
    );
    assert_eq!(
        e.script_set_tile(Entity(77), 0.0, 0.0, 1.0),
        script::SET_NO_ENTITY
    );
    // The same tiles again give the same map, however they came there.
    let mut other = engine(&[
        map(1, [0.0, 0.0], &floor(10, 0..20), ""),
        hero(2, [100.0, 160.0]),
    ]);
    assert_eq!(other.state_hash(), before);
    other.script_set_tile(id, 3.0, 10.0, -1.0);
    other.script_set_tile(id, 3.0, 10.0, 1.0);
    assert_eq!(other.state_hash(), before);
    // The project keeps its own tiles: the scene starts with them again.
    other.script_set_tile(id, 3.0, 10.0, -1.0);
    let scene = other.project().scenes[0].clone();
    let own = scene.entities[0].components.tilemap.as_ref().unwrap();
    assert_eq!((own.get(3, 10), tile(&other, 3.0, 10.0)), (1, -1));
}

#[test]
fn scripts_can_change_only_so_many_chunks() {
    let maps: Vec<String> = (1..=6)
        .map(|i| map(i, [0.0, 0.0], &[(0, 0, 1)], ""))
        .collect();
    let mut e = engine(&maps);
    let mut made = 0;
    'all: for id in 1..=6 {
        for i in 0..1100 {
            let (c, r) = (f64::from(i % 1000 * 16), f64::from(i / 1000 * 16));
            match e.script_set_tile(Entity(id), c, r, 2.0) {
                0 => made += 1,
                code => {
                    assert_eq!(code, script::SET_TOO_MANY);
                    if made == MAX_CHANGED_CHUNKS {
                        break 'all;
                    }
                    // One map is full: 1024 chunks.
                    assert_eq!(i, 1024);
                    break;
                }
            }
        }
    }
    assert_eq!(made, MAX_CHANGED_CHUNKS);
    // What was changed already can still change, and a map that goes away makes room.
    assert_eq!(e.script_set_tile(Entity(1), 5.0, 5.0, 1.0), 0);
    assert_eq!(
        e.script_set_tile(Entity(5), 5.0, 5.0, 1.0),
        script::SET_TOO_MANY
    );
    let reply = {
        let mut out = String::new();
        e.script_call(br#"{"op":"despawn","id":1}"#, &mut out);
        out
    };
    assert!(!reply.contains("\"e\""), "{reply}");
    assert_eq!(e.script_set_tile(Entity(5), 5.0, 5.0, 1.0), 0);
}

#[test]
fn only_the_tiles_in_view_are_written_in_drawing_order() {
    let mut cells = floor(10, 0..100);
    cells.push((0, 0, 4));
    cells.push((60, 12, 5));
    let sprite = |id: u32, layer: i32| {
        entity(
            id,
            [160.0, 100.0],
            &format!(r#""SpriteRenderer": {{ "atlas": "hero", "layer": {layer} }}"#),
        )
    };
    let camera = entity(9, [480.0, 112.0], r#""Camera2D": { "zoom": 1 }"#);
    let mut e = engine(&[
        sprite(1, 5),
        sprite(2, 3),
        map(
            3,
            [0.0, 0.0],
            &cells,
            r##", "layer": 3, "tint": "#ff0000""##,
        ),
        sprite(4, 0),
        sprite(5, -7),
        camera,
    ]);
    let list = drawn(e.build_packet(1.0).unwrap());
    // The view shows 320 to 640: columns 20 to 39.
    let tiles: Vec<&Drawn> = list.iter().filter(|d| d.atlas == 1).collect();
    assert_eq!(tiles.len(), 20);
    assert_eq!(
        (tiles[0].at, tiles[19].at),
        ([320.0, 160.0], [624.0, 160.0])
    );
    assert_eq!(tiles[0].src, [16, 0, 16, 16]);
    assert_eq!(tiles[0].scale, [1.0, 1.0]);
    let layers: Vec<i16> = list.iter().map(|d| d.layer).collect();
    assert!(layers.is_sorted(), "{layers:?}");
    assert_eq!(layers[0], -7, "a layer below zero is behind everything");
    assert_eq!(
        (list[1].atlas, list[2].atlas, list[22].atlas, list[23].layer),
        (2, 1, 2, 5),
        "the tiles come before the sprite of the same layer, whatever their numbers are"
    );
    // The editor looks somewhere else, at another zoom.
    let look = Look {
        view: View2D {
            centre: Vec2::new(968.0, 200.0),
            zoom: 4.0,
            rotation: 0.0,
        },
        width: 400,
        height: 100,
        snap: true,
    };
    let list = drawn(e.build_packet_for(look).unwrap());
    let tiles: Vec<([f32; 2], [u16; 4])> = list
        .iter()
        .filter(|d| d.atlas == 1)
        .map(|d| (d.at, d.src))
        .collect();
    assert_eq!(tiles, [([960.0, 192.0], [80, 0, 16, 16])]);
    assert!(!e.left_out());
}

#[test]
fn a_tile_that_moves_shows_its_clip_and_stays_what_it_is() {
    let mut e = engine(&[map(1, [0.0, 0.0], &[(0, 0, 5), (1, 0, 6), (3, 0, 5)], "")]);
    let shown = |e: &mut Engine| -> Vec<u16> {
        let list = drawn(e.build_packet(1.0).unwrap());
        list.iter().map(|d| d.src[0] / 16).collect()
    };
    assert_eq!(shown(&mut e), [5, 6, 5]);
    let mut seen = vec![];
    for i in 1..=36 {
        e.step(RawInput::default());
        if i % 6 == 3 {
            seen.push(shown(&mut e));
        }
    }
    let first: Vec<u16> = seen.iter().map(|s| s[0]).collect();
    assert_eq!(
        first,
        [5, 6, 7, 5, 6, 7],
        "ten pictures in a second, for ever"
    );
    assert!(seen.iter().all(|s| s[1] == 6 && s[2] == s[0]));
}

#[test]
fn sprites_and_maps_wear_palettes_of_their_sheets() {
    let mut e = engine(&[
        map(1, [0.0, 0.0], &[(0, 0, 1)], r#", "palette": "night""#),
        entity(
            2,
            [50.0, 50.0],
            r#""SpriteRenderer": { "atlas": "hero", "palette": "red" }"#,
        ),
        entity(3, [90.0, 50.0], r#""SpriteRenderer": { "atlas": "hero" }"#),
    ]);
    let atlases = |e: &mut Engine| -> Vec<u32> {
        let list = drawn(e.build_packet(1.0).unwrap());
        list.iter().map(|d| d.atlas).collect()
    };
    // Two assets; behind them autumn, night and red.
    assert_eq!(atlases(&mut e), [4, 5, 2]);
    let hash = e.state_hash();
    let ask = |e: &mut Engine, more: &str| {
        let mut out = String::new();
        let ok = e.script_call(
            format!(r#"{{ "op": "palette", {more} }}"#).as_bytes(),
            &mut out,
        );
        (ok, out)
    };
    assert_eq!(ask(&mut e, r#""id": 1, "map": true"#).1, r#"{"v":"night"}"#);
    assert_eq!(ask(&mut e, r#""id": 3"#).1, r#"{"v":""}"#);
    assert_eq!(ask(&mut e, r#""id": 3, "name": "red""#).1, r#"{"v":"red"}"#);
    assert_ne!(e.state_hash(), hash);
    assert!(!ask(&mut e, r#""id": 3, "name": "blue""#).0);
    assert!(ask(&mut e, r#""id": 1, "map": true, "name": "autumn""#).0);
    assert!(ask(&mut e, r#""id": 2, "name": """#).0);
    assert_eq!(atlases(&mut e), [3, 2, 5]);
}

#[test]
fn tiles_close_the_gaps_that_rounding_would_leave() {
    let cells: Vec<(i32, i32, i32)> = (0..40).map(|c| (c, 3, 1)).collect();
    let camera = |zoom: f32| {
        entity(
            2,
            [150.3, 60.0],
            &format!(r#""Camera2D": {{ "zoom": {zoom} }}"#),
        )
    };
    for zoom in [0.77f32, 1.0, 1.3, 1.9] {
        let mut e = engine(&[map(1, [0.4, 0.0], &cells, ""), camera(zoom)]);
        let list = drawn(e.build_packet(1.0).unwrap());
        // What the renderer does with a sprite: round where it starts, then draw it as wide as it is.
        let z = f64::from(zoom);
        let start =
            |d: &Drawn| ((f64::from(d.at[0]) - f64::from(150.3f32)) * z + 160.0 + 0.5).floor();
        assert!(list.len() > 5);
        for pair in list.windows(2) {
            let end = start(&pair[0]) + 16.0 * f64::from(pair[0].scale[0]) * z;
            assert!(
                (end - start(&pair[1])).abs() < 1.0e-3,
                "zoom {zoom}: {end} and {}",
                start(&pair[1])
            );
        }
        if zoom == 1.0 {
            assert!(list.iter().all(|d| d.scale == [1.0, 1.0]));
        }
    }
}

#[test]
fn a_frame_holds_so_many_tiles_and_says_when_there_were_more() {
    // 64 chunks full of tiles, all in view of an editor that looks from far away, in four maps.
    let mut cells = Vec::new();
    for r in 0..128 {
        for c in 0..128 {
            cells.push((c, r, 1));
        }
    }
    let maps: Vec<String> = (1..=3).map(|i| map(i, [0.0, 0.0], &cells, "")).collect();
    let mut e = engine(&maps);
    let look = |zoom: f32| Look {
        view: View2D {
            centre: Vec2::new(1024.0, 1024.0),
            zoom,
            rotation: 0.0,
        },
        width: 1000,
        height: 1000,
        snap: false,
    };
    let list = drawn(e.build_packet_for(look(0.1)).unwrap());
    assert_eq!(list.len(), retro32_engine::packet::MAX_EXTRA_SPRITES);
    assert!(e.left_out());
    let list = drawn(e.build_packet_for(look(1.0)).unwrap());
    assert_eq!(list.len(), 3 * 64 * 64);
    assert!(!e.left_out());
}

#[test]
fn layers_follow_the_camera_in_part_and_repeat() {
    let hill = |id: u32, parent: &str| {
        format!(
            r#"{{ "id": {id}, "name": "hill"{parent}, "components": {{ "Transform2D": {{ "position": [0, 0] }}, "SpriteRenderer": {{ "atlas": "tiles", "frame": 4, "pivot": [0, 0] }} }} }}"#
        )
    };
    let layer = |more: &str| {
        entity(
            1,
            [0.0, 50.0],
            &format!(r#""Parallax2D": {{ "factor": [0.25, 1]{more} }}"#),
        )
    };
    let camera = |x: f32| entity(9, [x, 112.0], r#""Camera2D": { "zoom": 1 }"#);
    let places = |e: &mut Engine, alpha: f32| -> Vec<[f32; 2]> {
        drawn(e.build_packet(alpha).unwrap())
            .iter()
            .map(|d| d.at)
            .collect()
    };
    // At the start of the level the layer is where it was put; 400 further on it has come along for 300.
    let child = r#", "parent": 1"#;
    let mut e = engine(&[layer(""), hill(2, child), camera(160.0)]);
    assert_eq!(places(&mut e, 1.0), [[0.0, 50.0]]);
    let mut e = engine(&[layer(""), hill(2, child), hill(3, ""), camera(560.0)]);
    assert_eq!(
        places(&mut e, 1.0),
        [[300.0, 50.0], [0.0, 0.0]],
        "what is not on the layer stays"
    );
    // Repeated every 100, it fills the view (400 to 720) and a little more.
    let mut e = engine(&[
        layer(r#", "repeat": [100, 0]"#),
        hill(2, child),
        camera(560.0),
    ]);
    let xs: Vec<f32> = places(&mut e, 1.0).iter().map(|p| p[0]).collect();
    assert!(xs.windows(2).all(|w| w[1] - w[0] == 100.0), "{xs:?}");
    assert!(
        xs[0] <= 400.0 && *xs.last().unwrap() >= 700.0 && xs.len() <= 7,
        "{xs:?}"
    );
    // It scrolls by itself, 60 units in a second, between the steps too.
    let mut e = engine(&[
        layer(r#", "scroll": [-60, 0]"#),
        hill(2, child),
        camera(160.0),
    ]);
    let hash = e.state_hash();
    for _ in 0..30 {
        e.step(RawInput::default());
    }
    let x = places(&mut e, 1.0)[0][0];
    assert!((x + 30.0).abs() < 1.0e-3, "{x}");
    let x = places(&mut e, 0.5)[0][0];
    assert!((x + 29.5).abs() < 1.0e-3, "{x}");
    // Only the picture moves: the entity is where it was, and a layer is no part of the game's state.
    assert_eq!(
        e.world().world_transform2d(Entity(2)).unwrap().position.x,
        0.0
    );
    let mut still = engine(&[layer(""), hill(2, child), camera(160.0)]);
    assert_eq!(still.state_hash(), hash);
    for _ in 0..30 {
        still.step(RawInput::default());
    }
    assert_eq!(still.state_hash(), e.state_hash());
}

#[test]
fn a_map_on_a_layer_repeats_too() {
    let cells = [(0, 0, 1), (3, 0, 2)];
    let on_layer = map(1, [0.0, 0.0], &cells, "").replace(
        r#""Tilemap2D""#,
        r#""Parallax2D": { "factor": [0, 0], "repeat": [64, 112] }, "Tilemap2D""#,
    );
    let mut e = engine(&[
        on_layer,
        entity(9, [5000.0, 112.0], r#""Camera2D": { "zoom": 1 }"#),
    ]);
    let list = drawn(e.build_packet(1.0).unwrap());
    let view: Vec<[f32; 2]> = list
        .iter()
        .map(|d| [d.at[0] - 4840.0, d.at[1]])
        .filter(|p| p[0] > -16.0 && p[0] < 320.0 && p[1] > -16.0 && p[1] < 224.0)
        .collect();
    // Five copies across and two down, two tiles each, at the same place on the screen wherever the camera is.
    assert_eq!(view.len(), 20, "{view:?}");
    assert!(view.contains(&[0.0, 0.0]) && view.contains(&[304.0, 112.0]));
}

#[test]
fn layers_reach_everything_below_them_and_the_nearest_one_wins() {
    let line = |id: u32, parent: u32, more: &str| {
        format!(
            r#"{{ "id": {id}, "name": "n", "parent": {parent}, "components": {{ "Transform2D": {{}}, "SpriteRenderer": {{ "atlas": "tiles", "pivot": [0, 0], "order": {id} }}{more} }} }}"#
        )
    };
    let mut e = engine(&[
        entity(10, [0.0, 0.0], r#""Parallax2D": { "factor": [0, 0] }"#),
        line(4, 10, ""),
        line(3, 4, ""),
        line(2, 4, r#", "Parallax2D": { "factor": [0.5, 0.5] }"#),
        line(1, 2, ""),
        entity(20, [260.0, 112.0], r#""Camera2D": { "zoom": 1 }"#),
    ]);
    let xs: Vec<f32> = drawn(e.build_packet(1.0).unwrap())
        .iter()
        .map(|d| d.at[0])
        .collect();
    assert_eq!(xs, [50.0, 50.0, 100.0, 100.0]);
    // Without the layer, its picture stands where the entity is.
    let mut out = String::new();
    e.script_call(br#"{"op":"despawn","id":2}"#, &mut out);
    e.step(RawInput::default());
    assert_eq!(drawn(e.build_packet(1.0).unwrap()).len(), 2);
}

#[test]
fn a_file_that_is_wrong_is_refused_with_the_place() {
    let full = |tile: &str| format!("[{}{tile}]", "-1,".repeat(255));
    let load = |map: &str| {
        try_load("", &[entity(1, [0.0, 0.0], map)]).map_or_else(|e| e, |_| "loaded".to_string())
    };
    let with = |chunks: &str| {
        load(&format!(
            r#""Tilemap2D": {{ "atlas": "tiles", "chunks": {chunks} }}"#
        ))
    };
    let chunk = |at: &str, tiles: &str| format!(r#"[{{ "at": {at}, "tiles": {tiles} }}]"#);
    assert_eq!(with(&chunk("[0, 0]", &full("7"))), "loaded");
    assert_eq!(load(r#""Tilemap2D": { "atlas": "tiles" }"#), "loaded");
    let place = "/scenes/0/entities/0/components/Tilemap2D";
    for (map, message) in [
        (
            with(&chunk("[0, 0]", &full("8"))),
            "/chunks/0/tiles/255 must be between -1 and 7",
        ),
        (
            with(&chunk("[0, 0]", &full("0.5"))),
            "/chunks/0/tiles/255 must be integer",
        ),
        (
            with(&chunk("[0, 0]", &full("null"))),
            "/chunks/0/tiles/255 must be number, found null",
        ),
        (
            with(&chunk("[0, 0]", "[1]")),
            "/chunks/0/tiles must have exactly 256 items",
        ),
        (
            with(&chunk("[0, 1024]", &full("1"))),
            "/chunks/0/at/1 must be between -1024 and 1023",
        ),
        (
            with(&chunk("[0]", &full("1"))),
            "/chunks/0/at must have exactly 2 items",
        ),
        (
            with(&format!(
                r#"[{{ "at": [1, 2], "tiles": {0} }}, {{ "at": [1, 2], "tiles": {0} }}]"#,
                full("1")
            )),
            "/chunks/1/at there are two chunks at [1, 2]",
        ),
        (
            load(r#""Tilemap2D": { "atlas": "nope" }"#),
            "/atlas asset \"nope\" does not exist",
        ),
        (
            load(r#""Tilemap2D": { "atlas": "tiles", "cell": [0, 16] }"#),
            "/cell/0 must be between 1 and 1024",
        ),
        (
            load(r#""Tilemap2D": { "atlas": "tiles", "size": 3 }"#),
            "unknown property \"size\"",
        ),
    ] {
        let map = map.replace(": ", " ");
        assert!(
            map.starts_with(place) && map.contains(message),
            "{map} — expected {message}"
        );
    }
    let no_place =
        r#"{ "id": 1, "name": "m", "components": { "Tilemap2D": { "atlas": "tiles" } } }"#;
    let err = try_load("", &[no_place.to_string()]).unwrap_err();
    assert!(err.contains("Tilemap2D needs Transform2D"), "{err}");
    let err = load(r#""Parallax2D": { "factor": [9, 0] }"#);
    assert!(
        err.contains("Parallax2D/factor/0: must be between -8 and 8"),
        "{err}"
    );
    let err = load(r#""Parallax2D": { "repeat": [-1, 0] }"#);
    assert!(err.contains("Parallax2D/repeat/0"), "{err}");
}

#[test]
fn an_empty_cell_is_minus_one() {
    // The number is part of the file format and of what scripts see.
    assert_eq!(EMPTY, -1);
}
