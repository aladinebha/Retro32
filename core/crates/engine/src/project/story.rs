//! The story of a project: from JSON to the directions that dialogue players
//! carry out (`crate::story`).
//!
//! The names of all dialogues and passages are read first, so that a jump can
//! be checked where it is written. The steps then become directions one after
//! the other; places that were not known yet when a jump was written are
//! filled in at the end.

use super::variables::{check_text, undeclared};
use super::*;
use crate::progress::State;
use crate::story::{
    Character, Choice, Compare, Cond, Dialogue, Face, Line, MAX_CHOICES, Op, Passage,
};
use crate::vars::{self, MAX_VAR_TEXT, MAX_VARS, Var, VarKind};
use alloc::boxed::Box;

pub const MAX_CHARACTERS: usize = 64;
pub const MAX_DIALOGUES: usize = 256;
/// Passages of one dialogue.
pub const MAX_PASSAGES: usize = 1000;
/// How deep steps may stand in other steps.
const MAX_NESTED: usize = 8;
/// How deep conditions may stand in other conditions, and comparisons in one.
const MAX_NESTED_CONDITIONS: usize = 8;
const MAX_COMPARISONS: usize = 64;
const MAX_CHOICE_TEXT: usize = 200;
const MAX_WAIT: f32 = 60.0;

const ID_EXTRA: &[u8] = b"_-";

/// Names and their numbers, sorted for lookups.
struct Names<'a>(Vec<(&'a str, u16)>);

impl<'a> Names<'a> {
    /// Reads the ids of a list of objects. `what` names them in messages.
    fn read(v: &'a Value, path: &str, what: &str, most: usize) -> R<Names<'a>> {
        let list = array(v, path)?;
        if list.len() > most {
            return fail(path, format!("must NOT have more than {most} items"));
        }
        let mut names = Vec::with_capacity(list.len());
        for (i, (item, n)) in list.iter().zip(0u16..).enumerate() {
            let o = Obj::new(item, &format!("{path}/{i}"))?;
            names.push((name_id(o.req("id")?, &o.at("id"), ID_EXTRA)?, n));
        }
        sort::sort(&mut names);
        // Report the repeat that comes first in the file.
        let again = names
            .windows(2)
            .filter(|w| w[0].0 == w[1].0)
            .map(|w| (w[1].1, w[1].0))
            .min();
        if let Some((i, id)) = again {
            return fail(
                &format!("{path}/{i}/id"),
                format!("{what} id \"{id}\" is duplicated"),
            );
        }
        Ok(Names(names))
    }

    fn find(&self, id: &str) -> Option<u16> {
        self.0
            .binary_search_by(|n| n.0.cmp(id))
            .ok()
            .map(|i| self.0[i].1)
    }
}

/// The ids of a dialogue's passages, in file order too.
struct Outline<'a> {
    names: Names<'a>,
    steps: Vec<(&'a Value, String)>,
}

struct Compiler<'a> {
    p: &'a Project,
    /// The ids of the scenes, which are read after the story.
    scenes: &'a [&'a str],
    /// The ids of the cinematics, which are read after the scenes.
    films: &'a [&'a str],
    names: Names<'a>,
    characters: &'a [Character],
    dialogues: Names<'a>,
    outlines: &'a [Outline<'a>],
    markers: &'a mut MarkerTable,
    ops: Vec<Op>,
    /// Jumps whose targets are not known yet: the direction, the dialogue and the passage.
    jumps: Vec<(usize, u16, u16)>,
    /// The variables that the story sets.
    sets: Vec<&'a str>,
    /// The ids of lines and choices, and where they stand.
    lines: Vec<(&'a str, String)>,
    /// The dialogue that is being read.
    dialogue: u16,
}

pub(super) fn load(
    p: &Project,
    scenes: &[&str],
    films: &[&str],
    markers: &mut MarkerTable,
    v: &Value,
) -> R<Story> {
    let o = Obj::new(v, "/story")?;
    o.allow(&["characters", "dialogues"])?;
    let none = Value::Array(Vec::new());
    let list = o.get("characters").unwrap_or(&none);
    let names = Names::read(list, "/story/characters", "character", MAX_CHARACTERS)?;
    let mut characters = Vec::new();
    for (i, item) in array(list, "/story/characters")?.iter().enumerate() {
        characters.push(load_character(p, item, &format!("/story/characters/{i}"))?);
    }
    let list = o.get("dialogues").unwrap_or(&none);
    let dialogues = Names::read(list, "/story/dialogues", "dialogue", MAX_DIALOGUES)?;
    let mut outlines = Vec::new();
    for (i, item) in array(list, "/story/dialogues")?.iter().enumerate() {
        outlines.push(outline(item, &format!("/story/dialogues/{i}"))?);
    }
    let mut c = Compiler {
        p,
        scenes,
        films,
        names,
        characters: &characters,
        dialogues,
        outlines: &outlines,
        markers,
        ops: Vec::new(),
        jumps: Vec::new(),
        sets: Vec::new(),
        lines: Vec::new(),
        dialogue: 0,
    };
    let mut dialogues = Vec::new();
    for (item, n) in array(list, "/story/dialogues")?.iter().zip(0u16..) {
        c.dialogue = n;
        let id = Obj::new(item, "")?.req("id")?;
        let mut passages = Vec::new();
        for (steps, path) in &outlines[usize::from(n)].steps {
            let start = c.here();
            c.steps(steps, path, 0)?;
            c.ops.push(Op::End);
            passages.push(start);
        }
        dialogues.push((name_id(id, "", ID_EXTRA)?.to_string(), passages));
    }
    sort::sort(&mut c.sets);
    c.sets.dedup();
    sort::sort(&mut c.lines);
    if let Some(w) = c.lines.windows(2).find(|w| w[0].0 == w[1].0) {
        return fail(&w[1].1, format!("line id \"{}\" is duplicated", w[1].0));
    }
    if p.variables.is_none() && c.sets.len() > MAX_VARS {
        return fail(
            "/story",
            format!(
                "sets {} variables, but a game has at most {MAX_VARS}",
                c.sets.len()
            ),
        );
    }
    for &(op, d, passage) in &c.jumps {
        let to = dialogues[usize::from(d)].1[usize::from(passage)];
        c.ops[op] = Op::Jump(to);
    }
    let sets = c.sets.iter().map(|name| Rc::from(*name)).collect();
    let ops = c.ops;
    let mut named = Vec::with_capacity(dialogues.len());
    for ((id, starts), outline) in dialogues.into_iter().zip(&outlines) {
        let mut ids: Vec<(u16, &str)> = outline.names.0.iter().map(|&(s, n)| (n, s)).collect();
        sort::sort(&mut ids);
        named.push(Dialogue {
            id,
            passages: ids
                .iter()
                .zip(starts)
                .map(|((_, id), start)| Passage {
                    id: (*id).to_string(),
                    start,
                })
                .collect(),
        });
    }
    Ok(Story {
        characters,
        dialogues: named,
        ops,
        sets,
    })
}

fn load_character(p: &Project, v: &Value, path: &str) -> R<Character> {
    let o = Obj::new(v, path)?;
    o.allow(&["id", "name", "color", "atlas", "voice"])?;
    let name = string(o.req("name")?, &o.at("name"), 64)?;
    check_text(p, name, &o.at("name"))?;
    let atlas = match o.get("atlas") {
        Some(_) => Some(asset_ref(p, &o, "atlas", AssetKind::Atlas)?),
        None => None,
    };
    let clips = sheet_clips(p, atlas);
    let usual = Face::find(clips, "normal").or_else(|| Face::find(clips, &clips.first()?.name));
    Ok(Character {
        id: string(o.req("id")?, &o.at("id"), 64)?.to_string(),
        name: name.into(),
        color: tint_or_white(&o, "color")?,
        atlas,
        usual,
        voice: match o.get("voice") {
            Some(_) => asset_ref(p, &o, "voice", AssetKind::Sound)?,
            None => 0,
        },
    })
}

fn sheet_clips(p: &Project, atlas: Option<AssetHandle>) -> &[SpriteClip] {
    atlas
        .and_then(|a| p.asset(a)?.sheet.as_ref())
        .map_or(&[], |s| s.clips.as_slice())
}

/// The name of a thing in a scene, at which the game goes on. Whether there is
/// such a thing only shows when it is looked for.
fn thing(o: &Obj) -> R<Option<Rc<str>>> {
    match o.get("at") {
        Some(v) => Ok(Some(string(v, &o.at("at"), 128)?.into())),
        None => Ok(None),
    }
}

fn outline<'a>(v: &'a Value, path: &str) -> R<Outline<'a>> {
    let o = Obj::new(v, path)?;
    o.allow(&["id", "passages"])?;
    let path = o.at("passages");
    let list = o.req("passages")?;
    let names = Names::read(list, &path, "passage", MAX_PASSAGES)?;
    if names.0.is_empty() {
        return fail(&path, "must NOT have fewer than 1 items");
    }
    let mut steps = Vec::new();
    for (i, item) in array(list, &path)?.iter().enumerate() {
        let q = Obj::new(item, &format!("{path}/{i}"))?;
        q.allow(&["id", "steps"])?;
        steps.push((q.req("steps")?, q.at("steps")));
    }
    Ok(Outline { names, steps })
}

impl<'a> Compiler<'a> {
    /// The place of the next direction.
    fn here(&self) -> u32 {
        // A project file is too small for more directions than this holds.
        u32::try_from(self.ops.len()).unwrap_or(u32::MAX)
    }

    /// Leaves room for a direction that is known later.
    fn leave(&mut self) -> usize {
        self.ops.push(Op::End);
        self.ops.len() - 1
    }

    fn steps(&mut self, v: &'a Value, path: &str, nested: usize) -> R<()> {
        if nested > MAX_NESTED {
            return fail(
                path,
                format!("steps are at most {MAX_NESTED} deep in others"),
            );
        }
        for (i, item) in array(v, path)?.iter().enumerate() {
            self.step(item, &format!("{path}/{i}"), nested)?;
        }
        Ok(())
    }

    fn step(&mut self, v: &'a Value, path: &str, nested: usize) -> R<()> {
        let o = Obj::new(v, path)?;
        let kind = string(o.req("type")?, &o.at("type"), 32)?;
        match kind {
            "say" => {
                o.allow(&["type", "id", "who", "face", "text", "voice"])?;
                self.line(&o)?;
                let who = self.opt_character(&o)?;
                let face = self.face(&o, who)?;
                let text = string(o.req("text")?, &o.at("text"), MAX_TEXT)?;
                check_text(self.p, text, &o.at("text"))?;
                let voice = match o.get("voice") {
                    Some(_) => asset_ref(self.p, &o, "voice", AssetKind::Sound)?,
                    None => 0,
                };
                self.ops.push(Op::Say(Line {
                    who,
                    face,
                    text: text.into(),
                    voice,
                }));
            }
            "choose" => {
                o.allow(&["type", "choices"])?;
                self.choices(&o, nested)?;
            }
            "set" => {
                o.allow(&["type", "var", "value"])?;
                let (var, kind) = self.variable(&o)?;
                let value = value_of(o.req("value")?, &o.at("value"))?;
                fits(kind, &value, &o.at("value"))?;
                self.ops.push(Op::Set { var, value });
            }
            "add" => {
                o.allow(&["type", "var", "value"])?;
                let (var, kind) = self.variable(&o)?;
                let by = f64::from(float(o.req("value")?, &o.at("value"), -BIG, BIG)?);
                fits(kind, &Var::Num(by), &o.at("value"))?;
                self.ops.push(Op::Add { var, by });
            }
            "if" => {
                o.allow(&["type", "when", "then", "else"])?;
                let cond = condition(self.p, o.req("when")?, &o.at("when"))?;
                let test = self.leave();
                self.steps(o.req("then")?, &o.at("then"), nested + 1)?;
                let mut to = self.here();
                if let Some(other) = o.get("else") {
                    let skip = self.leave();
                    to = self.here();
                    self.steps(other, &o.at("else"), nested + 1)?;
                    self.ops[skip] = Op::Jump(self.here());
                }
                self.ops[test] = Op::Unless { cond, to };
            }
            "go" => {
                o.allow(&["type", "to"])?;
                self.go(&o, "to")?;
            }
            "event" => {
                o.allow(&["type", "name"])?;
                let name = name_id(o.req("name")?, &o.at("name"), ID_EXTRA)?;
                let marker = self.markers.intern(name);
                self.ops.push(Op::Event(marker));
            }
            "cinematic" => {
                o.allow(&["type", "cinematic"])?;
                let id = name_id(o.req("cinematic")?, &o.at("cinematic"), ID_EXTRA)?;
                let Some(i) = self.films.iter().position(|f| *f == id) else {
                    return fail(
                        &o.at("cinematic"),
                        format!("cinematic \"{id}\" does not exist"),
                    );
                };
                self.ops.push(Op::Cinematic(i as u32));
            }
            "wait" => {
                o.allow(&["type", "seconds"])?;
                let s = float(o.req("seconds")?, &o.at("seconds"), 0.0, MAX_WAIT)?;
                let steps = math::floor(s * self.p.simulation.fixed_step_hz as f32 + 0.5);
                self.ops.push(Op::Wait((steps as u32).max(1)));
            }
            "show" => {
                o.allow(&["type", "who", "face", "at"])?;
                o.req("who")?;
                let who = self.opt_character(&o)?;
                let face = self.face(&o, who)?;
                let at = match o.get("at") {
                    None => None,
                    Some(v) => match string(v, &o.at("at"), 16)? {
                        "left" => Some(0),
                        "middle" => Some(1),
                        "right" => Some(2),
                        _ => {
                            return fail(
                                &o.at("at"),
                                "must be one of \"left\", \"middle\", \"right\"",
                            );
                        }
                    },
                };
                let who = who.unwrap_or(0);
                self.ops.push(Op::Show { who, face, at });
            }
            "hide" => {
                o.allow(&["type", "who"])?;
                let who = self.opt_character(&o)?;
                self.ops.push(Op::Hide(who));
            }
            "background" => {
                o.allow(&["type", "atlas", "clip"])?;
                let atlas = match o.get("atlas") {
                    Some(_) => Some(asset_ref(self.p, &o, "atlas", AssetKind::Atlas)?),
                    None => None,
                };
                let clip = match o.get("clip") {
                    Some(v) => {
                        let name = name_id(v, &o.at("clip"), ID_EXTRA)?;
                        let clips = sheet_clips(self.p, atlas);
                        let Some(face) = Face::find(clips, name) else {
                            return fail(&o.at("clip"), format!("clip \"{name}\" does not exist"));
                        };
                        Some(face.clip)
                    }
                    None => None,
                };
                self.ops.push(Op::Background(atlas.map(|a| (a, clip))));
            }
            "scene" => {
                o.allow(&["type", "to", "at"])?;
                let id = name_id(o.req("to")?, &o.at("to"), ID_EXTRA)?;
                let index = self.scenes.iter().position(|s| *s == id);
                let Some(index) = index.and_then(|i| u32::try_from(i).ok()) else {
                    return fail(&o.at("to"), format!("scene \"{id}\" does not exist"));
                };
                let at = thing(&o)?;
                self.ops.push(Op::Scene(index, at));
            }
            "save" => {
                o.allow(&["type", "at"])?;
                let at = thing(&o)?;
                self.ops.push(Op::Save(at));
            }
            "sound" => {
                o.allow(&["type", "sound"])?;
                let sound = asset_ref(self.p, &o, "sound", AssetKind::Sound)?;
                self.ops.push(Op::Sound(sound));
            }
            "music" => {
                o.allow(&["type", "sound", "fade"])?;
                let sound = match o.get("sound") {
                    Some(_) => asset_ref(self.p, &o, "sound", AssetKind::Sound)?,
                    None => 0,
                };
                let fade = match o.get("fade") {
                    Some(v) => Some(float(v, &o.at("fade"), 0.0, MAX_WAIT)?),
                    None => None,
                };
                self.ops.push(Op::Music(sound, fade));
            }
            "note" => {
                o.allow(&["type", "text"])?;
                // Kept for the writers; a player does not see it.
                match o.req("text")? {
                    Value::String(s) if s.is_empty() => {}
                    v => {
                        string(v, &o.at("text"), MAX_TEXT)?;
                    }
                }
            }
            "end" => {
                o.allow(&["type"])?;
                self.ops.push(Op::End);
            }
            _ => {
                return fail(
                    &o.at("type"),
                    "must be one of \"say\", \"choose\", \"set\", \"add\", \"if\", \"go\", \"event\", \"cinematic\", \"wait\", \"show\", \"hide\", \"background\", \"scene\", \"save\", \"sound\", \"music\", \"note\", \"end\"",
                );
            }
        }
        Ok(())
    }

    fn choices(&mut self, o: &Obj<'a>, nested: usize) -> R<()> {
        let path = o.at("choices");
        let list = array(o.req("choices")?, &path)?;
        if list.is_empty() || list.len() > MAX_CHOICES {
            return fail(&path, format!("must have 1 to {MAX_CHOICES} choices"));
        }
        let question = self.leave();
        let mut choices = Vec::with_capacity(list.len());
        // What is done after a choice ends with a jump to what comes after all of them.
        let mut leaves = Vec::with_capacity(list.len());
        for (i, item) in list.iter().enumerate() {
            let c = Obj::new(item, &format!("{path}/{i}"))?;
            c.allow(&["id", "text", "when", "steps", "go"])?;
            self.line(&c)?;
            let text = string(c.req("text")?, &c.at("text"), MAX_CHOICE_TEXT)?;
            check_text(self.p, text, &c.at("text"))?;
            choices.push(Choice {
                text: text.into(),
                when: match c.get("when") {
                    Some(w) => Some(condition(self.p, w, &c.at("when"))?),
                    None => None,
                },
                to: self.here(),
            });
            if let Some(steps) = c.get("steps") {
                self.steps(steps, &c.at("steps"), nested + 1)?;
            }
            if c.get("go").is_some() {
                self.go(&c, "go")?;
            } else {
                leaves.push(self.leave());
            }
        }
        let after = self.here();
        for op in leaves {
            self.ops[op] = Op::Jump(after);
        }
        self.ops[question] = Op::Choose { choices, after };
        Ok(())
    }

    /// A jump to `passage` of this dialogue or to `dialogue/passage`.
    fn go(&mut self, o: &Obj<'a>, key: &str) -> R<()> {
        let path = o.at(key);
        let target = string(o.req(key)?, &path, 129)?;
        let (d, passage) = match target.split_once('/') {
            Some((d, passage)) => match self.dialogues.find(d) {
                Some(d) => (d, passage),
                None => return fail(&path, format!("dialogue \"{d}\" does not exist")),
            },
            None => (self.dialogue, target),
        };
        let names = &self.outlines[usize::from(d)].names;
        let Some(passage) = names.find(passage) else {
            return fail(&path, format!("passage \"{target}\" does not exist"));
        };
        self.jumps.push((self.ops.len(), d, passage));
        self.ops.push(Op::End);
        Ok(())
    }

    fn opt_character(&self, o: &Obj) -> R<Option<u16>> {
        let Some(v) = o.get("who") else {
            return Ok(None);
        };
        let id = name_id(v, &o.at("who"), ID_EXTRA)?;
        match self.names.find(id) {
            Some(who) => Ok(Some(who)),
            None => fail(&o.at("who"), format!("character \"{id}\" does not exist")),
        }
    }

    /// The face that a step names, which is a clip of the character's sheet.
    /// None for one that is not drawn yet: a story can be written first.
    fn face(&self, o: &Obj, who: Option<u16>) -> R<Option<Face>> {
        let Some(v) = o.get("face") else {
            return Ok(None);
        };
        let path = o.at("face");
        let name = name_id(v, &path, ID_EXTRA)?;
        let Some(c) = who.and_then(|w| self.characters.get(usize::from(w))) else {
            return fail(&path, "needs a character: give \"who\"");
        };
        Ok(Face::find(sheet_clips(self.p, c.atlas), name))
    }

    fn variable(&mut self, o: &Obj<'a>) -> R<(Rc<str>, VarKind)> {
        let (name, kind) = variable(self.p, o)?;
        self.sets.push(name);
        Ok((name.into(), kind))
    }

    /// The name that a line or a choice keeps while its words change:
    /// translations and recordings are found by it. The engine does not use it.
    fn line(&mut self, o: &Obj<'a>) -> R<()> {
        let Some(v) = o.get("id") else {
            return Ok(());
        };
        let path = o.at("id");
        let id = string(v, &path, 81)?;
        let ok = id.split_once('.').is_some_and(|(dialogue, own)| {
            id_pattern(dialogue, ID_EXTRA)
                && (1..=16).contains(&own.len())
                && own
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        });
        if !ok {
            return fail(
                &path,
                "must match pattern \"^[a-z0-9][a-z0-9_-]{0,63}\\.[a-z0-9]{1,16}$\"",
            );
        }
        self.lines.push((id, path));
        Ok(())
    }
}

/// What is put into a variable must be what the variable is declared to hold.
pub(super) fn fits(kind: VarKind, value: &Var, path: &str) -> R<()> {
    if kind.holds(value) {
        return Ok(());
    }
    fail(path, "does not fit the type of the variable")
}

/// The name of the variable that a step or a comparison is about, and what it holds.
pub(super) fn variable<'a>(p: &Project, o: &Obj<'a>) -> R<(&'a str, VarKind)> {
    let path = o.at("var");
    let name = string(o.req("var")?, &path, 32)?;
    if !vars::key_ok(name) {
        return fail(
            &path,
            "variable names match ^[A-Za-z_][A-Za-z0-9_]{0,31}$ and cannot be tick or scene",
        );
    }
    match &p.variables {
        None => Ok((name, VarKind::Any)),
        Some(declared) => match declared.exact(name) {
            Some(d) => Ok((name, d.kind)),
            None => undeclared(&path, name),
        },
    }
}

/// What a variable is set to or compared with.
pub(super) fn value_of(v: &Value, path: &str) -> R<Var> {
    match v {
        Value::Bool(b) => Ok(Var::Bool(*b)),
        Value::Number(_) => Ok(Var::Num(f64::from(float(v, path, -BIG, BIG)?))),
        Value::String(s) if s.chars().count() <= MAX_VAR_TEXT => Ok(Var::Text(s.clone())),
        Value::String(_) => fail(
            path,
            format!("must NOT have more than {MAX_VAR_TEXT} characters"),
        ),
        other => fail(
            path,
            format!(
                "must be number, boolean or string, found {}",
                other.type_name()
            ),
        ),
    }
}

pub(super) fn condition(p: &Project, v: &Value, path: &str) -> R<Cond> {
    let mut left = MAX_COMPARISONS;
    nested_condition(p, v, path, 0, &mut left)
}

fn nested_condition(
    p: &Project,
    v: &Value,
    path: &str,
    nested: usize,
    left: &mut usize,
) -> R<Cond> {
    if nested > MAX_NESTED_CONDITIONS {
        return fail(
            path,
            format!("conditions are at most {MAX_NESTED_CONDITIONS} deep in others"),
        );
    }
    let o = Obj::new(v, path)?;
    let mut list = |key: &str| -> R<Vec<Cond>> {
        o.allow(&[key])?;
        let items = array(o.req(key)?, &o.at(key))?;
        if items.is_empty() {
            return fail(&o.at(key), "must NOT have fewer than 1 items");
        }
        items
            .iter()
            .enumerate()
            .map(|(i, item)| {
                nested_condition(p, item, &format!("{path}/{key}/{i}"), nested + 1, left)
            })
            .collect()
    };
    if o.get("all").is_some() {
        return Ok(Cond::All(list("all")?));
    }
    if o.get("any").is_some() {
        return Ok(Cond::Any(list("any")?));
    }
    if let Some(c) = o.get("not") {
        o.allow(&["not"])?;
        let c = nested_condition(p, c, &o.at("not"), nested + 1, left)?;
        return Ok(Cond::Not(Box::new(c)));
    }
    *left = match left.checked_sub(1) {
        Some(n) => n,
        None => {
            return fail(
                path,
                format!("a condition has at most {MAX_COMPARISONS} comparisons"),
            );
        }
    };
    if let Some(v) = o.get("node") {
        o.allow(&["node", "is"])?;
        let id = name_id(v, &o.at("node"), ID_EXTRA)?;
        let Some(node) = p.progress.find(id) else {
            return fail(
                &o.at("node"),
                format!("progress node \"{id}\" does not exist"),
            );
        };
        let Some(state) = State::find(string(o.req("is")?, &o.at("is"), 16)?) else {
            return fail(
                &o.at("is"),
                "must be one of \"locked\", \"open\", \"done\", \"failed\"",
            );
        };
        return Ok(Cond::Node(node, state));
    }
    let compares = [
        ("equals", Compare::Equals),
        ("notEquals", Compare::NotEquals),
        ("gt", Compare::Gt),
        ("gte", Compare::Gte),
        ("lt", Compare::Lt),
        ("lte", Compare::Lte),
    ];
    let mut found = compares.iter().filter(|(key, _)| o.get(key).is_some());
    let (Some((key, compare)), None) = (found.next(), found.next()) else {
        return fail(
            path,
            "must be a variable with one of \"equals\", \"notEquals\", \"gt\", \"gte\", \"lt\", \"lte\", or one of \"all\", \"any\", \"not\"",
        );
    };
    o.allow(&["var", key])?;
    let (var, kind) = variable(p, &o)?;
    let value = o.req(key)?;
    let value = match compare {
        Compare::Equals | Compare::NotEquals => value_of(value, &o.at(key))?,
        _ => Var::Num(f64::from(float(value, &o.at(key), -BIG, BIG)?)),
    };
    // A yes or no can be asked of everything, and a yes or no counts as 1 or 0.
    // Words are only equal to words, and a list to nothing.
    let never = match (&value, kind) {
        (Var::Text(_), kind) => !matches!(kind, VarKind::Any | VarKind::Text),
        (Var::Num(_), kind) => matches!(kind, VarKind::Text | VarKind::List),
        _ => false,
    };
    if never {
        return fail(&o.at(key), "does not fit the type of the variable");
    }
    Ok(Cond::Is {
        var: var.into(),
        compare: *compare,
        value,
    })
}

/// A player of dialogues. `p` already has the story.
pub(super) fn load_player(p: &Project, v: &Value, path: &str) -> R<DialoguePlayer> {
    let o = Obj::new(v, path)?;
    o.allow(&["dialogue", "passage", "autoplay", "freeze", "lines"])?;
    let start = match o.get("dialogue") {
        Some(v) => {
            let id = name_id(v, &o.at("dialogue"), ID_EXTRA)?;
            let Some(first) = p.story.address(id, None) else {
                return fail(
                    &o.at("dialogue"),
                    format!("dialogue \"{id}\" does not exist"),
                );
            };
            match o.get("passage") {
                Some(v) => {
                    let passage = name_id(v, &o.at("passage"), ID_EXTRA)?;
                    let Some(at) = p.story.address(id, Some(passage)) else {
                        return fail(
                            &o.at("passage"),
                            format!("passage \"{passage}\" does not exist"),
                        );
                    };
                    Some(at)
                }
                None => Some(first),
            }
        }
        None if o.get("passage").is_some() => {
            return fail(&o.at("passage"), "needs a dialogue: give \"dialogue\"");
        }
        None => None,
    };
    let lines = match o.get("lines") {
        Some(v) => whole(v, &o.at("lines"), 0, 20)?,
        None => 3,
    };
    Ok(DialoguePlayer::new(
        start,
        opt_bool(&o, "autoplay", true)?,
        opt_bool(&o, "freeze", true)?,
        lines,
    ))
}
