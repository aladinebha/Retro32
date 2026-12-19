//! Entity IDs and component storage.
//!
//! Each component type lives in a [`Store`]: parallel vectors of entity IDs
//! and values, kept sorted by ID. Lookup is a binary search, iteration is a
//! linear walk in ID order. Because new entities always get larger IDs,
//! inserting them appends; removal shifts. Iteration order therefore depends
//! only on which entities exist, never on the history of inserts and
//! removals, which keeps simulation and state hashing deterministic.

use alloc::vec::Vec;

/// Stable entity identifier. Project entities keep the ID from the project
/// file (and get it again when their scene is reloaded); entities spawned at
/// run time get IDs above every ID used so far in the session, so a spawned
/// ID never repeats, even across scene loads.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Default)]
pub struct Entity(pub u32);

#[derive(Clone, Debug)]
pub struct Store<T> {
    ids: Vec<u32>,
    items: Vec<T>,
}

impl<T> Default for Store<T> {
    fn default() -> Self {
        Store {
            ids: Vec::new(),
            items: Vec::new(),
        }
    }
}

impl<T> Store<T> {
    pub fn len(&self) -> usize {
        self.ids.len()
    }

    pub fn is_empty(&self) -> bool {
        self.ids.is_empty()
    }

    fn find(&self, e: Entity) -> Result<usize, usize> {
        self.ids.binary_search(&e.0)
    }

    pub fn insert(&mut self, e: Entity, value: T) {
        match self.find(e) {
            Ok(i) => self.items[i] = value,
            Err(i) => {
                self.ids.insert(i, e.0);
                self.items.insert(i, value);
            }
        }
    }

    pub fn remove(&mut self, e: Entity) -> Option<T> {
        match self.find(e) {
            Ok(i) => {
                self.ids.remove(i);
                Some(self.items.remove(i))
            }
            Err(_) => None,
        }
    }

    pub fn get(&self, e: Entity) -> Option<&T> {
        self.find(e).ok().map(|i| &self.items[i])
    }

    pub fn get_mut(&mut self, e: Entity) -> Option<&mut T> {
        match self.find(e) {
            Ok(i) => Some(&mut self.items[i]),
            Err(_) => None,
        }
    }

    pub fn contains(&self, e: Entity) -> bool {
        self.find(e).is_ok()
    }

    /// Entities with this component, in ascending ID order.
    pub fn entities(&self) -> impl Iterator<Item = Entity> + '_ {
        self.ids.iter().map(|&id| Entity(id))
    }

    pub fn iter(&self) -> impl Iterator<Item = (Entity, &T)> {
        self.ids.iter().map(|&id| Entity(id)).zip(self.items.iter())
    }

    pub fn iter_mut(&mut self) -> impl Iterator<Item = (Entity, &mut T)> {
        self.ids
            .iter()
            .map(|&id| Entity(id))
            .zip(self.items.iter_mut())
    }

    pub fn clear(&mut self) {
        self.ids.clear();
        self.items.clear();
    }

    /// Keeps only the entities for which `keep` returns true, in one pass.
    pub fn retain(&mut self, mut keep: impl FnMut(Entity) -> bool) {
        let mut kept = 0;
        for i in 0..self.ids.len() {
            if keep(Entity(self.ids[i])) {
                // Everything in kept..i was dropped, so swapping keeps order.
                self.ids.swap(kept, i);
                self.items.swap(kept, i);
                kept += 1;
            }
        }
        self.ids.truncate(kept);
        self.items.truncate(kept);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stays_sorted_whatever_the_insert_order() {
        let mut a: Store<u32> = Store::default();
        let mut b: Store<u32> = Store::default();
        for id in [5, 1, 9, 3] {
            a.insert(Entity(id), id * 10);
        }
        for id in [9, 3, 5, 1, 7] {
            b.insert(Entity(id), id * 10);
        }
        b.remove(Entity(7));
        let ia: Vec<_> = a.iter().map(|(e, v)| (e.0, *v)).collect();
        let ib: Vec<_> = b.iter().map(|(e, v)| (e.0, *v)).collect();
        assert_eq!(ia, ib);
        assert_eq!(ia, [(1, 10), (3, 30), (5, 50), (9, 90)]);
    }

    #[test]
    fn get_insert_remove() {
        let mut s: Store<&str> = Store::default();
        s.insert(Entity(2), "a");
        s.insert(Entity(2), "b");
        assert_eq!(s.len(), 1);
        assert_eq!(s.get(Entity(2)), Some(&"b"));
        if let Some(v) = s.get_mut(Entity(2)) {
            *v = "c";
        }
        assert_eq!(s.remove(Entity(2)), Some("c"));
        assert_eq!(s.remove(Entity(2)), None);
        assert!(s.is_empty());
    }

    #[test]
    fn retain_keeps_order() {
        let mut s: Store<u32> = Store::default();
        for id in 1..=8 {
            s.insert(Entity(id), id * 10);
        }
        s.retain(|e| e.0 % 3 != 0);
        let v: Vec<_> = s.iter().map(|(e, v)| (e.0, *v)).collect();
        assert_eq!(v, [(1, 10), (2, 20), (4, 40), (5, 50), (7, 70), (8, 80)]);
        s.retain(|_| false);
        assert!(s.is_empty());
    }
}
