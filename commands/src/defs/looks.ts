/** How scenes look, how the game comes into them, and particles. */
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import type { Json, JsonObject, RObject } from '../json.ts';
import { LOOKS, PARTICLE_PRESETS, particlePreset, particlesOf, placeOf } from '../looks.ts';
import type { Context } from '../types.ts';
import { ASSET_ID, appendTo, ENTITY_ID, findEntity, findScene, list, mergePatch, NAME, needTx, obj, SCENE_ID, str } from './util.ts';

const PARTICLES = 'builtin:particles';

export const lookList = defineCommand({
  name: 'look.list',
  title: 'List the looks and the particles',
  description:
    'The looks that come with the engine (look.set gives one to the project or to a scene) and the particles that are ready to use (particles.add puts them into a scene).',
  scope: 'read',
  noProject: true,
  params: S.obj({}),
  result: S.obj({
    looks: S.arr(S.obj({ id: S.str(), title: S.str(), description: S.str() })),
    particles: S.arr(S.obj({ id: S.str(), title: S.str(), description: S.str(), weather: S.bool() })),
  }),
  handler: () => ({
    looks: LOOKS.map((l) => ({ ...l })),
    particles: PARTICLE_PRESETS.map(({ id, title, description, weather }) => ({ id, title, description, weather: weather === true })),
  }),
});

/** Merges a patch into a part of the project, and takes the part away when nothing is left of it or the patch is null. */
function patchPart(ctx: Context, holder: string, key: string, patch: JsonObject | null, afresh = false): void {
  const tx = needTx(ctx);
  const at = `${holder}/${key}`;
  const there = obj(obj(tx.get(holder))?.[key]);
  if (patch === null || afresh) {
    if (there) tx.remove(at);
    if (patch === null) return;
  }
  if (!there || afresh) tx.set(at, {});
  mergePatch(tx, at, obj(tx.get(at)), patch);
  if (Object.keys(obj(tx.get(at)) ?? {}).length === 0) tx.remove(at);
}

export const lookSet = defineCommand<{ scene?: string; look?: JsonObject | null; fade?: JsonObject | null; light?: string | null; wet?: JsonObject | null }>({
  name: 'look.set',
  title: 'Change how a scene looks',
  description:
    'Changes how the pictures of a scene look, or, without `scene`, those of every scene that does not say anything else. Nothing of it changes how the game plays. ' +
    `\`look\` is a merge patch with a \`preset\` (${LOOKS.map((l) => `"${l.id}": ${l.description.toLowerCase().replace(/\.$/, '')}`).join('; ')}) and single parts that can be set alone: ` +
    'output, lines, textures, antialias, lighting, shadows, fog, vertexSnap, affine, colorBits, dither, palette, glow, grain, vignette (project.schema with part "look" describes them). ' +
    'A patch with a preset begins anew: what was set before is gone. `fade` is how the game comes into a scene: {"seconds":1,"color":"#000000"}. ' +
    '`light`, only with `scene`, is what is left of a 2D picture where no lamp shines: "#202840" is a night, and an entity with {"Light":{"kind":"lamp","range":80}} makes a light in it. ' +
    '`wet`, only with `scene`, is a ground after rain in a 3D scene, which mirrors what stands on it: {"height":0,"strength":0.6,"puddles":0.4,"streaks":0.5,"ripples":0.2}. null takes any of the four away.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    {},
    {
      scene: SCENE_ID,
      look: S.oneOf(S.free('A merge patch for the look.'), { type: 'null' }),
      fade: S.oneOf(S.free('seconds and color.'), { type: 'null' }),
      light: S.oneOf(S.str({ min: 7, max: 9, description: 'A colour such as #202840.' }), { type: 'null' }),
      wet: S.oneOf(S.free('height, strength, puddles, streaks and ripples.'), { type: 'null' }),
    },
  ),
  result: S.obj({}, { look: S.free('The look of the scene or the project now, as it is written there.') }),
  examples: [
    { title: 'A level as on a PS1', params: { scene: 'main', look: { preset: 'ps1' } } },
    { title: 'Modern, but with the grain of an old film', params: { look: { preset: 'modern', grain: 0.15 } } },
    { title: 'Night', params: { scene: 'main', light: '#202840' } },
    { title: 'A street after rain', params: { scene: 'main', wet: { puddles: 0.5 } } },
  ],
  handler: (ctx, p) => {
    if (p.look === undefined && p.fade === undefined && p.light === undefined && p.wet === undefined)
      throw new CommandError('INVALID_PARAMS', 'give `look`, `fade`, `light` or `wet` (look.list shows the looks there are)');
    if (p.light !== undefined && p.scene === undefined) throw new CommandError('INVALID_PARAMS', '`light` belongs to a scene: give `scene`');
    if (p.wet !== undefined && p.scene === undefined) throw new CommandError('INVALID_PARAMS', '`wet` belongs to a scene: give `scene`');
    const holder = p.scene === undefined ? '/settings' : `/scenes/${findScene(ctx.project, p.scene).index}`;
    if (p.look !== undefined) patchPart(ctx, holder, 'look', p.look, typeof p.look?.preset === 'string');
    if (p.fade !== undefined) patchPart(ctx, holder, 'fade', p.fade);
    if (p.light !== undefined) patchPart(ctx, holder, 'environment', { light: p.light });
    if (p.wet !== undefined) patchPart(ctx, holder, 'environment', { wet: p.wet });
    ctx.describe(p.scene === undefined ? 'change how the game looks' : `change how "${p.scene}" looks`);
    const now = obj(obj(needTx(ctx).get(holder))?.look);
    const result: JsonObject = {};
    if (now) result.look = now as unknown as Json;
    return result;
  },
});

/** The sheet with the pictures of particles: the one that the project has, or a new one. */
function particleSheet(ctx: Context): string {
  const assets = list(ctx.project.assets).map(obj);
  const there = assets.find((a) => a?.kind === 'atlas' && a.source === PARTICLES);
  if (there) return str(there.id) as string;
  for (let n = 1; ; n++) {
    const id = n === 1 ? 'particles' : `particles-${n}`;
    if (assets.some((a) => a?.id === id)) continue;
    appendTo(needTx(ctx), 'assets', { id, kind: 'atlas', source: PARTICLES, grid: { cell: [16, 16], columns: 8, frames: 8 } });
    return id;
  }
}

const pictureOf = (project: RObject): [number, number] => {
  const r = obj(obj(project.settings)?.render2d);
  return [Number(r?.virtualWidth ?? 320), Number(r?.virtualHeight ?? 224)];
};

export const particlesAdd = defineCommand<{
  scene: string;
  kind: string;
  in?: '2d' | '3d';
  position?: number[];
  name?: string;
  parent?: number;
  change?: JsonObject;
}>({
  name: 'particles.add',
  title: 'Add particles to a scene',
  description:
    'Puts an entity with a ParticleEmitter into a scene, ready to be seen, and returns its id. ' +
    `\`kind\`: ${PARTICLE_PRESETS.map((k) => `${k.id} (${k.description.toLowerCase().replace(/\.$/, '')})`).join('; ')}. ` +
    'Without `position` weather is put over the whole picture and everything else in its middle; with `parent` it is where that entity is and goes with it. ' +
    '`change` is a merge patch for the component, for example {"rate":60,"color":"#80ff80"}; afterwards component.update changes it like any other. ' +
    'A script can stop it and let go of some at once: `entity.particles.playing = false`, `entity.burst(20)`.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { scene: SCENE_ID, kind: S.enums(PARTICLE_PRESETS.map((p) => p.id)) },
    {
      in: S.enums(['2d', '3d'], 'Whether they fly in the 2D or in the 3D world of a hybrid game. Default: that of the parent, or 3d when the project has it.'),
      position: S.arr(S.num(), { min: 2, max: 3, description: 'Two numbers in 2D (pixels), three in 3D (metres).' }),
      name: NAME,
      parent: ENTITY_ID,
      change: S.free('A merge patch for the ParticleEmitter.'),
    },
  ),
  result: S.obj({ id: ENTITY_ID, scene: SCENE_ID, atlas: ASSET_ID }),
  examples: [
    { title: 'Snow over the whole picture', params: { scene: 'main', kind: 'snow' } },
    { title: 'A camp fire', params: { scene: 'main', kind: 'fire', position: [120, 180] } },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, scene } = findScene(ctx.project, p.scene);
    const preset = particlePreset(p.kind);
    if (!preset) throw new CommandError('NOT_FOUND', `there are no particles "${p.kind}"`);
    const above = p.parent === undefined ? undefined : obj(findEntity(scene, p.parent).entity.components);
    const kind = ctx.project.kind;
    let flat = p.in === undefined ? kind === '2d' : p.in === '2d';
    if (above) flat = above.Transform2D !== undefined;
    if (above && above.Transform2D === undefined && above.Transform3D === undefined)
      throw new CommandError('INVALID_STATE', `entity ${p.parent} has no place in the scene (no Transform2D or Transform3D)`);
    if ((flat && kind === '3d') || (!flat && kind === '2d'))
      throw new CommandError('INVALID_PARAMS', `a ${String(kind)} project has no ${flat ? '2D' : '3D'} world`);
    const count = flat ? 2 : 3;
    if (p.position && p.position.length !== count) throw new CommandError('INVALID_PARAMS', `\`position\` needs ${count} numbers here`);
    const picture = pictureOf(ctx.project);
    const position = p.position ?? (above ? new Array<number>(count).fill(0) : placeOf(preset, flat, picture));
    const atlas = particleSheet(ctx);
    const id = tx.allocEntityId(p.scene);
    const name = p.name ?? preset.title;
    const at = tx.insert(`/scenes/${index}/entities/-`, {
      id,
      name,
      ...(p.parent === undefined ? {} : { parent: p.parent }),
      components: {
        [flat ? 'Transform2D' : 'Transform3D']: { position },
        ParticleEmitter: { ...particlesOf(preset, atlas, flat, picture), ...(flat ? { layer: 5 } : {}) },
      },
    });
    if (p.change) {
      const pointer = `/scenes/${index}/entities/${at}/components/ParticleEmitter`;
      mergePatch(tx, pointer, obj(tx.get(pointer)), p.change);
    }
    ctx.describe(`add ${preset.title.toLowerCase()} to "${p.scene}"`);
    return { id, scene: p.scene, atlas };
  },
});

export const lookCommands = [lookList, lookSet, particlesAdd];
