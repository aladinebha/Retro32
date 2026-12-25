//! Saved games: what is kept and where the game goes on, new games beside a
//! saved one, records that are damaged, foreign, newer or older than the game,
//! and places at which scenes are entered.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use retro32_engine::input::RawInput;
use retro32_engine::json::{self, Value};
use retro32_engine::save::{self, MAX_RECORD_BYTES, Problem, Reading};
use retro32_engine::vars::Var;
use retro32_engine::{Engine, Entity, NoRules, Project, project};

const VARIABLES: &str = r#"
  { "id": "coins", "type": "int", "start": 3, "min": 0, "max": 99 },
  { "id": "name", "type": "text" },
  { "id": "way", "type": "list" },
  { "id": "best", "type": "int", "start": 10, "keep": "always" },
  { "id": "shake", "type": "number", "keep": "never" },
  { "begins": "door_", "type": "bool" },
  { "begins": "seen_", "type": "bool", "keep": "always" }"#;

const STORY: &str = r#"
  { "id": "talk", "passages": [
    { "id": "start", "steps": [
      { "type": "background", "atlas": "people", "clip": "night" },
      { "type": "music", "sound": "song" },
      { "type": "show", "who": "mia", "face": "happy", "at": "left" },
      { "type": "show", "who": "ben", "at": "right" },
      { "type": "add", "var": "coins", "value": 5 },
      { "type": "hide", "who": "ben" },
      { "type": "event", "name": "gift" },
      { "type": "save", "at": "Well" },
      { "type": "add", "var": "coins", "value": 20 },
      { "type": "say", "who": "mia", "text": "one" },
      { "type": "save" },
      { "type": "say", "who": "mia", "text": "two" },
      { "type": "go", "to": "tea" } ] },
    { "id": "tea", "steps": [
      { "type": "say", "text": "three" },
      { "type": "scene", "to": "cave", "at": "Lantern" } ] } ] }"#;

/// A game with a yard and a cave. The text can be changed before it is read.
fn text() -> String {
    let thing = |id: u32, name: &str, more: &str| {
        format!(r#"{{ "id": {id}, "name": "{name}", "components": {{ {more} }} }}"#)
    };
    let at = |x: i32, y: i32| format!(r#""Transform2D": {{ "position": [{x}, {y}] }}"#);
    let yard = [
        thing(
            1,
            "Hero",
            &format!(r#"{}, "Tags": ["player"]"#, at(10, 20)),
        ),
        thing(2, "Well", &at(100, 120)),
        thing(
            3,
            "Talk",
            r#""Transform2D": {}, "DialoguePlayer": { "dialogue": "talk", "autoplay": false }"#,
        ),
        r#"{ "id": 4, "name": "Line", "parent": 3, "components": { "Transform2D": {}, "Text2D": { "atlas": "letters" } } }"#.to_string(),
    ];
    let cave = [
        thing(1, "Hero", &format!(r#"{}, "Tags": ["player"]"#, at(0, 0))),
        thing(
            2,
            "Wall",
            r#""Transform2D": { "position": [50, 10], "scale": [2, 2] }"#,
        ),
        r#"{ "id": 3, "name": "Lantern", "parent": 2, "components": { "Transform2D": { "position": [10, 5] } } }"#.to_string(),
    ];
    format!(
        r#"{{ "schemaVersion": 2, "engineVersion": "0.1.0", "id": "well-and-cave", "name": "t", "kind": "2d",
        "settings": {{ "simulation": {{ "fixedStepHz": 60, "seed": 3 }}, "render2d": {{ "virtualWidth": 320, "virtualHeight": 240, "displayAspect": "square" }} }},
        "variables": [{VARIABLES}],
        "assets": [
          {{ "id": "people", "kind": "atlas", "source": "builtin:hero", "grid": {{ "cell": [32, 32], "columns": 4, "frames": 4 }},
            "clips": {{ "normal": {{ "frames": [0], "fps": 1 }}, "happy": {{ "frames": [1], "fps": 1 }}, "night": {{ "frames": [3], "fps": 1 }} }} }},
          {{ "id": "letters", "kind": "atlas", "source": "builtin:letters", "grid": {{ "cell": [8, 10], "columns": 8, "frames": 28 }},
            "font": {{ "chars": "abcdefghijklmnopqrstuvwxyz ?", "spacing": 0, "lineHeight": 12 }} }},
          {{ "id": "song", "kind": "sound", "source": "assets/song.mp3", "seconds": 60, "group": "music" }},
          {{ "id": "wind", "kind": "sound", "source": "assets/wind.mp3", "seconds": 60, "group": "ambience", "loop": true }} ],
        "story": {{ "characters": [ {{ "id": "mia", "name": "Mia", "atlas": "people" }}, {{ "id": "ben", "name": "Ben" }} ], "dialogues": [{STORY}] }},
        "scenes": [
          {{ "id": "yard", "name": "The yard", "sound": {{ "ambience": "wind" }}, "entities": [{}] }},
          {{ "id": "cave", "name": "The cave", "entities": [{}] }} ],
        "entryScene": "yard" }}"#,
        yard.join(","),
        cave.join(",")
    )
}

fn load(text: &str) -> Project {
    project::load(text.as_bytes()).unwrap_or_else(|e| panic!("{e}"))
}

fn new_game() -> Engine {
    Engine::new(load(&text()), Box::new(NoRules))
}

/// The game `text` with `record`, gone on with if `go_on`.
fn begin_with(text: &str, record: &str, go_on: bool) -> (Engine, Reading) {
    let mut e = Engine::new(load(text), Box::new(NoRules));
    let reading = save::read(e.project(), record.as_bytes());
    let goes_on = e.begin(reading.record.clone(), go_on);
    assert_eq!(goes_on, go_on && reading.refusal.is_none(), "{reading:?}");
    (e, reading)
}

fn go_on(record: &str) -> Engine {
    let (e, reading) = begin_with(&text(), record, true);
    assert_eq!(
        (reading.refusal, reading.notes),
        (None, Vec::<String>::new())
    );
    e
}

fn call(e: &mut Engine, req: &str) -> Value {
    let mut out = String::new();
    let ok = e.script_call(req.as_bytes(), &mut out);
    assert!(ok, "{req}: {out}");
    json::parse(out.as_bytes()).unwrap()
}

fn refused(e: &mut Engine, req: &str) -> bool {
    !e.script_call(req.as_bytes(), &mut String::new())
}

/// One step in which a script asks for all of this.
fn step(e: &mut Engine, requests: &[&str]) {
    e.step_begin(RawInput::default());
    for r in requests {
        call(e, r);
    }
    e.step_end();
}

fn idle(e: &mut Engine, steps: u32) {
    for _ in 0..steps {
        step(e, &[]);
    }
}

fn set(name: &str, value: &str) -> String {
    format!(r#"{{"op":"varSet","key":"{name}","value":{value}}}"#)
}

fn num(e: &Engine, name: &str) -> Option<f64> {
    match e.world().vars.get(name) {
        Some(Var::Num(n)) => Some(*n),
        None => None,
        v => panic!("{v:?}"),
    }
}

fn hero(e: &Engine) -> (f32, f32) {
    let t = e.world().transform2d.get(Entity(1)).unwrap();
    (t.position.x, t.position.y)
}

fn scene(e: &Engine) -> &str {
    &e.project().scenes[e.world().scene()].id
}

fn entered(e: &mut Engine) -> String {
    match call(e, r#"{"op":"entered"}"#).get("v") {
        Some(Value::String(s)) => s.clone(),
        v => panic!("{v:?}"),
    }
}

fn yes(e: &mut Engine, op: &str) -> bool {
    call(e, &format!(r#"{{"op":"{op}"}}"#)).get("v") == Some(&Value::Bool(true))
}

fn record(e: &mut Engine) -> String {
    e.take_record().expect("something new").unwrap()
}

/// A game that was saved at the well after a while, and its record.
fn at_the_well() -> (Engine, String) {
    let mut e = new_game();
    assert!(e.take_record().is_none(), "nothing is to be kept yet");
    idle(&mut e, 9);
    step(
        &mut e,
        &[
            &set("coins", "7"),
            &set("name", r#""Zoë \"Z\"""#),
            &set("way", "[1, -2.5, 0.1]"),
            &set("best", "25"),
            &set("shake", "0.5"),
            &set("door_2", "true"),
            &set("seen_well", "true"),
            r#"{"op":"save","at":"Well"}"#,
            // Of the same step, and it counts.
            &set("coins", "8"),
        ],
    );
    let text = record(&mut e);
    assert!(e.take_record().is_none(), "it is told once");
    (e, text)
}

#[test]
fn a_game_goes_on_where_it_was_saved() {
    let (mut old, text) = at_the_well();
    let mut e = go_on(&text);
    assert_eq!((scene(&e), hero(&e)), ("yard", (100.0, 120.0)));
    assert_eq!(entered(&mut e), "Well");
    assert_eq!(num(&e, "coins"), Some(8.0), "the end of the step counts");
    assert_eq!(e.world().vars.get("name"), old.world().vars.get("name"));
    assert_eq!(e.world().vars.get("way"), old.world().vars.get("way"));
    assert_eq!(e.world().vars.get("door_2"), Some(&Var::Bool(true)));
    assert_eq!(num(&e, "best"), Some(25.0));
    assert_eq!(e.world().vars.get("seen_well"), Some(&Var::Bool(true)));
    assert_eq!(num(&e, "shake"), None, "it only mattered at that moment");
    assert!(yes(&mut e, "saved"));
    assert_eq!((e.world().tick, e.world().steps_played()), (0, 10));
    assert!(e.take_record().is_none(), "that is what the host has");

    // Going back in a running game leads to the same place.
    step(&mut old, &[&set("coins", "50"), r#"{"op":"load"}"#]);
    assert_eq!(hero(&old), hero(&e));
    assert_eq!(old.world_hash_without_time(), e.world_hash_without_time());
    assert_eq!(num(&old, "coins"), Some(8.0));
    assert_eq!(num(&old, "shake"), None);
    idle(&mut old, 5);
    assert_eq!(old.world().steps_played(), 15);

    // The same record and the same inputs give the same game.
    let mut again = go_on(&text);
    assert_eq!(again.state_hash(), e.state_hash());
    idle(&mut again, 30);
    idle(&mut e, 30);
    assert_eq!(again.state_hash(), e.state_hash());
    let mut fresh = new_game();
    idle(&mut fresh, 30);
    assert_ne!(fresh.state_hash(), e.state_hash());
}

/// For games of different ages: everything but the clock and the dice.
trait WithoutTime {
    fn world_hash_without_time(&self) -> Vec<(u32, u32, u32)>;
}

impl WithoutTime for Engine {
    fn world_hash_without_time(&self) -> Vec<(u32, u32, u32)> {
        let w = self.world();
        let all = w.transform2d.iter();
        all.map(|(e, t)| (e.0, t.position.x.to_bits(), t.position.y.to_bits()))
            .collect()
    }
}

#[test]
fn a_new_game_keeps_best_scores_and_does_not_see_the_saved_game() {
    let (_, text) = at_the_well();
    let (mut e, _) = begin_with(&self::text(), &text, false);
    assert_eq!((scene(&e), hero(&e)), ("yard", (10.0, 20.0)));
    assert_eq!(num(&e, "coins"), Some(3.0), "the start");
    assert_eq!(num(&e, "best"), Some(25.0));
    assert!(!yes(&mut e, "saved"));
    assert!(!yes(&mut e, "load"));
    step(&mut e, &[]);
    assert!(e.take_record().is_none());

    // A better score is written with the saved game that is still there.
    step(&mut e, &[&set("best", "30")]);
    let newer = record(&mut e);
    let old = go_on(&newer);
    assert_eq!(
        (num(&old, "best"), num(&old, "coins")),
        (Some(30.0), Some(8.0))
    );

    // The first time that the new game is saved, it takes the place of the old one.
    step(&mut e, &[r#"{"op":"save"}"#]);
    let e2 = go_on(&record(&mut e));
    assert_eq!((num(&e2, "coins"), hero(&e2)), (Some(3.0), (10.0, 20.0)));

    // Forgetting leaves only the best score.
    step(&mut e, &[r#"{"op":"forget"}"#]);
    let text = record(&mut e);
    let reading = save::read(e.project(), text.as_bytes());
    assert_eq!((&reading.refusal, reading.notes.len()), (&None, 0));
    assert!(
        reading
            .to_json(e.project())
            .starts_with(r#"{"saved":null,"problem":null"#)
    );
    let mut e = Engine::new(load(&self::text()), Box::new(NoRules));
    assert!(!e.begin(reading.record, true), "nothing to go on with");
    assert_eq!((num(&e, "best"), num(&e, "coins")), (Some(30.0), Some(3.0)));
}

#[test]
fn what_is_always_kept_is_not_written_in_every_step() {
    let mut e = new_game();
    let mut written = Vec::new();
    for i in 0..150 {
        step(&mut e, &[&set("best", &(i + 20).to_string())]);
        if let Some(text) = e.take_record() {
            written.push((e.world().tick, text.unwrap()));
        }
    }
    let ticks: Vec<u64> = written.iter().map(|w| w.0).collect();
    assert_eq!(ticks, [1, 61, 121]);
    idle(&mut e, 60);
    // The last change is not lost.
    let (e, _) = begin_with(&text(), &record(&mut e), false);
    assert_eq!(num(&e, "best"), Some(169.0));
}

#[test]
fn a_story_goes_on_behind_the_step_that_saves() {
    let mut e = new_game();
    let play = r#"{"op":"dialogue","id":3,"do":"play"}"#;
    step(&mut e, &[play]);
    // The event comes before the save in the story, so what a script makes of it is saved too.
    e.step_begin(RawInput::default());
    assert_eq!(e.events().len(), 1);
    call(&mut e, &set("name", r#""gift""#));
    e.step_end();
    let text = record(&mut e);
    assert!(text.contains(r#""after":1"#), "{text}");
    idle(&mut e, 2);
    assert_eq!(num(&e, "coins"), Some(28.0));

    let mut e2 = go_on(&text);
    assert_eq!(hero(&e2), (100.0, 120.0), "the step names the well");
    assert_eq!(e2.world().vars.get("name"), Some(&Var::Text("gift".into())));
    assert_eq!(num(&e2, "coins"), Some(8.0));
    idle(&mut e2, 1);
    let say = r#"{"op":"dialogue","id":3}"#;
    let now = call(&mut e2, say);
    assert_eq!(now.get("line"), Some(&Value::String("one".into())));
    assert_eq!(num(&e2, "coins"), Some(28.0), "added once, not twice");
    // Mia is still there, and Ben has gone. The music is the one of the story.
    let mut keep = String::new();
    json::write_value(&mut keep, &json::parse(text.as_bytes()).unwrap());
    assert!(
        keep.contains(r#""stage":[{"who":"mia","face":"happy"},null,null]"#),
        "{keep}"
    );
    assert!(
        keep.contains(r#""background":{"atlas":"people","clip":"night"}"#),
        "{keep}"
    );
    assert!(
        keep.contains(r#""music":{"sound":"song","volume":1}"#),
        "{keep}"
    );
    assert!(
        !keep.contains("ambience"),
        "it is the one of the scene: {keep}"
    );
    let song = e2.project().asset_handle("song");
    assert_eq!(e2.world().sounds.music().map(|v| v.sound), song);

    // On to the second save, which names no thing: the scene was entered at the well.
    let next = r#"{"op":"dialogue","id":3,"do":"next"}"#;
    step(&mut e2, &[next]);
    idle(&mut e2, 1);
    let text = record(&mut e2);
    assert!(text.contains(r#""after":2"#) && text.contains(r#""point":"Well""#));
    let mut e3 = go_on(&text);
    idle(&mut e3, 1);
    let now = call(&mut e3, say);
    assert_eq!(now.get("line"), Some(&Value::String("two".into())));
    // And through the other passage into the cave, to the lantern.
    for _ in 0..2 {
        step(&mut e3, &[next]);
        idle(&mut e3, 1);
    }
    assert_eq!(scene(&e3), "cave");
    assert_eq!(entered(&mut e3), "Lantern");
}

#[test]
fn scenes_are_entered_at_a_thing_and_begin_again_there() {
    let mut e = new_game();
    assert_eq!(entered(&mut e), "");
    let plain = e.state_hash();
    step(&mut e, &[r#"{"op":"scene","id":"cave","at":"Lantern"}"#]);
    // The lantern hangs on a wall that is twice as large.
    assert_eq!((scene(&e), hero(&e)), ("cave", (70.0, 20.0)));
    assert_eq!(entered(&mut e), "Lantern");
    let first = e.world_hash_without_time();
    step(&mut e, &[r#"{"op":"teleport","id":1,"position":[5,5]}"#]);
    step(&mut e, &[r#"{"op":"scene","reload":true}"#]);
    assert_eq!(first, e.world_hash_without_time());
    // A game that is saved without a thing goes on where the scene was entered.
    step(&mut e, &[r#"{"op":"save"}"#]);
    assert_eq!(hero(&go_on(&record(&mut e))), (70.0, 20.0));
    step(&mut e, &[r#"{"op":"scene","id":"yard"}"#]);
    assert_eq!((hero(&e), entered(&mut e)), ((10.0, 20.0), String::new()));

    // Mistakes in scripts are told to them.
    for wrong in [
        r#"{"op":"scene","id":"cave","at":"Well"}"#,
        r#"{"op":"save","at":"Lantern"}"#,
        r#"{"op":"save","at":5}"#,
    ] {
        assert!(refused(&mut e, wrong), "{wrong}");
    }
    let mut e = new_game();
    assert_eq!(e.state_hash(), plain);
    assert!(!yes(&mut e, "load"), "there is no saved game");
}

/// The text of a record in which something was replaced, without its checksum.
fn changed(record: &str, from: &str, to: &str) -> String {
    let (body, _) = record.split_once(r#","checksum":"#).unwrap();
    assert!(body.contains(from), "{from} in {body}");
    format!("{}}}", body.replace(from, to))
}

fn problem(text: &str, record: &str) -> Option<Problem> {
    save::read(&load(text), record.as_bytes())
        .refusal
        .map(|r| r.problem)
}

#[test]
fn every_damage_is_found() {
    let (_, record) = at_the_well();
    let p = load(&text());
    assert_eq!(save::read(&p, record.as_bytes()).refusal, None);
    for end in 0..record.len() {
        let r = save::read(&p, &record.as_bytes()[..end]);
        assert_eq!(r.refusal.map(|r| r.problem), Some(Problem::Damaged));
    }
    for at in 0..record.len() {
        for by in [1u8, 0x20, 0x80] {
            let mut bytes = record.clone().into_bytes();
            bytes[at] ^= by;
            let r = save::read(&p, &bytes);
            assert!(r.refusal.is_some(), "byte {at} ^ {by}");
            assert_eq!(r.record, save::Record::default());
        }
    }
    for text in [
        "",
        "null",
        "[]",
        "{}",
        "hello",
        r#"{"format":"1"}"#,
        r#"{"format":1}"#,
        r#"{"format":0,"game":"well-and-cave"}"#,
    ] {
        assert_eq!(
            problem(&self::text(), text),
            Some(Problem::Damaged),
            "{text}"
        );
    }
    let long = format!("{}{}", record, " ".repeat(MAX_RECORD_BYTES));
    assert_eq!(problem(&self::text(), &long), Some(Problem::Damaged));
    // Another order and other spaces are no damage.
    let v = json::parse(record.as_bytes()).unwrap();
    let Value::Object(mut members) = v else {
        panic!()
    };
    members.reverse();
    let mut other = String::from(" ");
    json::write_value(&mut other, &Value::Object(members));
    assert_eq!(problem(&self::text(), &other.replace(":", " : ")), None);
}

#[test]
fn a_record_of_another_game_or_a_later_version_is_refused_with_a_sentence() {
    let (_, record) = at_the_well();
    let say = |text: &str, record: &str| {
        let r = save::read(&load(text), record.as_bytes());
        assert_eq!(r.record.clone(), save::Record::default());
        r.refusal.map(|r| (r.problem, r.message)).unwrap()
    };
    let other = text().replace("well-and-cave", "somewhere-else");
    let (problem, words) = say(&other, &record);
    assert_eq!(problem, Problem::Foreign);
    assert_eq!(
        words,
        "this saved game belongs to another game (\"well-and-cave\")"
    );
    let later = changed(&record, r#""format":1"#, r#""format":2,"more":[]"#);
    let (problem, words) = say(&text(), &later);
    assert_eq!(problem, Problem::Newer);
    assert_eq!(
        words,
        "this saved game was made by a newer version of the game"
    );
}

#[test]
fn an_older_saved_game_goes_on_in_a_game_that_was_changed() {
    let (_, record) = at_the_well();
    let newer = text()
        .replace(
            r#"{ "id": "coins", "type": "int", "start": 3, "min": 0, "max": 99 }"#,
            r#"{ "id": "coins", "type": "int", "start": 3, "min": 0, "max": 5 }, { "id": "hat", "type": "bool", "start": true }"#,
        )
        .replace(r#"{ "id": "way", "type": "list" },"#, "")
        .replace(r#""id": "name", "type": "text""#, r#""id": "name", "type": "int""#)
        .replace(
            r#"{ "begins": "door_", "type": "bool" }"#,
            r#"{ "begins": "door_", "type": "bool", "keep": "always" }"#,
        )
        .replace(r#""name": "Well""#, r#""name": "Fountain""#)
        .replace(r#""at": "Well""#, r#""at": "Fountain""#);
    let (e, reading) = begin_with(&newer, &record, true);
    assert_eq!(num(&e, "coins"), Some(5.0), "as many as there can be now");
    assert_eq!(
        e.world().vars.get("hat"),
        Some(&Var::Bool(true)),
        "the start"
    );
    assert_eq!(e.world().vars.get("name"), None);
    assert_eq!(e.world().vars.get("door_2"), Some(&Var::Bool(true)));
    assert_eq!(hero(&e), (10.0, 20.0));
    let notes: Vec<&str> = reading.notes.iter().map(|n| &n[..15]).collect();
    assert_eq!(
        notes,
        ["name: the varia", "way: the projec", "the scene \"yard"]
    );

    // Without its scene there is no place to go on. The best score stays.
    let newer = text()
        .replace(r#""id": "yard""#, r#""id": "garden""#)
        .replace(r#""entryScene": "yard""#, r#""entryScene": "garden""#);
    let r = save::read(&load(&newer), record.as_bytes());
    let refusal = r.refusal.unwrap();
    assert_eq!(refusal.problem, Problem::Gone);
    assert_eq!(
        refusal.message,
        "the place where this game was saved is not in the game any more: there is no scene \"yard\""
    );
    let mut e = Engine::new(load(&newer), Box::new(NoRules));
    e.begin(r.record, false);
    assert_eq!((num(&e, "best"), num(&e, "coins")), (Some(25.0), Some(3.0)));
}

#[test]
fn an_older_place_in_a_story_goes_on_in_a_story_that_was_changed() {
    let mut e = new_game();
    step(&mut e, &[r#"{"op":"dialogue","id":3,"do":"play"}"#]);
    idle(&mut e, 2);
    step(&mut e, &[r#"{"op":"dialogue","id":3,"do":"next"}"#]);
    idle(&mut e, 1);
    let record = record(&mut e);
    assert!(record.contains(r#""after":2"#));
    // One save less, no Mia, another picture, another name for the player of dialogues.
    let newer = text()
        .replace(
            r#"{ "type": "save" },
      { "type": "say", "who": "mia", "text": "two" }"#,
            r#"{ "type": "say", "text": "two" }"#,
        )
        .replace(r#""who": "mia""#, r#""who": "ben""#)
        .replace(r#"{ "id": "mia", "name": "Mia", "atlas": "people" }, "#, "")
        .replace(r#""night""#, r#""day""#)
        .replace(r#""name": "Talk""#, r#""name": "Words""#);
    let (mut e, reading) = begin_with(&newer, &record, true);
    assert_eq!(reading.notes.len(), 2, "{:?}", reading.notes);
    idle(&mut e, 1);
    let now = call(&mut e, r#"{"op":"dialogue","id":3}"#);
    assert_eq!(now.get("line"), Some(&Value::String("one".into())));
    assert_eq!(now.get("playing"), Some(&Value::Bool(true)));
    for (from, to) in [
        (r#""id": "start", "steps""#, r#""id": "begin", "steps""#),
        (r#""id": "talk""#, r#""id": "chat""#),
        (
            r#""DialoguePlayer": { "dialogue": "talk", "autoplay": false }"#,
            r#""Tags": []"#,
        ),
    ] {
        let newer = text()
            .replace(from, to)
            .replace(r#""dialogue": "talk""#, r#""dialogue": "chat""#);
        let newer = if to.contains("chat") {
            newer
        } else {
            newer.replace(r#""dialogue": "chat""#, r#""dialogue": "talk""#)
        };
        assert_eq!(problem(&newer, &record), Some(Problem::Gone), "{to}");
    }
}

#[test]
fn a_record_that_somebody_writes_by_hand_needs_little() {
    let first = r#"{"format":1,"game":"well-and-cave","saved":{"scene":"cave","point":"Wall","variables":{"coins":42}}}"#;
    let e = go_on(first);
    assert_eq!((scene(&e), hero(&e)), ("cave", (50.0, 10.0)));
    assert_eq!(num(&e, "coins"), Some(42.0));
    let talk = r#"{"format":1,"game":"well-and-cave","saved":{"scene":"yard","talk":{"player":"Talk","dialogue":"talk","passage":"tea"}}}"#;
    let mut e = go_on(talk);
    idle(&mut e, 1);
    let now = call(&mut e, r#"{"op":"dialogue","id":3}"#);
    assert_eq!(now.get("line"), Some(&Value::String("three".into())));
    let silent = r#"{"format":1,"game":"well-and-cave","saved":{"scene":"yard","ambience":{},"music":{"sound":"song","volume":0.5}}}"#;
    let e = go_on(silent);
    assert!(e.world().sounds.ambience().is_none());
    let volume = e.world().sounds.music().map(|v| v.volume);
    assert_eq!(volume, Some(0.5));
}

#[test]
fn whatever_stands_in_a_record_it_never_breaks_the_game() {
    let (_, record) = at_the_well();
    let story = {
        let mut e = new_game();
        step(&mut e, &[r#"{"op":"dialogue","id":3,"do":"play"}"#]);
        idle(&mut e, 1);
        self::record(&mut e)
    };
    let values = [
        "null",
        "true",
        "-1",
        "1.5",
        "1e300",
        "\"\"",
        "\"yard\"",
        "[]",
        "{}",
        "[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17]",
        "[null,[],{}]",
        r#"{"who":"mia","face":7}"#,
        r#"{"sound":"people"}"#,
    ];
    let mut told = 0;
    for text in [&record, &story] {
        let (body, _) = text.split_once(r#","checksum":"#).unwrap();
        let body = format!("{body}}}");
        let root = json::parse(body.as_bytes()).unwrap();
        // Every value anywhere in it becomes every one of these.
        let count = count_of(&root);
        for n in 0..count {
            for value in values {
                let mut changed = root.clone();
                put(
                    &mut changed,
                    &mut { n },
                    &json::parse(value.as_bytes()).unwrap(),
                );
                let mut text = String::new();
                json::write_value(&mut text, &changed);
                let mut e = new_game();
                let reading = save::read(e.project(), text.as_bytes());
                told += usize::from(reading.refusal.is_some());
                e.begin(reading.record, true);
                idle(&mut e, 3);
                step(&mut e, &[r#"{"op":"save"}"#]);
                let again = self::record(&mut e);
                assert_eq!(save::read(e.project(), again.as_bytes()).refusal, None);
            }
        }
    }
    assert!(told > 100, "{told}");
}

fn count_of(v: &Value) -> usize {
    1 + match v {
        Value::Array(a) => a.iter().map(count_of).sum(),
        Value::Object(o) => o.iter().map(|(_, v)| count_of(v)).sum(),
        _ => 0,
    }
}

/// Puts `to` in the place of the value number `n`.
fn put(v: &mut Value, n: &mut usize, to: &Value) {
    if *n == 0 {
        *v = to.clone();
        *n = usize::MAX;
        return;
    }
    *n -= 1;
    match v {
        Value::Array(a) => {
            for v in a {
                if *n != usize::MAX {
                    put(v, n, to);
                }
            }
        }
        Value::Object(o) => {
            for (_, v) in o {
                if *n != usize::MAX {
                    put(v, n, to);
                }
            }
        }
        _ => {}
    }
}

#[test]
fn what_is_too_large_to_keep_is_told_and_stays_in_the_running_game() {
    let more = text().replace(
        r#"{ "begins": "door_", "type": "bool" }"#,
        r#"{ "begins": "door_", "type": "text" }"#,
    );
    let mut e = Engine::new(load(&more), Box::new(NoRules));
    let words = "x".repeat(128);
    for part in 0..3 {
        let sets: Vec<String> = (0..700)
            .map(|i| set(&format!("door_{part}_{i}"), &format!("\"{words}\"")))
            .collect();
        let sets: Vec<&str> = sets.iter().map(String::as_str).collect();
        step(&mut e, &sets);
    }
    step(&mut e, &[r#"{"op":"save"}"#]);
    let size = e.take_record().unwrap().unwrap_err();
    assert!(size > MAX_RECORD_BYTES);
    step(&mut e, &[&set("coins", "9"), r#"{"op":"load"}"#]);
    assert_eq!(num(&e, "coins"), Some(3.0));
}

#[test]
fn a_character_in_space_looks_the_way_the_thing_looks() {
    let text = r#"{ "schemaVersion": 2, "engineVersion": "0.1.0", "id": "in-space", "name": "t", "kind": "3d",
        "settings": { "simulation": { "fixedStepHz": 60, "seed": 3 }, "render3d": { "internalWidth": 320, "internalHeight": 240 } },
        "scenes": [ { "id": "main", "name": "Main", "entities": [
          { "id": 1, "name": "Robot", "components": { "Transform3D": { "position": [1, 0, 1] },
            "Collider3D": { "shape": "box", "size": [1, 1, 1] }, "CharacterController3D": {} } },
          { "id": 2, "name": "Gate", "components": { "Transform3D": { "position": [4, 2, -3], "rotation": [0, 0.7071068, 0, 0.7071068] } } } ] } ],
        "entryScene": "main" }"#;
    let mut e = Engine::new(load(text), Box::new(NoRules));
    step(&mut e, &[r#"{"op":"save","at":"Gate"}"#]);
    let record = e.take_record().unwrap().unwrap();
    let (e, _) = begin_with(text, &record, true);
    // Nothing has the tag "player", and there is only one character.
    let t = e.world().transform3d.get(Entity(1)).unwrap();
    assert_eq!((t.position.x, t.position.y, t.position.z), (4.0, 2.0, -3.0));
    let yaw = e.world().controller3d.get(Entity(1)).unwrap().yaw;
    assert!((yaw - core::f32::consts::FRAC_PI_2).abs() < 1e-5, "{yaw}");
}
