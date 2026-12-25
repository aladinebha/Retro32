//! Saved games.
//!
//! A saved game says where the game goes on and what it remembers: a scene, a
//! named thing in it at which the player comes in, the variables, and a place
//! in a dialogue. It is no copy of the world. Whatever else a game wants to
//! keep it puts into variables, and its scripts bring the scene into that
//! state when it begins, as they do for somebody who comes back through a
//! door. So a saved game can still be used after its game was changed.
//!
//! What a game keeps when it ends is one text, a [`Record`]: the saved game,
//! and the variables that stay also when a new game begins, like a best score.
//! The engine writes it and reads it, and a host only stores it. It can come
//! back damaged, from another game, or from another version of this one. So
//! it is read like the file of a stranger: everything in it is checked, and
//! what cannot be used ends in a [`Refusal`] with a sentence for people.
//!
//! Its checksum finds damage. It does not keep anybody from writing a record
//! of their own, and it need not: whoever does that changes their own game.

use crate::hash::Fnv64;
use crate::json::{self, Value};
use crate::progress::{self, State};
use crate::project::{Project, SceneDef};
use crate::sort;
use crate::sound::Track;
use crate::story::{self, Cast, Face, Talk};
use crate::vars::{Keep, Var};
use alloc::format;
use alloc::rc::Rc;
use alloc::string::{String, ToString};
use alloc::vec::Vec;

/// The version of the record's form. A record of a later one is refused.
pub const FORMAT: u32 = 1;
/// Bytes of a record. A browser keeps little for a website, and games that
/// stand on one website share it.
pub const MAX_RECORD_BYTES: usize = 256 * 1024;

/// Why a record, or the saved game in it, cannot be used.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Problem {
    /// The text is not what was written.
    Damaged,
    /// A later version made it.
    Newer,
    /// It is from another game.
    Foreign,
    /// The place where the game was saved is not in the game any more.
    Gone,
}

impl Problem {
    pub fn id(self) -> &'static str {
        match self {
            Problem::Damaged => "damaged",
            Problem::Newer => "newer",
            Problem::Foreign => "foreign",
            Problem::Gone => "gone",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Refusal {
    pub problem: Problem,
    pub message: String,
}

fn damaged(why: &str) -> Refusal {
    Refusal {
        problem: Problem::Damaged,
        message: format!("this saved game is damaged and cannot be read: {why}"),
    }
}

fn gone(why: &str) -> Refusal {
    Refusal {
        problem: Problem::Gone,
        message: format!(
            "the place where this game was saved is not in the game any more: there is no {why}"
        ),
    }
}

/// A saved game.
#[derive(Clone, Debug, PartialEq)]
pub struct Saved {
    pub(crate) scene: usize,
    /// The thing at which the player comes in, if it is not where the scene has them.
    pub(crate) point: Option<Rc<str>>,
    /// By name.
    pub(crate) vars: Vec<(String, Var)>,
    /// How far the player has come, for each node of the project.
    pub(crate) states: Vec<State>,
    pub(crate) talk: Option<Talk>,
    /// Only where they are not those of the scene.
    pub(crate) music: Option<Track>,
    pub(crate) ambience: Option<Track>,
    /// How long it was played, in fixed steps.
    pub(crate) steps: u64,
}

impl Saved {
    /// For the state hash. Sounds never count in it, and nothing in a game can
    /// see how long it was played.
    pub(crate) fn hash(&self) -> u64 {
        let mut h = Fnv64::new();
        h.usize(self.scene);
        h.str(self.point.as_deref().unwrap_or(""));
        h.usize(self.vars.len());
        for (name, value) in &self.vars {
            h.str(name);
            value.hash(&mut h);
        }
        progress::hash_states(&self.states, &mut h);
        h.bool(self.talk.is_some());
        if let Some(talk) = &self.talk {
            talk.hash(&mut h);
        }
        h.finish()
    }
}

/// What a game keeps when it ends.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Record {
    /// The variables that are always kept, by name.
    pub(crate) kept: Vec<(String, Var)>,
    pub(crate) saved: Option<Rc<Saved>>,
}

// -- writing -------------------------------------------------------------------

fn member(name: &str, v: Value) -> (String, Value) {
    (name.to_string(), v)
}

fn text(s: &str) -> Value {
    Value::String(s.to_string())
}

fn whole(n: u64) -> Value {
    Value::Number(n as f64)
}

fn values(vars: &[(String, Var)]) -> Value {
    let one = |v: &Var| match v {
        Var::Num(n) => Value::Number(*n),
        Var::Bool(b) => Value::Bool(*b),
        Var::Text(t) => text(t),
        Var::Nums(list) => Value::Array(list.iter().map(|n| Value::Number(*n)).collect()),
    };
    Value::Object(vars.iter().map(|(k, v)| (k.clone(), one(v))).collect())
}

fn track(project: &Project, t: Track) -> Value {
    let Some(sound) = project.asset(t.sound) else {
        return Value::Object(Vec::new());
    };
    Value::Object(Vec::from([
        member("sound", text(&sound.id)),
        member("volume", Value::Number(f64::from(t.volume))),
    ]))
}

fn talk(project: &Project, t: &Talk) -> Option<Value> {
    let story = &project.story;
    let (dialogue, passage, after) = story.names_of(t.at)?;
    let mut o = Vec::from([
        member("player", text(&t.player)),
        member("dialogue", text(dialogue)),
        member("passage", text(passage)),
        member("after", whole(u64::from(after))),
    ]);
    if t.stage.iter().any(Option::is_some) {
        let actor = |a: &Option<(u16, Option<Face>)>| {
            let Some((who, face)) = a else {
                return Value::Null;
            };
            let Some(c) = story.character(*who) else {
                return Value::Null;
            };
            let mut o = Vec::from([member("who", text(&c.id))]);
            let clips = c.atlas.map_or(&[][..], |a| story::clips(project, a));
            if let Some(clip) = face.and_then(|f| clips.get(usize::from(f.clip))) {
                o.push(member("face", text(&clip.name)));
            }
            Value::Object(o)
        };
        o.push(member(
            "stage",
            Value::Array(t.stage.iter().map(actor).collect()),
        ));
    }
    if let Some((atlas, clip)) = t.background
        && let Some(asset) = project.asset(atlas)
    {
        let mut b = Vec::from([member("atlas", text(&asset.id))]);
        let clips = story::clips(project, atlas);
        if let Some(clip) = clip.and_then(|c| clips.get(usize::from(c))) {
            b.push(member("clip", text(&clip.name)));
        }
        o.push(member("background", Value::Object(b)));
    }
    Some(Value::Object(o))
}

fn saved_game(project: &Project, s: &Saved) -> Value {
    let scene = project.scenes.get(s.scene).map_or("", |x| x.id.as_str());
    let mut o = Vec::from([member("scene", text(scene))]);
    if let Some(point) = &s.point {
        o.push(member("point", text(point)));
    }
    o.push(member("variables", values(&s.vars)));
    let begun = s.states.iter().enumerate();
    let begun: Vec<_> = begun
        .filter(|(_, state)| **state != State::Locked)
        .map(|(i, state)| member(project.progress.id(i), text(state.name())))
        .collect();
    if !begun.is_empty() {
        o.push(member("progress", Value::Object(begun)));
    }
    if let Some(t) = s.talk.as_ref().and_then(|t| talk(project, t)) {
        o.push(member("talk", t));
    }
    for (name, t) in [("music", s.music), ("ambience", s.ambience)] {
        if let Some(t) = t {
            o.push(member(name, track(project, t)));
        }
    }
    o.push(member("steps", whole(s.steps)));
    Value::Object(o)
}

/// A number for what a record says, whatever its text looks like: a program
/// that reads it and writes it again may set other spaces or another order.
fn checksum(members: &[(String, Value)]) -> u64 {
    fn object(h: &mut Fnv64, members: &[(String, Value)]) {
        let mut sorted: Vec<&(String, Value)> = members.iter().collect();
        sort::sort_by(&mut sorted, |a, b| a.0 < b.0);
        h.usize(sorted.len());
        for (name, v) in sorted {
            h.str(name);
            feed(h, v);
        }
    }
    fn feed(h: &mut Fnv64, v: &Value) {
        match v {
            Value::Null => h.u8(0),
            Value::Bool(b) => {
                h.u8(1);
                h.bool(*b);
            }
            Value::Number(n) => {
                h.u8(2);
                // There is only one zero for some of those programs.
                h.u64((n + 0.0).to_bits());
            }
            Value::String(s) => {
                h.u8(3);
                h.str(s);
            }
            Value::Array(items) => {
                h.u8(4);
                h.usize(items.len());
                for item in items {
                    feed(h, item);
                }
            }
            Value::Object(members) => {
                h.u8(5);
                object(h, members);
            }
        }
    }
    let mut h = Fnv64::new();
    object(&mut h, members);
    h.finish()
}

impl Record {
    /// The text to store. It is an error with its length when it is longer
    /// than hosts keep.
    pub fn write(&self, project: &Project) -> Result<String, usize> {
        let mut members = Vec::from([
            member("format", whole(u64::from(FORMAT))),
            member("game", text(&project.id)),
        ]);
        if !self.kept.is_empty() {
            members.push(member("kept", values(&self.kept)));
        }
        if let Some(saved) = &self.saved {
            members.push(member("saved", saved_game(project, saved)));
        }
        let sum = checksum(&members);
        members.push(member("checksum", text(&format!("{sum:016x}"))));
        let mut out = String::new();
        json::write_value(&mut out, &Value::Object(members));
        if out.len() > MAX_RECORD_BYTES {
            return Err(out.len());
        }
        Ok(out)
    }
}

// -- reading -------------------------------------------------------------------

/// What came of reading a record.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Reading {
    /// What can be used of it.
    pub record: Record,
    pub refusal: Option<Refusal>,
    /// What was in the saved game and is not in the game any more, or is
    /// something else there now. The game goes on without it.
    pub notes: Vec<String>,
}

impl Reading {
    /// For hosts: `saved` with the scene, the thing and the steps, or null;
    /// `problem` with an `id` and a `message`, or null; and the `notes`.
    pub fn to_json(&self, project: &Project) -> String {
        let saved = self.record.saved.as_ref().map_or(Value::Null, |s| {
            let scene = project.scenes.get(s.scene).map_or("", |x| x.id.as_str());
            Value::Object(Vec::from([
                member("scene", text(scene)),
                member("point", text(s.point.as_deref().unwrap_or(""))),
                member("steps", whole(s.steps)),
            ]))
        });
        let problem = self.refusal.as_ref().map_or(Value::Null, |r| {
            Value::Object(Vec::from([
                member("id", text(r.problem.id())),
                member("message", text(&r.message)),
            ]))
        });
        let notes = Value::Array(self.notes.iter().map(|n| text(n)).collect());
        let mut out = String::new();
        json::write_value(
            &mut out,
            &Value::Object(Vec::from([
                member("saved", saved),
                member("problem", problem),
                member("notes", notes),
            ])),
        );
        out
    }
}

/// One object of a record. Whatever does not belong into it, or is not what it
/// should be, is damage.
struct Part<'a> {
    name: &'a str,
    members: &'a [(String, Value)],
}

impl<'a> Part<'a> {
    fn new(name: &'a str, v: &'a Value, allowed: &[&str]) -> Result<Part<'a>, Refusal> {
        let Value::Object(members) = v else {
            return Err(damaged(&format!("\"{name}\" is no object")));
        };
        if let Some((k, _)) = members.iter().find(|(k, _)| !allowed.contains(&k.as_str())) {
            return Err(damaged(&format!("there is no \"{k}\" in \"{name}\"")));
        }
        Ok(Part { name, members })
    }

    fn get(&self, key: &str) -> Option<&'a Value> {
        let found = self.members.iter().find(|(k, _)| k == key);
        found.map(|(_, v)| v)
    }

    fn wrong(&self, key: &str, what: &str) -> Refusal {
        damaged(&format!("\"{key}\" of \"{}\" is no {what}", self.name))
    }

    fn opt_text(&self, key: &str) -> Result<Option<&'a str>, Refusal> {
        match self.get(key) {
            None => Ok(None),
            Some(Value::String(s)) if !s.is_empty() => Ok(Some(s)),
            Some(_) => Err(self.wrong(key, "text")),
        }
    }

    fn text(&self, key: &str) -> Result<&'a str, Refusal> {
        self.opt_text(key)?.ok_or_else(|| self.wrong(key, "text"))
    }

    fn count(&self, key: &str) -> Result<u64, Refusal> {
        match self.get(key) {
            None => Ok(0),
            // Every whole number up to here has a number of its own.
            Some(Value::Number(n))
                if (0.0..=9_007_199_254_740_991.0).contains(n)
                    && crate::math::floor64(*n) == *n =>
            {
                Ok(*n as u64)
            }
            Some(_) => Err(self.wrong(key, "whole number")),
        }
    }
}

struct Reader<'a> {
    project: &'a Project,
    notes: Vec<String>,
}

/// Reads a record that a host has kept. What it cannot use of it, it says.
pub fn read(project: &Project, text: &[u8]) -> Reading {
    let mut reader = Reader {
        project,
        notes: Vec::new(),
    };
    let mut record = Record::default();
    let refusal = reader.record(text, &mut record).err();
    if refusal.as_ref().is_some_and(|r| r.problem != Problem::Gone) {
        record = Record::default();
    }
    Reading {
        record,
        refusal,
        notes: reader.notes,
    }
}

impl Reader<'_> {
    fn record(&mut self, text: &[u8], out: &mut Record) -> Result<(), Refusal> {
        if text.len() > MAX_RECORD_BYTES {
            return Err(damaged("it is longer than a saved game can be"));
        }
        let mut root = json::parse(text).map_err(|e| {
            damaged(&format!(
                "after {} bytes it is no saved game any more",
                e.offset
            ))
        })?;
        // The version comes first: a later one may have other members.
        match root.get("format") {
            Some(Value::Number(n)) if *n == f64::from(FORMAT) => {}
            Some(Value::Number(n)) if *n > f64::from(FORMAT) => {
                return Err(Refusal {
                    problem: Problem::Newer,
                    message: "this saved game was made by a newer version of the game".into(),
                });
            }
            _ => return Err(damaged("it does not say what version it has")),
        }
        if let Value::Object(members) = &mut root
            && let Some(i) = members.iter().position(|(k, _)| k == "checksum")
        {
            // One that somebody has written by hand, for a test, has none.
            let (_, given) = members.remove(i);
            if given != self::text(&format!("{:016x}", checksum(members))) {
                return Err(damaged("some of it has changed since it was written"));
            }
        }
        let o = Part::new("record", &root, &["format", "game", "kept", "saved"])?;
        let game = o.text("game")?;
        if game != self.project.id {
            return Err(Refusal {
                problem: Problem::Foreign,
                message: format!("this saved game belongs to another game (\"{game}\")"),
            });
        }
        if let Some(v) = o.get("kept") {
            let mut kept = self.vars("kept", v)?;
            kept.retain(|(_, _, keep)| *keep == Keep::Always);
            out.kept = kept.into_iter().map(|(k, v, _)| (k, v)).collect();
        }
        if let Some(v) = o.get("saved") {
            let saved = self.saved(v, &mut out.kept)?;
            out.saved = Some(Rc::new(saved));
        }
        Ok(())
    }

    /// The variables that the game still has, by name, with what becomes of
    /// them now.
    fn vars(&mut self, name: &str, v: &Value) -> Result<Vec<(String, Var, Keep)>, Refusal> {
        let Value::Object(members) = v else {
            return Err(damaged(&format!("\"{name}\" is no object")));
        };
        // What the game would do with them.
        let mut vars = self.project.fresh_vars();
        let mut out = Vec::new();
        for (key, v) in members {
            let value = match v {
                Value::Number(n) => Var::Num(*n),
                Value::Bool(b) => Var::Bool(*b),
                Value::String(s) => Var::Text(s.clone()),
                Value::Array(items) => {
                    let nums = items.iter().map(|n| match n {
                        Value::Number(n) => Some(*n),
                        _ => None,
                    });
                    let nums: Option<Vec<f64>> = nums.collect();
                    Var::Nums(nums.ok_or_else(|| damaged("a list holds more than numbers"))?)
                }
                _ => return Err(damaged(&format!("\"{key}\" holds no value"))),
            };
            if let Err(e) = vars.set(key, value) {
                self.notes.push(format!("{key}: {}", e.message()));
            } else if let Some(v) = vars.get(key) {
                out.push((key.clone(), v.clone(), vars.keep_of(key)));
            }
        }
        sort::sort_by(&mut out, |a, b| a.0 < b.0);
        Ok(out)
    }

    fn saved(&mut self, v: &Value, kept: &mut Vec<(String, Var)>) -> Result<Saved, Refusal> {
        let project = self.project;
        let o = Part::new(
            "saved",
            v,
            &[
                "scene",
                "point",
                "variables",
                "progress",
                "talk",
                "music",
                "ambience",
                "steps",
            ],
        )?;
        let mut vars = Vec::new();
        if let Some(v) = o.get("variables") {
            for (name, value, keep) in self.vars("variables", v)? {
                match keep {
                    Keep::Saved => vars.push((name, value)),
                    // It was a part of the saved game once. What was kept
                    // since then counts more.
                    Keep::Always => {
                        if let Err(i) = kept.binary_search_by(|(k, _)| k.cmp(&name)) {
                            kept.insert(i, (name, value));
                        }
                    }
                    Keep::Never => {}
                }
            }
        }
        let states = self.states(o.get("progress"))?;
        let (id, steps) = (o.text("scene")?, o.count("steps")?);
        let music = self.track(&o, "music")?;
        let ambience = self.track(&o, "ambience")?;
        let point = o.opt_text("point")?;
        let Some(scene) = project.scene_index(id) else {
            return Err(gone(&format!("scene \"{id}\"")));
        };
        let def = &project.scenes[scene];
        let point = point.filter(|p| {
            let there = def.entities.iter().any(|e| e.name == *p);
            if !there {
                self.notes.push(format!(
                    "the scene \"{id}\" has nothing called \"{p}\": the player begins where the scene has them"
                ));
            }
            there
        });
        let talk = match o.get("talk") {
            Some(v) => Some(self.talk(v, def)?),
            None => None,
        };
        Ok(Saved {
            scene,
            point: point.map(Rc::from),
            vars,
            states,
            talk,
            music,
            ambience,
            steps,
        })
    }

    /// How far the player had come. What the game does not have any more is
    /// left out, and what is new in it begins locked.
    fn states(&mut self, v: Option<&Value>) -> Result<Vec<State>, Refusal> {
        let progress = &self.project.progress;
        let mut out = alloc::vec![State::Locked; progress.len()];
        let members = match v {
            None => return Ok(out),
            Some(Value::Object(members)) => members,
            Some(_) => return Err(damaged("\"progress\" is no object")),
        };
        for (id, v) in members {
            let state = match v {
                Value::String(s) => State::find(s),
                _ => None,
            };
            let state = state.ok_or_else(|| damaged(&format!("\"{id}\" has no such state")))?;
            match progress.find(id) {
                Some(i) => out[i] = state,
                None => self.notes.push(format!(
                    "{id}: the game has no such chapter, quest or ending"
                )),
            }
        }
        Ok(out)
    }

    fn track(&mut self, o: &Part, key: &str) -> Result<Option<Track>, Refusal> {
        let Some(v) = o.get(key) else {
            return Ok(None);
        };
        let t = Part::new(key, v, &["sound", "volume"])?;
        let volume = match t.get("volume") {
            None => 1.0,
            Some(Value::Number(n)) if (0.0..=2.0).contains(n) => *n as f32,
            Some(_) => return Err(t.wrong("volume", "number from 0 to 2")),
        };
        let Some(id) = t.opt_text("sound")? else {
            return Ok(Some(Track { sound: 0, volume }));
        };
        let sound = self.project.asset_handle(id);
        let sound = sound.filter(|h| self.project.sound(*h).is_some());
        if sound.is_none() {
            self.notes.push(format!("there is no sound \"{id}\""));
        }
        Ok(sound.map(|sound| Track { sound, volume }))
    }

    fn talk(&mut self, v: &Value, scene: &SceneDef) -> Result<Talk, Refusal> {
        let (project, story) = (self.project, &self.project.story);
        let o = Part::new(
            "talk",
            v,
            &[
                "player",
                "dialogue",
                "passage",
                "after",
                "stage",
                "background",
            ],
        )?;
        let (wanted, dialogue, passage) =
            (o.text("player")?, o.text("dialogue")?, o.text("passage")?);
        let after = u32::try_from(o.count("after")?).unwrap_or(u32::MAX);
        let stage = self.stage(&o)?;
        let background = self.background(&o)?;
        let mut players = scene
            .entities
            .iter()
            .filter(|e| e.components.dialogue.is_some());
        let named = players.clone().find(|e| e.name == wanted);
        let Some(player) = named.or_else(|| players.next()) else {
            return Err(gone(&format!("dialogue in the scene \"{}\"", scene.id)));
        };
        let Some((at, exact)) = story.place_after(dialogue, passage, after) else {
            return Err(gone(&format!(
                "passage \"{passage}\" in the dialogue \"{dialogue}\""
            )));
        };
        if !exact {
            self.notes.push(format!(
                "the passage \"{passage}\" is not saved {after} times any more: it goes on behind the last time"
            ));
        }
        debug_assert!(project.story.dialogue_at(at) == dialogue);
        Ok(Talk {
            player: player.name.as_str().into(),
            at,
            stage,
            background,
        })
    }

    fn stage(&mut self, o: &Part) -> Result<Cast, Refusal> {
        let mut stage = [None; 3];
        let Some(v) = o.get("stage") else {
            return Ok(stage);
        };
        let Value::Array(list) = v else {
            return Err(o.wrong("stage", "list"));
        };
        if list.len() > stage.len() {
            return Err(o.wrong("stage", "list of three"));
        }
        for (slot, v) in stage.iter_mut().zip(list) {
            if *v == Value::Null {
                continue;
            }
            let a = Part::new("stage", v, &["who", "face"])?;
            let (id, face) = (a.text("who")?, a.opt_text("face")?);
            let Some(who) = self.project.story.who(id) else {
                self.notes.push(format!("there is no character \"{id}\""));
                continue;
            };
            let sheet = self.project.story.character(who).and_then(|c| c.atlas);
            let clips = sheet.map_or(&[][..], |a| story::clips(self.project, a));
            *slot = Some((who, face.and_then(|f| Face::find(clips, f))));
        }
        Ok(stage)
    }

    fn background(&mut self, o: &Part) -> Result<Option<(u32, Option<u16>)>, Refusal> {
        let Some(v) = o.get("background") else {
            return Ok(None);
        };
        let b = Part::new("background", v, &["atlas", "clip"])?;
        let (id, clip) = (b.text("atlas")?, b.opt_text("clip")?);
        let atlas = self.project.asset_handle(id);
        let sheet = |a: &u32| self.project.asset(*a).is_some_and(|a| a.sheet.is_some());
        let Some(atlas) = atlas.filter(sheet) else {
            self.notes.push(format!("there is no picture \"{id}\""));
            return Ok(None);
        };
        let clips = story::clips(self.project, atlas);
        let clip = clip.and_then(|c| Face::find(clips, c)).map(|f| f.clip);
        Ok(Some((atlas, clip)))
    }
}
