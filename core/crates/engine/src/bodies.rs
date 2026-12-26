//! Which bones a body bends with.
//!
//! A mesh that bends names its bones. What it hangs from is its figure (or the
//! mesh itself, when it hangs from nothing), and its bones are the entities with
//! those names below the figure. Whatever is below another figure, such as a
//! rider on a horse, belongs to that one. Of several with a name the one that is
//! the least deep counts, then the one with the lowest ID.

use crate::sort;
use alloc::vec;
use alloc::vec::Vec;

/// For each mesh that bends, by its place, the places of its bones, or the
/// first of its joints that is not there. `order` has every place once and
/// parents before their children.
pub(crate) fn find<'a>(
    order: &[usize],
    parent: impl Fn(usize) -> Option<usize>,
    name: impl Fn(usize) -> &'a str,
    joints: impl Fn(usize) -> &'a [alloc::string::String],
) -> Vec<(usize, Result<Vec<usize>, usize>)> {
    let bodies: Vec<usize> = order
        .iter()
        .copied()
        .filter(|&i| !joints(i).is_empty())
        .collect();
    let mut found: Vec<Vec<Option<usize>>> = bodies
        .iter()
        .map(|&b| vec![None; joints(b).len()])
        .collect();
    // Who looks for what: the figure, the name, the body and the joint.
    let mut wanted: Vec<(usize, &str, usize, usize)> = Vec::new();
    let size = order.iter().max().map_or(0, |m| m + 1);
    let mut is_figure = vec![false; size];
    for (k, &b) in bodies.iter().enumerate() {
        let figure = parent(b).unwrap_or(b);
        is_figure[figure] = true;
        wanted.extend(
            joints(b)
                .iter()
                .enumerate()
                .map(|(j, n)| (figure, n.as_str(), k, j)),
        );
    }
    sort::sort(&mut wanted);
    // The nearest figure above each entity.
    let mut above: Vec<Option<usize>> = vec![None; size];
    for &i in order {
        let figure = parent(i).and_then(|p| if is_figure[p] { Some(p) } else { above[p] });
        above[i] = figure;
        let Some(figure) = figure else { continue };
        let key = (figure, name(i));
        let first = wanted.partition_point(|w| (w.0, w.1) < key);
        for &(_, _, body, joint) in wanted[first..].iter().take_while(|w| (w.0, w.1) == key) {
            found[body][joint].get_or_insert(i);
        }
    }
    bodies
        .into_iter()
        .zip(found)
        .map(|(b, bones)| {
            let missing = bones.iter().position(Option::is_none);
            let all = missing.map_or_else(|| Ok(bones.into_iter().flatten().collect()), Err);
            (b, all)
        })
        .collect()
}
