//! Game variables: a small named store that scripts write and the engine
//! hashes and reports. Script objects live outside the core, so anything a
//! replay should be able to check (score, lives, flags) belongs here.
//!
//! The limits keep a hostile script from growing the store without bound:
//! at most [`MAX_VARS`] entries, short keys, short text and short number
//! lists. Numbers must be finite. Variables persist across scene loads.
//!
//! The variables that the story sets have their room from the start, so a
//! story never comes to a store that scripts have filled: the script that
//! asks for one too many is the one that hears about it.

use crate::engine::Status;
use crate::hash::Fnv64;
use alloc::rc::Rc;
use alloc::string::String;
use alloc::vec::Vec;

pub const MAX_VARS: usize = 64;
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
}

impl VarError {
    pub fn message(self) -> &'static str {
        match self {
            VarError::BadKey => {
                "variable names match ^[A-Za-z_][A-Za-z0-9_]{0,31}$ and cannot be tick or scene"
            }
            VarError::TooMany => {
                "too many game variables (at most 64, with the ones that the story sets)"
            }
            VarError::TooLong => {
                "variable text is at most 128 characters, lists at most 16 numbers"
            }
            VarError::NotFinite => "variable numbers must be finite",
        }
    }
}

/// Variables sorted by name.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Vars {
    items: Vec<(String, Var)>,
    /// The names that the story sets, sorted: their room is taken from the
    /// start. Part of the project, not of the state, so not in the hash.
    kept: Vec<Rc<str>>,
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
            kept,
        }
    }

    fn is_kept(&self, key: &str) -> bool {
        self.kept.binary_search_by(|k| k.as_ref().cmp(key)).is_ok()
    }

    /// Whether a variable that is not there yet may be added.
    fn has_room_for(&self, key: &str) -> bool {
        let others = self.items.iter().filter(|(k, _)| !self.is_kept(k)).count();
        self.is_kept(key) || others + self.kept.len() < MAX_VARS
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

    /// Stores `value` under `key`, replacing any earlier value.
    pub fn set(&mut self, key: &str, value: Var) -> Result<(), VarError> {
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

    pub fn remove(&mut self, key: &str) -> bool {
        match self.find(key) {
            Ok(i) => {
                self.items.remove(i);
                true
            }
            Err(_) => false,
        }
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
