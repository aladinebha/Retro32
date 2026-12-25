//! Chapters, quests and endings: when they open, when they are done or failed,
//! what they give, what the story and the scripts see of them, and that a saved
//! game has them.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use retro32_engine::input::RawInput;
use retro32_engine::progress::State::{self, Done, Failed, Locked, Open};
use retro32_engine::save;
use retro32_engine::{Engine, NoRules, Project, project};

const PROGRESS: &str = r#"
  { "id": "gate", "kind": "chapter", "label": "The gate", "start": { "scene": "yard", "at": "Hero" } },
  { "id": "find-key", "in": "gate", "kind": "quest", "done": { "var": "key", "equals": true } },
  { "id": "flowers", "in": "gate", "kind": "quest", "optional": true, "done": { "var": "flowers", "gte": 3 },
    "failed": { "var": "rain", "equals": true },
    "gives": [{ "type": "add", "var": "coins", "value": 10 }, { "type": "set", "var": "crown", "value": true }] },
  { "id": "bridge", "kind": "chapter", "needs": { "node": "gate", "is": "done" } },
  { "id": "toll", "in": "bridge", "kind": "quest", "done": { "var": "coins", "gte": 12 }, "failed": { "var": "lost", "equals": true } },
  { "id": "good", "kind": "ending", "needs": { "node": "bridge", "is": "done" }, "done": { "var": "trust", "gte": 3 } },
  { "id": "sad", "kind": "ending", "needs": { "node": "bridge", "is": "failed" }, "done": { "node": "bridge", "is": "failed" } }"#;

fn text(progress: &str) -> String {
    let progress = if progress.is_empty() {
        String::new()
    } else {
        format!(r#""progress": [{progress}],"#)
    };
    format!(
        r#"{{ "schemaVersion": 2, "engineVersion": "0.1.0", "id": "gate-and-bridge", "name": "t", "kind": "2d",
        "settings": {{ "simulation": {{ "fixedStepHz": 60, "seed": 3 }}, "render2d": {{ "virtualWidth": 320, "virtualHeight": 240, "displayAspect": "square" }} }},
        "variables": [
          {{ "id": "key", "type": "bool" }}, {{ "id": "rain", "type": "bool" }}, {{ "id": "lost", "type": "bool" }}, {{ "id": "crown", "type": "bool" }},
          {{ "id": "flowers", "type": "int" }}, {{ "id": "coins", "type": "int", "start": 0, "min": 0, "max": 99 }}, {{ "id": "trust", "type": "int" }},
          {{ "id": "word", "type": "text" }} ],
        {progress}
        "story": {{ "dialogues": [ {{ "id": "talk", "passages": [ {{ "id": "start", "steps": [
          {{ "type": "if", "when": {{ "node": "find-key", "is": "done" }}, "then": [{{ "type": "set", "var": "word", "value": "yes" }}], "else": [{{ "type": "set", "var": "word", "value": "no" }}] }} ] }} ] }} ] }},
        "scenes": [ {{ "id": "yard", "name": "The yard", "entities": [
          {{ "id": 1, "name": "Hero", "components": {{ "Transform2D": {{}}, "Tags": ["player"] }} }},
          {{ "id": 2, "name": "Talk", "components": {{ "Transform2D": {{}}, "DialoguePlayer": {{ "dialogue": "talk", "autoplay": false }} }} }} ] }} ],
        "entryScene": "yard" }}"#
    )
}

fn load(progress: &str) -> Project {
    project::load(text(progress).as_bytes()).unwrap_or_else(|e| panic!("{e}"))
}

fn game() -> Engine {
    Engine::new(load(PROGRESS), Box::new(NoRules))
}

fn call(e: &mut Engine, req: &str) -> String {
    let mut out = String::new();
    let ok = e.script_call(req.as_bytes(), &mut out);
    assert!(ok, "{req}: {out}");
    out
}

fn set(e: &mut Engine, name: &str, value: &str) {
    call(
        e,
        &format!(r#"{{"op":"varSet","key":"{name}","value":{value}}}"#),
    );
}

fn steps(e: &mut Engine, n: usize) {
    for _ in 0..n {
        e.step(RawInput::default());
    }
}

fn state(e: &Engine, id: &str) -> State {
    e.world().vars.states()[e.project().progress.find(id).unwrap()]
}

fn states(e: &Engine) -> Vec<State> {
    e.world().vars.states().to_vec()
}

#[test]
fn what_needs_nothing_is_open_before_the_first_step() {
    assert_eq!(
        states(&game()),
        [Open, Open, Open, Locked, Locked, Locked, Locked]
    );
}

#[test]
fn a_chapter_is_done_when_the_parts_that_count_are_and_opens_the_next() {
    let mut e = game();
    set(&mut e, "key", "true");
    steps(&mut e, 1);
    assert_eq!(state(&e, "find-key"), Done);
    // The chapter stands before its quests, so it follows one step later.
    assert_eq!(state(&e, "gate"), Open);
    steps(&mut e, 1);
    assert_eq!(state(&e, "gate"), Done);
    assert_eq!((state(&e, "bridge"), state(&e, "toll")), (Open, Open));
    assert_eq!(
        state(&e, "flowers"),
        Open,
        "what is optional can still be done"
    );
}

#[test]
fn what_is_done_gives_once_and_stays_done() {
    let mut e = game();
    set(&mut e, "flowers", "3");
    steps(&mut e, 3);
    assert_eq!(state(&e, "flowers"), Done);
    let status = e.status_json();
    assert!(status.contains(r#""coins":10"#), "{status}");
    assert!(status.contains(r#""crown":true"#), "{status}");
    assert!(status.contains(r#""progress:flowers":"done""#), "{status}");
    set(&mut e, "flowers", "0");
    set(&mut e, "coins", "0");
    steps(&mut e, 3);
    set(&mut e, "flowers", "5");
    steps(&mut e, 3);
    assert_eq!(state(&e, "flowers"), Done);
    assert!(e.status_json().contains(r#""coins":0"#));
}

#[test]
fn a_new_game_begins_with_nothing_done() {
    let mut e = game();
    let first = states(&e);
    set(&mut e, "key", "true");
    set(&mut e, "flowers", "3");
    steps(&mut e, 3);
    assert_eq!(state(&e, "gate"), Done);
    call(&mut e, r#"{"op":"newGame"}"#);
    assert_eq!(state(&e, "gate"), Done, "only when the step ends");
    steps(&mut e, 1);
    assert_eq!(states(&e), first);
    let status = e.status_json();
    assert!(status.contains(r#""coins":0"#), "{status}");
    steps(&mut e, 5);
    assert_eq!(states(&e), first);
}

#[test]
fn a_failed_part_fails_the_chapter_unless_it_is_optional() {
    let mut e = game();
    set(&mut e, "rain", "true");
    set(&mut e, "key", "true");
    steps(&mut e, 2);
    assert_eq!((state(&e, "flowers"), state(&e, "gate")), (Failed, Done));
    set(&mut e, "lost", "true");
    steps(&mut e, 3);
    assert_eq!((state(&e, "toll"), state(&e, "bridge")), (Failed, Failed));
    assert_eq!((state(&e, "sad"), state(&e, "good")), (Done, Locked));
}

#[test]
fn a_saved_game_has_them_and_a_new_one_begins_again() {
    let mut e = game();
    set(&mut e, "key", "true");
    set(&mut e, "flowers", "3");
    // What the step does that saves is in the saved game.
    call(&mut e, r#"{"op":"save"}"#);
    steps(&mut e, 1);
    let record = e.take_record().unwrap().unwrap();
    assert!(
        record.contains(r#""progress":{"gate":"open","find-key":"done","flowers":"done"}"#),
        "{record}"
    );
    steps(&mut e, 2);
    let later = states(&e);

    let mut again = game();
    let reading = save::read(again.project(), record.as_bytes());
    assert_eq!(reading.refusal, None);
    assert!(again.begin(reading.record.clone(), true));
    steps(&mut again, 2);
    assert_eq!(states(&again), later);
    assert!(
        again.status_json().contains(r#""coins":10"#),
        "nothing is given twice"
    );
    // Going back inside the game takes back what came after.
    set(&mut again, "coins", "12");
    steps(&mut again, 2);
    assert_eq!(state(&again, "bridge"), Done);
    call(&mut again, r#"{"op":"load"}"#);
    steps(&mut again, 1);
    assert_eq!(state(&again, "bridge"), Locked);

    again.begin(reading.record, false);
    assert_eq!(states(&again), states(&game()));
}

#[test]
fn a_save_from_before_a_change_of_the_game_still_works() {
    let mut e = game();
    let old = r#"{"format":1,"game":"gate-and-bridge","saved":{"scene":"yard","variables":{"key":true},"steps":1,
        "progress":{"gate":"done","old-quest":"done"}}}"#;
    let reading = save::read(e.project(), old.as_bytes());
    assert_eq!(
        reading.notes,
        ["old-quest: the game has no such chapter, quest or ending"]
    );
    assert!(e.begin(reading.record, true));
    assert_eq!((state(&e, "gate"), state(&e, "find-key")), (Done, Done));
    for bad in [
        r#""progress":["gate"]"#,
        r#""progress":{"gate":"finished"}"#,
        r#""progress":{"gate":1}"#,
    ] {
        let text = format!(
            r#"{{"format":1,"game":"gate-and-bridge","saved":{{"scene":"yard","steps":1,{bad}}}}}"#
        );
        let refusal = save::read(e.project(), text.as_bytes()).refusal.unwrap();
        assert_eq!(refusal.problem.id(), "damaged", "{bad}");
    }
}

#[test]
fn stories_and_scripts_ask_for_them() {
    let mut e = game();
    set(&mut e, "key", "true");
    steps(&mut e, 1);
    call(
        &mut e,
        r#"{"op":"dialogue","id":2,"do":"play","dialogue":"talk"}"#,
    );
    steps(&mut e, 2);
    assert!(
        e.status_json().contains(r#""word":"yes""#),
        "{}",
        e.status_json()
    );
    assert_eq!(
        call(&mut e, r#"{"op":"progress","id":"find-key"}"#),
        r#"{"v":"done"}"#
    );
    let mut out = String::new();
    assert!(!e.script_call(br#"{"op":"progress","id":"nothing"}"#, &mut out));
    assert!(out.contains("no such chapter, quest or ending"), "{out}");
}

#[test]
fn the_states_count_in_the_hash_and_a_game_without_them_has_none() {
    let plain = r#"{ "id": "a", "kind": "quest", "done": { "var": "key", "equals": true } }"#;
    let other = r#"{ "id": "a", "kind": "quest", "needs": { "var": "key", "equals": true } }"#;
    let game = |progress: &str| {
        let words = text(progress).replace(
            r#"{ "node": "find-key", "is": "done" }"#,
            r#"{ "var": "key", "equals": true }"#,
        );
        Engine::new(project::load(words.as_bytes()).unwrap(), Box::new(NoRules))
    };
    let hash = |progress: &str| game(progress).state_hash();
    assert_ne!(hash(plain), hash(other));
    let e = game("");
    assert!(e.world().vars.states().is_empty());
}

#[test]
fn what_cannot_be_is_refused_with_its_place() {
    for (progress, reason) in [
        (
            r#"{ "id": "a", "kind": "quest" }, { "id": "a", "kind": "quest" }"#,
            "/progress/1/id: progress id \"a\" is duplicated",
        ),
        (
            r#"{ "id": "a", "kind": "level" }"#,
            "/progress/0/kind: must be one of",
        ),
        (
            r#"{ "id": "a", "kind": "quest", "in": "b" }, { "id": "b", "kind": "chapter" }"#,
            "/progress/0/in: \"b\" must stand before",
        ),
        (
            r#"{ "id": "a", "kind": "quest", "in": "a" }"#,
            "/progress/0/in: \"a\" must stand before",
        ),
        (
            r#"{ "id": "a", "kind": "quest", "in": "z" }"#,
            "/progress/0/in: progress node \"z\" does not exist",
        ),
        (
            r#"{ "id": "a", "kind": "quest", "needs": { "node": "z", "is": "done" } }"#,
            "/progress/0/needs/node: progress node \"z\" does not exist",
        ),
        (
            r#"{ "id": "a", "kind": "quest", "needs": { "node": "a", "is": "ready" } }"#,
            "/progress/0/needs/is: must be one of",
        ),
        (
            r#"{ "id": "a", "kind": "quest", "done": { "var": "nothing", "gte": 1 } }"#,
            "/progress/0/done/var: variable \"nothing\" is not declared",
        ),
        (
            r#"{ "id": "a", "kind": "quest", "start": { "scene": "moon" } }"#,
            "/progress/0/start/scene: scene \"moon\" does not exist",
        ),
        (
            r#"{ "id": "a", "kind": "quest", "start": { "scene": "yard", "at": "Moon" } }"#,
            "/progress/0/start/at: scene \"yard\" has nothing called \"Moon\"",
        ),
        (
            r#"{ "id": "a", "kind": "quest", "gives": [{ "type": "set", "var": "coins", "value": "many" }] }"#,
            "/progress/0/gives/0/value",
        ),
        (
            r#"{ "id": "a", "kind": "quest", "gives": [{ "type": "say", "var": "coins", "value": 1 }] }"#,
            "/progress/0/gives/0/type: must be one of",
        ),
    ] {
        let words = text(progress).replace(
            r#"{ "node": "find-key", "is": "done" }"#,
            r#"{ "var": "key", "equals": true }"#,
        );
        let e = project::load(words.as_bytes())
            .err()
            .unwrap_or_else(|| panic!("accepted: {progress}"))
            .to_string();
        assert!(
            e.contains(reason),
            "{progress}\n  {e}\n  should be: {reason}"
        );
    }
}
