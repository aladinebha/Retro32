//! In-place heapsort for the engine.
//!
//! The standard library's sorts are fast but large: this crate's uses of
//! them compiled to about 46 KB of WebAssembly at `opt-level = "z"`, while
//! this heapsort compiles to about 3 KB for the same uses (measured on the
//! Phase 2 core). It is O(n log n) in the worst case, which matters for
//! hostile project files, and allocates nothing. It is not stable: callers
//! sort by keys that are unique, or whose equal elements are identical, so
//! the result is still fully determined.

/// Sorts `v` in ascending order of `less`.
pub fn sort_by<T>(v: &mut [T], less: impl Fn(&T, &T) -> bool) {
    let n = v.len();
    if n < 2 {
        return;
    }
    for root in (0..n / 2).rev() {
        sift_down(v, root, n, &less);
    }
    for end in (1..n).rev() {
        v.swap(0, end);
        sift_down(v, 0, end, &less);
    }
}

/// Sorts `v` in ascending order.
pub fn sort<T: Ord>(v: &mut [T]) {
    sort_by(v, |a, b| a < b);
}

/// Restores the max-heap property below `root` within `v[..end]`.
fn sift_down<T>(v: &mut [T], mut root: usize, end: usize, less: &impl Fn(&T, &T) -> bool) {
    loop {
        let mut child = 2 * root + 1;
        if child >= end {
            return;
        }
        if child + 1 < end && less(&v[child], &v[child + 1]) {
            child += 1;
        }
        if !less(&v[root], &v[child]) {
            return;
        }
        v.swap(root, child);
        root = child;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rng::Pcg32;
    use alloc::vec::Vec;

    #[test]
    fn sorts_like_the_standard_library() {
        let mut rng = Pcg32::new(11, 3);
        for n in [0usize, 1, 2, 3, 7, 16, 100, 1000] {
            for range in [3u32, 1000] {
                let v: Vec<u32> = (0..n).map(|_| rng.below(range)).collect();
                let mut ours = v.clone();
                let mut std = v;
                sort(&mut ours);
                std.sort_unstable();
                assert_eq!(ours, std, "n = {n}, range = {range}");
            }
        }
        let mut words = ["pear", "apple", "fig", "apple", "kiwi"];
        sort_by(&mut words, |a, b| {
            a.len() < b.len() || (a.len() == b.len() && a < b)
        });
        assert_eq!(words, ["fig", "kiwi", "pear", "apple", "apple"]);
    }
}
