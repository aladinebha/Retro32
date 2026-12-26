/**
 * What a project remembers about the figures that came out of model files: names, marks and the notes in its own model files. From them the next import sees
 * what the file has changed since, and what was changed here. The import itself is in `defs/models.ts`.
 */
import type { FigureClip, FigureThing, Gltf, Place } from '@retro32/importers';
import type { Clip } from './characters.ts';
import { type Files, isPlainName } from './files.ts';
import { isRObject, type RObject } from './json.ts';

/** A mark (FNV-1a) that is another one when what it was made of is another. */
export function markOf(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** What a movement looks like. How it repeats, what comes after it and its events are not part of that: they stay when the movement is brought in again. */
export const clipMark = (c: Clip): string =>
  markOf(new TextEncoder().encode(JSON.stringify([c.duration, c.interpolation ?? 'linear', c.tracks.map((t) => [t.target ?? null, t.property, t.keys])])));

/** Whether a movement came out of a file and is still as it came. */
export const isAsItCame = (c: Clip): boolean => c.imported !== undefined && c.imported === clipMark(c);

const slugOf = (name: string, otherwise: string): string =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '') || otherwise;

/** Names of a file as names of a project: lower-case letters, digits and "-", each once. The same names always give the same. */
export function slugsOf(names: readonly string[], otherwise: string): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    const base = slugOf(name, otherwise);
    let slug = isPlainName(base) ? base : `${base}-1`;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    taken.add(slug);
    return slug;
  });
}

/** A movement of a file as a clip of a project, without the keys of things that are not there. */
export function clipOf(c: FigureClip, has: (name: string) => boolean = () => true): Clip {
  const tracks = c.tracks
    .filter((t) => has(t.target))
    .map((t) => ({ target: t.target, property: t.property, keys: t.keys.map(([at, v]): [number, number] => [at, v]) }));
  const clip: Clip = {
    duration: c.duration,
    ...(c.loop ? {} : { loop: false }),
    tracks: tracks.length > 0 ? tracks : [{ property: 'position.y', keys: [[0, 0]] }],
  };
  return { ...clip, imported: clipMark(clip) };
}

/** What each of its model files says about how a figure came. */
export interface Came {
  /** The mesh, as the file calls it. */
  part: string;
  things: FigureThing[];
  /** The movements that were in the file, also those that were not taken. */
  movements: string[];
  /** What the mesh was shown with. */
  look: Look;
}
export interface Look {
  /** The picture file. */
  picture?: string;
  doubleSided?: boolean;
  unlit?: boolean;
}

export const extrasOf = (c: Pick<Came, 'movements' | 'look'>): Record<string, unknown> => ({ movements: c.movements, look: c.look });

/** Reads that back. The file may have been written by anybody. */
export function cameOf(g: Gltf): Came {
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const asset = isObj(g.json.asset) ? g.json.asset : {};
  const extras = isObj(asset.extras) ? asset.extras : {};
  const look = isObj(extras.look) ? extras.look : {};
  return {
    part: g.nodes[0]?.name ?? '',
    things: g.nodes.slice(1).map((n) => ({
      name: n.name,
      parent: n.parent < 1 ? -1 : n.parent - 1,
      bone: false,
      position: n.position,
      rotation: n.rotation,
      scale: n.scale,
    })),
    movements: Array.isArray(extras.movements) ? extras.movements.filter((m) => typeof m === 'string') : [],
    look: {
      ...(typeof look.picture === 'string' ? { picture: look.picture } : {}),
      ...(look.doubleSided === true ? { doubleSided: true } : {}),
      ...(look.unlit === true ? { unlit: true } : {}),
    },
  };
}

const near = (a: readonly number[], b: readonly number[]): boolean => a.every((v, i) => Math.abs(v - (b[i] as number)) < 1e-4);
/** Whether two turns are the same; one with all signs changed is. */
export const sameTurn = (a: readonly number[], b: readonly number[]): boolean =>
  near(a, b) ||
  near(
    a.map((v) => -v),
    b,
  );
export const samePlace = (a: Place, b: Place): boolean => near(a.position, b.position) && sameTurn(a.rotation, b.rotation) && near(a.scale, b.scale);
export const sameSize = near;

/** What the movements of figures are often called, best first. */
const ROLES = {
  idle: [/^idle$/, /idle/, /stand/, /breath/],
  walk: [/^walk(ing)?$/, /walk.*(forward|loop|cycle)/, /^(?!.*(back|left|right|side|strafe)).*walk/, /walk/],
  run: [/^run(ning)?$/, /run.*(forward|loop|cycle)/, /^(?!.*(back|left|right|side|strafe)).*(run|jog|sprint|gallop)/],
  jump: [/^jump(ing)?$/, /jump.*(up|start|loop|idle)/, /^(?!.*land).*jump/],
  fall: [/^fall(ing)?$/, /fall|in-?air|airborne/],
} as const;
export type Role = keyof typeof ROLES;

/** Which of these movements a figure stands, walks, runs, jumps and falls with. */
export function rolesOf(clips: readonly string[]): Partial<Record<Role, string>> {
  const out: Partial<Record<Role, string>> = {};
  for (const [role, patterns] of Object.entries(ROLES) as [Role, readonly RegExp[]][])
    for (const p of patterns) {
      const found = clips.filter((c) => p.test(c)).sort((a, b) => a.length - b.length)[0];
      if (found === undefined) continue;
      out[role] = found;
      break;
    }
  return out;
}

/** With which picture and on which sides a mesh of a figure is drawn, as its file came: what a MeshRenderer says of that. Nothing for any other mesh. */
export function lookOfMesh(project: RObject, files: Files, id: string): { texture?: string; doubleSided?: true; unlit?: true } {
  const assets = (Array.isArray(project.assets) ? project.assets : []).flatMap((a) => (isRObject(a) ? [a] : []));
  const mesh = assets.find((a) => a.id === id);
  const bytes = mesh?.imported === undefined ? undefined : files.get(String(mesh.source));
  if (!(bytes instanceof Uint8Array)) return {};
  let look: Look | undefined;
  try {
    const long = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(12, true);
    look = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + long)))?.asset?.extras?.look;
  } catch {
    // A file that somebody else has put there says nothing about it.
  }
  const texture = assets.find((a) => a.kind === 'texture' && typeof look?.picture === 'string' && a.source === look.picture)?.id;
  return {
    ...(typeof texture === 'string' ? { texture } : {}),
    ...(look?.doubleSided === true ? { doubleSided: true } : {}),
    ...(look?.unlit === true ? { unlit: true } : {}),
  };
}
