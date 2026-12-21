/**
 * The asset browser's plain logic, apart from the screen: which assets a project has and what uses each, what the engine
 * offers to add, the id a new asset gets, and what putting an asset into the scene, onto an entity, or under a new name
 * means as commands. Nothing here touches the project; the plans only build the arguments of commands, and the command
 * layer decides whether the result is a valid project.
 */
import type { JsonObject, RObject } from '@retro32/commands';
import { type EntityPlan, type Problem, type Step, screenCenter } from './presets.ts';
import { type AssetKind, type AssetView, assetsOf, type EntityView, hasTransform2D, hasTransform3D, scenesOf } from './project-view.ts';
import { slugFor } from './script-model.ts';

/** The command layer's rule for an asset id. */
export const ASSET_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export type Grid = NonNullable<AssetView['grid']>;

/** The order the browser lists kinds in, and what each is called to a person (the project says `atlas`). */
export const KIND_ORDER: readonly AssetKind[] = ['atlas', 'texture', 'mesh', 'script'];
export const ASSET_KIND_LABEL: Readonly<Record<AssetKind, { one: string; many: string }>> = {
  atlas: { one: 'Sprite sheet', many: 'Sprite sheets' },
  texture: { one: 'Texture', many: 'Textures' },
  mesh: { one: 'Mesh', many: 'Meshes' },
  script: { one: 'Script', many: 'Scripts' },
};

export interface AssetField {
  component: string;
  field: string;
  kind: AssetKind;
}

/**
 * The component fields that name an asset: the fields of the project schema that refer to `assetId`. A test reads the schema
 * and compares, so a new field there cannot be missed here.
 */
export const ASSET_FIELDS: readonly AssetField[] = [
  { component: 'SpriteRenderer', field: 'atlas', kind: 'atlas' },
  { component: 'MeshRenderer', field: 'mesh', kind: 'mesh' },
  { component: 'MeshRenderer', field: 'texture', kind: 'texture' },
  { component: 'Script', field: 'script', kind: 'script' },
];

// -- who uses what -------------------------------------------------------------------------------------

export interface AssetUse {
  /** The entity's name, or `prefab` and the prefab's name. */
  who: string;
  component: string;
  field: string;
  /** For an entity of a scene: the scene and the entity. */
  scene?: string;
  entity?: number;
  /** For a prefab: its id. */
  prefab?: string;
}

interface PrefabView {
  id: string;
  name: string;
  components?: { [name: string]: unknown };
}

const prefabsOf = (project: RObject): readonly PrefabView[] => (project.prefabs ?? []) as unknown as PrefabView[];
const isObject = (v: unknown): v is { [key: string]: unknown } => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Every place a component names an asset, by the asset's id: the entities of all scenes and the prefabs. */
export function assetUses(project: RObject): Map<string, AssetUse[]> {
  const out = new Map<string, AssetUse[]>();
  const scan = (components: { [name: string]: unknown } | undefined, at: Omit<AssetUse, 'component' | 'field'>): void => {
    if (!components) return;
    for (const { component, field } of ASSET_FIELDS) {
      const c = components[component];
      const value = isObject(c) ? c[field] : undefined;
      if (typeof value !== 'string') continue;
      const list = out.get(value) ?? [];
      list.push({ ...at, component, field });
      out.set(value, list);
    }
  };
  for (const scene of scenesOf(project)) for (const e of scene.entities) scan(e.components, { who: e.name, scene: scene.id, entity: e.id });
  for (const p of prefabsOf(project)) scan(p.components, { who: `prefab ${p.name}`, prefab: p.id });
  return out;
}

/** "Player", "Player and Buddy", "Player, Buddy and 3 more". */
export function whoUses(uses: readonly AssetUse[], limit = 3): string {
  const names = [...new Set(uses.map((u) => u.who))];
  if (names.length <= limit) return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `${names.slice(0, limit).join(', ')} and ${names.length - limit} more`;
}

export interface AssetEntry {
  asset: AssetView;
  uses: readonly AssetUse[];
}
export interface AssetGroup {
  kind: AssetKind;
  label: string;
  entries: AssetEntry[];
}

/** The project's assets grouped by kind, by id inside a group; a kind with no assets has no group. */
export function assetGroups(project: RObject): AssetGroup[] {
  const uses = assetUses(project);
  return KIND_ORDER.map((kind) => ({
    kind,
    label: ASSET_KIND_LABEL[kind].many,
    entries: assetsOf(project, kind)
      .map((asset) => ({ asset, uses: uses.get(asset.id) ?? [] }))
      .sort((a, b) => (a.asset.id < b.asset.id ? -1 : a.asset.id > b.asset.id ? 1 : 0)),
  })).filter((g) => g.entries.length > 0);
}

// -- what the engine offers ----------------------------------------------------------------------------

/** One built-in source, as `asset.builtins` lists it. */
export interface BuiltinEntry {
  source: string;
  /** The kinds of asset it can back. */
  kinds: readonly AssetKind[];
  type: 'image' | 'mesh';
  description: string;
  width?: number;
  height?: number;
  triangles?: number;
  /** The grid that cuts an image into frames, for the ones that have one. */
  grid?: Grid;
}

const KNOWN_KINDS = new Set<string>(KIND_ORDER);
const whole = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined);

/** The sources in an `asset.builtins` result. Entries that are not what the command layer promises are left out. */
export function parseBuiltins(result: JsonObject): BuiltinEntry[] {
  const out: BuiltinEntry[] = [];
  const list = Array.isArray(result.builtins) ? result.builtins : [];
  for (const item of list) {
    if (!isObject(item) || typeof item.source !== 'string') continue;
    const kinds = (Array.isArray(item.kinds) ? item.kinds : []).filter((k): k is AssetKind => typeof k === 'string' && KNOWN_KINDS.has(k));
    if (kinds.length === 0) continue;
    const g = item.grid;
    const cell = isObject(g) && Array.isArray(g.cell) ? g.cell.map(whole) : [];
    const grid: Grid | undefined =
      isObject(g) && cell.length === 2 && cell.every((n) => n !== undefined) && whole(g.columns) !== undefined && whole(g.frames) !== undefined
        ? { cell: [cell[0] as number, cell[1] as number], columns: g.columns as number, frames: g.frames as number }
        : undefined;
    const width = whole(item.width);
    const height = whole(item.height);
    const triangles = whole(item.triangles);
    out.push({
      source: item.source,
      kinds,
      type: item.type === 'mesh' || (item.type !== 'image' && kinds.includes('mesh')) ? 'mesh' : 'image',
      description: typeof item.description === 'string' ? item.description : '',
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(triangles !== undefined ? { triangles } : {}),
      ...(grid ? { grid } : {}),
    });
  }
  return out;
}

/** `builtin:hero` is `hero`. */
export const builtinName = (source: string): string => source.replace(/^builtin:/, '');

const KIND_SUFFIX: Readonly<Record<AssetKind, string>> = { atlas: 'sheet', texture: 'texture', mesh: 'mesh', script: 'script' };

/** The id a new asset gets: the source's name; if that is taken, with the kind (`crate-texture`), then with a number. */
export function assetIdFor(source: string, kind: AssetKind, taken: ReadonlySet<string>): string {
  const base = slugFor(builtinName(source), 'asset').slice(0, 40).replace(/-+$/, '') || 'asset';
  const tries = [base, `${base}-${KIND_SUFFIX[kind]}`];
  for (const id of tries) if (!taken.has(id) && ASSET_ID.test(id)) return id;
  for (let n = 2; ; n++) {
    const id = `${base}-${KIND_SUFFIX[kind]}-${n}`;
    if (!taken.has(id)) return id;
  }
}

/** The size of a source as a person reads it: "128 × 32 pixels", "8 triangles". */
export function sizeNote(b: Pick<BuiltinEntry, 'width' | 'height' | 'triangles'>): string {
  if (b.width !== undefined && b.height !== undefined) return `${b.width} × ${b.height} pixels`;
  if (b.triangles !== undefined) return `${b.triangles} triangle${b.triangles === 1 ? '' : 's'}`;
  return '';
}

/** The second line of an asset in the list: what it is made of. */
export function assetNote(a: AssetView, builtin?: Pick<BuiltinEntry, 'width' | 'height' | 'triangles'>): string {
  switch (a.kind) {
    case 'atlas': {
      const g = a.grid;
      return g ? `${g.frames} frame${g.frames === 1 ? '' : 's'} of ${g.cell[0]} × ${g.cell[1]}` : 'no grid';
    }
    case 'texture':
      return [builtin ? sizeNote(builtin) : '', a.repeat === false ? 'does not repeat' : 'repeats'].filter((t) => t !== '').join(' · ');
    case 'mesh':
      return builtin ? sizeNote(builtin) : 'mesh';
    default:
      return a.source;
  }
}

/** Where frame `index` of an atlas is in its image: `origin + (index mod columns, index div columns) * cell`. */
export function frameRect(grid: Grid, index: number): { x: number; y: number; w: number; h: number } {
  const [cw, ch] = grid.cell;
  const [ox, oy] = grid.origin ?? [0, 0];
  return { x: ox + (index % grid.columns) * cw, y: oy + Math.floor(index / grid.columns) * ch, w: cw, h: ch };
}

// -- putting an asset to use ---------------------------------------------------------------------------

/** A name for an entity made from an asset: `player-art` is "Player art"; a script's `-script` is dropped. */
export function entityNameFor(asset: AssetView): string {
  const id = asset.kind === 'script' ? asset.id.replace(/-script$/, '') : asset.id;
  const words = id
    .split(/[-_]+/)
    .filter((w) => w !== '')
    .join(' ');
  const name = words === '' ? asset.id : words.charAt(0).toUpperCase() + words.slice(1);
  return name.slice(0, 128);
}

const kindOf = (project: RObject): '2d' | '3d' | 'hybrid' => (project.kind === '3d' || project.kind === 'hybrid' ? project.kind : '2d');

/**
 * The entity that "Add to scene" makes for an asset. A sprite sheet gives a sprite at the middle of the screen (in a 3D or a hybrid game a
 * sprite is part of the screen, not of the world), a mesh a mesh at the origin, a texture a cube painted with it, and a script an entity that runs it.
 */
export function planNewEntity(project: RObject, asset: AssetView): EntityPlan | Problem {
  const kind = kindOf(project);
  const name = entityNameFor(asset);
  switch (asset.kind) {
    case 'atlas':
      return {
        name,
        components: { Transform2D: { position: screenCenter(project) }, SpriteRenderer: { atlas: asset.id, ...(kind === '2d' ? {} : { space: 'screen' }) } },
      };
    case 'mesh':
      if (kind === '2d') return { problem: 'This is a 2D game, and meshes are drawn in 3D. Start a 3D or a 2D + 3D game to use one.' };
      return { name, components: { Transform3D: { position: [0, 0, 0] }, MeshRenderer: { mesh: asset.id } } };
    case 'texture': {
      if (kind === '2d') return { problem: 'This is a 2D game, and textures are painted on meshes. Start a 3D or a 2D + 3D game to use one.' };
      const meshes = assetsOf(project, 'mesh');
      const mesh = meshes.find((m) => m.source === 'builtin:cube') ?? meshes[0];
      if (!mesh) return { problem: 'A texture is painted on a mesh. Add a mesh (a cube, say) in Assets first.' };
      return { name, components: { Transform3D: { position: [0, 0, 0] }, MeshRenderer: { mesh: mesh.id, texture: asset.id } } };
    }
    default:
      return { name, components: { Script: { script: asset.id } } };
  }
}

export interface UsePlan {
  /** What to run, in order, as one change. */
  steps: Step[];
}

/** What "Use on" the selected entity means for an asset: the field of the entity's component that names it, with what the entity lacks. */
export function planUseOn(project: RObject, scene: string, entity: EntityView, asset: AssetView): UsePlan | Problem {
  const patch = (component: string, value: JsonObject, replace = false): Step => ({
    method: 'component.set',
    params: { scene, entity: entity.id, name: component, value, ...(replace ? { replace: true } : {}) },
  });
  const kind = kindOf(project);
  switch (asset.kind) {
    case 'atlas': {
      const cur = entity.components.SpriteRenderer;
      if (isObject(cur)) {
        const frame: JsonObject = typeof cur.frame === 'number' && asset.grid && cur.frame >= asset.grid.frames ? { frame: 0 } : {};
        return { steps: [patch('SpriteRenderer', { atlas: asset.id, ...frame })] };
      }
      if (hasTransform3D(entity))
        return { problem: `${entity.name} is placed in 3D, and a sprite needs a 2D position. Pick another entity, or use Add to scene.` };
      const steps: Step[] = [];
      if (!hasTransform2D(entity)) steps.push(patch('Transform2D', { position: screenCenter(project) }, true));
      steps.push(patch('SpriteRenderer', { atlas: asset.id, ...(kind === '2d' ? {} : { space: 'screen' }) }, true));
      return { steps };
    }
    case 'mesh': {
      if (isObject(entity.components.MeshRenderer)) return { steps: [patch('MeshRenderer', { mesh: asset.id })] };
      if (hasTransform2D(entity))
        return { problem: `${entity.name} is placed in 2D, and a mesh needs a 3D position. Pick another entity, or use Add to scene.` };
      const steps: Step[] = [];
      if (!hasTransform3D(entity)) steps.push(patch('Transform3D', { position: [0, 0, 0] }, true));
      steps.push(patch('MeshRenderer', { mesh: asset.id }, true));
      return { steps };
    }
    case 'texture':
      if (!isObject(entity.components.MeshRenderer))
        return { problem: `A texture is painted on a mesh, and ${entity.name} has none. Pick an entity with a mesh, or use Add to scene.` };
      return { steps: [patch('MeshRenderer', { texture: asset.id })] };
    default:
      return { steps: [patch('Script', { script: asset.id }, !isObject(entity.components.Script))] };
  }
}

export interface BatchStep {
  method: string;
  params: JsonObject;
}

/** The most commands one batch takes. */
export const BATCH_LIMIT = 200;

/**
 * Renaming an asset has no command of its own: it is the new asset, every place that names the old one pointed at the new, and the
 * old asset removed, as one batch (one change to undo). The asset ends up last in the list, so the number the engine gives it changes.
 */
export function planRename(project: RObject, oldId: string, newId: string): { steps: BatchStep[] } | Problem {
  const assets = assetsOf(project);
  const asset = assets.find((a) => a.id === oldId);
  if (!asset) return { problem: `There is no asset ${oldId}.` };
  if (!ASSET_ID.test(newId)) return { problem: 'An asset name is lower-case letters, digits, "-" and "_", up to 64 characters.' };
  if (assets.some((a) => a.id === newId)) return { problem: `There is already an asset called ${newId}.` };
  const uses = assetUses(project).get(oldId) ?? [];
  const prefabs = new Map(prefabsOf(project).map((p) => [p.id, p]));
  const steps: BatchStep[] = [
    {
      method: 'asset.add',
      params: {
        id: newId,
        kind: asset.kind,
        source: asset.source,
        ...(asset.grid ? { grid: asset.grid as unknown as JsonObject } : {}),
        ...(asset.repeat !== undefined ? { repeat: asset.repeat } : {}),
      },
    },
  ];
  const patched = new Map<string, { id: string; name: string; components: JsonObject }>();
  for (const u of uses) {
    if (u.prefab !== undefined) {
      const prefab = prefabs.get(u.prefab);
      if (!prefab) continue;
      const copy = patched.get(u.prefab) ?? { id: prefab.id, name: prefab.name, components: JSON.parse(JSON.stringify(prefab.components ?? {})) as JsonObject };
      const component = copy.components[u.component];
      if (isObject(component)) (component as JsonObject)[u.field] = newId;
      patched.set(u.prefab, copy);
    } else if (u.scene !== undefined && u.entity !== undefined) {
      steps.push({ method: 'component.set', params: { scene: u.scene, entity: u.entity, name: u.component, value: { [u.field]: newId } } });
    }
  }
  for (const p of patched.values()) steps.push({ method: 'prefab.set', params: p as unknown as JsonObject });
  steps.push({ method: 'asset.remove', params: { id: oldId } });
  if (steps.length > BATCH_LIMIT) return { problem: `${steps.length - 2} places use ${oldId}, more than one change can rewrite (${BATCH_LIMIT - 2}).` };
  return { steps };
}
