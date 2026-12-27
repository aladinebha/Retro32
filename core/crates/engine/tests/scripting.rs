//! What the engine provides for gameplay scripts: script components, prefabs,
//! game variables and the limits on spawning.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::float_cmp
)]

use retro32_engine::world::{MAX_LIVE_ENTITIES, MAX_SPAWNS_PER_STEP};
use retro32_engine::{Engine, NoRules, RawInput, RawPointer, project};
use std::boxed::Box;

fn engine(extra_assets: &str, prefabs: &str, components: &str) -> Engine {
    let text = format!(
        r#"{{ "schemaVersion": 1, "engineVersion": "0.1.0", "id": "test", "name": "t", "kind": "2d",
        "settings": {{ "simulation": {{ "fixedStepHz": 60, "seed": 3 }},
          "render2d": {{ "virtualWidth": 320, "virtualHeight": 224, "displayAspect": "square" }} }},
        "assets": [
          {{ "id": "tiles", "kind": "atlas", "source": "builtin:tiles", "grid": {{ "cell": [16, 16], "columns": 4, "frames": 8 }} }}
          {extra_assets}],
        "prefabs": [{prefabs}],
        "scenes": [{{ "id": "main", "name": "Main", "entities": [
          {{ "id": 1, "name": "Hero", "components": {components} }},
          {{ "id": 2, "name": "Camera", "components": {{ "Transform2D": {{}}, "Camera2D": {{ "follow": 1 }} }} }}
        ] }}], "entryScene": "main" }}"#
    );
    let p = project::load(text.as_bytes()).unwrap_or_else(|e| panic!("{e}\n{text}"));
    Engine::new(p, Box::new(NoRules))
}

const SCRIPT: &str = r#", {{ "id": "logic", "kind": "script", "source": "scripts/logic.ts" }}"#;
const NO_INPUT: RawInput = RawInput {
    buttons: 0,
    move_axis: [0, 0],
    look_axis: [0, 0],
    pointer: RawPointer::NOWHERE,
};

fn script_asset() -> String {
    SCRIPT.replace("{{", "{").replace("}}", "}")
}

#[test]
fn script_components_prefabs_and_their_tags_load() {
    let e = engine(
        &script_asset(),
        r#"{ "id": "spark", "name": "Spark", "components": {
              "Tags": ["fx"], "Transform2D": {},
              "SpriteRenderer": { "atlas": "tiles", "frame": 3 },
              "Script": { "script": "logic", "props": { "speed": 2.5 } } } }"#,
        r#"{ "Transform2D": {}, "Tags": ["hero"],
             "Script": { "script": "logic", "props": { "zeta": [1, 2], "alpha": "a\"b", "mid": true } } }"#,
    );
    let w = e.world();
    let hero = w.find("Hero").unwrap();
    let s = w.scripts.get(hero).unwrap();
    assert_eq!(
        s.props, r#"{"alpha":"a\"b","mid":true,"zeta":[1,2]}"#,
        "properties are written with sorted keys"
    );
    assert_eq!(e.project().asset(s.asset).unwrap().id, "logic");
    assert_eq!(w.scripts.len(), 1, "only the hero has a script");
    // The prefab's tag is known even though no scene entity has it.
    assert!(w.tag("fx").is_some());
    assert!(w.tag("hero").is_some());
    assert_eq!(e.project().prefab_index("spark"), Some(0));
    assert_eq!(e.project().prefab_index("missing"), None);
}

#[test]
fn instantiating_a_prefab_builds_a_fresh_entity() {
    let mut e = engine(
        &script_asset(),
        r#"{ "id": "spark", "name": "Spark", "components": {
              "Tags": ["fx"], "Transform2D": { "position": [1, 2] },
              "SpriteRenderer": { "atlas": "tiles", "frame": 3 },
              "Script": { "script": "logic" } } },
           { "id": "mover", "name": "Mover", "components": {
              "Transform2D": {}, "SpriteRenderer": { "atlas": "tiles" },
              "Collider2D": { "shape": "rect", "size": [8, 8] },
              "CharacterController2D": {} } }"#,
        r#"{ "Transform2D": {} }"#,
    );
    // Instantiate through the script interface, as a script would.
    let mut out = String::new();
    assert!(e.script_call(
        br#"{"op":"spawn","prefab":"spark","position":[10,20],"name":"Zap"}"#,
        &mut out
    ));
    assert!(
        out.starts_with(r#"{"id":3,"script":"logic","props":{}}"#),
        "{out}"
    );
    let id = retro32_engine::Entity(3);
    let w = e.world();
    assert_eq!(w.name(id), Some("Zap"));
    assert!(w.has_tag(id, w.tag("fx").unwrap()));
    assert!(w.scripts.contains(id));
    assert_eq!(w.transform2d.get(id).unwrap().position.x, 10.0);
    assert_eq!(w.sprite.get(id).unwrap().frame, 3);
    // Prefabs with a controller cannot be parented, and bad requests fail cleanly.
    assert!(!e.script_call(br#"{"op":"spawn","prefab":"mover","parent":1}"#, &mut out));
    assert!(out.contains("parent does not fit"), "{out}");
    assert!(!e.script_call(
        br#"{"op":"spawn","prefab":"spark","position":[1]}"#,
        &mut out
    ));
    assert!(!e.script_call(br#"{"op":"spawn","prefab":"spark","name":""}"#, &mut out));
    assert!(e.script_call(br#"{"op":"spawn","prefab":"spark","parent":1}"#, &mut out));
    assert!(out.starts_with(r#"{"id":4,"#), "{out}");
    assert_eq!(
        e.world().parent(retro32_engine::Entity(4)),
        Some(retro32_engine::Entity(1))
    );
}

#[test]
fn spawning_is_capped_per_step_and_in_total() {
    let mut e = engine(
        "",
        r#"{ "id": "dot", "name": "Dot", "components": { "Transform2D": {} } }"#,
        r#"{ "Transform2D": {} }"#,
    );
    let mut out = String::new();
    e.step_begin(NO_INPUT);
    let mut spawned = 0;
    for _ in 0..MAX_SPAWNS_PER_STEP + 5 {
        if e.script_call(br#"{"op":"spawn","prefab":"dot"}"#, &mut out) {
            spawned += 1;
        } else {
            assert!(out.starts_with(r#"{"e":-4,"#), "{out}");
        }
    }
    assert_eq!(
        spawned, MAX_SPAWNS_PER_STEP,
        "one step spawns at most {MAX_SPAWNS_PER_STEP}"
    );
    e.step_end();
    e.step_begin(NO_INPUT);
    assert!(
        e.script_call(br#"{"op":"spawn","prefab":"dot"}"#, &mut out),
        "the budget renews each step"
    );
    e.step_end();
    // Keep spawning until the live-entity cap stops it.
    let mut live = e.world().entities().len();
    for _ in 0..40 {
        e.step_begin(NO_INPUT);
        for _ in 0..MAX_SPAWNS_PER_STEP {
            if !e.script_call(br#"{"op":"spawn","prefab":"dot"}"#, &mut out) {
                break;
            }
        }
        e.step_end();
        live = e.world().entities().len();
        if live >= MAX_LIVE_ENTITIES {
            break;
        }
    }
    assert_eq!(live, MAX_LIVE_ENTITIES, "live entities stop at the cap");
    e.step_begin(NO_INPUT);
    assert!(!e.script_call(br#"{"op":"spawn","prefab":"dot"}"#, &mut out));
    assert!(out.contains("too many entities"));
    // Despawning frees room again.
    assert!(e.script_call(br#"{"op":"despawn","id":3}"#, &mut out));
    assert!(e.script_call(br#"{"op":"spawn","prefab":"dot"}"#, &mut out));
}

#[test]
fn scripts_do_not_change_the_world_hash_but_variables_do() {
    let with = engine(
        &script_asset(),
        "",
        r#"{ "Transform2D": {}, "Script": { "script": "logic" } }"#,
    );
    let without = engine("", "", r#"{ "Transform2D": {} }"#);
    // Same world, so the same hash; the asset list and the script component are not simulation state.
    assert_eq!(with.world_hash(), without.world_hash());
    assert_eq!(with.state_hash(), without.state_hash());
    let mut with = with;
    let mut out = String::new();
    assert!(with.script_call(br#"{"op":"varSet","key":"lives","value":3}"#, &mut out));
    assert_ne!(with.state_hash(), without.state_hash());
    assert_eq!(with.world_hash(), without.world_hash());
}

#[test]
fn variables_survive_scene_loads_and_scene_requests_apply_at_the_end_of_the_step() {
    let mut e = engine("", "", r#"{ "Transform2D": {} }"#);
    let mut out = String::new();
    assert!(e.script_call(br#"{"op":"varSet","key":"score","value":7}"#, &mut out));
    e.step_begin(NO_INPUT);
    assert!(e.script_call(br#"{"op":"scene","reload":true}"#, &mut out));
    assert_eq!(e.world().scene(), 0);
    assert!(e.step_end(), "a reload reports that the scene changed");
    assert!(e.script_call(br#"{"op":"varGet","key":"score"}"#, &mut out));
    assert_eq!(out, r#"{"v":7}"#);
    e.step_begin(NO_INPUT);
    assert!(!e.step_end());
}

#[test]
fn scripts_get_the_texts_of_the_project_and_languages_are_not_read() {
    let game = |more: &str| {
        format!(
            r#"{{ "schemaVersion": 2, "engineVersion": "0.1.0", "id": "test", "name": "t", "kind": "2d",
            "settings": {{ "simulation": {{ "fixedStepHz": 60, "seed": 3 }},
              "render2d": {{ "virtualWidth": 320, "virtualHeight": 224, "displayAspect": "square" }} }},
            "scenes": [{{ "id": "main", "name": "Main", "entities": [] }}], "entryScene": "main", {more} }}"#
        )
    };
    let text = game(
        r#""texts": { "won": "You won!", "found": "You found {n} \"gems\"" }, "language": "en", "translations": [{ "id": "fr", "lines": { "@text/won": { "of": "You won!", "text": "Bravo" } } }]"#,
    );
    let mut e = Engine::new(project::load(text.as_bytes()).unwrap(), Box::new(NoRules));
    let mut call = |request: &str| {
        let mut out = String::new();
        let code = e.script_call(request.as_bytes(), &mut out);
        (code, out)
    };
    assert_eq!(
        call(r#"{"op":"words","id":"found"}"#).1,
        r#"{"v":"You found {n} \"gems\""}"#
    );
    assert_eq!(
        call(r#"{"op":"words","id":"won"}"#).1,
        r#"{"v":"You won!"}"#
    );
    assert!(!call(r#"{"op":"words","id":"lost"}"#).0, "no such text");

    for (more, message) in [
        (r#""texts": []"#, "/texts: must be object"),
        (r#""texts": { "Not ok": "a" }"#, "small letters"),
        (r#""texts": { "a": "" }"#, "/texts/a: must be a string of 1"),
        (r#""texts": { "a": 1 }"#, "/texts/a"),
        (r#""language": 1"#, "/language"),
        (r#""translations": {}"#, "/translations"),
    ] {
        let error = project::load(game(more).as_bytes())
            .unwrap_err()
            .to_string();
        assert!(error.contains(message), "{error}\n  {message}");
    }
}
