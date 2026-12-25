//! How far the player has come: the acts, chapters, quests and endings of a
//! game, and which of them are locked, open, done or failed.
//!
//! A project lists them as *nodes*. A node is part of another one (`in`) or
//! not, opens when its `needs` hold, and is done or failed when the variables
//! say so. Nobody sets a state by hand: it follows from the variables, so the
//! story and the scripts only have to say what happened. States go forward
//! only, and that is why they are kept beside the variables and saved with
//! them: a coin that is spent again does not take a finished quest away.
//!
//! The nodes are looked at once in each step in which a variable or a state
//! has changed, in their order. What follows from a node before it is seen in
//! the same step, what follows from one behind it in the next.

use crate::hash::Fnv64;
use crate::story::Cond;
use crate::vars::{Var, Vars};
use alloc::rc::Rc;
use alloc::vec::Vec;

/// Most nodes of a project.
pub const MAX_NODES: usize = 512;
/// Most changes of variables when one node is done.
pub const MAX_REWARDS: usize = 16;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum State {
    /// Its needs do not hold yet, or what it is a part of is locked.
    #[default]
    Locked,
    Open,
    Done,
    Failed,
}

impl State {
    pub const NAMES: [(&'static str, State); 4] = [
        ("locked", State::Locked),
        ("open", State::Open),
        ("done", State::Done),
        ("failed", State::Failed),
    ];

    pub fn find(name: &str) -> Option<State> {
        State::NAMES
            .iter()
            .find(|(n, _)| *n == name)
            .map(|(_, s)| *s)
    }

    pub fn name(self) -> &'static str {
        State::NAMES[self as usize].0
    }
}

/// What a node does to a variable when it is done.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Reward {
    Set(Rc<str>, Var),
    Add(Rc<str>, f64),
}

#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Node {
    /// The node that it is a part of. It stands before this one.
    pub parent: Option<usize>,
    /// The node that it is a part of can be done without it.
    pub optional: bool,
    pub needs: Option<Cond>,
    /// Without it the node is done when its parts are.
    pub done: Option<Cond>,
    pub failed: Option<Cond>,
    pub gives: Vec<Reward>,
}

/// The nodes of a project, in their order.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Progress {
    pub(crate) ids: Vec<Rc<str>>,
    pub(crate) nodes: Vec<Node>,
}

impl Progress {
    pub fn len(&self) -> usize {
        self.ids.len()
    }

    pub fn is_empty(&self) -> bool {
        self.ids.is_empty()
    }

    pub fn find(&self, id: &str) -> Option<usize> {
        self.ids.iter().position(|x| **x == *id)
    }

    pub fn id(&self, i: usize) -> &str {
        self.ids.get(i).map_or("", |id| id)
    }

    /// Lets the states follow what the variables say now.
    pub(crate) fn follow(&self, vars: &mut Vars) {
        if self.is_empty() || !vars.take_change() {
            return;
        }
        for (i, node) in self.nodes.iter().enumerate() {
            let before = vars.state(i);
            let mut now = before;
            if now == State::Locked && self.may_open(node, vars) {
                now = State::Open;
            }
            if now == State::Open {
                now = self.outcome(i, node, vars);
            }
            if now == before {
                continue;
            }
            vars.set_state(i, now);
            if now == State::Done {
                for reward in &node.gives {
                    give(reward, vars);
                }
            }
        }
    }

    fn may_open(&self, node: &Node, vars: &Vars) -> bool {
        node.parent.is_none_or(|p| vars.state(p) != State::Locked)
            && node.needs.as_ref().is_none_or(|c| c.holds(vars))
    }

    /// What becomes of an open node.
    fn outcome(&self, i: usize, node: &Node, vars: &Vars) -> State {
        if let Some(done) = &node.done {
            if done.holds(vars) {
                return State::Done;
            }
        } else {
            let mut parts = self
                .nodes
                .iter()
                .enumerate()
                .skip(i + 1)
                .filter(|(_, n)| n.parent == Some(i) && !n.optional)
                .map(|(k, _)| vars.state(k))
                .peekable();
            if parts.peek().is_some() {
                let (mut all, mut lost) = (true, false);
                for state in parts {
                    all &= state == State::Done;
                    lost |= state == State::Failed;
                }
                if all {
                    return State::Done;
                }
                if lost {
                    return State::Failed;
                }
            }
        }
        if node.failed.as_ref().is_some_and(|c| c.holds(vars)) {
            return State::Failed;
        }
        State::Open
    }
}

fn give(reward: &Reward, vars: &mut Vars) {
    // The loader has checked the names and the values.
    let done = match reward {
        Reward::Set(var, value) => vars.set(var, value.clone()),
        Reward::Add(var, by) => vars.add(var, *by),
    };
    debug_assert!(done.is_ok(), "{reward:?}: {done:?}");
}

/// Feeds states into a state hash, and nothing at all in a game without nodes.
pub(crate) fn hash_states(states: &[State], h: &mut Fnv64) {
    if states.is_empty() {
        return;
    }
    h.usize(states.len());
    for s in states {
        h.u8(*s as u8);
    }
}
