//! Dialogue: what characters say and what the player answers.
//!
//! A story is data (`story` in the project file). When it loads, every
//! dialogue becomes a row of directions ([`Op`]) with jumps where the story
//! branches, so playing it needs no more state than the place where it is.
//!
//! A [`DialoguePlayer`] plays one dialogue at a time. What there is to see
//! goes into the children of its entity: ordinary sprites and texts whose
//! names say what they are for ([`Part`]). Where they are, their letters and
//! their pictures belong to the game; the player writes into them and hides
//! them while there is nothing to show.
//!
//! In every step a player first looks at the buttons and the pointer, and
//! then goes on until there is something to read, to choose or to wait for.
//! This happens before anything else moves, and the presses that it uses do
//! not reach the rest of the game: the tap that ends a talk is not a jump too.

use crate::components::{AssetHandle, Marker, Space, SpriteClip};
use crate::ecs::{Entity, Store};
use crate::hash::Fnv64;
use crate::json::write_string;
use crate::math::{self, Vec2};
use crate::progress::State;
use crate::project::Project;
use crate::sound::{CUT, Start};
use crate::text;
use crate::vars::{Var, Vars};
use crate::world::{Event, World};
use alloc::boxed::Box;
use alloc::format;
use alloc::rc::Rc;
use alloc::string::String;
use alloc::vec::Vec;
use retro32_frame_packet::rgba;

/// Choices that are offered at one time.
pub const MAX_CHOICES: usize = 6;
/// Directions that one player, and all of them, carry out in a step. A story
/// that goes round in circles goes on in the next step.
const OPS_FOR_ONE: u32 = 1_000;
const OPS_FOR_ALL: u32 = 10_000;
/// Steps for which new choices cannot be picked, so that a press that was
/// meant for the line before does not pick one.
const UNREADY: u32 = 10;
/// The voice of a character is heard once for this many letters.
const LETTERS_FOR_A_SOUND: u32 = 3;
/// How far the stick is pushed when it moves to the next choice.
const PUSHED: i32 = 64;

/// The colour that is laid over characters who only listen and over choices
/// that are not selected.
const DIM: u32 = rgba(0x99, 0x99, 0xa8, 0xff);
const PLAIN: u32 = rgba(255, 255, 255, 255);

// -- What a story is ---------------------------------------------------------

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Story {
    pub characters: Vec<Character>,
    pub dialogues: Vec<Dialogue>,
    /// The directions of all dialogues, one passage after the other.
    pub(crate) ops: Vec<Op>,
    /// The variables that directions set, sorted.
    pub(crate) sets: Vec<Rc<str>>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Character {
    pub id: String,
    pub name: Rc<str>,
    /// The colour of the name.
    pub color: u32,
    /// The sheet with the character's pictures. Its clips are the faces.
    pub atlas: Option<AssetHandle>,
    /// The face of a character for whom the story names none.
    pub(crate) usual: Option<Face>,
    /// The sound that is heard with every few letters of its words, or 0.
    pub voice: AssetHandle,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Dialogue {
    pub id: String,
    pub passages: Vec<Passage>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Passage {
    pub id: String,
    /// Where its directions begin.
    pub(crate) start: u32,
}

/// A clip of a character's sheet, and the one that plays instead of it while
/// the character's words are written (`happy` and `happy-talk`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Face {
    pub clip: u16,
    pub talk: Option<u16>,
}

impl Face {
    /// The face called `name` of a sheet with these clips.
    pub fn find(clips: &[SpriteClip], name: &str) -> Option<Face> {
        let index = |n: &str| {
            let i = clips.iter().position(|c| c.name == n)?;
            u16::try_from(i).ok()
        };
        Some(Face {
            clip: index(name)?,
            talk: index(&format!("{name}-talk")),
        })
    }
}

/// Something that is said.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Line {
    pub who: Option<u16>,
    pub face: Option<Face>,
    pub text: Rc<str>,
    /// The recording of it, or 0.
    pub voice: AssetHandle,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Op {
    Say(Line),
    Choose {
        choices: Vec<Choice>,
        /// Where it goes on when no choice can be offered.
        after: u32,
    },
    Set {
        var: Rc<str>,
        value: Var,
    },
    Add {
        var: Rc<str>,
        by: f64,
    },
    /// Jumps when the condition does not hold.
    Unless {
        cond: Cond,
        to: u32,
    },
    Jump(u32),
    Event(Marker),
    /// Steps in which nothing is said.
    Wait(u32),
    Show {
        who: u16,
        face: Option<Face>,
        /// 0 left, 1 middle, 2 right.
        at: Option<u8>,
    },
    /// One character leaves, or all of them.
    Hide(Option<u16>),
    /// A sheet and one of its clips.
    Background(Option<(AssetHandle, Option<u16>)>),
    /// Another scene, and the thing in it at which the player comes in.
    Scene(u32, Option<Rc<str>>),
    /// The game is saved, to go on at this thing of the scene.
    Save(Option<Rc<str>>),
    Sound(AssetHandle),
    /// The music goes over into this one (0 for silence), in so many seconds.
    Music(AssetHandle, Option<f32>),
    /// A cinematic plays, and the dialogue goes on after it.
    Cinematic(u32),
    End,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Choice {
    pub text: Rc<str>,
    pub when: Option<Cond>,
    pub to: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Compare {
    Equals,
    NotEquals,
    Gt,
    Gte,
    Lt,
    Lte,
}

/// A statement about the game's variables and how far the player has come.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Cond {
    Is {
        var: Rc<str>,
        compare: Compare,
        value: Var,
    },
    /// How far the player has come with a node of the project's `progress`.
    Node(usize, State),
    All(Vec<Cond>),
    Any(Vec<Cond>),
    Not(Box<Cond>),
}

/// The number that a variable stands for; one that was never set is 0.
pub(crate) fn number_of(v: Option<&Var>) -> Option<f64> {
    match v {
        None => Some(0.0),
        Some(Var::Num(n)) => Some(*n),
        Some(Var::Bool(b)) => Some(if *b { 1.0 } else { 0.0 }),
        Some(Var::Text(_) | Var::Nums(_)) => None,
    }
}

fn is_true(v: Option<&Var>) -> bool {
    match v {
        None => false,
        Some(Var::Num(n)) => *n != 0.0,
        Some(Var::Bool(b)) => *b,
        Some(Var::Text(t)) => !t.is_empty(),
        Some(Var::Nums(n)) => !n.is_empty(),
    }
}

impl Cond {
    /// The loader keeps conditions flat enough for this to call itself.
    pub fn holds(&self, vars: &Vars) -> bool {
        match self {
            Cond::Is {
                var,
                compare,
                value,
            } => {
                let v = vars.get(var);
                let equal = match value {
                    Var::Bool(b) => is_true(v) == *b,
                    Var::Text(t) => match v {
                        None => t.is_empty(),
                        Some(Var::Text(x)) => x == t,
                        Some(_) => false,
                    },
                    Var::Num(n) => {
                        let v = number_of(v);
                        match compare {
                            Compare::Gt => return v.is_some_and(|v| v > *n),
                            Compare::Gte => return v.is_some_and(|v| v >= *n),
                            Compare::Lt => return v.is_some_and(|v| v < *n),
                            Compare::Lte => return v.is_some_and(|v| v <= *n),
                            _ => v == Some(*n),
                        }
                    }
                    Var::Nums(_) => false,
                };
                equal == (*compare == Compare::Equals)
            }
            Cond::Node(node, state) => vars.state(*node) == *state,
            Cond::All(list) => list.iter().all(|c| c.holds(vars)),
            Cond::Any(list) => list.iter().any(|c| c.holds(vars)),
            Cond::Not(c) => !c.holds(vars),
        }
    }
}

impl Story {
    /// Where a passage begins; the first one of the dialogue when none is named.
    pub fn address(&self, dialogue: &str, passage: Option<&str>) -> Option<u32> {
        let d = self.dialogues.iter().find(|d| d.id == dialogue)?;
        let p = match passage {
            Some(name) => d.passages.iter().find(|p| p.id == name)?,
            None => d.passages.first()?,
        };
        Some(p.start)
    }

    /// The dialogue and the passage that a direction belongs to.
    fn place_of(&self, at: u32) -> Option<(&Dialogue, &Passage)> {
        let last = |start: Option<u32>| start.is_some_and(|s| s <= at);
        let d = self
            .dialogues
            .partition_point(|d| last(d.passages.first().map(|p| p.start)));
        let d = self.dialogues.get(d.checked_sub(1)?)?;
        let p = d.passages.partition_point(|p| p.start <= at);
        Some((d, d.passages.get(p.checked_sub(1)?)?))
    }

    /// The directions of the passage that begins at `start`.
    fn passage_ops(&self, start: u32) -> &[Op] {
        let starts = self.dialogues.iter().flat_map(|d| &d.passages);
        let end = starts.map(|p| p.start).filter(|s| *s > start).min();
        let end = end.map_or(self.ops.len(), |e| e as usize);
        self.ops.get(start as usize..end).unwrap_or(&[])
    }

    /// The names for a place right behind a direction that saves: the dialogue,
    /// the passage, and how many such directions the passage has up to there.
    pub(crate) fn names_of(&self, at: u32) -> Option<(&str, &str, u32)> {
        let (d, p) = self.place_of(at.checked_sub(1)?)?;
        let before = self.ops.get(p.start as usize..at as usize)?;
        let saves = before.iter().filter(|op| matches!(op, Op::Save(_)));
        let count = u32::try_from(saves.count()).unwrap_or(u32::MAX);
        Some((d.id.as_str(), p.id.as_str(), count))
    }

    /// The place behind the direction with this number that saves in a passage,
    /// 0 for the beginning of the passage. A passage that has fewer of them by
    /// now goes on behind its last one. Says also whether it was still there.
    pub(crate) fn place_after(
        &self,
        dialogue: &str,
        passage: &str,
        saves: u32,
    ) -> Option<(u32, bool)> {
        let start = self.address(dialogue, Some(passage))?;
        let (mut at, mut count) = (start, 0);
        for (i, op) in (start..).zip(self.passage_ops(start)) {
            if count == saves {
                break;
            }
            if matches!(op, Op::Save(_)) {
                (at, count) = (i + 1, count + 1);
            }
        }
        Some((at, count == saves))
    }

    /// The number of a character.
    pub(crate) fn who(&self, id: &str) -> Option<u16> {
        let i = self.characters.iter().position(|c| c.id == id)?;
        u16::try_from(i).ok()
    }

    /// The id of the dialogue that a place in the story belongs to.
    pub fn dialogue_at(&self, at: u32) -> &str {
        self.place_of(at).map_or("", |(d, _)| d.id.as_str())
    }

    /// The events in it, for the loader to number them.
    pub(crate) fn events_mut(&mut self) -> impl Iterator<Item = &mut Marker> {
        self.ops.iter_mut().filter_map(|op| match op {
            Op::Event(m) => Some(m),
            _ => None,
        })
    }

    fn op(&self, at: u32) -> Option<&Op> {
        self.ops.get(at as usize)
    }

    pub(crate) fn character(&self, who: u16) -> Option<&Character> {
        self.characters.get(usize::from(who))
    }

    /// What is said by the direction at `at`.
    fn line(&self, at: Option<u32>) -> Option<&Line> {
        match self.op(at?)? {
            Op::Say(line) => Some(line),
            _ => None,
        }
    }

    fn choices(&self, at: u32) -> &[Choice] {
        match self.op(at) {
            Some(Op::Choose { choices, .. }) => choices,
            _ => &[],
        }
    }
}

// -- What plays it -----------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Moment {
    /// Nothing plays.
    Idle,
    /// There are directions to carry out before there is something to see.
    GoingOn,
    /// A line is written, or stands there until it is read.
    Line,
    /// The player picks one of the choices.
    Choice,
    /// A pause of this many more steps.
    Wait(u32),
}

/// What a script asked for; done in the next step, like a press.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Ask {
    Next,
    Choose(u8),
}

/// Who is in the picture, from left to right, and with what faces.
pub(crate) type Cast = [Option<(u16, Option<Face>)>; 3];

/// A place in a dialogue at which it can go on another day: right behind a
/// direction that saves, or where a passage begins.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Talk {
    /// The name of the entity that plays it.
    pub player: Rc<str>,
    pub at: u32,
    pub stage: Cast,
    pub background: Option<(AssetHandle, Option<u16>)>,
}

impl Talk {
    pub(crate) fn hash(&self, h: &mut Fnv64) {
        h.str(&self.player);
        h.u32(self.at);
        for actor in &self.stage {
            h.bool(actor.is_some());
            if let Some((who, face)) = actor {
                h.u16(*who);
                h.u32(face.map_or(u32::MAX, |f| u32::from(f.clip)));
            }
        }
        h.bool(self.background.is_some());
        if let Some((atlas, clip)) = self.background {
            h.u32(atlas);
            h.u32(clip.map_or(u32::MAX, u32::from));
        }
    }
}

/// A character in the picture.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Actor {
    who: u16,
    face: Option<Face>,
    /// Steps since the character came, or began to leave.
    age: u32,
    leaving: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Backdrop {
    atlas: AssetHandle,
    clip: Option<u16>,
    age: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DialoguePlayer {
    /// Where it starts when nobody says where.
    pub(crate) start: Option<u32>,
    /// The rest of the game gets no input while it plays.
    pub freeze: bool,
    /// Lines of the text box: a longer text is shown in several pages. 0 for
    /// a box that takes everything.
    pub lines: u8,
    pub(crate) moment: Moment,
    /// The direction that it is at.
    pub(crate) at: u32,
    /// The words that stand in the box; they stay while there are choices.
    line: Option<u32>,
    page: u16,
    pages: u16,
    /// The choices that can be picked: indices into those of the direction.
    offered: [u8; MAX_CHOICES],
    offers: u8,
    selected: u8,
    /// The choice that the pointer is on, counted from 1.
    hovered: u8,
    /// The way in which the stick is pushed.
    stick: i8,
    stage: [Option<Actor>; 3],
    background: Option<Backdrop>,
    pub(crate) ask: Option<Ask>,
    /// Steps since this moment began.
    age: u32,
    /// The parts do not show yet what there is to show.
    stale: bool,
    /// The recording that plays with the words, or 0. It is heard and changes
    /// nothing, so it is no part of the state.
    speech: u32,
}

impl DialoguePlayer {
    /// A player that starts at `start` by itself, or when it is told to.
    pub fn new(start: Option<u32>, autoplay: bool, freeze: bool, lines: u8) -> DialoguePlayer {
        let mut p = DialoguePlayer {
            start,
            freeze,
            lines,
            moment: Moment::Idle,
            at: 0,
            line: None,
            page: 0,
            pages: 0,
            offered: [0; MAX_CHOICES],
            offers: 0,
            selected: 0,
            hovered: 0,
            stick: 0,
            stage: [None; 3],
            background: None,
            ask: None,
            age: 0,
            stale: true,
            speech: 0,
        };
        if let Some(at) = start.filter(|_| autoplay) {
            p.play(at);
        }
        p
    }

    pub fn moment(&self) -> Moment {
        self.moment
    }

    pub fn is_playing(&self) -> bool {
        self.moment != Moment::Idle
    }

    /// Begins at `at`, with an empty picture.
    pub(crate) fn play(&mut self, at: u32) {
        self.stop();
        self.at = at;
        self.moment = Moment::GoingOn;
    }

    /// Goes on at a place that was kept, with the picture that was there.
    pub(crate) fn resume(&mut self, talk: &Talk) {
        self.play(talk.at);
        self.stage = talk.stage.map(|actor| {
            actor.map(|(who, face)| Actor {
                who,
                face,
                age: 0,
                leaving: false,
            })
        });
        self.background = talk.background.map(|(atlas, clip)| Backdrop {
            atlas,
            clip,
            age: 0,
        });
    }

    /// Where it is, for a saved game.
    fn place(&self, player: &str) -> Talk {
        let there = |a: &Actor| (!a.leaving).then_some((a.who, a.face));
        Talk {
            player: player.into(),
            at: self.at,
            stage: self.stage.map(|a| a.as_ref().and_then(there)),
            background: self.background.map(|b| (b.atlas, b.clip)),
        }
    }

    pub(crate) fn stop(&mut self) {
        self.moment = Moment::Idle;
        self.line = None;
        self.offers = 0;
        self.stage = [None; 3];
        self.background = None;
        self.ask = None;
        self.stale = true;
    }

    fn begin(&mut self, moment: Moment) {
        self.moment = moment;
        self.age = 0;
    }

    fn go_to(&mut self, at: u32) {
        self.at = at;
        self.offers = 0;
        self.moment = Moment::GoingOn;
    }

    /// Feeds everything that can change into a state hash.
    pub(crate) fn hash(&self, h: &mut Fnv64) {
        let face = |h: &mut Fnv64, f: Option<Face>| {
            h.u32(f.map_or(u32::MAX, |f| u32::from(f.clip)));
        };
        h.bool(self.freeze);
        h.u8(self.lines);
        match self.moment {
            Moment::Idle => h.u8(0),
            Moment::GoingOn => h.u8(1),
            Moment::Line => h.u8(2),
            Moment::Choice => h.u8(3),
            Moment::Wait(n) => {
                h.u8(4);
                h.u32(n);
            }
        }
        h.u32(self.at);
        h.u32(self.line.unwrap_or(u32::MAX));
        h.u16(self.page);
        h.u16(self.pages);
        h.u8(self.offers);
        for i in self.offered.iter().take(usize::from(self.offers)) {
            h.u8(*i);
        }
        h.u8(self.selected);
        h.u8(self.hovered);
        h.u8(self.stick as u8);
        for actor in &self.stage {
            h.bool(actor.is_some());
            if let Some(a) = actor {
                h.u16(a.who);
                face(h, a.face);
                h.u32(a.age);
                h.bool(a.leaving);
            }
        }
        h.bool(self.background.is_some());
        if let Some(b) = self.background {
            h.u32(b.atlas);
            h.u32(b.clip.map_or(u32::MAX, u32::from));
            h.u32(b.age);
        }
        match self.ask {
            None => h.u8(0),
            Some(Ask::Next) => h.u8(1),
            Some(Ask::Choose(n)) => {
                h.u8(2);
                h.u8(n);
            }
        }
        h.u32(self.age);
        h.bool(self.stale);
    }
}

/// What a child of a player is for. Its name tells.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Part {
    /// Any other name: seen for as long as the dialogue plays.
    Other,
    /// A picture behind everything, as large as the screen.
    Background,
    /// The place of a character: 0 left, 1 middle, 2 right.
    Stage(u8),
    /// What the words stand on.
    Box,
    /// The face of the one who talks.
    Face,
    Name,
    Line,
    /// A sign that the words are complete and the game waits.
    Next,
    /// The place of a choice, counted from 1.
    Choice(u8),
}

impl Part {
    fn of(name: &str) -> Part {
        match name {
            "Background" => Part::Background,
            "Left" => Part::Stage(0),
            "Middle" => Part::Stage(1),
            "Right" => Part::Stage(2),
            "Box" => Part::Box,
            "Face" => Part::Face,
            "Name" => Part::Name,
            "Line" => Part::Line,
            "Next" => Part::Next,
            _ => match name.strip_prefix("Choice ").map(str::as_bytes) {
                Some([n @ b'1'..=b'6']) => Part::Choice(n - b'0'),
                _ => Part::Other,
            },
        }
    }
}

/// The parts of one player.
type Parts<'a> = &'a [(Entity, Part, Entity)];

fn only(parts: Parts<'_>, part: Part) -> impl Iterator<Item = Entity> + '_ {
    parts
        .iter()
        .filter(move |p| p.1 == part)
        .map(|&(_, _, child)| child)
}

/// Which places for choices a player has, by their numbers.
struct Places([bool; MAX_CHOICES + 1]);

impl Places {
    fn of(parts: Parts<'_>) -> Places {
        let mut there = [false; MAX_CHOICES + 1];
        for part in parts {
            if let Part::Choice(n) = part.1 {
                there[usize::from(n)] = true;
            }
        }
        Places(there)
    }

    /// Which of `offers` choices the place with this number shows. When there
    /// are fewer choices than places, those in the middle are used.
    fn choice(&self, offers: u8, number: u8) -> Option<u8> {
        let count = |range: &[bool]| range.iter().filter(|x| **x).count();
        let first = count(&self.0).saturating_sub(usize::from(offers)) / 2;
        let i = count(self.0.get(..usize::from(number))?).checked_sub(first)?;
        u8::try_from(i).ok().filter(|i| *i < offers)
    }
}

/// `tint` with the colour `shade` laid over it.
pub(crate) fn shaded(tint: u32, shade: u32) -> u32 {
    let mut out = [0u8; 4];
    for (o, (a, b)) in out
        .iter_mut()
        .zip(tint.to_le_bytes().into_iter().zip(shade.to_le_bytes()))
    {
        *o = ((u16::from(a) * u16::from(b) + 127) / 255) as u8;
    }
    u32::from_le_bytes(out)
}

/// The frame that a clip shows after so many steps.
fn frame_at(clip: &SpriteClip, age: u32, dt: f32) -> u32 {
    let n = clip.frames.len().max(1);
    let shown = (f64::from(age) * f64::from(dt) * f64::from(clip.fps)) as usize;
    let i = if clip.looping {
        shown % n
    } else {
        shown.min(n - 1)
    };
    clip.frames.get(i).copied().unwrap_or(0)
}

/// The clips of a sheet.
pub(crate) fn clips(project: &Project, atlas: AssetHandle) -> &[SpriteClip] {
    project
        .asset(atlas)
        .and_then(|a| a.sheet.as_ref())
        .map_or(&[], |s| s.clips.as_slice())
}

impl World {
    /// Lets every dialogue go on by one step.
    pub(crate) fn run_dialogues(&mut self, project: &Project, events: &mut Vec<Event>) {
        self.shades.clear();
        if self
            .dialogue
            .iter()
            .all(|(_, p)| !p.is_playing() && !p.stale)
        {
            return;
        }
        // Whoever presses a button of the game does not mean the one who talks.
        if self.input.pointer.pressed && self.is_on_button(project) {
            self.input.pointer.kept = true;
        }
        let mut players = core::mem::take(&mut self.dialogue);
        let parts = self.dialogue_parts(&players);
        let mut budget = OPS_FOR_ALL;
        for (e, p) in players.iter_mut() {
            if !p.is_playing() && !p.stale {
                continue;
            }
            let mine = parts_of(&parts, e);
            if p.is_playing() {
                self.attend(project, p, mine);
                let ops = budget.min(OPS_FOR_ONE);
                budget -= self.go_on(project, e, p, mine, ops, events);
            }
            // Nobody speaks on when the words are gone.
            if p.line.is_none() || !p.is_playing() {
                self.hush(p);
            }
            p.ask = None;
            self.voice_dialogue(project, e, p, mine);
            self.show_dialogue(project, p, mine);
        }
        self.dialogue = players;
    }

    /// Lets a dialogue go on where it was when the game was saved. The player
    /// may have got another name since then.
    pub(crate) fn resume_talk(&mut self, talk: &Talk) {
        let named = |e: &Entity| self.name(*e) == Some(&*talk.player);
        let first = self.dialogue.entities().next();
        let player = self.dialogue.entities().find(named).or(first);
        if let Some(p) = player.and_then(|e| self.dialogue.get_mut(e)) {
            p.resume(talk);
        }
    }

    /// Whether the pointer is on something with the tag "button".
    fn is_on_button(&self, project: &Project) -> bool {
        self.tag("button").is_some_and(|tag| {
            self.with_tag(tag)
                .into_iter()
                .any(|e| crate::pointer::over(project, self, e))
        })
    }

    /// Hides the parts of dialogues in a scene that has just been loaded.
    pub(crate) fn begin_dialogues(&mut self, project: &Project) {
        self.shades.clear();
        if self.dialogue.is_empty() {
            return;
        }
        let mut players = core::mem::take(&mut self.dialogue);
        let parts = self.dialogue_parts(&players);
        for (e, p) in players.iter_mut() {
            self.show_dialogue(project, p, parts_of(&parts, e));
        }
        self.dialogue = players;
    }

    /// The children of all players: whose they are, and what for.
    fn dialogue_parts(&self, players: &Store<DialoguePlayer>) -> Vec<(Entity, Part, Entity)> {
        let mut parts: Vec<(Entity, Part, Entity)> = self
            .parents
            .iter()
            .filter(|(_, parent)| players.contains(**parent))
            .map(|(child, parent)| (*parent, Part::of(self.name(child).unwrap_or("")), child))
            .collect();
        crate::sort::sort(&mut parts);
        parts
    }

    /// Looks at the buttons, the pointer and what scripts asked for.
    fn attend(&mut self, project: &Project, p: &mut DialoguePlayer, parts: Parts<'_>) {
        p.age = p.age.saturating_add(1);
        let fade = fade_steps(project);
        for slot in &mut p.stage {
            if let Some(a) = slot {
                a.age = a.age.saturating_add(1);
                if a.leaving && a.age >= fade {
                    *slot = None;
                }
            }
        }
        if let Some(b) = &mut p.background {
            b.age = b.age.saturating_add(1);
        }
        let kept = self.input.pointer.kept;
        let tapped = self.input.pointer.pressed && !kept;
        // A press of the pointer may hold buttons down, too.
        let buttons = self.talk_buttons & !if kept { self.pointer_buttons } else { 0 };
        let pressed = tapped || self.input.was_pressed(buttons) || p.ask == Some(Ask::Next);
        match p.moment {
            Moment::Idle | Moment::GoingOn => {}
            Moment::Wait(n) => {
                if pressed || n <= 1 {
                    p.go_to(p.at + 1);
                } else {
                    p.moment = Moment::Wait(n - 1);
                }
            }
            Moment::Line => {
                let more = p.page + 1 < p.pages;
                if !self.line_is_written(project, parts) {
                    if pressed {
                        for e in only(parts, Part::Line) {
                            if let Some(t) = self.text.get_mut(e) {
                                t.age = u32::MAX;
                            }
                        }
                    }
                } else if !more && !project.story.choices(p.at + 1).is_empty() {
                    // The choices come as soon as the question is there.
                    p.go_to(p.at + 1);
                } else if pressed && more {
                    p.page += 1;
                    self.write_page(project, p, parts);
                } else if pressed {
                    p.go_to(p.at + 1);
                }
            }
            Moment::Choice => {
                if let Some(i) = self.pick(project, p, parts, tapped, pressed) {
                    let which = usize::from(p.offered[usize::from(i)]);
                    if let Some(c) = project.story.choices(p.at).get(which) {
                        p.go_to(c.to);
                    }
                }
            }
        }
        if p.freeze {
            self.input.take_all();
        } else if pressed {
            self.input.take_presses(buttons);
        }
    }

    /// Moves the selection, and says which choice was picked, if one was.
    fn pick(
        &self,
        project: &Project,
        p: &mut DialoguePlayer,
        parts: Parts<'_>,
        tapped: bool,
        pressed: bool,
    ) -> Option<u8> {
        if let Some(Ask::Choose(n)) = p.ask {
            return Some(n).filter(|n| *n < p.offers);
        }
        let push = self.pushed();
        if push != p.stick {
            p.stick = push;
            let n = p.offers.max(1);
            if push > 0 {
                p.selected = (p.selected + n - 1) % n;
            } else if push < 0 {
                p.selected = (p.selected + 1) % n;
            }
        }
        let places = Places::of(parts);
        let over = parts.iter().find_map(|&(_, part, e)| {
            let Part::Choice(number) = part else {
                return None;
            };
            let i = places.choice(p.offers, number)?;
            crate::pointer::over(project, self, e).then_some(i)
        });
        // A mouse that lies still does not hold the selection.
        let hovered = over.map_or(0, |i| i + 1);
        if let Some(i) = over.filter(|_| hovered != p.hovered) {
            p.selected = i;
        }
        p.hovered = hovered;
        if p.age < UNREADY {
            None
        } else if tapped {
            over
        } else {
            pressed.then_some(p.selected)
        }
    }

    /// 1 for a stick that is pushed up, -1 for down.
    fn pushed(&self) -> i8 {
        match self.input.move_axis[1] {
            PUSHED.. => 1,
            y if y <= -PUSHED => -1,
            _ => 0,
        }
    }

    /// Carries out directions until there is something to see or to wait
    /// for. Returns how many there were.
    fn go_on(
        &mut self,
        project: &Project,
        e: Entity,
        p: &mut DialoguePlayer,
        parts: Parts<'_>,
        budget: u32,
        events: &mut Vec<Event>,
    ) -> u32 {
        let story = &project.story;
        let mut used = 0;
        while p.moment == Moment::GoingOn && used < budget {
            used += 1;
            let next = p.at + 1;
            match story.op(p.at) {
                Some(Op::Say(line)) => {
                    if let (Some(who), Some(face)) = (line.who, line.face) {
                        for a in p.stage.iter_mut().flatten() {
                            if a.who == who && !a.leaving {
                                a.face = Some(face);
                            }
                        }
                    }
                    self.hush(p);
                    if line.voice != 0 {
                        let how = Start {
                            entity: Some(e),
                            ..Start::default()
                        };
                        p.speech = self.start_sound(project, line.voice, how);
                    }
                    p.line = Some(p.at);
                    p.page = 0;
                    p.begin(Moment::Line);
                    self.write_page(project, p, parts);
                }
                Some(Op::Choose { choices, after }) => {
                    p.offers = 0;
                    for (i, c) in (0u8..).zip(choices) {
                        if c.when.as_ref().is_none_or(|w| w.holds(&self.vars))
                            && let Some(slot) = p.offered.get_mut(usize::from(p.offers))
                        {
                            *slot = i;
                            p.offers += 1;
                        }
                    }
                    if p.offers == 0 {
                        p.at = *after;
                    } else {
                        p.selected = 0;
                        p.hovered = 0;
                        p.stick = self.pushed();
                        p.begin(Moment::Choice);
                    }
                }
                Some(Op::Set { var, value }) => {
                    // The loader has checked the name and the value, and the
                    // store keeps room for what a story sets.
                    let done = self.vars.set(var, value.clone());
                    debug_assert!(done.is_ok(), "{var}: {done:?}");
                    p.at = next;
                }
                Some(Op::Add { var, by }) => {
                    let done = self.vars.add(var, *by);
                    debug_assert!(done.is_ok(), "{var}: {done:?}");
                    p.at = next;
                }
                Some(Op::Unless { cond, to }) => {
                    p.at = if cond.holds(&self.vars) { next } else { *to };
                }
                Some(Op::Jump(to)) => p.at = *to,
                Some(Op::Event(name)) => {
                    events.push(Event::Dialogue(e, *name));
                    p.at = next;
                }
                Some(Op::Wait(steps)) => {
                    p.line = None;
                    p.begin(Moment::Wait(*steps));
                }
                Some(Op::Show { who, face, at }) => {
                    enter(&mut p.stage, *who, *face, *at);
                    p.at = next;
                }
                Some(Op::Hide(who)) => {
                    for a in p.stage.iter_mut().flatten() {
                        if who.is_none_or(|w| w == a.who) && !a.leaving {
                            a.leaving = true;
                            a.age = 0;
                        }
                    }
                    p.at = next;
                }
                Some(Op::Background(b)) => {
                    let same = |now: &Backdrop| *b == Some((now.atlas, now.clip));
                    if !p.background.as_ref().is_some_and(same) {
                        p.background = b.map(|(atlas, clip)| Backdrop {
                            atlas,
                            clip,
                            age: 0,
                        });
                    }
                    p.at = next;
                }
                Some(Op::Scene(index, at)) => {
                    self.request_scene_at(*index as usize, at.clone());
                    end(p, e, events);
                }
                Some(Op::Save(at)) => {
                    p.at = next;
                    let talk = p.place(self.name(e).unwrap_or(""));
                    self.request_save(at.clone(), Some(talk));
                    // The game is saved at the end of this step, with what
                    // scripts make of the events before this. What comes next
                    // in the story would be done twice if it was done now.
                    return used;
                }
                Some(Op::Sound(sound)) => {
                    let how = Start {
                        entity: Some(e),
                        ..Start::default()
                    };
                    self.start_sound(project, *sound, how);
                    p.at = next;
                }
                Some(Op::Music(sound, fade)) => {
                    self.set_music(project, *sound, 1.0, *fade);
                    p.at = next;
                }
                Some(Op::Cinematic(index)) => {
                    p.at = next;
                    p.line = None;
                    // One that belongs to another scene is left out.
                    if self.play_cinematic(project, *index as usize) {
                        return used;
                    }
                }
                Some(Op::End) | None => end(p, e, events),
            }
        }
        used
    }

    /// Ends the recording of the line that was said.
    fn hush(&mut self, p: &mut DialoguePlayer) {
        self.stop_sound(core::mem::take(&mut p.speech), CUT);
    }

    /// The voice of whoever talks: a short sound with every few letters that
    /// are written. A line that somebody has recorded needs none.
    fn voice_dialogue(
        &mut self,
        project: &Project,
        e: Entity,
        p: &DialoguePlayer,
        parts: Parts<'_>,
    ) {
        if p.moment != Moment::Line {
            return;
        }
        let story = &project.story;
        let voice = story
            .line(p.line)
            .filter(|l| l.voice == 0)
            .and_then(|l| story.character(l.who?))
            .map_or(0, |c| c.voice);
        let Some(t) = only(parts, Part::Line).find_map(|e| self.text.get(e)) else {
            return;
        };
        if voice == 0 || t.speed <= 0.0 || t.age == u32::MAX || t.age == 0 {
            return;
        }
        let mut words = String::new();
        text::expand(&t.text, &self.vars, &mut words);
        let count = words.chars().count() as u32;
        let hz = project.simulation.fixed_step_hz;
        let now = t.shown(count, hz);
        let before = t.shown_at(t.age - 1, count, hz);
        let due = |shown: u32| shown.div_ceil(LETTERS_FOR_A_SOUND);
        let letter = words.chars().nth(now.saturating_sub(1) as usize);
        if due(now) > due(before) && letter.is_some_and(char::is_alphanumeric) {
            let how = Start {
                entity: Some(e),
                ..Start::default()
            };
            self.start_sound(project, voice, how);
        }
    }

    /// Whether all letters of the words on this page are there.
    fn line_is_written(&self, project: &Project, parts: Parts<'_>) -> bool {
        only(parts, Part::Line).all(|e| {
            self.text.get(e).is_none_or(|t| {
                if t.speed <= 0.0 || t.age == u32::MAX {
                    return true;
                }
                let mut words = String::new();
                text::expand(&t.text, &self.vars, &mut words);
                let count = u32::try_from(words.chars().count()).unwrap_or(u32::MAX);
                t.shown(count, project.simulation.fixed_step_hz) >= count
            })
        })
    }

    /// Puts the words of the page into the text box, from their first letter.
    fn write_page(&mut self, project: &Project, p: &mut DialoguePlayer, parts: Parts<'_>) {
        p.pages = 1;
        let Some(Line { text: words, .. }) = project.story.line(p.line) else {
            return;
        };
        let mut page = Rc::clone(words);
        let per_page = usize::from(p.lines);
        let first = only(parts, Part::Line).find_map(|e| self.text.get(e));
        let font = first.and_then(|t| {
            let sheet = project.asset(t.atlas)?.sheet.as_ref()?;
            Some((sheet.font.as_ref()?, t.width))
        });
        if let Some((font, width)) = font.filter(|_| per_page > 0) {
            let mut all = String::new();
            let mut lines = Vec::new();
            text::expand(words, &self.vars, &mut all);
            font.lay_out(&all, width, &mut lines);
            if lines.len() > per_page {
                let pages = lines.len().div_ceil(per_page);
                p.pages = u16::try_from(pages).unwrap_or(u16::MAX);
                p.page = p.page.min(p.pages - 1);
                let from = usize::from(p.page) * per_page;
                let to = (from + per_page).min(lines.len());
                page = all[lines[from].from..lines[to - 1].to].into();
            }
        }
        for e in only(parts, Part::Line) {
            if let Some(t) = self.text.get_mut(e) {
                t.text = Rc::clone(&page);
                t.age = 0;
            }
        }
    }

    /// Puts what there is to see into the parts, and hides the others.
    fn show_dialogue(&mut self, project: &Project, p: &mut DialoguePlayer, parts: Parts<'_>) {
        p.stale = false;
        let story = &project.story;
        let playing = p.is_playing();
        let line = story.line(p.line);
        let speaker = line.and_then(|l| l.who);
        let written = p.moment != Moment::Line || self.line_is_written(project, parts);
        let asks = p.page + 1 >= p.pages && !story.choices(p.at + 1).is_empty();
        // Whoever talks is in front: the others are a little darker.
        let on_stage = |a: &Option<Actor>| a.is_some_and(|a| Some(a.who) == speaker && !a.leaving);
        let dimmed = speaker.is_some() && p.stage.iter().any(on_stage);
        let places = Places::of(parts);
        for &(_, part, child) in parts {
            match part {
                Part::Other => self.set_seen(child, playing),
                Part::Box | Part::Line => self.set_seen(child, line.is_some()),
                Part::Next => {
                    let waits = p.moment == Moment::Line && written && !asks;
                    self.set_seen(child, waits && p.age % 40 < 26);
                }
                Part::Name => {
                    let who = speaker.and_then(|w| story.character(w));
                    if let Some(c) = who {
                        self.set_words(child, &c.name);
                        self.shades.insert(child, c.color);
                    }
                    self.set_seen(child, who.is_some());
                }
                Part::Face => {
                    let named = line.and_then(|l| l.face);
                    let on_stage = p.stage.iter().flatten();
                    let shown = speaker.and_then(|who| {
                        let current = on_stage.filter(|a| a.who == who).find_map(|a| a.face);
                        Some((story.character(who)?, named.or(current), who))
                    });
                    let picture = shown.and_then(|(c, face, who)| {
                        let talks = !written && speaker == Some(who);
                        portrait(project, c, face, p.age, self.dt, talks)
                    });
                    self.set_picture(child, picture);
                }
                Part::Stage(i) => {
                    let actor = p.stage.get(usize::from(i)).copied().flatten();
                    let picture = actor.and_then(|a| {
                        let c = story.character(a.who)?;
                        let talks = !written && speaker == Some(a.who);
                        portrait(project, c, a.face, a.age, self.dt, talks)
                    });
                    self.set_picture(child, picture);
                    if let Some(a) = actor {
                        let fade = fade_steps(project);
                        let there = (a.age.min(fade) * 255 / fade) as u8;
                        let alpha = if a.leaving { 255 - there } else { there };
                        let light = if dimmed && Some(a.who) != speaker {
                            DIM
                        } else {
                            PLAIN
                        };
                        self.shades
                            .insert(child, shaded(light, rgba(255, 255, 255, alpha)));
                    }
                }
                Part::Background => self.set_background(project, p.background, child),
                Part::Choice(number) => {
                    let i = places
                        .choice(p.offers, number)
                        .filter(|_| p.moment == Moment::Choice);
                    let which = i.map(|i| usize::from(p.offered[usize::from(i)]));
                    if let Some(c) = which.and_then(|w| story.choices(p.at).get(w)) {
                        self.set_words(child, &c.text);
                        if i != Some(p.selected) {
                            self.shades.insert(child, DIM);
                        }
                    }
                    self.set_seen(child, i.is_some());
                }
            }
        }
    }

    fn set_seen(&mut self, e: Entity, seen: bool) {
        if let Some(s) = self.sprite.get_mut(e) {
            s.visible = seen;
        }
        if let Some(t) = self.text.get_mut(e) {
            t.visible = seen;
        }
        if let Some(m) = self.tilemap.get_mut(e) {
            m.visible = seen;
        }
    }

    fn set_words(&mut self, e: Entity, words: &Rc<str>) {
        if let Some(t) = self.text.get_mut(e)
            && t.text != *words
        {
            t.text = Rc::clone(words);
            t.age = 0;
        }
    }

    fn set_picture(&mut self, e: Entity, picture: Option<(AssetHandle, u32)>) {
        if let Some(s) = self.sprite.get_mut(e) {
            s.visible = picture.is_some();
            if let Some((atlas, frame)) = picture {
                s.atlas = atlas;
                s.frame = frame;
            }
        }
    }

    /// Shows a background, which gets lighter in its first moments. On the
    /// screen it is as large as it must be to fill all of it.
    fn set_background(&mut self, project: &Project, b: Option<Backdrop>, e: Entity) {
        let sheet = b.and_then(|b| Some((b, project.asset(b.atlas)?.sheet.as_ref()?)));
        let Some((b, sheet)) = sheet else {
            self.set_picture(e, None);
            return;
        };
        let clip = b.clip.and_then(|c| sheet.clips.get(usize::from(c)));
        let frame = clip.map_or(0, |c| frame_at(c, b.age, self.dt));
        self.set_picture(e, Some((b.atlas, frame)));
        let dark = fade_steps(project) * 2;
        let light = (b.age.min(dark) * 255 / dark) as u8;
        self.shades.insert(e, rgba(light, light, light, 255));
        let Some(s) = self.sprite.get(e).filter(|s| s.space == Space::Screen) else {
            return;
        };
        let pivot = if s.sheet_pivot {
            sheet.pivot(frame)
        } else {
            s.pivot
        };
        let [_, _, w, h] = sheet.frame_rect(frame).map(f32::from);
        let (wide, high) = project.render2d.map_or((320, 240), |r| (r.width, r.height));
        let screen = Vec2::new(f32::from(wide), f32::from(high));
        let size = Vec2::new(math::max(w, 1.0), math::max(h, 1.0));
        let scale = math::max(screen.x / size.x, screen.y / size.y);
        // From the middle of the screen, as the entity above it sees that.
        let above = self
            .parent(e)
            .and_then(|a| self.world2d.get(a).copied())
            .filter(|t| t.scale.x != 0.0 && t.scale.y != 0.0);
        let (from, unit) = above.map_or((Vec2::ZERO, Vec2::ONE), |t| (t.position, t.scale));
        let at = screen.scale(0.5) + (pivot - size.scale(0.5)).scale(scale) - from;
        let place = crate::components::Transform2D {
            position: Vec2::new(at.x / unit.x, at.y / unit.y),
            rotation: 0.0,
            scale: Vec2::new(scale / unit.x, scale / unit.y),
        };
        if let Some(t) = self.transform2d.get_mut(e)
            && *t != place
        {
            *t = place;
            self.no_interp.push(e);
        }
    }

    /// Writes what a dialogue player is doing as JSON members.
    pub(crate) fn write_dialogue(&self, project: &Project, p: &DialoguePlayer, out: &mut String) {
        let story = &project.story;
        let words = |out: &mut String, text: &str| {
            let mut all = String::new();
            text::expand(text, &self.vars, &mut all);
            write_string(out, &all);
        };
        let moment = match p.moment {
            Moment::Idle => "idle",
            Moment::GoingOn => "starting",
            Moment::Line => "line",
            Moment::Choice => "choice",
            Moment::Wait(_) => "wait",
        };
        out.push_str(&format!("\"playing\":{},\"moment\":", p.is_playing()));
        write_string(out, moment);
        let place = story.place_of(p.at).filter(|_| p.is_playing());
        for (key, id) in [
            ("dialogue", place.map(|(d, _)| &d.id)),
            ("passage", place.map(|(_, p)| &p.id)),
        ] {
            out.push_str(&format!(",\"{key}\":"));
            write_string(out, id.map_or("", |s| s.as_str()));
        }
        let line = story.line(p.line);
        let who = line.and_then(|l| story.character(l.who?));
        out.push_str(",\"who\":");
        write_string(out, who.map_or("", |c| c.id.as_str()));
        out.push_str(",\"line\":");
        words(out, line.map_or("", |l| &l.text));
        out.push_str(",\"choices\":[");
        let choices = story.choices(p.at);
        for (n, i) in p.offered.iter().take(usize::from(p.offers)).enumerate() {
            if n > 0 {
                out.push(',');
            }
            words(out, choices.get(usize::from(*i)).map_or("", |c| &c.text));
        }
        let selected = if p.offers > 0 {
            i32::from(p.selected)
        } else {
            -1
        };
        out.push_str(&format!("],\"selected\":{selected}"));
    }
}

fn parts_of(parts: &[(Entity, Part, Entity)], e: Entity) -> Parts<'_> {
    let from = parts.partition_point(|p| p.0 < e);
    let to = parts.partition_point(|p| p.0 <= e);
    parts.get(from..to).unwrap_or(&[])
}

/// Steps in which a character comes or goes: a fifth of a second.
fn fade_steps(project: &Project) -> u32 {
    (project.simulation.fixed_step_hz / 5).max(1)
}

/// Brings a character into the picture, or changes how and where they stand.
fn enter(stage: &mut [Option<Actor>; 3], who: u16, face: Option<Face>, at: Option<u8>) {
    let here = |a: &Option<Actor>| a.is_some_and(|a| a.who == who && !a.leaving);
    let old = stage.iter().position(here);
    let free = |i: &usize| stage[*i].is_none_or(|a| a.leaving);
    let place = match (at, old) {
        (Some(at), _) => usize::from(at),
        (None, Some(old)) => old,
        // The middle is for one, the sides for two.
        (None, None) => [1, 0, 2].into_iter().find(free).unwrap_or(1),
    };
    let was = old.and_then(|i| stage[i].take());
    let face = face.or(was.and_then(|a| a.face));
    let Some(slot) = stage.get_mut(place) else {
        return;
    };
    *slot = Some(Actor {
        who,
        face,
        age: was.filter(|_| old == Some(place)).map_or(0, |a| a.age),
        leaving: false,
    });
}

/// The picture of a character with a face.
fn portrait(
    project: &Project,
    c: &Character,
    face: Option<Face>,
    age: u32,
    dt: f32,
    talks: bool,
) -> Option<(AssetHandle, u32)> {
    let atlas = c.atlas?;
    let Some(face) = face.or(c.usual) else {
        return Some((atlas, 0));
    };
    let clip = face.talk.filter(|_| talks).unwrap_or(face.clip);
    let clip = clips(project, atlas).get(usize::from(clip))?;
    Some((atlas, frame_at(clip, age, dt)))
}

fn end(p: &mut DialoguePlayer, e: Entity, events: &mut Vec<Event>) {
    events.push(Event::DialogueEnd(e, p.at));
    p.stop();
}
