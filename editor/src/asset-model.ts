/**
 * The asset browser's plain logic, apart from the screen: which assets a project has and what uses each, what the engine
 * offers to add, the id a new asset gets, and what putting an asset into the scene, onto an entity, or under a new name
 * means as commands. Nothing here touches the project; the plans only build the arguments of commands, and the command
 * layer decides whether the result is a valid project.
 */
import { ASSET_FIELDS, everyStoryStep, type Json, type JsonObject, type RObject, saidLines, soundsOf, soundUses, storyOf } from '@retro32/commands';
import { loops, type SoundAsset, soundSeconds } from '@retro32/protocol/sound';
import { translationsOf } from '@retro32/protocol/texts';
import { frameCount } from '@retro32/runtime';
import { type EntityPlan, type Problem, type Step, screenCenter } from './presets.ts';
import { type AssetKind, type AssetView, assetsOf, type EntityView, hasTransform2D, hasTransform3D, scenesOf } from './project-view.ts';
import { slugFor } from './script-model.ts';

/** The command layer's rule for an asset id. */
export const ASSET_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export type Grid = NonNullable<AssetView['grid']>;

/** The order the browser lists kinds in, and what each is called to a person (the project says `atlas`). */
export const KIND_ORDER: readonly AssetKind[] = ['atlas', 'texture', 'mesh', 'sound', 'script'];
export const ASSET_KIND_LABEL: Readonly<Record<AssetKind, { one: string; many: string }>> = {
  atlas: { one: 'Sprite sheet', many: 'Sprite sheets' },
  texture: { one: 'Texture', many: 'Textures' },
  mesh: { one: 'Mesh', many: 'Meshes' },
  sound: { one: 'Sound', many: 'Sounds' },
  script: { one: 'Script', many: 'Scripts' },
};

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

/** The recordings of what is said, in any language. A long game has thousands: they stand beside their lines, under Languages, and not among the assets. */
export function recordingsIn(project: RObject): Set<string> {
  const heard = new Set([...saidLines(project)].flatMap(({ step }) => step.voice ?? []));
  for (const t of translationsOf(project)) for (const { voice } of Object.values(t.lines)) if (voice !== undefined) heard.add(voice);
  return new Set(soundsOf(project).flatMap((s) => (s.group === 'voice' && heard.has(s.id) ? [s.id] : [])));
}

/**
 * Every place that names an asset, by the asset's id: the entities of all scenes, the prefabs, the characters and backgrounds of the story. What `but` has
 * is left out.
 */
export function assetUses(project: RObject, but: ReadonlySet<string> = new Set()): Map<string, AssetUse[]> {
  const out = new Map<string, AssetUse[]>();
  const add = (asset: string, use: AssetUse): void => {
    const list = out.get(asset) ?? [];
    list.push(use);
    out.set(asset, list);
  };
  const scan = (components: { [name: string]: unknown } | undefined, at: Omit<AssetUse, 'component' | 'field'>): void => {
    if (!components) return;
    for (const { component, field } of ASSET_FIELDS) {
      const c = components[component];
      const value = isObject(c) ? c[field] : undefined;
      if (typeof value === 'string') add(value, { ...at, component, field });
    }
  };
  for (const scene of scenesOf(project)) for (const e of scene.entities) scan(e.components, { who: e.name, scene: scene.id, entity: e.id });
  for (const p of prefabsOf(project)) scan(p.components, { who: `prefab ${p.name}`, prefab: p.id });
  // Where the entities have it is listed already, so that a press can select them.
  for (const { id } of soundsOf(project))
    for (const { who, pointer } of but.has(id) ? [] : soundUses(project, id)) {
      const field = pointer.split('/').at(-1) ?? '';
      if (pointer.includes('/SoundSource/on/')) {
        const [, , at, , index] = pointer.split('/');
        const scene = pointer.startsWith('/scenes/') ? scenesOf(project)[Number(at)] : undefined;
        const e = scene?.entities[Number(index)];
        add(id, { who: e?.name ?? who, component: 'SoundSource', field: `on ${field}`, ...(scene && e ? { scene: scene.id, entity: e.id } : {}) });
      } else if (!pointer.includes('/SoundSource/')) add(id, { who, component: pointer.startsWith('/scenes/') ? 'scene' : 'story', field });
    }
  for (const c of storyOf(project).characters ?? [])
    if (c.atlas !== undefined) add(c.atlas, { who: `the character ${c.name}`, component: 'story', field: 'atlas' });
  const seen = new Set<string>();
  for (const { step, dialogue } of everyStoryStep(project)) {
    if (step.type !== 'background' || step.atlas === undefined || seen.has(`${dialogue}/${step.atlas}`)) continue;
    seen.add(`${dialogue}/${step.atlas}`);
    add(step.atlas, { who: `the dialogue ${dialogue}`, component: 'story', field: 'background' });
  }
  for (const a of assetsOf(project, 'texture')) if (a.detail) add(a.detail.texture, { who: `the texture ${a.id}`, component: 'texture', field: 'detail' });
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

/** The project's assets grouped by kind, by id inside a group; a kind with no assets has no group. Recordings of what is said are left out. */
export function assetGroups(project: RObject, said: ReadonlySet<string> = recordingsIn(project)): AssetGroup[] {
  const uses = assetUses(project, said);
  return KIND_ORDER.map((kind) => ({
    kind,
    label: ASSET_KIND_LABEL[kind].many,
    entries: assetsOf(project, kind)
      .filter((asset) => !said.has(asset.id))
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

const KIND_SUFFIX: Readonly<Record<AssetKind, string>> = { atlas: 'sheet', texture: 'texture', mesh: 'mesh', sound: 'sound', script: 'script' };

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

/** What a person calls the groups of sounds, which the project says in one word. */
export const SOUND_GROUP_LABEL = { effects: 'Effects', music: 'Music', ambience: 'Ambience', voice: 'Voices', interface: 'Menus and buttons' } as const;

/** An asset of the kind `sound`, with what only sounds have. */
export const soundOf = (a: AssetView): SoundAsset => a as unknown as SoundAsset;

/** "0.35 s", "12 s", "2:05". */
export function lengthNote(seconds: number): string {
  if (seconds < 10) return `${Number(seconds.toFixed(seconds < 1 ? 2 : 1))} s`;
  const whole = Math.round(seconds);
  return whole < 60 ? `${whole} s` : `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The second line of an asset in the list: what it is made of. */
export function assetNote(a: AssetView, builtin?: Pick<BuiltinEntry, 'width' | 'height' | 'triangles'>): string {
  switch (a.kind) {
    case 'atlas': {
      const frames = frameCount(a);
      const clips = Object.keys(a.clips ?? {}).length;
      const size = a.grid ? ` of ${a.grid.cell[0]} × ${a.grid.cell[1]}` : '';
      return `${frames} frame${frames === 1 ? '' : 's'}${size}${clips > 0 ? `, ${clips} clip${clips === 1 ? '' : 's'}` : ''}`;
    }
    case 'texture':
      return [builtin ? sizeNote(builtin) : '', a.repeat === false ? 'does not repeat' : 'repeats'].filter((t) => t !== '').join(' · ');
    case 'mesh':
      return builtin ? sizeNote(builtin) : 'mesh';
    case 'sound': {
      const s = soundOf(a);
      return `${lengthNote(soundSeconds(s))} · ${SOUND_GROUP_LABEL[s.group ?? 'effects'].toLowerCase()}${loops(s) ? ', again and again' : ''}`;
    }
    default:
      return a.source;
  }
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

const BENDS =
  'This mesh bends with the bones of its figure, so it cannot stand alone. For one more of them, copy the figure in the scene; if there is none, bring its file in under another name.';

/**
 * The entity that "Add to scene" makes for an asset. A sprite sheet gives a sprite at the middle of the screen (in a 3D or a hybrid game a
 * sprite is part of the screen, not of the world) that plays `clip` or the sheet's first one, a mesh a mesh at the origin, a texture a cube painted with it, and a script an entity that runs it.
 * `look` is with which picture and on which sides a mesh is drawn (`lookOfMesh`).
 */
export function planNewEntity(project: RObject, asset: AssetView, clip?: string, look: JsonObject = {}): EntityPlan | Problem {
  const kind = kindOf(project);
  const first = clip ?? Object.keys(asset.clips ?? {})[0];
  const name = entityNameFor(asset);
  switch (asset.kind) {
    case 'atlas':
      return {
        name,
        components: {
          Transform2D: { position: screenCenter(project) },
          SpriteRenderer: { atlas: asset.id, ...(kind === '2d' ? {} : { space: 'screen' }) },
          ...(first !== undefined ? { SpriteAnimator: { clip: first } } : {}),
        },
      };
    case 'mesh':
      if (kind === '2d') return { problem: 'This is a 2D game, and meshes are drawn in 3D. Start a 3D or a 2D + 3D game to use one.' };
      if (asset.joints?.length) return { problem: BENDS };
      return { name, components: { Transform3D: { position: [0, 0, 0] }, MeshRenderer: { mesh: asset.id, ...look } } };
    case 'texture': {
      if (kind === '2d') return { problem: 'This is a 2D game, and textures are painted on meshes. Start a 3D or a 2D + 3D game to use one.' };
      const meshes = assetsOf(project, 'mesh');
      const mesh = meshes.find((m) => m.source === 'builtin:cube') ?? meshes[0];
      if (!mesh) return { problem: 'A texture is painted on a mesh. Add a mesh (a cube, say) in Assets first.' };
      return { name, components: { Transform3D: { position: [0, 0, 0] }, MeshRenderer: { mesh: mesh.id, texture: asset.id } } };
    }
    case 'sound': {
      // Heard from where it is. One that is over at once waits for a script or an animation, or it would only be heard when the scene begins.
      const source = { sound: asset.id, ...(loops(soundOf(asset)) ? {} : { playing: false }) };
      return {
        name,
        components: {
          ...(kind === '2d' ? { Transform2D: { position: screenCenter(project) } } : { Transform3D: { position: [0, 0, 0] } }),
          SoundSource: source,
        },
      };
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
/** What goes with another sheet when the palette that is worn is not one of it: the palette is taken off, because nobody could see it. */
export function lostPalette(project: RObject, now: unknown, patch: Json): JsonObject | undefined {
  if (!isObject(now) || typeof now.palette !== 'string' || !isObject(patch) || typeof patch.atlas !== 'string' || patch.palette !== undefined) return undefined;
  const next = assetsOf(project, 'atlas').find((a) => a.id === patch.atlas);
  return next?.palettes && Object.hasOwn(next.palettes, now.palette) ? undefined : { palette: null };
}

export function planUseOn(project: RObject, scene: string, entity: EntityView, asset: AssetView, clip?: string, look: JsonObject = {}): UsePlan | Problem {
  const patch = (component: string, value: JsonObject, replace = false): Step => ({
    method: 'component.set',
    params: { scene, entity: entity.id, name: component, value, ...(replace ? { replace: true } : {}) },
  });
  const kind = kindOf(project);
  // The animator plays the asked clip; one that starts with a clip the new sheet does not have gets the first it has, or goes.
  const animate = (): Step[] => {
    const cur = entity.components.SpriteAnimator;
    const has = (name: unknown): boolean =>
      typeof name === 'string' && (Object.hasOwn(asset.clips ?? {}, name) || (isObject(cur) && isObject(cur.clips) && Object.hasOwn(cur.clips, name)));
    if (clip === undefined && (!isObject(cur) || has(cur.clip))) return [];
    const next = clip ?? Object.keys(asset.clips ?? {})[0];
    return next !== undefined
      ? [patch('SpriteAnimator', { clip: next }, !isObject(cur))]
      : [{ method: 'component.remove', params: { scene, entity: entity.id, name: 'SpriteAnimator' } }];
  };
  switch (asset.kind) {
    case 'atlas': {
      const cur = entity.components.SpriteRenderer;
      if (isObject(cur)) {
        const frame: JsonObject = typeof cur.frame === 'number' && cur.frame >= frameCount(asset) ? { frame: 0 } : {};
        return { steps: [patch('SpriteRenderer', { atlas: asset.id, ...frame, ...lostPalette(project, cur, { atlas: asset.id }) }), ...animate()] };
      }
      if (hasTransform3D(entity))
        return { problem: `${entity.name} is placed in 3D, and a sprite needs a 2D position. Pick another entity, or use Add to scene.` };
      const steps: Step[] = [];
      if (!hasTransform2D(entity)) steps.push(patch('Transform2D', { position: screenCenter(project) }, true));
      steps.push(patch('SpriteRenderer', { atlas: asset.id, ...(kind === '2d' ? {} : { space: 'screen' }) }, true), ...animate());
      return { steps };
    }
    case 'mesh': {
      if (asset.joints?.length) return { problem: BENDS };
      if (isObject(entity.components.MeshRenderer)) return { steps: [patch('MeshRenderer', { mesh: asset.id, ...look })] };
      if (hasTransform2D(entity))
        return { problem: `${entity.name} is placed in 2D, and a mesh needs a 3D position. Pick another entity, or use Add to scene.` };
      const steps: Step[] = [];
      if (!hasTransform3D(entity)) steps.push(patch('Transform3D', { position: [0, 0, 0] }, true));
      steps.push(patch('MeshRenderer', { mesh: asset.id, ...look }, true));
      return { steps };
    }
    case 'texture':
      if (!isObject(entity.components.MeshRenderer))
        return { problem: `A texture is painted on a mesh, and ${entity.name} has none. Pick an entity with a mesh, or use Add to scene.` };
      return { steps: [patch('MeshRenderer', { texture: asset.id })] };
    case 'sound': {
      const has = isObject(entity.components.SoundSource);
      return { steps: [patch('SoundSource', { sound: asset.id, ...(has || loops(soundOf(asset)) ? {} : { playing: false }) }, !has)] };
    }
    default:
      return { steps: [patch('Script', { script: asset.id }, !isObject(entity.components.Script))] };
  }
}
