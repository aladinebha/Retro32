/**
 * Where everything stands on the map of a story (ADR 0047). Acts are bands from the top to the bottom, and in a band the chapters and endings go from the
 * left to the right: what waits for another one stands behind it, with an arrow. Quests are the lines of the card that they are a part of. On a phone the
 * cards stand below each other, and words take the place of the arrows.
 */

import type { Gap, RObject } from '@retro32/commands';
import { PROGRESS_STATES, type ProgressKind, type ProgressNode, type ProgressState } from '@retro32/protocol/progress';
import { nodesIn } from '@retro32/protocol/story';
import { scenesOf } from '../../project-view.ts';

export interface Sizes {
  /** How wide a card is. */
  card: number;
  head: number;
  row: number;
  /** Between two cards beside each other, where the arrows are, and between two below each other. */
  gapX: number;
  gapY: number;
  /** Around everything, and inside a band. */
  pad: number;
  /** False puts the cards below each other. */
  across: boolean;
}

/** `act`: a band; `card`: a chapter, an ending or a quest that stands alone; `line`: what is a part of a card. */
export type Shape = 'act' | 'card' | 'line';

export interface Box {
  node: ProgressNode;
  shape: Shape;
  /** How deep a line is in its card, from 0. */
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** The height with everything that is a part of it, for the frame around it. */
  whole: number;
}

export interface Arrow {
  from: string;
  to: string;
  /** What a line in an SVG is drawn from. */
  path: string;
  box: Area;
}

export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StoryMap {
  boxes: Box[];
  arrows: Arrow[];
  w: number;
  h: number;
}

export const touches = (a: Area, b: Area): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** What a node comes after: the ones that it waits for before it opens. An ending is often only asked for when it is done, so that counts too. */
export function comesAfter(n: ProgressNode): string[] {
  const asked = [n.needs, n.kind === 'ending' ? n.done : undefined];
  return [...new Set(asked.flatMap((c) => (c ? [...nodesIn(c)] : [])))].filter((id) => id !== n.id);
}

export function layout(nodes: readonly ProgressNode[], s: Sizes): StoryMap {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const parts = new Map<string | undefined, ProgressNode[]>();
  for (const n of nodes) {
    const at = n.in !== undefined && byId.has(n.in) ? n.in : undefined;
    parts.set(at, [...(parts.get(at) ?? []), n]);
  }
  const inside = (n: ProgressNode, depth = 0): { node: ProgressNode; depth: number }[] =>
    (parts.get(n.id) ?? []).flatMap((node) => [{ node, depth }, ...inside(node, depth + 1)]);

  // The cards that belong together: those of an act, and those between two acts.
  const bands: { act?: ProgressNode; cards: ProgressNode[] }[] = [];
  for (const n of parts.get(undefined) ?? []) {
    const last = bands.at(-1);
    if (n.kind === 'act') bands.push({ act: n, cards: parts.get(n.id) ?? [] });
    else if (last && !last.act) last.cards.push(n);
    else bands.push({ cards: [n] });
  }
  /** The card, or the act, that a node is drawn in. */
  const home = new Map<string, string>();
  for (const { act, cards } of bands) {
    if (act) home.set(act.id, act.id);
    for (const c of cards) for (const { id } of [c, ...inside(c).map((x) => x.node)]) home.set(id, c.id);
  }

  const boxes: Box[] = [];
  const areas = new Map<string, Area>();
  const pairs: { from: string; to: string }[] = [];
  let [y, w] = [s.pad, 0];
  for (const { act, cards } of bands) {
    const here = new Set(cards.map((c) => c.id));
    const before = new Map<string, string[]>();
    for (const c of cards) {
      const all = [...new Set(comesAfter(c).flatMap((id) => home.get(id) ?? []))].filter((id) => id !== c.id && id !== act?.id);
      pairs.push(...all.map((from) => ({ from, to: c.id })));
      before.set(
        c.id,
        all.filter((id) => here.has(id)),
      );
    }
    const columns = columnsOf(cards, before);
    const left = s.pad + (act ? s.pad : 0);
    let top = y;
    const at = boxes.length;
    if (act) top += s.head;
    let bottom = top;
    const heights = new Map<number, number>();
    for (const c of cards) {
      const column = s.across ? (columns.get(c.id) ?? 0) : 0;
      const cy = heights.get(column) ?? top;
      const cx = left + column * (s.card + s.gapX);
      const lines = inside(c);
      const whole = s.head + lines.length * s.row;
      boxes.push({ node: c, shape: 'card', depth: 0, x: cx, y: cy, w: s.card, h: s.head, whole });
      for (const [i, { node, depth }] of lines.entries())
        boxes.push({ node, shape: 'line', depth, x: cx, y: cy + s.head + i * s.row, w: s.card, h: s.row, whole: s.row });
      areas.set(c.id, { x: cx, y: cy, w: s.card, h: whole });
      heights.set(column, cy + whole + s.gapY);
      bottom = Math.max(bottom, cy + whole);
      w = Math.max(w, cx + s.card + (act ? s.pad : 0));
    }
    if (act) {
      bottom += s.pad;
      const area = { x: s.pad, y, w: s.card + 2 * s.pad, h: bottom - y };
      boxes.splice(at, 0, { node: act, shape: 'act', depth: 0, ...area, h: s.head, whole: area.h });
      areas.set(act.id, area);
      w = Math.max(w, area.x + area.w);
    }
    y = bottom + s.gapY;
  }
  // Every band is as wide as the widest.
  for (const b of boxes) if (b.shape === 'act') b.w = w - s.pad;
  for (const b of boxes) if (b.shape === 'act') areas.set(b.node.id, { x: b.x, y: b.y, w: b.w, h: b.whole });
  const arrows = s.across ? pairs.flatMap(({ from, to }) => arrowOf(from, to, areas, s) ?? []) : [];
  return { boxes, arrows, w: w + s.pad, h: Math.max(y - s.gapY + s.pad, 0) };
}

/** The column of every card: one further than the last of those that it waits for. A circle of cards that wait for each other stays where it is cut. */
function columnsOf(cards: readonly ProgressNode[], before: ReadonlyMap<string, readonly string[]>): Map<string, number> {
  const done = new Map<string, number>();
  const open = new Set<string>();
  const columnOf = (id: string): number => {
    const known = done.get(id);
    if (known !== undefined) return known;
    if (open.has(id)) return -1;
    open.add(id);
    const column = Math.max(-1, ...(before.get(id) ?? []).map(columnOf)) + 1;
    open.delete(id);
    done.set(id, column);
    return column;
  };
  for (const c of cards) columnOf(c.id);
  return done;
}

function arrowOf(from: string, to: string, areas: ReadonlyMap<string, Area>, s: Sizes): Arrow | undefined {
  const [a, b] = [areas.get(from), areas.get(to)];
  if (!a || !b) return undefined;
  const half = s.head / 2;
  // Beside each other: from the right side to the left one. From one act to the next: down.
  const beside = b.x >= a.x + a.w;
  const [x1, y1] = beside ? [a.x + a.w, a.y + half] : [a.x + a.w / 2, a.y + a.h];
  const [x2, y2] = beside ? [b.x, b.y + half] : [b.x + b.w / 2, b.y];
  const bend = beside ? Math.max((x2 - x1) / 2, s.gapX / 2) : Math.max(Math.abs(y2 - y1) / 2, s.gapY);
  const path = beside ? `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}` : `M${x1} ${y1}C${x1} ${y1 + bend} ${x2} ${y2 - bend} ${x2} ${y2}`;
  const box = { x: Math.min(x1, x2), y: Math.min(y1, y2) - bend, w: Math.abs(x2 - x1) + 1, h: Math.abs(y2 - y1) + 2 * bend };
  return { from, to, path, box };
}

// -- words --------------------------------------------------------------------------------------------------------------

export const KIND_WORD: Readonly<Record<ProgressKind, string>> = { act: 'Act', chapter: 'Chapter', quest: 'Quest', ending: 'Ending' };
const ENDING_WORD: Readonly<Record<ProgressState, string>> = { locked: 'not possible yet', open: 'not reached yet', done: 'reached', failed: 'missed' };
/** How a part stands in a game, in a word: an ending is reached and not done. */
export const stateWord = (n: ProgressNode, state: ProgressState): string => (n.kind === 'ending' ? ENDING_WORD[state] : state);

export const titleOf = (n: ProgressNode): string => n.label ?? n.id;

/** Where the place is that changes a variable, as `settersIn` and `usersOf` name it, so that a press can go there. */
export type Spot =
  | { dialogue: string; passage: string | undefined }
  | { script: string }
  | { node: string }
  | { scene: string; entity: number; name: string }
  | { prefab: string }
  | undefined;

export function spotOf(where: string, nodes: readonly ProgressNode[]): Spot {
  if (where.startsWith('scripts/')) return { script: where };
  const said = /^dialogue "([^"]+)"(?:, passage "([^"]+)")?/.exec(where);
  if (said) return { dialogue: said[1] as string, passage: said[2] };
  const asked = /^"([^"]*)" of dialogue "([^"]+)"$/.exec(where);
  if (asked) return { dialogue: asked[2] as string, passage: asked[1] };
  const thing = /^entity (\d+) "(.*)" of scene "([^"]+)"$/.exec(where);
  if (thing) return { scene: thing[3] as string, entity: Number(thing[1]), name: thing[2] as string };
  const prefab = /^prefab "([^"]+)"$/.exec(where)?.[1];
  if (prefab !== undefined) return { prefab };
  const node = /^the (?:act|chapter|quest|ending) "(.*)"$/.exec(where)?.[1];
  const known = node === undefined ? undefined : (nodes.find((n) => n.id === node) ?? nodes.find((n) => n.label === node));
  return known && { node: known.id };
}

/** The same place in the words of the editor. */
export function spotText(where: string, nodes: readonly ProgressNode[]): string {
  const spot = spotOf(where, nodes);
  if (spot === undefined) return where;
  if ('script' in spot) return `Script ${spot.script.replace(/^scripts\//, '')}`;
  if ('dialogue' in spot) return `Dialogue ${spot.dialogue}${spot.passage === undefined ? '' : `, ${spot.passage}`}`;
  if ('entity' in spot) return `${spot.name}, in the scene ${spot.scene}`;
  if ('prefab' in spot) return `Prefab ${spot.prefab}`;
  const n = nodes.find((x) => x.id === spot.node) as ProgressNode;
  return `${KIND_WORD[n.kind]} ${titleOf(n)}`;
}

/** What is said below the name of a card. */
export function noteOf(n: ProgressNode, nodes: readonly ProgressNode[], project: RObject, across: boolean): string {
  const names = comesAfter(n).flatMap((id) => {
    const other = nodes.find((x) => x.id === id);
    return other ? [titleOf(other)] : [];
  });
  if (names.length > 0 && !across) return `After ${names.slice(0, 2).join(' and ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''}`;
  if (n.kind === 'ending') return 'Ending';
  const scene = n.start && scenesOf(project).find((s) => s.id === n.start?.scene);
  return scene ? `Begins in ${scene.name}` : KIND_WORD[n.kind];
}

/** The state of every node in the game that is running, from the text that the game reports. Another one, or none, gives nothing. */
export function statesIn(status: string | undefined): ReadonlyMap<string, ProgressState> {
  const out = new Map<string, ProgressState>();
  if (!status?.includes('"progress:')) return out;
  try {
    for (const [key, value] of Object.entries(JSON.parse(status) as Record<string, unknown>))
      if (key.startsWith('progress:') && PROGRESS_STATES.includes(value as ProgressState)) out.set(key.slice(9), value as ProgressState);
  } catch {
    // The text of a game is only read as far as it makes sense.
  }
  return out;
}

/** How many parts are in it, at every depth. */
export function familySize(nodes: readonly ProgressNode[], node: ProgressNode): number {
  return nodes.filter((n) => n.in === node.id).reduce((sum, n) => sum + 1 + familySize(nodes, n), 0);
}

/** The gaps in the words of the editor: a sentence. */
export const gapText = (g: Gap): string => `${g.message.slice(0, 1).toUpperCase()}${g.message.slice(1)}.`;

/** The part that a new quest, chapter or ending belongs to, going from what is selected. */
export function placeForNew(kind: ProgressKind, nodes: readonly ProgressNode[], selected: string | undefined): string | undefined {
  if (kind === 'act' || kind === 'ending') return undefined;
  const wanted: ProgressKind = kind === 'quest' ? 'chapter' : 'act';
  for (let n = nodes.find((x) => x.id === selected); n; n = nodes.find((x) => x.id === n?.in)) if (n.kind === wanted) return n.id;
  return kind === 'quest' ? nodes.filter((n) => n.kind === 'chapter').at(-1)?.id : undefined;
}
