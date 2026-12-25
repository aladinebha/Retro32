//! Replays: scripted input runs of the sample games with expected outcomes
//! and state hashes. The same files drive the browser test, which checks that
//! the WebAssembly build reproduces these hashes exactly.
//!
//! File format (`tests/replays/*.json`):
//! - `project`: repository-relative path of the project file;
//! - `simulation`: `{ fixedStepHz, seed }` the replay was recorded with; the
//!   project's `settings.simulation` must match, or the replay is refused;
//! - `save` (if any): the record of a saved game, from which the replay
//!   begins; without it, it begins a new game;
//! - `inputs`: run-length segments `{ steps, move?, look?, buttons? }`, where
//!   `move`/`look` are axis values in [-127, 127] and `buttons` lists action
//!   names held during the segment;
//! - `checks`: `{ step, status }` pairs; after `step` steps every key in
//!   `status` must equal the engine's status field (numbers within 1e-3);
//! - `hashes`: `{ step, hash }` pairs, the state hash after `step` steps, every
//!   60 steps and at the end. Regenerate them after an intended behaviour
//!   change with `R32_BLESS=1 cargo test -p retro32-samples --test replays`,
//!   then run `pnpm format` and review the diff.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use retro32_engine::json::{self, Value};
use retro32_engine::{Engine, RawInput, RawPointer, project, save};
use std::path::{Path, PathBuf};

const HASH_EVERY: u64 = 60;

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

struct Replay {
    path: PathBuf,
    text: String,
    project: String,
    /// The text of the record that it begins from.
    save: Option<String>,
    inputs: Vec<(u64, RawInput)>,
    checks: Vec<(u64, Vec<(String, Value)>)>,
    hashes: Vec<(u64, String)>,
}

fn num(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(n)) => *n,
        other => panic!("expected number, found {other:?}"),
    }
}

/// Where the mouse or a finger is, or is pressed.
fn pointer(at: &Value, state: i32) -> RawPointer {
    let [x, y] = axis(Some(at));
    RawPointer::new(x, y, state)
}

fn axis(v: Option<&Value>) -> [i32; 2] {
    match v {
        None => [0, 0],
        Some(Value::Array(a)) if a.len() == 2 => [num(a.first()) as i32, num(a.get(1)) as i32],
        other => panic!("bad axis {other:?}"),
    }
}

fn load(path: &Path) -> Replay {
    let text = std::fs::read_to_string(path).unwrap();
    let v = json::parse(text.as_bytes()).unwrap_or_else(|e| panic!("{}: {e:?}", path.display()));
    let project = match v.get("project") {
        Some(Value::String(s)) => s.clone(),
        _ => panic!("missing project"),
    };
    let bytes = std::fs::read(root().join(&project)).unwrap();
    let p = project::load(&bytes).unwrap_or_else(|e| panic!("{project}: {e}"));
    let Some(sim) = v.get("simulation") else {
        panic!("{}: missing simulation settings", path.display())
    };
    let recorded = (
        num(sim.get("fixedStepHz")) as u32,
        num(sim.get("seed")) as u32,
    );
    let actual = (p.simulation.fixed_step_hz, p.simulation.seed);
    assert_eq!(
        recorded,
        actual,
        "{}: recorded with (fixedStepHz, seed) {recorded:?}, but {project} has {actual:?}",
        path.display()
    );
    let save = v.get("save").map(|record| {
        let mut text = String::new();
        json::write_value(&mut text, record);
        text
    });
    let mut inputs = Vec::new();
    let Some(Value::Array(segs)) = v.get("inputs") else {
        panic!("missing inputs")
    };
    for s in segs {
        let mut buttons = 0u32;
        if let Some(Value::Array(names)) = s.get("buttons") {
            for n in names {
                let Value::String(n) = n else {
                    panic!("button names are strings")
                };
                let bit = p
                    .button_bit(n)
                    .unwrap_or_else(|| panic!("unknown action {n}"));
                buttons |= 1 << bit;
            }
        }
        let input = RawInput {
            buttons,
            move_axis: axis(s.get("move")),
            look_axis: axis(s.get("look")),
            pointer: match (s.get("press"), s.get("pointer")) {
                (None, None) => RawPointer::NOWHERE,
                (Some(at), _) => pointer(at, 2),
                (_, Some(at)) => pointer(at, 1),
            },
        };
        inputs.push((num(s.get("steps")) as u64, input));
    }
    let mut checks = Vec::new();
    if let Some(Value::Array(cs)) = v.get("checks") {
        for c in cs {
            let Some(Value::Object(fields)) = c.get("status") else {
                panic!("check without status")
            };
            checks.push((num(c.get("step")) as u64, fields.clone()));
        }
    }
    let mut hashes = Vec::new();
    if let Some(Value::Array(hs)) = v.get("hashes") {
        for h in hs {
            let Some(Value::String(s)) = h.get("hash") else {
                panic!("hash must be a string")
            };
            hashes.push((num(h.get("step")) as u64, s.clone()));
        }
    }
    Replay {
        path: path.to_path_buf(),
        text,
        project,
        save,
        inputs,
        checks,
        hashes,
    }
}

fn same(expected: &Value, actual: &Value) -> bool {
    match (expected, actual) {
        (Value::Number(a), Value::Number(b)) => (a - b).abs() <= 1e-3,
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same(x, y))
        }
        (a, b) => a == b,
    }
}

/// Runs a replay; returns (step, hash) every HASH_EVERY steps and at the end.
fn run(r: &Replay) -> Vec<(u64, String)> {
    let bytes = std::fs::read(root().join(&r.project)).unwrap();
    let p = project::load(&bytes).unwrap();
    let rules = retro32_samples::rules_for(&p.id);
    let record = r.save.as_ref().map(|text| {
        let read = save::read(&p, text.as_bytes());
        assert_eq!(read.refusal, None, "{}", r.path.display());
        assert!(read.notes.is_empty(), "{:?}", read.notes);
        read.record
    });
    let mut engine = Engine::new(p, rules);
    if let Some(record) = record {
        assert!(engine.begin(record, true), "{}", r.path.display());
    }
    let total: u64 = r.inputs.iter().map(|(n, _)| n).sum();
    let mut out = Vec::new();
    let mut step = 0u64;
    for (n, input) in &r.inputs {
        for _ in 0..*n {
            engine.step(*input);
            step += 1;
            for (at, fields) in r.checks.iter().filter(|(at, _)| *at == step) {
                let status = json::parse(engine.status_json().as_bytes()).unwrap();
                for (k, want) in fields {
                    let got = status
                        .get(k)
                        .unwrap_or_else(|| panic!("{}: status has no {k}", r.path.display()));
                    assert!(
                        same(want, got),
                        "{}: step {at}: {k} expected {want:?}, got {got:?}",
                        r.path.display()
                    );
                }
            }
            if step.is_multiple_of(HASH_EVERY) || step == total {
                out.push((step, format!("{:016x}", engine.state_hash())));
            }
            // Packets must build at every step (render-only, but must not fail).
            assert!(
                engine.build_packet(0.5).is_ok(),
                "{}: packet failed at step {step}",
                r.path.display()
            );
        }
    }
    out
}

fn replay_files() -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = std::fs::read_dir(root().join("tests/replays"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    files.sort();
    assert!(!files.is_empty());
    files
}

fn bless(r: &Replay, hashes: &[(u64, String)]) {
    let start = r.text.find("\"hashes\"").expect("hashes key");
    let open = start + r.text[start..].find('[').unwrap();
    let close = open + r.text[open..].find(']').unwrap();
    let body: Vec<String> = hashes
        .iter()
        .map(|(s, h)| format!("    {{ \"step\": {s}, \"hash\": \"{h}\" }}"))
        .collect();
    let text = format!(
        "{}[\n{}\n  ]{}",
        &r.text[..open],
        body.join(",\n"),
        &r.text[close + 1..]
    );
    std::fs::write(&r.path, text).unwrap();
}

#[test]
fn replays_reach_their_outcomes_and_hashes() {
    let blessing = std::env::var("R32_BLESS").is_ok_and(|v| v == "1");
    for path in replay_files() {
        let r = load(&path);
        let got = run(&r);
        if blessing {
            bless(&r, &got);
            continue;
        }
        assert!(
            !r.hashes.is_empty(),
            "{} has no hashes; bless it",
            path.display()
        );
        assert_eq!(r.hashes, got, "{}: state hashes differ", path.display());
    }
}

#[test]
fn replays_are_deterministic_and_sensitive() {
    let r = load(&root().join("tests/replays/coin-run-clear.json"));
    assert_eq!(run(&r), run(&r), "same inputs, same hashes");
    // A tap of jump at step 21 (the player is grounded by then) changes the
    // next checkpoint. Its effects can fade (here the sprite clock restarts at
    // the next landing), so a lasting change is tested separately below.
    let mut tap = load(&root().join("tests/replays/coin-run-clear.json"));
    tap.checks.clear();
    let (n, right) = tap.inputs[0];
    let jump = RawInput {
        buttons: 1,
        ..right
    };
    tap.inputs
        .splice(0..1, [(20, right), (1, jump), (n - 21, right)]);
    let a = run(&r);
    let b = run(&tap);
    assert_eq!(a.len(), b.len());
    assert_ne!(a[0], b[0], "the checkpoint after the tap differs");
    // Skipping the jump onto the first platform misses a coin, so the level
    // is never cleared and the final state differs.
    let mut skip = load(&root().join("tests/replays/coin-run-clear.json"));
    skip.checks.clear();
    skip.inputs[1].1 = skip.inputs[0].1;
    let c = run(&skip);
    assert_ne!(a.last(), c.last(), "the final state differs");
}

#[test]
fn seed_changes_the_hash() {
    let path = root().join("examples/coin-run/project.json");
    let text = std::fs::read_to_string(&path).unwrap();
    let other = text.replace("\"seed\": 20261219", "\"seed\": 7");
    assert_ne!(text, other);
    let run_text = |t: &str| {
        let p = project::load(t.as_bytes()).unwrap();
        let mut e = Engine::new(p, retro32_samples::rules_for("coin-run"));
        for _ in 0..10 {
            e.step(RawInput::default());
        }
        e.state_hash()
    };
    // Coins and clouds start their bobbing at seeded random times.
    assert_ne!(run_text(&text), run_text(&other));
    assert_eq!(run_text(&text), run_text(&text));
}

#[test]
#[should_panic(expected = "recorded with (fixedStepHz, seed) (60, 1)")]
fn replays_recorded_with_other_settings_are_refused() {
    let original =
        std::fs::read_to_string(root().join("tests/replays/coin-run-fall.json")).unwrap();
    let start = original.find("\"simulation\"").unwrap();
    let end = start + original[start..].find('}').unwrap() + 1;
    let text = format!(
        "{}\"simulation\": {{ \"fixedStepHz\": 60, \"seed\": 1 }}{}",
        &original[..start],
        &original[end..]
    );
    // Removes the temporary file even though `load` panics.
    struct Temp(PathBuf);
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }
    let temp =
        Temp(std::env::temp_dir().join(format!("retro32-replay-{}.json", std::process::id())));
    std::fs::write(&temp.0, text).unwrap();
    let _ = load(&temp.0);
}
