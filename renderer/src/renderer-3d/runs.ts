/**
 * Things that are alike are drawn with one order. An order costs the browser, and what is behind it, far more than the few numbers of one more thing:
 * a street has hundreds of lamps, trees and windows, and few that are not alike.
 *
 * Here the things of a scene get places next to each other: those that are alike, and among them those that the same pictures show. Each picture then
 * asks for one run of them, and for two where it cannot be helped.
 */

/** What things that are drawn with one order have in common. */
export interface Kind {
  meshHandle: number;
  /** 0 = untextured (white). */
  textureHandle: number;
  doubleSided: boolean;
  /** Whether it bends with bones, whose places are in `bones` from the number on that its uniforms say. */
  bent: boolean;
  /** Whether it stands in the light of the sun, so that there is a shadow behind it. */
  casts: boolean;
  /** Something behind it is seen: it is laid over that, or added to it, after all that is solid. */
  clear: 'glass' | 'light' | undefined;
  /** Parts of it are cut out, which its texture, its corners or its colour say. */
  holes: boolean;
  /** The texture that says what shines by itself; 0 = nothing does. */
  glowHandle: number;
  /** The fine picture that is laid over the texture; 0 = none. */
  detailHandle: number;
  /** It is on the other side, and only drawn for what a window shows. */
  beyond: boolean;
}

export interface Thing extends Kind {
  /** Whether it may be in the picture of the camera, of the sun, and in those that a wet ground shows. */
  seen: { here: boolean; sun: boolean; mirror: boolean };
  /** How far before the eye its middle is, and where it begins. */
  far: number;
  near: number;
}

/** So many things that are alike, one after the other from the place `at` on. */
export interface Run {
  kind: Kind;
  at: number;
  count: number;
  /** Where the nearest of them begins before the eye. */
  near: number;
}

/** The pictures of a scene: what the sun sees, what is here, the same in a wet ground, and what is on the other side of that. */
export type Part3D = 'sun' | 'here' | 'mirror' | 'beyond';

/** What each picture is drawn from. */
export interface Runs {
  sun: Run[];
  /** What is asked how far away it is before anything gets a colour, in the order in which that costs least. */
  first: Run[];
  here: Run[];
  mirror: Run[];
  beyond: Run[];
  /** What is seen through, over all that is solid, the farthest first. */
  through: Record<'here' | 'mirror' | 'beyond', Run[]>;
}

/** What one order draws at most: a shader for WebGL 2 is promised room for the numbers of so many. */
export const MOST_IN_RUN = 64;

const [SUN, HERE, MIRROR] = [1, 2, 4];
/**
 * The order of those that are alike, by who sees them. What the camera sees is in one piece then, and what the wet ground shows too; what the sun sees is
 * in two when something is mirrored, and in one when nothing is.
 */
const ORDER = [SUN, SUN | HERE, HERE, HERE | MIRROR, SUN | HERE | MIRROR, SUN | MIRROR, MIRROR];
const PLACE = new Int8Array(8).fill(-1);
ORDER.forEach((bits, place) => {
  PLACE[bits] = place;
});

const alike = (a: Kind, b: Kind): boolean =>
  a.meshHandle === b.meshHandle &&
  a.textureHandle === b.textureHandle &&
  a.glowHandle === b.glowHandle &&
  a.detailHandle === b.detailHandle &&
  a.doubleSided === b.doubleSided &&
  a.bent === b.bent &&
  a.casts === b.casts &&
  a.clear === b.clear &&
  a.holes === b.holes &&
  a.beyond === b.beyond;

/** Adds a run, in pieces that one order can draw. */
function add(to: Run[], kind: Kind, at: number, count: number, near: number): void {
  for (let done = 0; done < count; done += MOST_IN_RUN) to.push({ kind, at: at + done, count: Math.min(MOST_IN_RUN, count - done), near });
}

/** What is near hides what is far, so that nothing has to be worked out for it; and what is solid is quicker than what has holes, for which each pixel asks. */
const nearFirst = (some: Run[]): Run[] => some.sort((a, b) => Number(a.kind.holes) - Number(b.kind.holes) || a.near - b.near || a.at - b.at);

/**
 * Puts things in order. `order` says for each place which thing stands there; what no picture shows has none. `mirrored` and `beyond`: whether there is
 * a picture of a wet ground, and one of the other side.
 */
export function arrange(things: readonly Thing[], { mirrored, beyond }: { mirrored: boolean; beyond: boolean }): { order: number[]; runs: Runs } {
  const runs: Runs = { sun: [], first: [], here: [], mirror: [], beyond: [], through: { here: [], mirror: [], beyond: [] } };
  const order: number[] = [];
  const groups: { kind: Kind; members: number[][]; near: number[] }[] = [];
  const known = new Map<number, number[]>();
  const clear: number[] = [];
  const bitsOf = ({ seen, casts, beyond: there }: Thing): number =>
    there ? (beyond && seen.mirror ? MIRROR : 0) : (seen.sun && casts ? SUN : 0) | (seen.here ? HERE : 0) | (mirrored && seen.mirror ? MIRROR : 0);
  things.forEach((it, i) => {
    const place = PLACE[bitsOf(it)]!;
    if (place < 0) return;
    if (it.clear) {
      clear.push(i);
      return;
    }
    // There are never two million textures.
    const name = it.meshHandle * 0x200000 + it.textureHandle;
    let candidates = known.get(name);
    if (!candidates) {
      candidates = [];
      known.set(name, candidates);
    }
    let which = candidates.find((g) => alike(groups[g]!.kind, it));
    if (which === undefined) {
      which = groups.push({ kind: it, members: ORDER.map(() => []), near: ORDER.map(() => Number.POSITIVE_INFINITY) }) - 1;
      candidates.push(which);
    }
    const group = groups[which]!;
    group.members[place]!.push(i);
    if (it.near < group.near[place]!) group.near[place] = it.near;
  });
  for (const { kind, members, near } of groups) {
    const start = order.length;
    const ends = members.map((some) => {
      for (const i of some) order.push(i);
      return order.length;
    });
    /** Those from one place in `ORDER` to another. */
    const from = (to: Run[], low: number, high: number): void => {
      const at = low === 0 ? start : ends[low - 1]!;
      let nearest = Number.POSITIVE_INFINITY;
      for (let k = low; k <= high; k++) nearest = Math.min(nearest, near[k]!);
      add(to, kind, at, ends[high]! - at, nearest);
    };
    if (kind.beyond) {
      from(runs.beyond, 6, 6);
      continue;
    }
    from(runs.here, 1, 4);
    from(runs.mirror, 3, 6);
    // In one piece when none stands between them.
    if (ends[3] === ends[1]) from(runs.sun, 0, 5);
    else {
      from(runs.sun, 0, 1);
      from(runs.sun, 4, 5);
    }
  }
  runs.first = nearFirst(runs.here.slice());
  nearFirst(runs.mirror);
  nearFirst(runs.beyond);
  clear.sort((a, b) => things[b]!.far - things[a]!.far || a - b);
  for (const i of clear) {
    const it = things[i]!;
    const bits = bitsOf(it);
    const at = order.push(i) - 1;
    for (const [part, sees] of [
      ['here', !it.beyond && (bits & HERE) !== 0],
      ['mirror', !it.beyond && (bits & MIRROR) !== 0],
      ['beyond', it.beyond],
    ] as const) {
      if (!sees) continue;
      const last = runs.through[part].at(-1);
      if (last && last.at + last.count === at && last.count < MOST_IN_RUN && alike(last.kind, it)) last.count++;
      else runs.through[part].push({ kind: it, at, count: 1, near: it.near });
    }
  }
  return { order, runs };
}
