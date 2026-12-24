//! Game variables: a small named store that scripts write and the engine
//! hashes and reports. Script objects live outside the core, so anything a
//! replay should be able to check (score, lives, flags) belongs here.
//!
//! The limits keep a hostile script from growing the store without bound:
//! at most [`MAX_VARS`] entries, short keys, short text and short number
//! lists. Numbers must be finite. Variables persist across scene loads.
//!
//! A project of schema version 2 declares its variables: which there are, what
//! they hold and between which numbers they stay. Only those can be used, and
//! with them come up to [`MAX_DECLARED`] variables. A project of version 1
//! declares nothing: a variable is there when something is put into it, at
//! most [`MAX_VARS`] of them, and those that the story sets have their room
//! from the start, so that a story never comes to a store that scripts have
//! filled.

use crate::engine::Status;
use crate::hash::Fnv64;
use alloc::rc::Rc;
use alloc::string::String;
use alloc::vec::Vec;

pub const MAX_VARS: usize = 64;
/// Most variables that a project declares, and that a game with declared
/// variables holds.
pub const MAX_DECLARED: usize = 4096;
pub const MAX_VAR_KEY: usize = 32;
pub const MAX_VAR_TEXT: usize = 128;
pub const MAX_VAR_NUMS: usize = 16;

#[derive(Clone, Debug, PartialEq)]
pub enum Var {
    Num(f64),
    Bool(bool),
    Text(String),
    Nums(Vec<f64>),
}

/// What a variable may hold.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VarKind {
    /// Whatever is put into it, like the variables of version 1.
    Any,
    /// A whole number.
    Int,
    Number,
    Bool,
    Text,
    /// A list of numbers.
    List,
}

impl VarKind {
    pub const NAMES: [(&'static str, VarKind); 6] = [
        ("any", VarKind::Any),
        ("int", VarKind::Int),
        ("number", VarKind::Number),
        ("bool", VarKind::Bool),
        ("text", VarKind::Text),
        ("list", VarKind::List),
    ];

    pub fn holds(self, v: &Var) -> bool {
        match (self, v) {
            (VarKind::Any, _)
            | (VarKind::Number, Var::Num(_))
            | (VarKind::Bool, Var::Bool(_))
            | (VarKind::Text, Var::Text(_))
            | (VarKind::List, Var::Nums(_)) => true,
            (VarKind::Int, Var::Num(n)) => crate::math::floor64(*n) == *n,
            _ => false,
        }
    }
}

/// One declared variable, or a family: every name that begins with `name`.
#[derive(Clone, Debug, PartialEq)]
pub struct VarDecl {
    pub name: String,
    pub kind: VarKind,
    /// What it holds before anything is put into it. Without it the variable
    /// is not there until then: it counts as 0, as false and as no text.
    pub start: Option<Var>,
    /// The numbers it stays between.
    pub min: f64,
    pub max: f64,
}

impl VarDecl {
    fn within(&self, v: Var) -> Var {
        match v {
            Var::Num(n) => Var::Num(n.clamp(self.min, self.max)),
            v => v,
        }
    }
}

/// The variables of a project.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Declared {
    /// Sorted by name.
    vars: Vec<VarDecl>,
    /// The longest first, so that the closest one is found first.
    families: Vec<VarDecl>,
}

impl Declared {
    /// `vars` is sorted by name, and no name is there twice.
    pub fn new(vars: Vec<VarDecl>, mut families: Vec<VarDecl>) -> Declared {
        crate::sort::sort_by(&mut families, |a, b| a.name.len() > b.name.len());
        Declared { vars, families }
    }

    /// The variable that is declared by this very name. A story and its texts
    /// name variables this way; families are for names that scripts make up.
    pub fn exact(&self, name: &str) -> Option<&VarDecl> {
        self.vars
            .binary_search_by(|d| d.name.as_str().cmp(name))
            .ok()
            .map(|i| &self.vars[i])
    }

    pub fn find(&self, name: &str) -> Option<&VarDecl> {
        self.exact(name).or_else(|| {
            self.families
                .iter()
                .find(|f| name.starts_with(f.name.as_str()))
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VarError {
    /// Empty, too long, or not `[A-Za-z_][A-Za-z0-9_]*`; or a reserved name.
    BadKey,
    /// There is no room for another variable besides the ones that the store
    /// holds and the ones that the story sets.
    TooMany,
    /// Text or a number list is over its limit.
    TooLong,
    /// A number is NaN or infinite.
    NotFinite,
    /// The project declares its variables, and not this one.
    Undeclared,
    /// The variable is declared to hold something else.
    WrongKind,
}

impl VarError {
    pub fn message(self) -> &'static str {
        match self {
            VarError::BadKey => {
                "variable names match ^[A-Za-z_][A-Za-z0-9_]{0,31}$ and cannot be tick or scene"
            }
            VarError::TooMany => {
                "too many game variables (at most 64, with the ones that the story sets; 4096 in a project that declares them)"
            }
            VarError::TooLong => {
                "variable text is at most 128 characters, lists at most 16 numbers"
            }
            VarError::NotFinite => "variable numbers must be finite",
            VarError::Undeclared => "the project declares no variable of this name",
            VarError::WrongKind => "the variable is declared to hold another kind of value",
        }
    }
}

/// Which variables there may be. Part of the project, not of the state, so not
/// in the hash.
#[derive(Clone, Debug, PartialEq)]
enum Names {
    /// Any name, up to a number of them. The names that the story sets, sorted,
    /// have their room from the start.
    Free(Vec<Rc<str>>),
    Declared(Rc<Declared>),
}

/// Variables sorted by name.
#[derive(Clone, Debug, PartialEq)]
pub struct Vars {
    items: Vec<(String, Var)>,
    names: Names,
}

impl Default for Vars {
    fn default() -> Vars {
        Vars::with_room_for(Vec::new())
    }
}

pub(crate) fn key_ok(key: &str) -> bool {
    let b = key.as_bytes();
    !b.is_empty()
        && b.len() <= MAX_VAR_KEY
        && (b[0].is_ascii_alphabetic() || b[0] == b'_')
        && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_')
        // Written next to these in the status object.
        && !matches!(key, "tick" | "scene" | "__proto__" | "constructor" | "prototype")
}

impl Vars {
    /// An empty store with room for the `kept` names, which are sorted and at
    /// most [`MAX_VARS`].
    pub fn with_room_for(kept: Vec<Rc<str>>) -> Vars {
        Vars {
            items: Vec::new(),
            names: Names::Free(kept),
        }
    }

    /// The declared variables, with what they hold at the start.
    pub fn declared(declared: Rc<Declared>) -> Vars {
        let starts = declared.vars.iter();
        Vars {
            // Sorted, as the declarations are.
            items: starts
                .filter_map(|d| Some((d.name.clone(), d.start.clone()?)))
                .collect(),
            names: Names::Declared(declared),
        }
    }

    /// Whether a variable of this name can be used.
    pub fn known(&self, key: &str) -> bool {
        match &self.names {
            Names::Free(_) => true,
            Names::Declared(d) => d.find(key).is_some(),
        }
    }

    /// Whether a variable that is not there yet may be added.
    fn has_room_for(&self, key: &str) -> bool {
        match &self.names {
            Names::Declared(_) => self.items.len() < MAX_DECLARED,
            Names::Free(kept) => {
                let is_kept = |k: &str| kept.binary_search_by(|x| x.as_ref().cmp(k)).is_ok();
                let others = self.items.iter().filter(|(k, _)| !is_kept(k)).count();
                is_kept(key) || others + kept.len() < MAX_VARS
            }
        }
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    fn find(&self, key: &str) -> Result<usize, usize> {
        self.items.binary_search_by(|(k, _)| k.as_str().cmp(key))
    }

    pub fn get(&self, key: &str) -> Option<&Var> {
        self.find(key).ok().map(|i| &self.items[i].1)
    }

    pub fn iter(&self) -> impl Iterator<Item = (&str, &Var)> {
        self.items.iter().map(|(k, v)| (k.as_str(), v))
    }

    /// Stores `value` under `key`, replacing any earlier value. A number stays
    /// between the ones that its variable is declared with.
    pub fn set(&mut self, key: &str, mut value: Var) -> Result<(), VarError> {
        if !key_ok(key) {
            return Err(VarError::BadKey);
        }
        match &value {
            Var::Num(n) if !n.is_finite() => return Err(VarError::NotFinite),
            Var::Text(t) if t.chars().count() > MAX_VAR_TEXT => return Err(VarError::TooLong),
            Var::Nums(v) if v.len() > MAX_VAR_NUMS => return Err(VarError::TooLong),
            Var::Nums(v) if v.iter().any(|n| !n.is_finite()) => return Err(VarError::NotFinite),
            _ => {}
        }
        if let Names::Declared(names) = &self.names {
            let d = names.find(key).ok_or(VarError::Undeclared)?;
            if !d.kind.holds(&value) {
                return Err(VarError::WrongKind);
            }
            value = d.within(value);
        }
        match self.find(key) {
            Ok(i) => self.items[i].1 = value,
            Err(i) => {
                if !self.has_room_for(key) {
                    return Err(VarError::TooMany);
                }
                self.items.insert(i, (String::from(key), value));
            }
        }
        Ok(())
    }

    /// Takes a variable back to the start: it is gone, or holds again what it is
    /// declared to start with. Says whether it was there.
    pub fn remove(&mut self, key: &str) -> bool {
        let Ok(i) = self.find(key) else {
            return false;
        };
        let start = match &self.names {
            Names::Declared(d) => d.find(key).and_then(|d| d.start.clone()),
            Names::Free(_) => None,
        };
        match start {
            Some(v) => self.items[i].1 = v,
            None => {
                self.items.remove(i);
            }
        }
        true
    }

    /// Feeds the variables into a state hash. Writes nothing while the store
    /// is empty, so projects without script variables keep their hashes.
    pub fn write_hash(&self, h: &mut Fnv64) {
        if self.items.is_empty() {
            return;
        }
        h.usize(self.items.len());
        for (k, v) in &self.items {
            h.str(k);
            match v {
                Var::Num(n) => {
                    h.u8(0);
                    h.u64(n.to_bits());
                }
                Var::Bool(b) => {
                    h.u8(1);
                    h.bool(*b);
                }
                Var::Text(t) => {
                    h.u8(2);
                    h.str(t);
                }
                Var::Nums(list) => {
                    h.u8(3);
                    h.usize(list.len());
                    for n in list {
                        h.u64(n.to_bits());
                    }
                }
            }
        }
    }

    /// Adds every variable to the status object, in name order.
    pub fn write_status(&self, out: &mut Status) {
        for (k, v) in &self.items {
            match v {
                Var::Num(n) => out.num64(k, *n),
                Var::Bool(b) => out.boolean(k, *b),
                Var::Text(t) => out.text(k, t),
                Var::Nums(list) => out.nums64(k, list),
            }
        }
    }

    /// The value as JSON text.
    pub fn write_json(v: &Var, out: &mut String) {
        use crate::json::{write_f64, write_string};
        match v {
            Var::Num(n) => write_f64(out, *n),
            Var::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
            Var::Text(t) => write_string(out, t),
            Var::Nums(list) => {
                out.push('[');
                for (i, n) in list.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write_f64(out, *n);
                }
                out.push(']');
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stores_sorted_and_enforces_limits() {
        let mut v = Vars::default();
        v.set("score", Var::Num(3.0)).unwrap();
        v.set("alive", Var::Bool(true)).unwrap();
        v.set("score", Var::Num(4.0)).unwrap();
        let keys: Vec<&str> = v.iter().map(|(k, _)| k).collect();
        assert_eq!(keys, ["alive", "score"]);
        assert_eq!(v.get("score"), Some(&Var::Num(4.0)));
        assert!(v.remove("alive") && !v.remove("alive"));
        for bad in [
            "",
            "1a",
            "a-b",
            "tick",
            "scene",
            "__proto__",
            &"x".repeat(33),
        ] {
            assert_eq!(v.set(bad, Var::Bool(true)), Err(VarError::BadKey), "{bad}");
        }
        assert_eq!(v.set("n", Var::Num(f64::NAN)), Err(VarError::NotFinite));
        assert_eq!(
            v.set("n", Var::Nums(alloc::vec![f64::INFINITY])),
            Err(VarError::NotFinite)
        );
        assert_eq!(
            v.set("t", Var::Text("x".repeat(129))),
            Err(VarError::TooLong)
        );
        assert_eq!(
            v.set("l", Var::Nums(alloc::vec![0.0; 17])),
            Err(VarError::TooLong)
        );
        for i in 0..MAX_VARS - 1 {
            v.set(&alloc::format!("k{i}"), Var::Bool(false)).unwrap();
        }
        assert_eq!(v.len(), MAX_VARS);
        assert_eq!(v.set("one_more", Var::Bool(false)), Err(VarError::TooMany));
        v.set("k0", Var::Bool(true)).unwrap();
    }

    #[test]
    fn the_names_that_are_kept_have_their_room() {
        let mut v = Vars::with_room_for(alloc::vec!["coins".into(), "mood".into()]);
        for i in 0..MAX_VARS - 2 {
            v.set(&alloc::format!("k{i}"), Var::Bool(false)).unwrap();
        }
        assert_eq!(v.set("one_more", Var::Bool(false)), Err(VarError::TooMany));
        v.set("mood", Var::Num(1.0)).unwrap();
        assert_eq!(v.set("one_more", Var::Bool(false)), Err(VarError::TooMany));
        v.set("coins", Var::Num(1.0)).unwrap();
        assert_eq!(v.len(), MAX_VARS);
        assert!(v.remove("k0") && v.remove("coins"));
        v.set("one_more", Var::Bool(false)).unwrap();
        assert_eq!(v.set("two_more", Var::Bool(false)), Err(VarError::TooMany));
        v.set("coins", Var::Num(2.0)).unwrap();
    }

    fn decl(name: &str, kind: VarKind) -> VarDecl {
        VarDecl {
            name: name.into(),
            kind,
            start: None,
            min: f64::MIN,
            max: f64::MAX,
        }
    }

    #[test]
    fn declared_variables_are_the_only_ones_and_keep_to_what_is_declared() {
        let coins = VarDecl {
            start: Some(Var::Num(3.0)),
            min: 0.0,
            max: 99.0,
            ..decl("coins", VarKind::Int)
        };
        let vars = alloc::vec![coins, decl("name", VarKind::Text), decl("x", VarKind::Any)];
        let families = alloc::vec![
            decl("door_", VarKind::Bool),
            decl("door_at_", VarKind::List)
        ];
        let mut v = Vars::declared(Rc::new(Declared::new(vars, families)));
        assert_eq!(v.get("coins"), Some(&Var::Num(3.0)), "the start");
        assert_eq!(v.get("name"), None, "without a start it is not there");
        assert_eq!(v.set("coin", Var::Num(1.0)), Err(VarError::Undeclared));
        assert_eq!(v.set("coins", Var::Bool(true)), Err(VarError::WrongKind));
        assert_eq!(v.set("coins", Var::Num(1.5)), Err(VarError::WrongKind));
        for (set, held) in [(100.0, 99.0), (-1.0, 0.0), (7.0, 7.0)] {
            v.set("coins", Var::Num(set)).unwrap();
            assert_eq!(v.get("coins"), Some(&Var::Num(held)));
        }
        assert!(v.remove("coins") && !v.remove("name"));
        assert_eq!(v.get("coins"), Some(&Var::Num(3.0)), "back to the start");
        v.set("door_3", Var::Bool(true)).unwrap();
        v.set("door_at_3", Var::Nums(alloc::vec![1.0, 2.0]))
            .unwrap();
        assert_eq!(v.set("door_4", Var::Num(1.0)), Err(VarError::WrongKind));
        assert!(v.known("door_9") && v.known("x") && !v.known("dool"));
        v.set("x", Var::Bool(true)).unwrap();
        v.set("x", Var::Num(1.5)).unwrap();
        assert!(v.remove("door_3") && v.get("door_3").is_none());
    }

    #[test]
    fn a_family_cannot_fill_the_memory() {
        let mut v = Vars::declared(Rc::new(Declared::new(
            Vec::new(),
            alloc::vec![decl("", VarKind::Any)],
        )));
        for i in 0..MAX_DECLARED {
            v.set(&alloc::format!("k{i}"), Var::Bool(false)).unwrap();
        }
        assert_eq!(v.set("one_more", Var::Bool(false)), Err(VarError::TooMany));
    }

    #[test]
    fn empty_store_leaves_the_hash_alone() {
        let mut a = Fnv64::new();
        let mut b = Fnv64::new();
        a.u32(7);
        b.u32(7);
        Vars::default().write_hash(&mut b);
        assert_eq!(a.finish(), b.finish());
        let mut v = Vars::default();
        v.set("x", Var::Num(1.0)).unwrap();
        v.write_hash(&mut b);
        assert_ne!(a.finish(), b.finish());
    }
}
