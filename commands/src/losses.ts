/**
 * What a save would lose. A save that only adds or changes things is the
 * normal way to work and asks nobody. A save that removes things the folder
 * holds now (entities, scenes, assets, prefabs, cinematics, dialogues, most tiles of a map
 * or most lines of a dialogue) or that
 * makes a file much smaller is the kind of overwrite that cannot be undone from here (`history.undo`
 * is memory only), so a person approves it first, and sees what it is.
 *
 * The comparison is a plain function of two states, so the same rule applies
 * wherever a project is saved: the headless host today, the editor later.
 */

import type { StoryStep } from '@retro32/protocol/story';
import { type Files, fileKind } from './files.ts';

import { isRObject, type RJson, type RObject } from './json.ts';
import { pictureSizeOf } from './pictures.ts';
import { soundInfoIn } from './sounds.ts';
import { everyStep } from './story-check.ts';
import { countTiles, type TileChunk } from './tiles.ts';

export interface SavedState {
  project: RObject;
  files: Files;
}

/** A file counts as emptied when it loses more than half of its characters and at least this many. */
export const SHRINK_MIN_CHARS = 100;
/** The project description (`project.json`) counts as emptied when it loses more than half and at least this many. */
export const PROJECT_SHRINK_MIN_CHARS = 2000;
/** A tile map counts as emptied when it loses more than half of its tiles and at least this many. */
export const MAP_SHRINK_MIN_TILES = 50;
/** A dialogue counts as emptied when it loses more than half of its steps and at least this many. */
export const DIALOGUE_SHRINK_MIN_STEPS = 20;

const MAX_ITEMS = 6;

const rows = (v: unknown): RObject[] => (Array.isArray(v) ? v.filter(isRObject) : []);

const idOf = (o: RObject): string => {
  const id = o.id;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : '';
};

/** Names come from a project file that anyone may have written: show them on one line, without control characters. */
const clean = (text: string, max = 40): string => {
  let t = '';
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    t += c < 32 || (c >= 127 && c < 160) ? '?' : ch;
  }
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function removedIds(before: unknown, after: unknown): RObject[] {
  const kept = new Set(rows(after).map(idOf));
  return rows(before).filter((o) => !kept.has(idOf(o)));
}

/** What an asset is apart from its id: renaming one (the same thing under another id) loses nothing. */
function assetContent(o: RObject): string {
  const grid = isRObject(o.grid) ? o.grid : undefined;
  const cell = Array.isArray(grid?.cell) ? grid.cell.join('x') : '';
  const origin = Array.isArray(grid?.origin) ? grid.origin.join(',') : '0,0';
  const rest = ['kind', 'source', 'repeat', 'detail', 'rects', 'pivot', 'bounds', 'frameData', 'clips', 'palettes'].map((k) => sorted(o[k] ?? null));
  return JSON.stringify([grid ? [cell, origin, grid.columns, grid.frames] : null, ...rest]);
}

/** The same value with the keys of every object in order, so two that differ only in the order of their keys read the same. */
function sorted(v: RJson): RJson {
  if (Array.isArray(v)) return (v as readonly RJson[]).map(sorted);
  if (!isRObject(v)) return v;
  return Object.fromEntries(
    Object.keys(v)
      .sort()
      .map((k) => [k, sorted(v[k] as RJson)]),
  );
}

/** The removed assets that no asset added in their place stands for (an asset with the same content under another id is a rename, one for one). */
function lostAssets(before: unknown, after: unknown): RObject[] {
  const known = new Set(rows(before).map(idOf));
  const unclaimed = new Map<string, number>();
  for (const a of rows(after)) {
    if (known.has(idOf(a))) continue;
    const key = assetContent(a);
    unclaimed.set(key, (unclaimed.get(key) ?? 0) + 1);
  }
  return removedIds(before, after).filter((a) => {
    const key = assetContent(a);
    const left = unclaimed.get(key) ?? 0;
    if (left === 0) return true;
    unclaimed.set(key, left - 1);
    return false;
  });
}

/** How many tiles the map of an entity or a prefab has; 0 without a map. */
function tilesOf(owner: RObject | undefined): number {
  const components = isRObject(owner?.components) ? owner.components : undefined;
  const map = isRObject(components?.Tilemap2D) ? components.Tilemap2D : undefined;
  return Array.isArray(map?.chunks) ? countTiles(rows(map.chunks).filter((c) => Array.isArray(c.tiles)) as unknown as readonly TileChunk[]) : 0;
}

/** The maps that are still there but lost most of their tiles. */
function emptiedMaps(before: unknown, after: unknown, where: string): string[] {
  const now = new Map(rows(after).map((o) => [idOf(o), o]));
  return rows(before).flatMap((o) => {
    const kept = now.get(idOf(o));
    const was = tilesOf(o);
    if (!kept || was < MAP_SHRINK_MIN_TILES) return [];
    const left = tilesOf(kept);
    return left * 2 < was && was - left >= MAP_SHRINK_MIN_TILES ? [`empties most of the tile map ${named([o])}${where} (${was} → ${left} tiles)`] : [];
  });
}

/** How many steps a dialogue has, those in its choices and conditions included. */
const stepsOf = (dialogue: RObject): number => rows(dialogue.passages).reduce((n, p) => n + [...everyStep(rows(p.steps) as unknown as StoryStep[])].length, 0);

/** The dialogues and characters that are gone, and the dialogues that lost most of their steps. */
function storyLosses(before: RJson | undefined, after: RJson | undefined): string[] {
  const [was, now] = [isRObject(before) ? before : {}, isRObject(after) ? after : {}];
  const out: string[] = [];
  for (const [what, key] of [
    ['dialogue', 'dialogues'],
    ['character', 'characters'],
  ] as const) {
    const gone = removedIds(was[key], now[key]);
    if (gone.length > 0) out.push(`removes ${plural(gone.length, what)} (${named(gone)})`);
  }
  const kept = new Map(rows(now.dialogues).map((d) => [idOf(d), stepsOf(d)]));
  for (const d of rows(was.dialogues)) {
    const [had, has] = [stepsOf(d), kept.get(idOf(d))];
    if (has !== undefined && has * 2 < had && had - has >= DIALOGUE_SHRINK_MIN_STEPS)
      out.push(`empties most of the dialogue "${clean(idOf(d))}" (${had} → ${has} steps)`);
  }
  return out;
}

function named(list: RObject[]): string {
  const names = list.slice(0, 3).map((o) => `"${clean(typeof o.name === 'string' && o.name !== '' ? o.name : idOf(o), 24)}"`);
  return `${names.join(', ')}${list.length > 3 ? ', …' : ''}`;
}

/** Sentences that say what saving `after` over `before` removes or empties. Empty when it removes nothing worth asking about. */
export function lossesOf(before: SavedState, after: SavedState): string[] {
  const out: string[] = [];

  const lostScenes = removedIds(before.project.scenes, after.project.scenes);
  for (const s of lostScenes) {
    out.push(`removes scene "${clean(idOf(s))}" with ${plural(rows(s.entities).length, 'entity', 'entities')}`);
  }
  const afterScenes = new Map(rows(after.project.scenes).map((s) => [idOf(s), s]));
  for (const s of rows(before.project.scenes)) {
    const now = afterScenes.get(idOf(s));
    if (!now) continue;
    const gone = removedIds(s.entities, now.entities);
    if (gone.length > 0) {
      out.push(
        `removes ${plural(gone.length, 'entity', 'entities')} (${named(gone)}) from scene "${clean(idOf(s))}" (${rows(s.entities).length} → ${rows(now.entities).length})`,
      );
    }
    out.push(...emptiedMaps(s.entities, now.entities, ` in scene "${clean(idOf(s))}"`));
  }
  for (const [what, key] of [
    ['asset', 'assets'],
    ['prefab', 'prefabs'],
    ['cinematic', 'cinematics'],
    ['translation', 'translations'],
  ] as const) {
    const gone = key === 'assets' ? lostAssets(before.project.assets, after.project.assets) : removedIds(before.project[key], after.project[key]);
    if (gone.length > 0) out.push(`removes ${plural(gone.length, what)} (${named(gone)})`);
  }
  out.push(...emptiedMaps(before.project.prefabs, after.project.prefabs, ' of a prefab'));
  out.push(...storyLosses(before.project.story, after.project.story));

  const was = JSON.stringify(before.project).length;
  const now = JSON.stringify(after.project).length;
  if (now * 2 < was && was - now >= PROJECT_SHRINK_MIN_CHARS) out.push(`makes the project description much smaller (${was} → ${now} characters)`);

  for (const [path, was] of [...before.files].sort(([a], [b]) => a.localeCompare(b))) {
    const next = after.files.get(path);
    if (next === undefined || next === was) continue; // a removed file is a separate question (`removals`)
    if (fileKind(path) === 'picture') {
      // The length of a packed picture says nothing about how much is on it, its size does.
      const [a, b] = [pictureSizeOf(before.files, path), pictureSizeOf(after.files, path)];
      if (a && b && b.width * b.height * 2 < a.width * a.height)
        out.push(`makes ${clean(path, 60)} much smaller (${a.width}x${a.height} → ${b.width}x${b.height} pixels)`);
      continue;
    }
    if (fileKind(path) === 'sound') {
      const [a, b] = [soundInfoIn(before.files, path), soundInfoIn(after.files, path)];
      if (a && b && b.seconds * 2 < a.seconds) out.push(`makes ${clean(path, 60)} much shorter (${a.seconds.toFixed(1)} → ${b.seconds.toFixed(1)} seconds)`);
      continue;
    }
    if (next.length * 2 < was.length && was.length - next.length >= SHRINK_MIN_CHARS) {
      out.push(`makes ${clean(path, 60)} much smaller (${was.length} → ${next.length} characters)`);
    }
  }

  if (out.length > MAX_ITEMS) return [...out.slice(0, MAX_ITEMS), `and ${out.length - MAX_ITEMS} more`];
  return out;
}
