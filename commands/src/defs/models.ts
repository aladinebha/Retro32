/** Figures and things out of Blender and other programs: a glTF file becomes meshes, pictures, bones and clips of the project, and can be brought in again. */
import type { Figure, FigureThing } from '@retro32/importers';
import { base64OfBytes, bytesOfBase64, cleanPng, MODEL_LIMITS, PICTURE_LIMITS, PngError } from '@retro32/runtime';
import { PERSON } from '../bodies.ts';
import { type Clip, type Limb, limbsOf, movesOf } from '../characters.ts';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { modelFileFrom } from '../given.ts';
import { type Came, cameOf, clipOf, extrasOf, isAsItCame, type Look, markOf, rolesOf, sameSize, sameTurn, slugsOf } from '../imported.ts';
import { isRObject, type Json, type JsonObject, type RObject } from '../json.ts';
import { isModelFile } from '../models.ts';
import { isPictureFile, PROJECT_PIXELS, palettePixels, pixelCount, tooManyPixels } from '../pictures.ts';
import type { Context } from '../types.ts';
import { WALKER_SCRIPT } from '../walker.ts';
import { BLEND, followed } from './bodies.ts';
import { stored } from './movements.ts';
import { addEntity, PLACE, transformOf } from './skeletons.ts';
import {
  ASSET_ID,
  appendTo,
  broughtScript,
  descendants,
  entityPointer,
  everyComponents,
  findEntity,
  findScene,
  list,
  mustDraw,
  NAME,
  needTx,
  obj,
  SCENE_ID,
  str,
} from './util.ts';

/** Bytes of a file that is brought in, and of all that come with it. */
const FILE_BYTES = 67_108_864;
/** Clips that one player has at most. */
const MOST_CLIPS = 64;
const BASE64 = (description: string) => S.str({ min: 1, max: Math.ceil(FILE_BYTES / 3) * 4, description });
const FILE_NAME = S.str({
  min: 1,
  max: 128,
  description: 'What the file is called: "fox.glb". The project remembers it, to say later where the figure came from.',
});
const NAMES = (description: string) => S.arr(S.str({ min: 1, max: 128 }), { max: 512, description });

const rounded = (n: number): number => Number(n.toFixed(4)) + 0;

interface ImportParams {
  id: string;
  file?: string;
  data: string;
  beside?: Record<string, string>;
  pictures?: Record<string, string>;
  replace?: boolean;
  take?: string[];
  scene?: string;
  name?: string;
  position?: [number, number, number];
  facing?: number;
  height?: number;
  turn?: boolean;
  travel?: boolean;
  clips?: string[];
  player?: boolean;
  camera?: boolean;
}
/** What only counts when a file comes for the first time. */
const FIRST_ONLY = ['scene', 'name', 'position', 'facing', 'height', 'turn', 'travel', 'player', 'camera'] as const;

function decoded(text: string, what: string): Uint8Array {
  const bytes = bytesOfBase64(text);
  if (!bytes) throw new CommandError('INVALID_PARAMS', `${what} is not base64 text (letters, digits, "+" and "/", with "=" at the end, and nothing around it)`);
  return bytes;
}

/** The names that everything of a figure gets in the project. */
interface Named {
  figure: Figure;
  parts: { source: string; id: string; look: Look; name: string }[];
  pictures: { source: string; id: string; name: string }[];
  clips: string[];
}

function namesOf(group: string, figure: Figure): Named {
  const slugs = (names: readonly string[], otherwise: string) => slugsOf(names, otherwise);
  const pictures = slugs(
    figure.pictures.map((p) => p.name),
    'picture',
  ).map((name) => ({ name, source: `assets/${group}/${name}.png`, id: idFor(group, name) }));
  const parts = slugs(
    figure.parts.map((p) => p.name),
    'mesh',
  ).map((slug, i) => {
    const { name, picture, doubleSided, unlit } = figure.parts[i] as Figure['parts'][number];
    const source = pictures[picture ?? -1]?.source;
    return {
      name,
      source: `assets/${group}/${slug}.glb`,
      id: figure.parts.length === 1 ? group : idFor(group, slug),
      look: { ...(source === undefined ? {} : { picture: source }), ...(doubleSided ? { doubleSided } : {}), ...(unlit ? { unlit } : {}) },
    };
  });
  return {
    figure,
    parts,
    pictures,
    clips: slugs(
      figure.clips.map((c) => c.name),
      'movement',
    ),
  };
}
const idFor = (group: string, name: string): string => `${group.slice(0, 63 - Math.min(name.length, 40))}-${name}`.slice(0, 64);

const assetsOf = (ctx: Context): RObject[] => list(ctx.project.assets).flatMap((a) => (isRObject(a) ? [a] : []));
const assetBy = (ctx: Context, source: string): RObject | undefined => assetsOf(ctx).find((a) => a.source === source);
const assetPointer = (ctx: Context, id: unknown): string => `/assets/${list(ctx.project.assets).findIndex((a) => obj(a)?.id === id)}`;

function freeId(ctx: Context, wanted: string): string {
  const taken = new Set(assetsOf(ctx).map((a) => a.id));
  let id = wanted;
  for (let n = 2; taken.has(id); n++) id = `${wanted.slice(0, 60)}-${n}`;
  return id;
}

/** Puts the picture of a figure into the project, as a PNG file with nothing in it but the picture. */
function writePicture(ctx: Context, named: Named, i: number, given: Record<string, string> | undefined, file: string): string {
  const { source, name } = named.pictures[i] as Named['pictures'][number];
  const own = given?.[String(i)];
  const bytes = own === undefined ? (named.figure.pictures[i] as Figure['pictures'][number]).bytes : decoded(own, `picture ${i}`);
  if (bytes[0] === 0xff && bytes[1] === 0xd8)
    throw new CommandError(
      'NOT_SUPPORTED',
      `the picture "${name}" in the file is a JPEG, and a project holds PNG pictures: bring the file in with the editor, which turns it into one, choose PNG where the file is made (in Blender: Images "Automatic", with PNG pictures), or give it in \`pictures\` as {"${i}": <PNG as base64>}`,
    );
  try {
    const { bytes: clean, picture } = cleanPng(bytes);
    const pixels =
      pixelCount(
        ctx.files,
        [...ctx.files.keys()].filter((p) => p !== source && isPictureFile(p)),
      ) +
      palettePixels(ctx.project, ctx.files) +
      picture.width * picture.height;
    if (pixels > PROJECT_PIXELS) throw new CommandError('LIMIT_EXCEEDED', `with this picture ${tooManyPixels(pixels)}`);
    needTx(ctx).writeFile(source, clean);
    return markOf(clean);
  } catch (e) {
    if (!(e instanceof PngError)) throw e;
    throw new CommandError(
      'INVALID_PARAMS',
      `the picture "${name}" in ${file} cannot be used: ${e.message} A picture has at most ${PICTURE_LIMITS.side} by ${PICTURE_LIMITS.side} pixels.`,
    );
  }
}

const rendererOf = (ctx: Context, mesh: string, look: Look): JsonObject => {
  const texture = look.picture === undefined ? undefined : str(assetBy(ctx, look.picture)?.id);
  return {
    mesh,
    ...(texture !== undefined ? { texture } : {}),
    ...(look.doubleSided ? { doubleSided: true } : {}),
    ...(look.unlit ? { unlit: true } : {}),
  };
};

const placeJson = (t: Pick<FigureThing, 'position' | 'rotation' | 'scale'>): JsonObject => {
  const six = (v: readonly number[]): number[] => v.map((n) => Number(n.toFixed(6)) + 0);
  const [p, r, s] = [six(t.position), six(t.rotation), six(t.scale)];
  return { position: p, ...(sameTurn(r, [0, 0, 0, 1]) ? {} : { rotation: r }), ...(s.every((v) => v === 1) ? {} : { scale: s }) };
};
const thingJson = (t: FigureThing): JsonObject => ({ Transform3D: placeJson(t), ...(t.bone ? { Bone: t.tip ? { tip: t.tip } : {} } : {}) });

/** The movements to take: all, or those that were asked for, by what the file or the project calls them. */
function chosen(named: Named, wanted: readonly string[] | undefined, room: number, file: string): Set<string> {
  const { figure, clips } = named;
  if (wanted) {
    const out = new Set<string>();
    for (const w of wanted) {
      const i = clips.findIndex((c, k) => c === w || figure.clips[k]?.name === w);
      if (i < 0)
        throw new CommandError('NOT_FOUND', `${file} has no movement "${w}"; ${clips.length > 0 ? `it has: ${clips.join(', ')}` : 'it has none'}`, {
          clips: clips.slice(0, 200),
        });
      out.add(clips[i] as string);
    }
    if (out.size > room) throw new CommandError('LIMIT_EXCEEDED', `a figure has at most ${MOST_CLIPS} movements`);
    return out;
  }
  if (clips.length > room)
    throw new CommandError(
      'LIMIT_EXCEEDED',
      `${file} has ${clips.length} movements, and a figure has at most ${MOST_CLIPS}: say in \`clips\` which ones you need. It has: ${clips.join(', ')}`,
      { clips: clips.slice(0, 200) },
    );
  return new Set(clips);
}

const RESULT = S.obj(
  {
    id: S.str(),
    meshes: S.arr(S.str(), { description: 'The mesh assets.' }),
    textures: S.arr(S.str(), { description: 'The texture assets.' }),
    clips: S.arr(S.str(), { description: 'The movements that are in the file, by the names that they have in the project.' }),
    notes: S.arr(S.str(), { description: 'What was left out or changed, as sentences.' }),
    height: S.num(undefined, undefined, 'How high it is now, in metres.'),
    triangles: S.int(0),
  },
  {
    entity: S.int(1, undefined, 'The figure in the scene.'),
    bones: S.int(0, undefined, 'How many bones it has.'),
    script: S.str({ description: 'The file of the script that chooses the movements of a `player`.' }),
    figures: S.int(0, undefined, 'With `replace`: how many figures in the scenes were changed.'),
    replaced: NAMES('With `replace`: movements and pictures that are now as in the file.'),
    added: NAMES('With `replace`: what the file has now and did not have before: bones, meshes, pictures, movements.'),
    kept: NAMES('With `replace`: movements and pictures that were changed here, so they stay as they are. Name them in `take` to have those of the file.'),
    gone: NAMES('With `replace`: bones and movements that the file does not have any more; they stay in the project.'),
    away: NAMES('With `replace`: movements of the file that were not taken before, or were deleted here; they stay away unless `take` names them.'),
    removed: NAMES('With `replace`: meshes and pictures that the file does not have any more, and that are gone now.'),
  },
);

export const modelImport = defineCommand<ImportParams>({
  name: 'model.import',
  title: 'Bring in a figure or a thing from Blender',
  description:
    'Brings a glTF 2.0 file (`.glb`, or `.gltf` with the files that it names) into a 3D game: meshes as model files of the project, pictures as textures, and for a figure its bones as entities and its movements as clips of an AnimationPlayer. ' +
    'Everything about it can then be changed like what is made here: things hang from its bones (skeleton.attach), and animation3D.* changes its movements. ' +
    `It reads meshes of triangles (at most ${MODEL_LIMITS.triangles} triangles), up to ${MODEL_LIMITS.bones} bones for a mesh, the colour and the PNG picture of a material, and movements of place, turn and size; \`notes\` says what was left out, and an error what cannot be read (compressed meshes, for example). ` +
    'With `player` the player moves it, as with character.create: the movements for standing, walking, running, jumping and falling are found by their names. ' +
    'With `replace` a changed file is brought in again, in the place of the one with that `id`: meshes are always those of the new file. Movements and pictures that were changed here stay (`kept`), as do sizes, turned bones, things that hang from bones, events, colours and movements made here. A dry run says what would happen.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    {
      id: { ...ASSET_ID, description: 'What the figure is called in the project: its files are in assets/<id>/, and its assets are called after it.' },
      data: BASE64('The file as base64 text.'),
    },
    {
      file: FILE_NAME,
      beside: S.obj(
        {},
        {},
        { additional: BASE64('The file as base64 text.'), description: 'For a .gltf file: the files that it names, by their names ({"fox.bin": …}).' },
      ),
      pictures: S.obj(
        {},
        {},
        {
          additional: BASE64('A PNG file as base64 text.'),
          description: 'PNG pictures to use instead of those in the file, by their number in it from 0: for pictures that are JPEG or too large.',
        },
      ),
      replace: S.bool('Brings the file in again, in the place of the figure with this id.'),
      take: NAMES('With `replace`: movements and pictures that shall be as in the file, although they were changed or deleted here.'),
      scene: { ...SCENE_ID, description: 'The scene that it is put into. Left out, only its meshes and pictures come into the project.' },
      name: { ...NAME, description: 'What the entity is called; default the id.' },
      position: { ...PLACE, description: 'Where its feet are; default [0, 0, 0].' },
      facing: S.num(-3600, 3600, 'Degrees about the vertical: 0 (the default) looks to -z, away from the usual camera, and 180 looks into it.'),
      height: S.num(0.01, 1000, 'How high it is, in metres; default as in the file, or 1.7 for a figure that is smaller than 5 cm or larger than 20 m there.'),
      turn: S.bool('Whether it is turned round: glTF figures look towards +z, and those of retro32 towards -z. Default true for what has bones or movements.'),
      travel: S.bool('Keeps the way that a movement goes over the ground. Default false: it walks on the spot, because in a game the controller moves it.'),
      clips: NAMES(`Only these movements; default all. A figure has at most ${MOST_CLIPS}.`),
      player: S.bool('Whether the player moves it; default false.'),
      camera: S.bool('Whether the camera of the scene follows it, from behind and above; default false.'),
    },
  ),
  result: RESULT,
  handler: async (ctx, p) => {
    const { GltfError, figureOf, modelFileOf, openGltf } = await import('@retro32/importers');
    const group = p.id;
    const came = new Map<string, Came>();
    for (const a of assetsOf(ctx)) {
      const source = String(a.source);
      const bytes = ctx.files.get(source);
      if (a.kind === 'mesh' && source.startsWith(`assets/${group}/`) && isModelFile(source) && bytes instanceof Uint8Array)
        came.set(source, cameOf(openGltf(bytes)));
    }
    const first = [...came.keys()][0];
    const how = first === undefined ? undefined : obj(assetBy(ctx, first)?.imported);
    if (p.replace && !how)
      throw new CommandError('NOT_FOUND', `nothing with the id "${group}" was brought in from a model file, so there is nothing to replace`);
    if (!p.replace && ([...ctx.files.keys()].some((f) => f.startsWith(`assets/${group}/`)) || assetsOf(ctx).some((a) => a.id === group)))
      throw new CommandError(
        'INVALID_STATE',
        `"${group}" is already in the project: ${how ? 'give `replace`: true to bring the file in again, or ' : ''}choose another id`,
      );
    if (p.replace) {
      const wrong = FIRST_ONLY.find((k) => p[k] !== undefined);
      if (wrong)
        throw new CommandError(
          'INVALID_PARAMS',
          `\`${wrong}\` is not for a file that is brought in again: it stays as it was brought in, and entity.* and component.* change it in the scene`,
        );
    } else if (p.take) throw new CommandError('INVALID_PARAMS', '`take` is for `replace`');
    if (p.scene === undefined) {
      const wrong = (['name', 'position', 'facing', 'player', 'camera'] as const).find((k) => p[k] !== undefined);
      if (wrong) throw new CommandError('INVALID_PARAMS', `\`${wrong}\` needs a \`scene\` to put it into`);
    } else mustDraw(ctx, '3d', 'models are drawn in 3D');

    const file = p.file ?? str(how?.file) ?? `${group}.glb`;
    const beside = new Map(Object.entries(p.beside ?? {}).map(([name, text]) => [name, decoded(text, `\`beside\`: ${name}`)]));
    const data = decoded(p.data, '`data`');
    /** The figure in the file; things that `rest` names stand there. */
    const read = (rest?: ReadonlyMap<string, FigureThing>): Figure => {
      try {
        return figureOf(
          openGltf(data, beside),
          how
            ? { size: Number(how.size ?? 1), turn: how.turn === true, travel: how.travel === true, ...(rest ? { rest } : {}) }
            : {
                ...(p.height !== undefined ? { height: p.height } : {}),
                ...(p.turn !== undefined ? { turn: p.turn } : {}),
                ...(p.travel !== undefined ? { travel: p.travel } : {}),
              },
          beside,
        );
      } catch (e) {
        if (e instanceof GltfError) throw new CommandError('INVALID_PARAMS', `${file} cannot be brought in: ${e.message}`);
        throw e;
      }
    };
    const writeParts = (named: Named): void => {
      const { figure } = named;
      const imported = { file, size: figure.size, ...(figure.turned ? { turn: true } : {}), ...((how ? how.travel : p.travel) ? { travel: true } : {}) };
      named.parts.forEach(({ source, id, look, name }, i) => {
        const part = figure.parts[i] as Figure['parts'][number];
        const bytes = modelFileOf(part.mesh, part.bones, name, figure.things, extrasOf({ movements: named.clips, look }));
        if (bytes.length > MODEL_LIMITS.bytes)
          throw new CommandError(
            'LIMIT_EXCEEDED',
            `the mesh "${name}" takes ${bytes.length} bytes, and a model file has at most ${MODEL_LIMITS.bytes}: make it simpler (in Blender: Decimate)`,
          );
        needTx(ctx).writeFile(source, bytes);
        const there = assetBy(ctx, source);
        const asset: JsonObject = {
          id: str(there?.id) ?? freeId(ctx, id),
          kind: 'mesh',
          source,
          ...(part.bones.length > 0 ? { joints: part.bones } : {}),
          imported,
        };
        if (there) needTx(ctx).set(assetPointer(ctx, there.id), asset);
        else appendTo(needTx(ctx), 'assets', asset);
      });
    };
    const addPicture = (named: Named, i: number): void => {
      const { source, id } = named.pictures[i] as Named['pictures'][number];
      const hash = writePicture(ctx, named, i, p.pictures, file);
      const there = assetBy(ctx, source);
      if (there) needTx(ctx).set(`${assetPointer(ctx, there.id)}/imported`, { file, hash });
      else {
        const { repeat } = named.figure.pictures[i] as Figure['pictures'][number];
        appendTo(needTx(ctx), 'assets', { id: freeId(ctx, id), kind: 'texture', source, ...(repeat ? {} : { repeat }), imported: { file, hash } });
      }
    };
    const view = (named: Named): JsonObject & { notes: string[] } => ({
      id: group,
      meshes: named.parts.map((x) => String(assetBy(ctx, x.source)?.id)),
      textures: named.pictures.flatMap((x) => str(assetBy(ctx, x.source)?.id) ?? []),
      clips: named.clips,
      notes: [...named.figure.notes],
      height: named.figure.height.is,
      triangles: named.figure.triangles,
      ...(named.figure.things.some((t) => t.bone) ? { bones: named.figure.things.filter((t) => t.bone).length } : {}),
    });

    if (!how) {
      const named = namesOf(group, read());
      const wanted = chosen(named, p.clips, MOST_CLIPS, file);
      named.pictures.forEach((_, i) => {
        addPicture(named, i);
      });
      writeParts(named);
      const result = view(named);
      ctx.describe(`bring in "${group}" from ${file}`);
      if (p.scene === undefined) {
        if (wanted.size > 0) result.notes.push('Its bones and movements come with a figure in a scene: say which `scene` it is put into.');
        return result;
      }
      return { ...result, ...putInto(ctx, { ...p, scene: p.scene }, named, wanted) };
    }

    return again(ctx, { group, came, read, take: new Set(p.take), ...(p.clips ? { only: p.clips } : {}), file, writeParts, addPicture, view });
  },
});

/** The clips of a figure as its player holds them. */
const clipsJson = (clips: readonly [string, Clip][]): JsonObject => Object.fromEntries(clips.map(([name, c]) => [name, stored(c)]));

/** Puts a figure that has just come into a scene: the thing itself, what moves in it, and its meshes. */
function putInto(ctx: Context, p: ImportParams & { scene: string }, named: Named, wanted: ReadonlySet<string>): JsonObject {
  const { figure, parts } = named;
  const { index: sceneIndex } = findScene(ctx.project, p.scene);
  const place = { sceneId: p.scene, sceneIndex };
  const clips = named.clips.flatMap((name, i): [string, Clip][] => (wanted.has(name) ? [[name, clipOf(figure.clips[i] as Figure['clips'][number])]] : []));
  const roles = rolesOf(clips.map(([name]) => name));
  // Without one that says so, the first that goes on and on and is no other of them is how it stands.
  const others = new Set(Object.values(roles));
  const stands = roles.idle ?? clips.find(([name, c]) => c.loop !== false && !others.has(name))?.[0];
  if (stands !== undefined) roles.idle = stands;
  const components: JsonObject = {
    Transform3D: transformOf({ ...(p.position ? { position: p.position } : {}), degrees: [0, p.facing ?? 0, 0] }),
    ...(clips.length > 0 ? { AnimationPlayer: { clip: roles.idle ?? clips[0]?.[0] ?? '', blend: BLEND, clips: clipsJson(clips) } } : {}),
  };
  const meshOf = (i: number): JsonObject =>
    rendererOf(ctx, String(assetBy(ctx, (parts[i] as Named['parts'][number]).source)?.id), (parts[i] as Named['parts'][number]).look);
  const alone = figure.things.length === 0 && parts.length === 1;
  if (alone) components.MeshRenderer = meshOf(0);
  let script: string | undefined;
  if (p.player) {
    const player = playerOf(ctx, figure, named, roles);
    Object.assign(components, player.components);
    script = player.script;
  }
  const id = addEntity(needTx(ctx), place, p.name ?? p.id, undefined, components);
  if (!alone) {
    const ids: number[] = [];
    for (const t of figure.things) ids.push(addEntity(needTx(ctx), place, t.name, ids[t.parent] ?? id, thingJson(t)));
    figure.parts.forEach((part, i) => {
      addEntity(needTx(ctx), place, part.name, ids[part.thing] ?? id, { Transform3D: { position: [0, 0, 0] }, MeshRenderer: meshOf(i) });
    });
  }
  if (p.camera) followed(ctx, sceneIndex, p.scene, id, figure.height.is);
  return { entity: id, ...(script !== undefined ? { script } : {}) };
}

/** What makes the player move a figure: a box to collide with, a controller, and the script that chooses among its movements. */
function playerOf(ctx: Context, figure: Figure, named: Named, roles: ReturnType<typeof rolesOf>): { components: JsonObject; script?: string } {
  const [min, max] = [figure.box.min as [number, number, number], figure.box.max as [number, number, number]];
  const height = Math.max(max[1] - min[1], 0.05);
  // Arms that are stretched out do not count: whoever walks through a door lets them hang.
  const side = Math.min(Math.max(Math.min(max[0] - min[0], max[2] - min[2]), height * 0.2), height);
  const size = height / PERSON.height;
  const paceOf = (clip: string | undefined, otherwise: number): number => {
    const pace = clip === undefined ? undefined : figure.clips[named.clips.indexOf(clip)]?.pace;
    return Math.min(Math.max(rounded(pace ?? otherwise * size), 0.1), 20);
  };
  const [walk, run] = [paceOf(roles.walk, PERSON.speeds.walk), paceOf(roles.run, PERSON.speeds.run)];
  const components: JsonObject = {
    Collider3D: { shape: 'box', size: [side, height, side].map(rounded), offset: [0, rounded(min[1] + height / 2), 0] },
    CharacterController3D: {
      speed: roles.run === undefined && roles.walk !== undefined ? rounded(walk * 1.5) : Math.max(run, walk),
      acceleration: 30,
      jumpSpeed: 7.5,
      gravity: 18,
      maxFallSpeed: 20,
      turnSpeed: 12,
      coyoteTime: 0.1,
      stepHeight: rounded(0.3 * size),
    },
    Tags: ['player'],
  };
  if (named.clips.length === 0) return { components };
  const { id, path } = broughtScript(ctx, 'walker', WALKER_SCRIPT);
  const other = Object.fromEntries(Object.entries(roles).filter(([role, clip]) => role !== clip));
  components.Script = { script: id, props: { walkSpeed: walk, runSpeed: Math.max(run, rounded(walk * 1.1)), ...other } };
  return { components, script: path };
}

// -- once more --------------------------------------------------------------------------------------------

interface Again {
  group: string;
  /** What the model files of the project say, by their paths. */
  came: ReadonlyMap<string, Came>;
  read(rest?: ReadonlyMap<string, FigureThing>): Figure;
  take: ReadonlySet<string>;
  only?: string[];
  file: string;
  writeParts(named: Named): void;
  addPicture(named: Named, i: number): void;
  view(named: Named): JsonObject;
}

/** A figure in a scene that shows the meshes of a file. */
interface Shown {
  sceneId: string;
  sceneIndex: number;
  root: number;
  /** The entities that show a mesh of the file, by its path. */
  meshes: { id: number; source: string }[];
}

/** Everything in the scenes that shows meshes of a group: figures with all that belongs to them. */
function shownOf(ctx: Context, a: Again, moves: boolean): Shown[] {
  const sources = new Map(assetsOf(ctx).flatMap((x) => (a.came.has(String(x.source)) ? [[String(x.id), String(x.source)] as const] : [])));
  const out: Shown[] = [];
  list(ctx.project.scenes).forEach((s, sceneIndex) => {
    const entities = new Map(
      list(obj(s)?.entities).flatMap((e) => {
        const o = obj(e);
        return o ? [[Number(o.id), o] as const] : [];
      }),
    );
    const roots = new Map<number, Shown>();
    for (const [id, e] of entities) {
      const mesh = str(obj(obj(e.components)?.MeshRenderer)?.mesh);
      const source = mesh === undefined ? undefined : sources.get(mesh);
      if (source === undefined) continue;
      const parent = typeof e.parent === 'number' ? e.parent : undefined;
      let root = parent ?? id;
      // A mesh that bends hangs from the figure itself; another one may hang from any of its things.
      if (moves && assetBy(ctx, source)?.joints === undefined)
        for (let at: number | undefined = id; at !== undefined; ) {
          const it = entities.get(at);
          if (Object.values(movesOf(ctx.project, obj(it?.components))).some((c) => c.imported !== undefined)) {
            root = at;
            break;
          }
          at = typeof it?.parent === 'number' ? it.parent : undefined;
        }
      else if (!moves && a.came.size === 1) root = id;
      const had = roots.get(root) ?? { sceneId: String(obj(s)?.id), sceneIndex, root, meshes: [] };
      had.meshes.push({ id, source });
      roots.set(root, had);
    }
    out.push(...roots.values());
  });
  return out;
}

/** Brings a changed file in again: what it changed comes, and what was changed here stays. */
function again(ctx: Context, a: Again): JsonObject {
  const tx = needTx(ctx);
  const old = [...a.came.values()][0] as Came;
  const plain = a.read();
  if ((plain.things.length === 0) !== (old.things.length === 0))
    throw new CommandError(
      'INVALID_STATE',
      plain.things.length === 0
        ? `nothing moves in ${a.file} any more, and "${a.group}" has bones or movements: bring it in under another id`
        : `${a.file} has bones or movements now, and "${a.group}" came without: bring it in under another id`,
    );
  const moves = old.things.length > 0;
  const figures = shownOf(ctx, a, moves);
  const report = {
    replaced: new Set<string>(),
    added: new Set<string>(),
    kept: new Set<string>(),
    gone: new Set<string>(),
    away: new Set<string>(),
    removed: new Set<string>(),
  };

  const entityOf = (f: Shown, id: number): { pointer: string; entity: RObject } => {
    const { index, entity } = findEntity(obj(list(ctx.project.scenes)[f.sceneIndex]) as RObject, id);
    return { pointer: entityPointer(f.sceneIndex, index), entity };
  };
  const limbsIn = (f: Shown): Limb[] => limbsOf(obj(list(ctx.project.scenes)[f.sceneIndex]) as RObject, f.root);
  const nearest = (limbs: readonly Limb[]): Map<string, Limb> => {
    const out = new Map<string, Limb>();
    for (const l of limbs) if (!out.has(l.name)) out.set(l.name, l);
    return out;
  };

  // Movements that were made or changed here are seen from how the figure stood when it came, and so are bones that were turned or stretched by hand. If there is
  // any of that, it goes on standing like that, and the movements of the file are seen from there. Its joints are where the new file has them.
  const before = new Map(old.things.map((t) => [t.name, t]));
  const names = namesOf(a.group, plain).clips;
  const staysHere = (name: string, clip: Clip): boolean => !isAsItCame(clip) && !(a.take.has(name) && names.includes(name));
  const touched = figures.some((f) => {
    const { entity } = entityOf(f, f.root);
    if (Object.entries(movesOf(ctx.project, obj(entity.components))).some(([name, c]) => staysHere(name, c))) return true;
    const there = nearest(limbsIn(f));
    return old.things.some((t) => {
      const place = obj(there.get(t.name)?.components.Transform3D);
      if (!place) return false;
      return !sameTurn((place.rotation as number[]) ?? [0, 0, 0, 1], t.rotation) || !sameSize((place.scale as number[]) ?? [1, 1, 1], t.scale);
    });
  });
  const rest = new Map(
    plain.things.flatMap((t) => {
      const was = before.get(t.name);
      return was && touched ? [[t.name, { ...t, rotation: was.rotation, scale: was.scale }] as const] : [];
    }),
  );
  const figure = rest.size > 0 ? a.read(rest) : plain;
  const named = namesOf(a.group, figure);
  const unknown = [...a.take].filter((n) => !named.clips.includes(n) && !named.pictures.some((x) => x.name === n || assetBy(ctx, x.source)?.id === n));
  if (unknown.length > 0)
    throw new CommandError(
      'NOT_FOUND',
      `${a.file} has no movement or picture "${unknown[0]}"; it has: ${[...named.clips, ...named.pictures.map((x) => x.name)].join(', ') || 'none'}`,
    );

  // Pictures.
  named.pictures.forEach((x, i) => {
    const asset = assetBy(ctx, x.source);
    if (!asset) {
      if (tx.files.has(x.source)) tx.deleteFile(x.source);
      a.addPicture(named, i);
      report.added.add(x.name);
      return;
    }
    const now = tx.files.get(x.source);
    const mark = now instanceof Uint8Array ? markOf(now) : '';
    if (mark !== obj(asset.imported)?.hash && !a.take.has(x.name) && !a.take.has(String(asset.id))) {
      report.kept.add(x.name);
      return;
    }
    a.addPicture(named, i);
    if (markOf(tx.files.get(x.source) as Uint8Array) !== mark) report.replaced.add(x.name);
  });

  a.writeParts(named);
  const parts = new Map(named.parts.map((x, i) => [x.source, { ...x, thing: figure.parts[i]?.thing ?? -1, bones: figure.parts[i]?.bones ?? [] }]));
  for (const { source, name } of named.parts) if (!a.came.has(source)) report.added.add(name);

  for (const f of figures) {
    const ids = moves ? things(f) : new Map<string, number>();
    meshes(f, ids);
    if (moves) clips(f);
  }

  /** Bones and other things: new ones come, and those that are there go where the joints of the new file are. Returns their ids. */
  function things(f: Shown): Map<string, number> {
    const there = nearest(limbsIn(f));
    const ids = new Map([...there].map(([name, l]) => [name, l.id]));
    const has = (source: string): boolean => f.meshes.some((m) => m.source === source);
    const needed = new Set<string>();
    const need = (i: number): void => {
      for (let t = figure.things[i]; t && !needed.has(t.name); t = figure.things[t.parent]) needed.add(t.name);
    };
    const number = new Map(figure.things.map((t, i) => [t.name, i]));
    // What was taken away here stays away, unless a mesh bends with it or something new hangs from it.
    figure.things.forEach((t, i) => {
      if (!before.has(t.name) || there.has(t.name)) need(i);
    });
    for (const [source, part] of parts) {
      if (!has(source) && a.came.has(source)) continue;
      if (part.thing >= 0) need(part.thing);
      for (const b of part.bones) need(number.get(b) as number);
    }
    for (const t of figure.things) {
      if (!needed.has(t.name)) continue;
      const parent = figure.things[t.parent]?.name;
      const hangs = parent === undefined ? f.root : (ids.get(parent) as number);
      const limb = there.get(t.name);
      if (!limb) {
        ids.set(t.name, addEntity(tx, f, t.name, hangs, thingJson(t)));
        report.added.add(t.name);
        continue;
      }
      const { pointer, entity } = entityOf(f, limb.id);
      const place = obj(limb.components.Transform3D);
      const was = before.get(t.name);
      if (!place || !was) continue;
      const wasBelow = old.things[was.parent]?.name;
      const moved = wasBelow !== parent && entity.parent === (wasBelow === undefined ? f.root : ids.get(wasBelow));
      const at = (place.position as number[]) ?? [0, 0, 0];
      const next = placeJson({
        position: moved ? t.position : t.position.map((v, i) => (at[i] as number) + v - (was.position[i] as number)),
        rotation: touched ? ((place.rotation as number[]) ?? [0, 0, 0, 1]) : t.rotation,
        scale: touched ? ((place.scale as number[]) ?? [1, 1, 1]) : t.scale,
      });
      if (moved) tx.set(`${pointer}/parent`, hangs);
      if (JSON.stringify(next) !== JSON.stringify(place)) tx.set(`${pointer}/components/Transform3D`, next);
      if (t.bone && JSON.stringify(obj(limb.components.Bone)?.tip) !== JSON.stringify(t.tip)) tx.set(`${pointer}/components/Bone`, t.tip ? { tip: t.tip } : {});
    }
    for (const t of old.things) if (there.has(t.name) && !number.has(t.name)) report.gone.add(t.name);
    return ids;
  }

  /** Meshes: new ones come, those that the file has no more go, and the others show what they show in the file, unless that was changed here. */
  function meshes(f: Shown, ids: ReadonlyMap<string, number>): void {
    for (const { id, source } of f.meshes) {
      const part = parts.get(source);
      const { pointer, entity } = entityOf(f, id);
      const shows = obj(obj(entity.components)?.MeshRenderer) as RObject;
      if (!part) {
        const scene = obj(list(ctx.project.scenes)[f.sceneIndex]) as RObject;
        if (id !== f.root && descendants(scene, id).length === 0) tx.remove(pointer);
        continue;
      }
      const was = (a.came.get(source) as Came).look;
      const texture = (look: Look): string | undefined => (look.picture === undefined ? undefined : str(assetBy(ctx, look.picture)?.id));
      const set = (field: string, before: Json | undefined, now: Json | undefined): void => {
        if (before === now || (shows[field] as Json | undefined) !== before) return;
        if (now === undefined) tx.remove(`${pointer}/components/MeshRenderer/${field}`);
        else tx.set(`${pointer}/components/MeshRenderer/${field}`, now);
      };
      set('texture', texture(was), texture(part.look));
      set('doubleSided', was.doubleSided, part.look.doubleSided);
      set('unlit', was.unlit, part.look.unlit);
    }
    for (const [source, part] of parts) {
      if (a.came.has(source)) continue;
      const thing = figure.things[part.thing]?.name;
      const parent = thing === undefined ? f.root : (ids.get(thing) ?? f.root);
      addEntity(tx, f, part.name, parent, { Transform3D: { position: [0, 0, 0] }, MeshRenderer: rendererOf(ctx, String(assetBy(ctx, source)?.id), part.look) });
    }
  }

  /** Movements: see `Clip.imported`. */
  function clips(f: Shown): void {
    const { pointer, entity } = entityOf(f, f.root);
    const components = obj(entity.components);
    const mine = movesOf(ctx.project, components);
    const there = new Set(limbsIn(f).map((l) => l.name));
    const next = new Map(Object.entries(mine));
    const wanted = a.only ? chosen(named, a.only, MOST_CLIPS, a.file) : undefined;
    named.clips.forEach((name, i) => {
      const own = mine[name];
      const asked = a.take.has(name) || wanted?.has(name) === true;
      const clip = clipOf(figure.clips[i] as Figure['clips'][number], (n) => there.has(n));
      if (!own) {
        if (asked || !old.movements.includes(name)) {
          next.set(name, clip);
          report.added.add(name);
        } else report.away.add(name);
        return;
      }
      if (staysHere(name, own)) {
        report.kept.add(name);
        return;
      }
      if (own.imported === clip.imported && isAsItCame(own)) return;
      const events = (own.events ?? []).map((e) => ({ ...e, time: Math.min(e.time, clip.duration) }));
      const { loop: _, ...rest } = clip;
      next.set(name, {
        ...rest,
        ...(own.loop !== undefined ? { loop: own.loop } : {}),
        ...(own.next !== undefined ? { next: own.next } : {}),
        ...(own.over !== undefined ? { over: own.over } : {}),
        ...(events.length > 0 ? { events } : {}),
      });
      report.replaced.add(name);
    });
    for (const name of old.movements) if (Object.hasOwn(mine, name) && !named.clips.includes(name)) report.gone.add(name);
    if (next.size > MOST_CLIPS)
      throw new CommandError('LIMIT_EXCEEDED', `with the new movements the figure has ${next.size}, and there is room for ${MOST_CLIPS}`);
    if (next.size === 0 || [...next].every(([name, c]) => mine[name] === c)) return;
    const player = `${pointer}/components/AnimationPlayer`;
    if (!obj(components?.AnimationPlayer))
      tx.set(player, { clip: rolesOf([...next.keys()]).idle ?? [...next.keys()][0] ?? '', blend: BLEND, clips: clipsJson([...next]) });
    else {
      // What comes new belongs to this figure alone, also where its model has an older one of that name.
      if (!obj(obj(components?.AnimationPlayer)?.clips)) tx.set(`${player}/clips`, clipsJson([...next].filter(([name, c]) => mine[name] !== c)));
      else for (const [name, c] of next) if (mine[name] !== c) tx.set(`${player}/clips/${name}`, stored(c));
    }
  }

  // What nobody shows any more goes; a mesh or a picture that is used elsewhere stays.
  const uses = [...everyComponents(ctx.project, 'MeshRenderer')].map(({ components }) => obj(components.MeshRenderer));
  for (const asset of assetsOf(ctx)) {
    const source = String(asset.source);
    if (!source.startsWith(`assets/${a.group}/`) || asset.imported === undefined) continue;
    if (parts.has(source) || named.pictures.some((x) => x.source === source)) continue;
    const name = a.came.get(source)?.part ?? source.slice(source.lastIndexOf('/') + 1, -'.png'.length);
    if (uses.some((u) => u?.mesh === asset.id || u?.texture === asset.id)) {
      report.gone.add(name);
      continue;
    }
    const now = tx.files.get(source);
    if (asset.kind === 'texture' && now instanceof Uint8Array && markOf(now) !== obj(asset.imported)?.hash) {
      report.gone.add(name);
      continue;
    }
    tx.remove(assetPointer(ctx, asset.id));
    if (now !== undefined && !assetBy(ctx, source)) tx.deleteFile(source);
    report.removed.add(name);
  }

  ctx.describe(`bring in "${a.group}" again from ${a.file}`);
  return { ...a.view(named), figures: figures.length, ...Object.fromEntries(Object.entries(report).map(([k, v]) => [k, [...v]])) };
}

/** Characters of a result, less some for everything around the file. */
const MOST_GIVEN = 990_000;

export const modelExport = defineCommand<{ scene: string; entity: number; turn?: boolean }>({
  name: 'model.export',
  title: 'Give out a figure as a file for Blender',
  description:
    'Makes a glTF 2.0 file (`.glb`) of an entity in 3D with everything below it: its meshes with their colours and pictures, its bones, and the movements of its AnimationPlayer. Blender and other programs open it, and model.import brings it into another project. ' +
    '`notes` says what is not in it: lamps, scripts and collisions, for example, and the events of movements. The project is not touched.',
  scope: 'read',
  params: S.obj(
    { scene: SCENE_ID, entity: S.int(1, undefined, 'The figure or the thing: the entity that everything of it hangs from.') },
    {
      turn: S.bool('Whether it is turned round: glTF figures look towards +z, and those of retro32 towards -z. Default true for what has bones or movements.'),
    },
  ),
  result: S.obj({
    file: S.str({ description: 'A name for the file.' }),
    data: S.str({ description: 'The file as base64 text.' }),
    bytes: S.int(0, undefined, 'How large the file is.'),
    meshes: S.int(0),
    bones: S.int(0),
    clips: S.arr(S.str(), { description: 'The movements in it.' }),
    notes: S.arr(S.str(), { description: 'What is not in it, as sentences.' }),
  }),
  handler: async (ctx, p) => {
    const { scene } = findScene(ctx.project, p.scene);
    const { entity } = findEntity(scene, p.entity);
    if (!obj(entity.components)?.Transform3D) throw new CommandError('INVALID_PARAMS', `entity ${p.entity} "${String(entity.name)}" does not stand in 3D`);
    const made = await modelFileFrom(ctx.project, ctx.files, scene, entity, p.turn);
    if (!made)
      throw new CommandError('INVALID_PARAMS', `entity ${p.entity} "${String(entity.name)}" has no mesh that could be seen, and nothing below it has one`);
    const { bytes, ...rest } = made;
    const data = base64OfBytes(bytes);
    if (data.length > MOST_GIVEN)
      throw new CommandError(
        'LIMIT_EXCEEDED',
        `the file has ${bytes.length} bytes, too many for an answer: the editor saves it ("Save as a file for Blender" where the figure is selected)`,
      );
    return { file: `${slugsOf([String(entity.name)], 'figure')[0]}.glb`, data, bytes: bytes.length, ...rest };
  },
});

export const modelCommands = [modelImport, modelExport];
