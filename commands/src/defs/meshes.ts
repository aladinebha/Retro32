/** Meshes that are made from a few numbers: the simple shapes that low-poly things and characters are put together from. */
import { DEFAULT_SEGMENTS, meshBounds, SHAPE_KINDS, type Shape, type ShapeKind, shapeKind } from '@retro32/runtime';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import type { Files } from '../files.ts';
import type { Json, JsonObject, RObject } from '../json.ts';
import { meshIn } from '../models.ts';
import { ASSET_ID, appendTo, everyComponents, findAsset, list, needTx, obj, str } from './util.ts';

export const COLOR = S.str({ pattern: '^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$', description: 'A colour: #rrggbb, or #rrggbbaa.' });

const PRIMITIVE = S.enums(
  [...SHAPE_KINDS, 'plane'],
  'cube: a box; sphere: a ball; cylinder and cone stand upright; capsule: a cylinder with round ends, for arms and legs; plane: a flat ground that faces up.',
);
const SHAPE = {
  size: S.tuple(3, S.num(0.01, 100), '[width, height, depth] in metres; default [1, 1, 1]. The middle of the shape is at the origin.'),
  segments: S.int(3, 32, `Corners around a round shape; default ${DEFAULT_SEGMENTS}. Fewer look more like an old console.`),
  taper: S.tuple(2, S.num(0, 4), '[width, depth] of the top as a part of the bottom: [1, 1] straight, [0, 0] a point, [1, 0] a roof.'),
  smooth: S.bool('Shades a round shape as if it had no corners; default false.'),
  colors: S.arr(COLOR, {
    min: 1,
    max: 2,
    description: 'The colour of the top and that of the bottom, or one for all; default white. The tint of what shows the mesh is multiplied with it.',
  }),
};
const orUsual = (s: (typeof SHAPE)[keyof typeof SHAPE]) => S.oneOf(s, { type: 'null' });
const BOUNDS = S.obj({ min: S.tuple(3, S.num()), max: S.tuple(3, S.num()) }, {}, { description: 'The lowest and the highest corner, in metres.' });

interface ShapeParams {
  size?: [number, number, number] | null;
  segments?: number | null;
  taper?: [number, number] | null;
  smooth?: boolean | null;
  colors?: string[] | null;
}
const FIELDS = ['size', 'segments', 'taper', 'smooth', 'colors'] as const;

/** A shape with some of its values changed; null puts one back to how it is usually. */
export function reshaped(shape: Shape | undefined, change: ShapeParams): Shape | undefined {
  const next: Record<string, unknown> = { ...shape };
  for (const key of FIELDS) {
    if (change[key] === null) delete next[key];
    else if (change[key] !== undefined) next[key] = change[key];
  }
  return Object.keys(next).length > 0 ? (next as Shape) : undefined;
}

const round = (n: number): number => Number(n.toFixed(6)) + 0;

/** What a mesh is like: its triangles and the box around them. Throws a CommandError for one that cannot be made. */
export function measured(files: Files, source: string, shape: Shape | undefined): { triangles: number; bounds: { min: number[]; max: number[] } } {
  try {
    const mesh = meshIn(files, { source, ...(shape ? { shape } : {}) });
    const { min, max } = meshBounds(mesh);
    return { triangles: mesh.indices.length / 3, bounds: { min: min.map(round), max: max.map(round) } };
  } catch (e) {
    throw new CommandError('INVALID_PARAMS', e instanceof Error ? e.message : String(e));
  }
}

function findMesh(project: RObject, id: string): { index: number; asset: RObject; source: string; shape: Shape | undefined } {
  const { index, asset } = findAsset(project, id);
  if (asset.kind !== 'mesh') throw new CommandError('INVALID_PARAMS', `asset "${id}" is a ${String(asset.kind)}, not a mesh`);
  return { index, asset, source: str(asset.source) ?? '', shape: obj(asset.shape) as unknown as Shape | undefined };
}

/** The entities and prefabs that show a mesh. */
const showing = (project: RObject, id: string) => [...everyComponents(project, 'MeshRenderer')].filter((u) => obj(u.components.MeshRenderer)?.mesh === id);

const NO_PLANE = 'a plane has no shape: scale the entity that shows it';

export const meshCreatePrimitive = defineCommand<{ id: string; primitive: ShapeKind | 'plane' } & ShapeParams>({
  name: 'mesh.createPrimitive',
  title: 'Make a mesh from a simple shape',
  description:
    'Adds a mesh asset that is made from a few numbers instead of triangles: a cube, a ball, a cylinder, a cone, a capsule or a plane. Show it with a MeshRenderer (entity.create, or skeleton.attach for a part of a character). ' +
    'Many entities can share one mesh and have other colours (`tint`), sizes (`scale`) and textures. A cylinder or cone with 4 corners is a box or a pyramid whose flat sides look forward.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: ASSET_ID, primitive: PRIMITIVE }, SHAPE),
  result: S.obj({ id: S.str(), handle: S.int(1), triangles: S.int(1), bounds: BOUNDS }),
  examples: [
    { title: 'An arm', params: { id: 'arm', primitive: 'capsule', size: [0.1, 0.3, 0.1], segments: 6 } },
    { title: 'A roof', params: { id: 'roof', primitive: 'cube', size: [4, 1.5, 3], taper: [1, 0], colors: ['#c05030', '#803020'] } },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    if (list(ctx.project.assets).some((a) => obj(a)?.id === p.id)) throw new CommandError('INVALID_STATE', `asset "${p.id}" already exists`);
    const shape = reshaped(undefined, p);
    if (p.primitive === 'plane' && shape) throw new CommandError('INVALID_PARAMS', NO_PLANE);
    const source = `builtin:${p.primitive}`;
    const like = measured(ctx.files, source, shape);
    const index = appendTo(tx, 'assets', { id: p.id, kind: 'mesh', source, ...(shape ? { shape } : {}) } as unknown as Json);
    ctx.describe(`make mesh "${p.id}" (${p.primitive})`);
    return { id: p.id, handle: index + 1, ...like };
  },
});

export const meshGet = defineCommand<{ id: string }>({
  name: 'mesh.get',
  title: 'Read a mesh',
  description: 'How a mesh asset is made (its simple shape with every value, if it is one), its triangles, the box around it, and which entities show it.',
  scope: 'read',
  params: S.obj({ id: ASSET_ID }),
  result: S.obj(
    {
      id: S.str(),
      source: S.str(),
      triangles: S.int(1),
      bounds: BOUNDS,
      usedBy: S.arr(S.obj({ who: S.str() }, { scene: S.str(), entity: S.int(1) }), { description: 'At most 100 are listed.' }),
    },
    { primitive: S.str(), shape: S.obj({}, SHAPE, { description: 'Only for simple shapes. What the project leaves out is filled in.' }) },
  ),
  handler: (ctx, p) => {
    const { source, shape } = findMesh(ctx.project, p.id);
    const kind = shapeKind(source);
    return {
      id: p.id,
      source,
      ...(kind
        ? {
            primitive: kind,
            shape: {
              size: [...(shape?.size ?? [1, 1, 1])],
              ...(kind === 'cube' ? {} : { segments: shape?.segments ?? DEFAULT_SEGMENTS, smooth: shape?.smooth ?? false }),
              taper: [...(shape?.taper ?? (kind === 'cone' ? [0, 0] : [1, 1]))],
              colors: [...(shape?.colors ?? ['#ffffff'])],
            },
          }
        : {}),
      ...measured(ctx.files, source, shape),
      usedBy: showing(ctx.project, p.id)
        .slice(0, 100)
        .map((u): JsonObject => ({ who: u.who, ...(u.scene !== undefined && u.entity !== undefined ? { scene: u.scene, entity: u.entity } : {}) })),
    };
  },
});

export const meshSetGeometry = defineCommand<{ id: string; primitive?: ShapeKind | 'plane' } & ShapeParams>({
  name: 'mesh.setGeometry',
  title: 'Change the shape of a mesh',
  description:
    'Changes how a mesh asset is made: another simple shape, or other values of the one it has. Values that are left out stay as they are, and null puts one back to what is usual. ' +
    'Everything that shows the mesh changes with it (mesh.get says who). Only simple shapes have values; giving `primitive` turns any mesh into one.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: ASSET_ID },
    {
      primitive: PRIMITIVE,
      size: orUsual(SHAPE.size),
      segments: orUsual(SHAPE.segments),
      taper: orUsual(SHAPE.taper),
      smooth: orUsual(SHAPE.smooth),
      colors: orUsual(SHAPE.colors),
    },
  ),
  result: S.obj({ triangles: S.int(1), bounds: BOUNDS, shownBy: S.int(0, undefined, 'How many entities and prefabs show it.') }),
  examples: [{ title: 'Longer arms, for everybody who has them', params: { id: 'arm', size: [0.1, 0.45, 0.1] } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, asset, source: old, shape: had } = findMesh(ctx.project, p.id);
    const source = p.primitive ? `builtin:${p.primitive}` : old;
    // What a shape does not have goes with the shape that had it.
    const shape = reshaped(p.primitive === 'plane' ? undefined : had, p);
    if (source === 'builtin:plane' && shape) throw new CommandError('INVALID_PARAMS', NO_PLANE);
    const like = measured(ctx.files, source, shape);
    if (source !== old) tx.set(`/assets/${index}/source`, source);
    // It is the engine's own now, and has neither the bones of a model nor a file that it came from.
    if (p.primitive) for (const key of ['joints', 'imported'] as const) if (asset[key] !== undefined) tx.remove(`/assets/${index}/${key}`);
    if (shape) tx.set(`/assets/${index}/shape`, shape as unknown as Json);
    else if (had) tx.remove(`/assets/${index}/shape`);
    ctx.describe(`change the shape of mesh "${p.id}"`);
    return { ...like, shownBy: showing(ctx.project, p.id).length };
  },
});

export const meshCommands = [meshCreatePrimitive, meshGet, meshSetGeometry];
