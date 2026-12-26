/** Which bones a mesh bends with: the same answer as the engine gives (`core/crates/engine/src/bodies.rs`), for whoever asks without one. */

export interface Hanging {
  id: number;
  name: string;
  parent?: number | undefined;
}

/**
 * For each entity whose mesh bends, the ids of its bones in the order of its joints; nothing for one that lacks a bone. `joints` says with which names the
 * mesh of an entity bends.
 */
export function bonesOfBodies<E extends Hanging>(entities: readonly E[], joints: (e: E) => readonly string[] | undefined): Map<number, number[]> {
  const bodies = entities.flatMap((e) => {
    const names = joints(e);
    return names && names.length > 0 ? [{ id: e.id, figure: e.parent ?? e.id, names }] : [];
  });
  const out = new Map<number, number[]>();
  if (bodies.length === 0) return out;
  const children = new Map<number, E[]>();
  for (const e of entities) {
    if (e.parent === undefined) continue;
    const list = children.get(e.parent);
    if (list) list.push(e);
    else children.set(e.parent, [e]);
  }
  for (const list of children.values()) list.sort((a, b) => a.id - b.id);
  const figures = new Set(bodies.map((b) => b.figure));
  // Of several with a name the least deep one counts, and what is below another figure belongs to that one.
  const below = new Map<number, Map<string, number>>();
  for (const figure of figures) {
    const names = new Map<string, number>();
    let level = children.get(figure) ?? [];
    while (level.length > 0) {
      for (const e of level) if (!names.has(e.name)) names.set(e.name, e.id);
      level = level.flatMap((e) => (figures.has(e.id) ? [] : (children.get(e.id) ?? []))).sort((a, b) => a.id - b.id);
    }
    below.set(figure, names);
  }
  for (const { id, figure, names } of bodies) {
    const found = names.map((n) => below.get(figure)?.get(n));
    if (found.every((b) => b !== undefined)) out.set(id, found);
  }
  return out;
}
