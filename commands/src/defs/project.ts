/** The project as a whole: creating, opening, saving, reading and its history. */

import { madeByNewer, SCHEMA_VERSION } from '@retro32/protocol/project-validate';
import { defineCommand } from '../define.ts';
import type { ChangeInfo } from '../document.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { fileKind } from '../files.ts';
import { nameOf } from '../history.ts';
import { getAt, isRObject, type Json, type JsonObject, PointerError, parsePointer } from '../json.ts';
import { lossesOf } from '../losses.ts';
import { artProblems } from '../models.ts';
import { soundProblems } from '../sounds.ts';
import { newProject, PROJECT_KINDS, type ProjectKind } from '../templates.ts';
import type { Context, ProjectStore } from '../types.ts';
import { list, mergePatch, needTx, obj, SCENE_ID, str } from './util.ts';

const PROJECT_ID = S.str({
  pattern: '^[a-z0-9][a-z0-9-]{2,63}$',
  description: 'The project id: 3 to 64 lower-case letters, digits and "-"; it never changes after the project is created.',
});
const PROJECT_NAME = S.str({ min: 1, max: 128 });
const KIND = S.enums(PROJECT_KINDS, 'The project kind: 2d (sprites), 3d (meshes) or hybrid (both).');
const ISSUES = S.arr(S.str(), { description: 'Problems found, as sentences that name the place (at most 20).' });

function needStore(ctx: Context, what: string): ProjectStore {
  const store = ctx.services.store;
  if (!store) throw new CommandError('NOT_SUPPORTED', `${what} needs a project folder, and this host has none (start it with a project folder)`);
  return store;
}

/** Who makes a change, for the history. */
const signed = (ctx: Context): { by: string; name?: string } => ({ by: ctx.session.id, ...(ctx.session.label ? { name: ctx.session.label } : {}) });

const countOf = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

function loaded(ctx: Context): JsonObject {
  const p = ctx.project;
  return {
    id: str(p.id) ?? '',
    name: str(p.name) ?? '',
    kind: str(p.kind) ?? '',
    scenes: countOf(p.scenes),
    files: ctx.files.size,
  };
}

/** Another project in the place of this one takes away what is not saved, and the undo of everybody. The person whose project it is may do that; others ask. */
function mayReplace(ctx: Context, then: string): void {
  if (!ctx.doc.isOpen) return;
  const reasons: string[] = [];
  if (ctx.doc.dirty) reasons.push(`discard the unsaved changes of project "${str(ctx.project.id)}" and ${then}`);
  const others = ctx.session.owner ? 0 : ctx.doc.undoDepth - ctx.doc.undoDepthOf(ctx.session.id);
  if (others > 0) reasons.push(`${then}, after which ${others} change${others === 1 ? '' : 's'} made by others can no longer be undone`);
  if (reasons.length > 0) ctx.requireConfirmation(...reasons);
}

export const projectCreate = defineCommand<{ id: string; name: string; kind: ProjectKind }>({
  name: 'project.create',
  title: 'Create a project',
  description:
    'Starts a new project in memory from a template (one scene "main" with a camera; a 3D project also has a light). Nothing is written to disk until project.save. ' +
    'If the open project has unsaved changes, or changes of others that they could still undo, a person has to approve throwing them away (CONFIRMATION_REQUIRED).',
  scope: 'edit',
  mutates: true,
  confirms: true,
  noProject: true,
  params: S.obj({ id: PROJECT_ID, name: PROJECT_NAME, kind: KIND }),
  result: S.obj({ id: S.str(), name: S.str(), kind: S.str(), scenes: S.int(0), files: S.int(0), entryScene: S.str() }),
  examples: [{ title: 'A 2D game', params: { id: 'coin-dash', name: 'Coin Dash', kind: '2d' } }],
  handler: async (ctx, p) => {
    mayReplace(ctx, 'start a new project');
    ctx.doc.load(newProject(p.kind, p.id, p.name, ctx.services.engineVersion), new Map(), {
      ...signed(ctx),
      method: 'project.create',
      summary: `create project "${p.id}"`,
    });
    await ctx.services.runtime?.stop();
    return { ...loaded(ctx), entryScene: str(ctx.project.entryScene) ?? '' };
  },
});

export const projectOpen = defineCommand({
  name: 'project.open',
  title: 'Open the project from disk',
  description:
    "Loads the project in the host's project folder (the host decides which folder; commands never name paths). A project with problems opens anyway, and the problems are listed: " +
    'the first change has to fix all of them. A project of an older version is converted (`convertedFrom`), and stored in the new form when it is saved; one of a newer version is refused. If the open project has unsaved changes, or changes of others that they could still undo, a person has to approve throwing them away.',
  scope: 'edit',
  mutates: true,
  confirms: true,
  noProject: true,
  params: S.obj({}),
  result: S.obj(
    { id: S.str(), name: S.str(), kind: S.str(), scenes: S.int(0), files: S.int(0), valid: S.bool(), issues: ISSUES },
    { convertedFrom: S.int(1, undefined, 'The older version of the project format that the project had.') },
  ),
  handler: async (ctx) => {
    const store = needStore(ctx, 'project.open');
    mayReplace(ctx, 'load the project from disk');
    const stored = await store.read();
    if (!stored) throw new CommandError('NOT_FOUND', `there is no project in ${store.label} yet; create one with project.create and save it`);
    const version = stored.project.schemaVersion;
    if (typeof version === 'number' && version > SCHEMA_VERSION)
      throw new CommandError('NOT_SUPPORTED', `the project in ${store.label} is not opened: its schemaVersion ${madeByNewer(version)}`);
    const r = ctx.doc.load(stored.project, stored.files, {
      ...signed(ctx),
      method: 'project.open',
      summary: `open project "${str(stored.project.id) ?? '?'}" from disk`,
    });
    ctx.doc.disk = { fingerprint: stored.fingerprint };
    await ctx.services.runtime?.stop();
    return {
      ...loaded(ctx),
      valid: r.issues.length === 0,
      issues: r.issues.slice(0, 20),
      ...(r.convertedFrom === undefined ? {} : { convertedFrom: r.convertedFrom }),
    };
  },
});

export const projectSave = defineCommand({
  name: 'project.save',
  title: 'Save the project to disk',
  description:
    "Writes the project and its files to the host's project folder. A project with problems is not saved. A person has to approve (CONFIRMATION_REQUIRED, one request that says everything) when the folder " +
    'holds a project this session has not read or that changed on disk since it was read or last saved, when the project that was read or saved is no longer there (it was removed by someone else), ' +
    'when files the project no longer has would be deleted, and when the save would lose content: ' +
    'entities, scenes, assets or prefabs that the folder has and the project does not, or a file that becomes less than half its size. A save that only adds or changes things never asks, ' +
    'and neither does one in the editor when the person there made every change themselves.',
  scope: 'edit',
  mutates: true,
  confirms: true,
  params: S.obj({}),
  result: S.obj(
    {
      saved: S.bool(),
      files: S.int(0, undefined, 'Files that the project has in the folder.'),
      bytes: S.int(0, undefined, 'Bytes of all of them.'),
      written: S.int(0, undefined, 'Files that were new or different and have been written.'),
      removed: S.int(0),
    },
    { kept: S.str({ description: 'The project was in an older form: the folder, beside the project, that holds its files as they were.' }) },
  ),
  handler: async (ctx) => {
    const store = needStore(ctx, 'project.save');
    // The rules have looked at every change, so only a project that was opened with problems has to be looked at again.
    const issues = ctx.doc.valid ? [] : ctx.doc.validate();
    if (issues.length > 0) {
      throw new CommandError(
        'VALIDATION_FAILED',
        `the project has ${issues.length} problem${issues.length === 1 ? '' : 's'}, so it is not saved; first: ${issues[0]}`,
        { issues: issues.slice(0, 20), total: issues.length },
      );
    }
    // Everything a person has to approve is asked in ONE request, so the approval covers exactly what the person was shown.
    const reasons: string[] = [];
    const onDisk = await store.fingerprint();
    const strange = onDisk !== undefined && ctx.doc.disk?.fingerprint !== onDisk;
    if (strange) {
      reasons.push(
        ctx.doc.disk === undefined
          ? `overwrite the project that is in ${store.label} with project "${str(ctx.project.id)}" (this session has not read it)`
          : `overwrite changes made in ${store.label} since this project was opened or last saved`,
      );
    } else if (onDisk === undefined && ctx.doc.disk !== undefined) {
      // The session read or wrote this project, and now nothing is there: someone removed it (another tab, another program). Saving would bring
      // back what was thrown away, silently, so a person decides.
      reasons.push(`put the project back in ${store.label}: it was removed from there since it was opened or last saved`);
    }
    // What somebody else stored is always named; what the person took out themselves is not.
    const expected = !strange && ctx.services.ownChangesOnly?.() === true;
    const previous = onDisk !== undefined && !expected ? await store.previous?.() : undefined;
    if (previous) {
      const lost = lossesOf(previous, { project: ctx.project, files: ctx.files });
      if (lost.length > 0) reasons.push(`replace what ${store.label} holds with a project that loses content: ${lost.join('; ')}`);
    }
    const gone = expected ? [] : store.removals(new Set(ctx.files.keys()));
    if (gone.length > 0) {
      reasons.push(
        `delete ${gone.length} file${gone.length === 1 ? '' : 's'} from ${store.label} that this project no longer has: ${gone.slice(0, 5).join(', ')}${gone.length > 5 ? ', …' : ''}`,
      );
    }
    if (reasons.length > 0) ctx.requireConfirmation(...reasons);
    const written = await store.write(ctx.project, ctx.files);
    ctx.doc.disk = { fingerprint: written.fingerprint };
    ctx.doc.markSaved();
    return {
      saved: true,
      files: written.files,
      bytes: written.bytes,
      written: written.written,
      removed: written.removed,
      ...(written.kept === undefined ? {} : { kept: written.kept }),
    };
  },
});

/** What is wrong with the pictures and the sounds. A picture stops a game from starting, a sound does not: it is not heard. */
const fileProblems = (ctx: Context): string[] => [...artProblems(ctx.project, ctx.files), ...soundProblems(ctx.project, ctx.files)];

export const projectValidate = defineCommand({
  name: 'project.validate',
  title: 'Check the project',
  description:
    'Checks the whole project (schema, references between components, assets, scripts, pictures and sounds) and lists the problems. A project that changes only through commands is always valid; this is for a project opened from disk.',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({ valid: S.bool(), total: S.int(0), issues: S.arr(S.str(), { description: 'At most 100.' }) }),
  handler: (ctx) => {
    const issues = [...ctx.doc.validate(), ...fileProblems(ctx)];
    return { valid: issues.length === 0, total: issues.length, issues: issues.slice(0, 100) };
  },
});

export const projectOutline = defineCommand({
  name: 'project.outline',
  title: 'Outline of the project',
  description: 'A short overview of the project: its scenes, assets, prefabs and files, and whether it has unsaved changes. Start here.',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({
    id: S.str(),
    name: S.str(),
    kind: S.str(),
    entryScene: S.str(),
    scenes: S.arr(S.obj({ id: S.str(), name: S.str(), entities: S.int(0) })),
    assets: S.arr(S.obj({ id: S.str(), kind: S.str(), source: S.str() })),
    prefabs: S.arr(S.str()),
    scripts: S.arr(S.str()),
    replays: S.arr(S.str()),
    tests: S.arr(S.str()),
    dirty: S.bool('True if the project changed since it was opened or last saved.'),
    undoDepth: S.int(0),
    redoDepth: S.int(0),
    valid: S.bool(),
  }),
  handler: (ctx) => {
    const p = ctx.project;
    const files = [...ctx.files.keys()];
    const { undoDepth, redoDepth } = historyDepths(ctx);
    return {
      id: str(p.id) ?? '',
      name: str(p.name) ?? '',
      kind: str(p.kind) ?? '',
      entryScene: str(p.entryScene) ?? '',
      scenes: list(p.scenes)
        .filter(isRObject)
        .map((s) => ({ id: str(s.id) ?? '', name: str(s.name) ?? '', entities: countOf(s.entities) })),
      assets: list(p.assets)
        .filter(isRObject)
        .map((a) => ({ id: str(a.id) ?? '', kind: str(a.kind) ?? '', source: str(a.source) ?? '' })),
      prefabs: list(p.prefabs)
        .filter(isRObject)
        .map((f) => str(f.id) ?? ''),
      scripts: files.filter((f) => fileKind(f) === 'script'),
      replays: files.filter((f) => fileKind(f) === 'replay'),
      tests: files.filter((f) => fileKind(f) === 'test'),
      dirty: ctx.doc.dirty,
      undoDepth,
      redoDepth,
      valid: ctx.doc.valid && fileProblems(ctx).length === 0,
    };
  },
});

export const projectGet = defineCommand<{ path?: string }>({
  name: 'project.get',
  title: 'Read the project JSON',
  description:
    'Returns the project JSON, or the part at `path` (a JSON Pointer such as "/settings/render2d" or "/scenes/0/entities/3"). The whole project of a large game can be big: read parts, or use project.outline, scene.get and entity.get.',
  scope: 'read',
  params: S.obj({}, { path: S.str({ max: 512, description: 'A JSON Pointer; empty or left out means the whole project.' }) }),
  result: S.obj({ path: S.str(), value: S.any() }),
  handler: (ctx, p) => {
    let segments: string[];
    try {
      segments = parsePointer(p.path ?? '');
    } catch (e) {
      if (e instanceof PointerError) throw new CommandError('INVALID_PARAMS', e.message);
      throw e;
    }
    const value = getAt(ctx.project, segments);
    if (value === undefined) throw new CommandError('NOT_FOUND', `there is nothing at "${p.path}" in the project`);
    return { path: p.path ?? '', value: value as Json };
  },
});

/** What names a published game in the browsers of its players: twelve letters and digits by chance. */
function publishKey(): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz234567';
  return [...crypto.getRandomValues(new Uint8Array(12))].map((b) => letters[b & 31]).join('');
}

interface Publish {
  by?: string;
  about?: string;
  cover?: { play: string; step: number } | null;
  next?: string | null;
}

export const projectUpdate = defineCommand<{ name?: string; kind?: ProjectKind; entryScene?: string; settings?: JsonObject; publish?: Publish }>({
  name: 'project.update',
  title: 'Change project settings',
  description:
    'Changes the name, the kind, the scene the game starts in, the settings (simulation rate and seed, render2d, render3d, input actions, asset defaults), ' +
    'or what a published game says about itself (`publish`: who made it, one or two sentences about it, the moment whose picture is on its title page, and `next`, the game that follows it on the same website; an empty text or null takes one away). ' +
    '`settings` is a merge patch: objects are merged key by key, a value replaces the old one, `null` removes a key. ' +
    'Example: {"settings":{"render2d":{"virtualWidth":256},"input":{"actions":{"fire":{"keys":["KeyX"]}}}}}.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    {},
    {
      name: PROJECT_NAME,
      kind: KIND,
      entryScene: SCENE_ID,
      settings: S.free('A merge patch for /settings (project.schema with part "settings" describes it).'),
      publish: S.obj(
        {},
        {
          by: S.str({ max: 80 }),
          about: S.str({ max: 300 }),
          cover: S.oneOf(S.obj({ play: S.str({ min: 1, max: 128 }), step: S.int(0, 1_000_000) }), { type: 'null' }),
          next: S.oneOf(
            S.str({ pattern: '^\\.\\./[a-z0-9][a-z0-9_-]{0,63}/$', description: 'Its folder, seen from the folder of this one, such as "../chapter-2/".' }),
            { type: 'null' },
          ),
          picture: S.oneOf(S.enums(['low', 'light', 'full', 'top'], 'What is drawn at most until the player chooses something else.'), { type: 'null' }),
        },
      ),
    },
  ),
  result: S.obj({}),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    if (p.name !== undefined) tx.set('/name', p.name);
    if (p.kind !== undefined) tx.set('/kind', p.kind);
    if (p.entryScene !== undefined) {
      if (!list(ctx.project.scenes).some((s) => obj(s)?.id === p.entryScene))
        throw new CommandError('NOT_FOUND', `there is no scene "${p.entryScene}" to start in`);
      tx.set('/entryScene', p.entryScene);
    }
    if (p.settings) mergePatch(tx, '/settings', obj(tx.get('/settings')), p.settings);
    if (p.publish) {
      const old = obj(tx.get('/publish'));
      if (!old) tx.set('/publish', { key: publishKey() });
      for (const [name, value] of Object.entries(p.publish)) {
        if (value !== null && value !== '') tx.set(`/publish/${name}`, value as Json);
        else if (old?.[name] !== undefined) tx.remove(`/publish/${name}`);
      }
    }
    ctx.describe('change project settings');
    return {};
  },
});

const CHANGE = S.obj({
  revision: S.int(0),
  at: S.int(0),
  kind: S.enums(['load', 'edit', 'undo', 'redo']),
  by: S.str({ description: 'Who made it: "you", or the name of the other session.' }),
  method: S.str(),
  summary: S.str(),
  ops: S.int(0),
  touched: S.arr(S.str()),
});

/** Whose changes this session may take back: everybody's for the person whose project it is, and only its own for the others. */
const undoes = (ctx: Context): string | undefined => (ctx.session.owner ? undefined : ctx.session.id);

/** What the history says about the next undo and redo of this session. */
export function historyDepths(ctx: Context): { undoDepth: number; redoDepth: number; nextUndo?: string; nextRedo?: string } {
  const { doc, session } = ctx;
  const own = undoes(ctx);
  const undo = doc.nextUndoOf(own);
  const redo = doc.nextRedoOf(session.id);
  return {
    undoDepth: own === undefined ? doc.undoDepth : doc.undoDepthOf(own),
    redoDepth: doc.redoDepthOf(session.id),
    ...(undo ? { nextUndo: undo.summary } : {}),
    ...(redo ? { nextRedo: redo.summary } : {}),
  };
}

export const historyList = defineCommand<{ limit?: number }>({
  name: 'history.list',
  title: 'List the changes made',
  description:
    'The changes made to the open project, oldest first, with the revision each made and who made it. `undoDepth` is how many of them history.undo can revert for you: your own, ' +
    'or everything for the person whose project it is.',
  scope: 'read',
  params: S.obj({}, { limit: S.int(1, 200, 'How many of the newest changes (default 50).') }),
  result: S.obj({ entries: S.arr(CHANGE), undoDepth: S.int(0), redoDepth: S.int(0), dirty: S.bool() }, { nextUndo: S.str(), nextRedo: S.str() }),
  handler: (ctx, p) => ({
    entries: ctx.doc
      .history()
      .slice(-(p.limit ?? 50))
      .map(({ name: _, ...e }, i, all) => ({ ...e, by: e.by === ctx.session.id ? 'you' : nameOf(all[i] as ChangeInfo) })) as unknown as Json[],
    ...historyDepths(ctx),
    dirty: ctx.doc.dirty,
  }),
});

export const historyUndo = defineCommand<{ steps?: number }>({
  name: 'history.undo',
  title: 'Undo',
  description:
    'Reverts your last change (or your last `steps` changes) in one new revision, also when others have changed the project since: what they did stays. A batch counts as one change. ' +
    'Refused if somebody else has worked on the same place afterwards, or if the result would be an invalid project. You cannot undo the changes of others; only the person whose ' +
    'project it is can, and for them undo goes back through all changes in the order they were made.',
  scope: 'edit',
  mutates: true,
  params: S.obj({}, { steps: S.int(1, 100) }),
  result: S.obj({ undone: S.arr(S.str()) }),
  handler: (ctx, p) => {
    const r = ctx.doc.undo(p.steps ?? 1, { ...signed(ctx), method: 'history.undo', summary: 'undo' }, { own: undoes(ctx) !== undefined });
    return { undone: r.undone };
  },
});

export const historyRedo = defineCommand<{ steps?: number }>({
  name: 'history.redo',
  title: 'Redo',
  description:
    'Repeats the last change that you have undone (or `steps` of them). A new change of yours after an undo ends your redo line; changes of others do not, unless they worked on the same place.',
  scope: 'edit',
  mutates: true,
  params: S.obj({}, { steps: S.int(1, 100) }),
  result: S.obj({ redone: S.arr(S.str()) }),
  handler: (ctx, p) => {
    const r = ctx.doc.redo(p.steps ?? 1, { ...signed(ctx), method: 'history.redo', summary: 'redo' });
    return { redone: r.redone };
  },
});

const SCHEMA_PARTS = ['components', 'settings', 'scene', 'environment', 'look', 'fade', 'entity', 'prefab', 'asset', 'cinematic'] as const;

/** Replaces every `{"$ref": "#/$defs/name"}` by the definition itself, so an agent reads one self-contained piece. */
function inlineRefs(node: Json, defs: JsonObject, seen: readonly string[] = []): Json {
  if (Array.isArray(node)) return node.map((x) => inlineRefs(x, defs, seen));
  if (node === null || typeof node !== 'object') return node;
  const ref = node.$ref;
  if (typeof ref === 'string' && ref.startsWith('#/$defs/')) {
    const name = ref.slice('#/$defs/'.length);
    const target = defs[name];
    if (target === undefined || seen.includes(name)) return { description: `see "${name}" in the project schema` };
    const { $ref: _ref, ...extra } = node;
    const resolved = inlineRefs(target, defs, [...seen, name]);
    return typeof resolved === 'object' && resolved !== null && !Array.isArray(resolved)
      ? { ...resolved, ...(inlineRefs(extra, defs, seen) as JsonObject) }
      : resolved;
  }
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, inlineRefs(v, defs, seen)]));
}

const firstSentence = (text: unknown): string => (typeof text === 'string' ? (text.split(/(?<=[.!?])\s/)[0] ?? text).slice(0, 200) : '');

export const projectSchema = defineCommand<{ part?: string }>({
  name: 'project.schema',
  title: 'Describe the parts of a project',
  description:
    'The JSON Schema of the parts of a project, so you can write them correctly the first time. `part` is "components" (the list of component names with what each is for), ' +
    'a component name such as "SpriteRenderer" or "Collider2D" (its fields, their types and limits), or "settings", "scene", "environment", "entity", "prefab", "asset" or "cinematic". ' +
    'References inside the schema are already filled in. The schema is what the project is validated against whenever a change is committed.',
  scope: 'read',
  noProject: true,
  params: S.obj(
    {},
    { part: S.str({ max: 32, description: `"components", a component name, or one of ${SCHEMA_PARTS.slice(1).join(', ')}. Without it: the list of parts.` }) },
  ),
  result: S.obj(
    {},
    {
      parts: S.arr(S.str(), { description: 'Without `part`: what can be asked for.' }),
      part: S.str(),
      components: S.arr(S.obj({ name: S.str(), summary: S.str() })),
      schema: S.free('The JSON Schema of the part.'),
    },
  ),
  handler: (ctx, p): JsonObject => {
    const root = ctx.services.projectSchema;
    if (!root) throw new CommandError('NOT_SUPPORTED', 'this host has no project schema to describe');
    const defs = root.$defs as JsonObject | undefined;
    const componentDefs = ((defs?.components as JsonObject | undefined)?.properties ?? {}) as JsonObject;
    const names = Object.keys(componentDefs);
    if (p.part === undefined) return { parts: [...SCHEMA_PARTS, ...names] };
    if (p.part === 'components') {
      return {
        part: 'components',
        components: names.map((name) => ({ name, summary: firstSentence((componentDefs[name] as JsonObject).description) })),
      };
    }
    let node: Json | undefined;
    if (names.includes(p.part)) node = componentDefs[p.part];
    else if (p.part === 'settings') node = (root.properties as JsonObject | undefined)?.settings;
    else if (p.part === 'environment') node = ((defs?.scene as JsonObject | undefined)?.properties as JsonObject | undefined)?.environment;
    else if ((SCHEMA_PARTS as readonly string[]).includes(p.part)) node = defs?.[p.part];
    if (node === undefined)
      throw new CommandError('NOT_FOUND', `there is no part "${p.part}" to describe; ask for one of: ${[...SCHEMA_PARTS, ...names].join(', ')}`, {
        parts: [...SCHEMA_PARTS, ...names],
      });
    return { part: p.part, schema: inlineRefs(node, defs ?? {}) };
  },
});

export const projectCommands = [
  projectCreate,
  projectOpen,
  projectSave,
  projectValidate,
  projectOutline,
  projectGet,
  projectUpdate,
  projectSchema,
  historyList,
  historyUndo,
  historyRedo,
];
