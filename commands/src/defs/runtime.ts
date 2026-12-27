/** Running the game: start it, step it with inputs, read its state, compare states, check conditions. */
import { evaluate } from '../conditions.ts';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { CONDITION, CONDITION_HELP, conditionsOf, INPUT_PROPERTIES, type ItemParams, itemsOf, MAX_TICKS, SAVE, SEQUENCE } from '../formats.ts';
import type { Json, JsonObject } from '../json.ts';
import { beginningAt } from '../progress.ts';
import type { Failure } from '../runner.ts';
import { diffSnapshots, type Run, type RunnerKind, type RuntimeController } from '../runtime.ts';
import type { Context } from '../types.ts';
import { LANGUAGE, needed } from './languages.ts';
import { COMPONENT, ID_PATTERN } from './util.ts';

export const DEFAULT_STEP_MS = 20_000;
export const MAX_STEP_MS = 120_000;

export function runtimeOf(ctx: Context): RuntimeController {
  const r = ctx.services.runtime;
  if (!r) throw new CommandError('NOT_SUPPORTED', 'this host cannot run games');
  return r;
}

/** The failure of a game, as the commands report it. */
export function failureJson(f: Failure): JsonObject {
  const d = f.diagnostic;
  return {
    kind: d.kind,
    message: d.message,
    terminated: f.terminated,
    ...(d.script !== undefined ? { script: d.script } : {}),
    ...(d.file !== undefined ? { file: d.file } : {}),
    ...(d.line !== undefined ? { line: d.line } : {}),
    ...(d.column !== undefined ? { column: d.column } : {}),
    ...(d.callback !== undefined ? { callback: d.callback } : {}),
    ...(d.entity !== undefined ? { entity: d.entity } : {}),
    ...(d.stack !== undefined ? { stack: d.stack } : {}),
  };
}

export const FAILURE = S.obj(
  { kind: S.str(), message: S.str(), terminated: S.bool() },
  { script: S.str(), file: S.str(), line: S.int(0), column: S.int(0), callback: S.str(), entity: S.int(0), stack: S.str() },
  {
    description:
      'Why the game stopped: kind "script" (a script threw), "api" (a script used the API wrongly), "limit" (a script went over a limit), "load" or "timeout". `terminated` means the game was ended and cannot be read any more.',
  },
);

export const CONDITION_RESULT = S.obj({ passed: S.bool(), message: S.str() }, { actual: S.any('What was found, when there is something to show.') });

/** The scene a game is in: the inspect reply names it when it lists entities, and the status always does. */
export function sceneOf(head: JsonObject): string {
  if (typeof head.scene === 'string' && head.scene !== '') return head.scene;
  const status = head.status;
  return status && typeof status === 'object' && !Array.isArray(status) && typeof status.scene === 'string' ? status.scene : '';
}

/** A status or variables object, or a note that it is too large to show here. */
const small = (v: JsonObject, max = 4000): JsonObject => {
  const text = JSON.stringify(v);
  return text.length <= max ? v : { omitted: `${text.length} characters; read it with runtime.state` };
};

const RUNNER = S.enums(
  ['sandbox', 'trusted'],
  '"sandbox" (default): headless Chrome with the network blocked. "trusted": in this process with no protection, only if the person who started the host allowed it.',
);

const SEED = S.int(0, 4294967295, 'Seed of the random numbers of the game; default: the seed in the project settings.');

const PLACE = S.obj(
  {
    scene: S.str({ description: 'The scene that begins.' }),
    point: S.str({ description: 'The name of the thing at which the player comes in; empty when they stand where the scene has them.' }),
    steps: S.int(0, undefined, 'How long the game had been played, in steps.'),
  },
  {},
  { description: 'Where a saved game goes on.' },
);

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export const runtimeRun = defineCommand<{ seed?: number; runner?: RunnerKind; goOn?: boolean; save?: JsonObject; from?: string; language?: string }>({
  name: 'runtime.run',
  title: 'Start the game',
  description:
    'Starts the project as a game, from tick 0, ending the game that was running. The scripts are compiled first (VALIDATION_FAILED with diagnostics if they do not compile). ' +
    'The game runs in headless Chrome with no way to reach the network and does not move by itself: advance it with runtime.step. ' +
    'It runs the project as it is now; after changing the project, start it again (runtime.status says when the game is out of date). ' +
    'A game begins from the start and knows nothing of earlier ones, unless it is told to go on: with `goOn` where the last game was saved, or with a `save` where that one was. With `from` it begins at a chapter, a quest or an ending, as if everything before it were done.',
  scope: 'run',
  params: S.obj(
    {},
    {
      seed: SEED,
      runner: RUNNER,
      goOn: S.bool('Go on where the last game was saved, like somebody who comes back later (runtime.saved says where that is).'),
      save: SAVE,
      from: S.str({
        pattern: ID_PATTERN,
        description: 'Begin where this chapter, quest or ending opens; progress.beginning says what is assumed for that.',
      }),
      language: { ...LANGUAGE, description: 'Play the game in this language (language.list); what is not translated is shown as the project has it.' },
    },
  ),
  result: S.obj(
    {
      runId: S.int(1),
      runner: S.str(),
      seed: S.int(0),
      stepHz: S.int(1),
      tick: S.int(0),
      scene: S.str(),
      hash: S.str({ description: 'State hash: equal hashes mean equal states.' }),
      scripts: S.int(0),
      buttons: S.arr(S.str(), { description: 'The button actions that `buttons` can name, in the order of the project settings.' }),
      warnings: S.arr(S.str()),
      ms: S.num(0),
    },
    { from: PLACE },
  ),
  examples: [
    { title: 'Start with another seed', params: { seed: 7 } },
    { title: 'Go on where the last game was saved', params: { goOn: true } },
    { title: 'Begin with the second chapter', params: { from: 'the-bridge' } },
  ],
  handler: async (ctx, p) => {
    const rt = runtimeOf(ctx);
    const kind = p.runner ?? 'sandbox';
    if (kind === 'trusted' && !(ctx.session.allowTrusted && rt.allowTrusted)) {
      throw new CommandError(
        'PERMISSION_DENIED',
        'the trusted runner runs the scripts in the host process with no protection, and a session cannot ask for it: only a person who runs `retro32 serve`, `call`, `check` or `test` on their own project with --allow-trusted gets it, and never a session of a relay or of the MCP server. Use the default sandboxed runner.',
      );
    }
    const issues = ctx.doc.validate();
    if (issues.length > 0) {
      throw new CommandError(
        'VALIDATION_FAILED',
        `the project is not valid, so it cannot run: ${issues.slice(0, 3).join('; ')}${issues.length > 3 ? ` (and ${issues.length - 3} more; project.validate lists them)` : ''}`,
        { issues: issues.slice(0, 20) },
      );
    }
    if ([p.goOn || undefined, p.save, p.from].filter((x) => x !== undefined).length > 1)
      throw new CommandError('INVALID_PARAMS', 'give one of "goOn" (the last game), "save" (this one) and "from" (a chapter), not two');
    if (p.goOn && !rt.kept?.place)
      throw new CommandError('INVALID_STATE', 'there is no saved game to go on with: no game has saved anything yet, or the last one has forgotten it');
    const started = performance.now();
    const beginning = p.from === undefined ? undefined : beginningAt(ctx.project, p.from);
    const language = p.language === undefined || p.language === ctx.project.language ? undefined : needed(ctx.project, p.language).translation.id;
    const save = p.goOn ? rt.kept?.record : (beginning?.record ?? p.save);
    const run = await rt.start(ctx.project, ctx.files, ctx.doc.revision, { runner: kind, save, language, ...(p.seed !== undefined ? { seed: p.seed } : {}) });
    const head = await rt.glance(run);
    const { warnings, save: news } = run.session.info;
    return {
      runId: run.id,
      runner: run.kind,
      seed: run.seed,
      stepHz: run.stepHz,
      tick: run.tick,
      scene: sceneOf(head),
      hash: String(head.hash ?? ''),
      scripts: run.scripts,
      buttons: [...run.buttons],
      warnings: [
        ...warnings,
        ...(news?.notes ?? []).map((note) => `in the save: ${note}`),
        ...(beginning?.assumed ?? []).map((a) => `assumed for "${p.from}": ${a}`),
      ],
      ms: Math.round((performance.now() - started) * 10) / 10,
      ...(news?.saved ? { from: news.saved } : {}),
    };
  },
});

export const runtimeSaved = defineCommand({
  name: 'runtime.saved',
  title: 'What the game has kept',
  description:
    'What the running game, or the one that ended last, has kept: `place` says where its saved game goes on, and `record` is all of it, with the variables that always stay. Both are missing when nothing was kept. ' +
    'A game saves with `saves.save()` in a script, with [save] in a dialogue, or at a Save point; variables with "keep": "always" are kept by themselves. ' +
    'Give the `record` to runtime.run as `save`, or put it into a test as its `save`, to begin there again. runtime.run with `goOn` does it in one step.',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({}, { place: PLACE, record: S.free('What to give to runtime.run or to a test as `save`.') }),
  handler: (ctx): JsonObject => {
    const kept = runtimeOf(ctx).kept;
    return kept ? { ...(kept.place ? { place: { ...kept.place } } : {}), record: kept.record } : {};
  },
});

export const runtimeStop = defineCommand({
  name: 'runtime.stop',
  title: 'End the game',
  description: 'Ends the running game and frees what it used. Snapshots taken before stay available, and so does what the game has kept (runtime.saved).',
  scope: 'run',
  params: S.obj({}),
  result: S.obj({ stopped: S.bool() }, { tick: S.int(0, undefined, 'The tick the game had reached.') }),
  handler: async (ctx): Promise<JsonObject> => {
    const run = await runtimeOf(ctx).stop();
    return run ? { stopped: true, tick: run.tick } : { stopped: false };
  },
});

export const runtimeStep = defineCommand<ItemParams & { until?: unknown[]; every?: number; maxMs?: number }>({
  name: 'runtime.step',
  title: 'Advance the game',
  description:
    'Advances the running game by `ticks` fixed steps (60 per second of game time by default) while holding the inputs `move`, `look`, `buttons`, and `press` or `pointer` (mouse and fingers); or by a `sequence` of such items. ' +
    'Input is deterministic: the same inputs from the same start give the same game. ' +
    'With `until` (conditions, see runtime.assert) the call stops as soon as all of them hold, checked every `every` ticks (default 10; the game may run up to `every - 1` ticks past the moment they became true); ' +
    '`stoppedBecause` says why it stopped: "ticks" (ran them all), "condition", "failure" (a script failed: the game stays readable) or "time" (`maxMs` was reached: call again to continue). ' +
    'The result carries the state hash and the status of the game.',
  scope: 'run',
  params: S.obj(
    {},
    {
      ticks: S.int(1, MAX_TICKS, 'How many ticks to run, holding the inputs beside it.'),
      ...INPUT_PROPERTIES,
      sequence: SEQUENCE,
      until: S.arr(CONDITION, { min: 1, max: 50, description: 'Stop as soon as all of these hold.' }),
      every: S.int(1, 600, 'With `until`: check every this many ticks (default 10).'),
      maxMs: S.int(100, MAX_STEP_MS, `Wall-clock budget of the call in milliseconds (default ${DEFAULT_STEP_MS}).`),
    },
  ),
  result: S.obj(
    {
      tick: S.int(0),
      steps: S.int(0, undefined, 'Ticks run by this call.'),
      complete: S.bool('True if the call did what it was asked: ran all the ticks, or `until` was met.'),
      stoppedBecause: S.enums(['ticks', 'condition', 'failure', 'time']),
      stepMs: S.num(0, undefined, 'CPU time of the simulation inside the game, in milliseconds.'),
      wallMs: S.num(0),
    },
    {
      until: S.arr(CONDITION_RESULT, { description: 'The conditions as last checked.' }),
      saved: { ...PLACE, description: 'Where the game was saved last, if it was saved during this call (runtime.saved has the rest).' },
      failure: FAILURE,
      hash: S.str(),
      status: S.free('The game status (score, state, ...). Read more with runtime.state.'),
    },
  ),
  examples: [
    { title: 'Run right for one second', params: { ticks: 60, move: [127, 0] } },
    {
      title: 'Jump, then wait until the game is won',
      params: {
        sequence: [
          { ticks: 20, buttons: ['jump'] },
          { ticks: 600, move: [127, 0] },
        ],
        until: [{ status: 'won', equals: true }],
      },
    },
    { title: 'Tap the middle of a picture of 320 by 224 pixels', params: { sequence: [{ ticks: 2, press: [160, 112] }, { ticks: 10 }] } },
  ],
  handler: async (ctx, p) => {
    const rt = runtimeOf(ctx);
    const run = rt.need();
    const items = itemsOf(p, 'runtime.step');
    if (p.every !== undefined && p.until === undefined) throw new CommandError('INVALID_PARAMS', '"every" goes with "until"');
    const until = conditionsOf(p.until, 'until');
    const r = await rt.step(run, items, { until, every: p.every ?? 10, maxWallMs: p.maxMs ?? DEFAULT_STEP_MS });
    let head: JsonObject | undefined;
    try {
      head = await rt.glance(run);
    } catch (e) {
      if (!(e instanceof CommandError)) throw e;
    }
    return {
      tick: r.tick,
      steps: r.steps,
      complete: r.complete,
      stoppedBecause: r.stoppedBecause,
      stepMs: r.stepMs,
      wallMs: r.wallMs,
      ...(r.until ? { until: r.until as unknown as Json[] } : {}),
      ...(r.saved ? { saved: { ...r.saved } } : {}),
      ...(r.failure ? { failure: failureJson(r.failure) } : {}),
      ...(head ? { hash: String(head.hash ?? ''), status: small((head.status ?? {}) as JsonObject) } : {}),
    };
  },
});

export const runtimeStatus = defineCommand({
  name: 'runtime.status',
  title: 'Status of the game',
  description:
    'Says whether a game is running and where it is: tick, scene, state hash, memory, the button actions, whether a script failed, and whether the project changed since the game started (`stale`: start it again to run the new project).',
  scope: 'read',
  params: S.obj({}),
  result: S.obj(
    { running: S.bool() },
    {
      runId: S.int(1),
      runner: S.str(),
      seed: S.int(0),
      stepHz: S.int(1),
      tick: S.int(0),
      scene: S.str(),
      hash: S.str(),
      worldHash: S.str({ description: 'Hash of the entities and components alone (the game variables are not in it).' }),
      memoryBytes: S.int(0),
      scripts: S.int(0),
      buttons: S.arr(S.str()),
      language: S.str({ description: 'The language that the game was started in, when that is not the one of the project.' }),
      stale: S.bool(),
      failure: FAILURE,
      status: S.free(),
      totals: S.obj({ stepMs: S.num(0), wallMs: S.num(0) }),
      recorded: S.obj({ inputRuns: S.int(0), hashes: S.int(0) }, {}, { description: 'What runtime.step has recorded so far, for replay.save.' }),
      snapshots: S.arr(S.str()),
      blocked: S.arr(S.str(), { description: 'What the sandbox stopped the game from doing (network requests, policy violations).' }),
    },
  ),
  handler: async (ctx) => {
    const rt = runtimeOf(ctx);
    const run = rt.current;
    if (!run) return { running: false, snapshots: [...rt.snapshots.keys()] };
    let head: JsonObject | undefined;
    try {
      head = await rt.glance(run);
    } catch (e) {
      if (!(e instanceof CommandError)) throw e;
    }
    return {
      running: true,
      runId: run.id,
      runner: run.kind,
      seed: run.seed,
      stepHz: run.stepHz,
      tick: run.tick,
      scripts: run.scripts,
      buttons: [...run.buttons],
      stale: rt.stale(run, ctx.project, ctx.files),
      ...(run.language === undefined ? {} : { language: run.language }),
      ...(run.failure ? { failure: failureJson(run.failure) } : {}),
      ...(head
        ? {
            scene: sceneOf(head),
            hash: String(head.hash ?? ''),
            worldHash: String(head.worldHash ?? ''),
            memoryBytes: typeof head.memoryBytes === 'number' ? head.memoryBytes : 0,
            status: small((head.status ?? {}) as JsonObject),
          }
        : {}),
      totals: { stepMs: Math.round(run.stepMs * 100) / 100, wallMs: Math.round(run.wallMs * 100) / 100 },
      recorded: { inputRuns: run.inputs.length, hashes: run.hashes.length },
      snapshots: [...rt.snapshots.keys()],
      blocked: run.session.blocked().slice(0, 20),
    };
  },
});

const ENTITY_FILTER = {
  tag: S.str({ min: 1, max: 64, description: 'Only entities with this tag.' }),
  has: COMPONENT,
};

export const runtimeState = defineCommand<{
  ids?: number[];
  name?: string;
  tag?: string;
  has?: string;
  fields?: string[];
  limit?: number;
  after?: number;
  entities?: boolean;
  status?: boolean;
  vars?: boolean;
  events?: { since: number; limit?: number };
  sounds?: boolean;
}>({
  name: 'runtime.state',
  title: 'Read the game state',
  description:
    'Reads the running game: its entities with their components, the game status and variables, and the events (trigger overlaps, animation markers, events and ends of dialogues, sounds that began) since a tick. With `sounds` it tells what is heard now. ' +
    'Pick entities by `ids`, `name`, `tag` or `has` (a component), choose components with `fields`, and page with `limit` and `after` (the `next` of the previous page). ' +
    'This reads without changing the game. The answer is at most 60,000 characters; parts that do not fit are named in `omitted`.',
  scope: 'read',
  params: S.obj(
    {},
    {
      ids: S.arr(S.int(1, 4294967295), { min: 1, max: 64, description: 'Only these entities.' }),
      name: S.str({ min: 1, max: 128, description: 'Only entities with exactly this name.' }),
      ...ENTITY_FILTER,
      fields: S.arr(COMPONENT, { max: 16, unique: true, description: 'Only these components (default: all; an empty list gives none).' }),
      limit: S.int(1, 500, 'Entities per page (default 25).'),
      after: S.int(0, 4294967295, 'Continue after this entity id.'),
      entities: S.bool('Include entities (default true).'),
      status: S.bool('Include the game status (default true).'),
      vars: S.bool('Include the game variables (default true).'),
      events: S.obj({ since: S.int(0) }, { limit: S.int(1, 200) }, { description: 'Include the events that happened at or after tick `since`.' }),
      sounds: S.bool('Include what is heard now: music, ambience, and every sound with how loud it is and from which side it comes (default false).'),
    },
  ),
  result: S.obj(
    { tick: S.int(0), hash: S.str(), worldHash: S.str() },
    {
      scene: S.str(),
      memoryBytes: S.int(0),
      total: S.int(0, undefined, 'How many entities match.'),
      entities: S.arr(S.free()),
      next: S.int(0, undefined, 'Pass as `after` to get the next page.'),
      status: S.free(),
      vars: S.free(),
      events: S.arr(S.free()),
      sounds: S.free(),
      omitted: S.arr(S.str()),
    },
  ),
  examples: [
    { title: 'Where is the player?', params: { name: 'Hero', fields: ['Transform2D'] } },
    { title: 'Only the status and variables', params: { entities: false } },
  ],
  handler: async (ctx, p) => {
    const rt = runtimeOf(ctx);
    const run = rt.need();
    const q = {
      limit: p.limit ?? 25,
      entities: p.entities ?? true,
      status: p.status ?? true,
      vars: p.vars ?? true,
      ...(p.ids ? { ids: p.ids } : {}),
      ...(p.name ? { name: p.name } : {}),
      ...(p.tag ? { tag: p.tag } : {}),
      ...(p.has ? { has: p.has } : {}),
      ...(p.fields ? { fields: p.fields } : {}),
      ...(p.after !== undefined ? { after: p.after } : {}),
      ...(p.events ? { events: p.events } : {}),
      ...(p.sounds ? { sounds: true } : {}),
    };
    const text = await rt.guard(run, () => run.session.inspect(q as never));
    const r = JSON.parse(text) as JsonObject;
    const out: JsonObject = {};
    const scene = sceneOf(r);
    if (scene) out.scene = scene;
    for (const k of ['tick', 'hash', 'worldHash', 'memoryBytes', 'total', 'entities', 'next', 'status', 'vars', 'events', 'sounds', 'omitted']) {
      if (r[k] !== undefined) out[k] = r[k] as Json;
    }
    return out;
  },
});

export const runtimeLogs = defineCommand<{ limit?: number; clear?: boolean }>({
  name: 'runtime.logs',
  title: 'Read the game log',
  description:
    'The lines the game wrote with `log` (at most 500 are kept, the newest last), with the tick each was written at. `clear` forgets them after reading, so the next call shows only new lines; only a session that may run the game (scope "run") can use it, because it changes what the next reader sees.',
  scope: 'read',
  params: S.obj({}, { limit: S.int(1, 500, 'Lines to return (default 100).'), clear: S.bool('Forget the lines that were returned.') }),
  result: S.obj({ lines: S.arr(S.obj({ level: S.enums(['info', 'warn', 'error']), text: S.str() }, { tick: S.int(0) })), total: S.int(0), dropped: S.int(0) }),
  handler: async (ctx, p) => {
    if (p.clear && !ctx.session.scopes.has('run')) {
      throw new CommandError(
        'PERMISSION_DENIED',
        'this session may read the log but not clear it: clearing changes what other readers see and needs the "run" scope',
        { required: 'run', granted: [...ctx.session.scopes] },
      );
    }
    const rt = runtimeOf(ctx);
    const run = rt.need();
    await rt.collectLogs(run);
    const all = run.logs;
    const lines = all.slice(Math.max(0, all.length - (p.limit ?? 100)));
    const out = {
      lines: lines.map((l) => ({ level: l.level, text: l.text, ...(l.tick !== undefined ? { tick: l.tick } : {}) })) as unknown as Json[],
      total: all.length,
      dropped: run.droppedLogs,
    };
    if (p.clear) run.logs = [];
    return out;
  },
});

export const runtimeScreenshot = defineCommand({
  name: 'runtime.screenshot',
  title: 'Take a screenshot',
  description:
    'A PNG picture of what the game draws now (base64 text), made by the same renderer the game uses in a browser; headless Chrome draws it in software, so it shows what is drawn, not how fast. Only the sandboxed runner can draw.',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({ width: S.int(1), height: S.int(1), backend: S.str(), png: S.str({ description: 'The PNG file, base64.' }), bytes: S.int(0) }),
  handler: async (ctx) => {
    const rt = runtimeOf(ctx);
    const run = rt.need();
    const shot = await rt.screenshot(run);
    return { width: shot.width, height: shot.height, backend: shot.backend, png: toBase64(shot.png), bytes: shot.png.length };
  },
});

const NAME_OF_SNAPSHOT = S.str({ pattern: '^[a-zA-Z0-9_-]{1,40}$', description: 'A name of 1 to 40 letters, digits, "-" and "_".' });

export const runtimeSnapshot = defineCommand<{ name: string; tag?: string; has?: string; entityName?: string }>({
  name: 'runtime.snapshot',
  title: 'Remember the game state',
  description:
    'Takes a snapshot of the game now (entities and components, status, variables) and keeps it under `name` until the host ends, to compare with runtime.diff. At most 8 snapshots are kept; using a name again replaces that snapshot. ' +
    'A filter (`tag`, `has`, `entityName`) takes part of the world. It keeps something on the host, so it needs the "run" scope; reading the game (runtime.state, runtime.diff) does not.',
  scope: 'run',
  params: S.obj(
    { name: NAME_OF_SNAPSHOT },
    { ...ENTITY_FILTER, entityName: S.str({ min: 1, max: 128, description: 'Only entities with exactly this name.' }) },
  ),
  result: S.obj({ name: S.str(), tick: S.int(0), entities: S.int(0), chars: S.int(0), hash: S.str(), replaced: S.bool() }),
  handler: async (ctx, p) => {
    const rt = runtimeOf(ctx);
    const run = rt.need();
    const filter = { ...(p.tag ? { tag: p.tag } : {}), ...(p.has ? { has: p.has } : {}), ...(p.entityName ? { name: p.entityName } : {}) };
    const replaced = rt.snapshots.has(p.name);
    const snap = await rt.capture(run, p.name, filter);
    rt.remember(snap);
    return { name: snap.name, tick: snap.tick, entities: snap.entities.length, chars: snap.chars, hash: snap.hash, replaced };
  },
});

export const runtimeDiff = defineCommand<{ from: string; to?: string }>({
  name: 'runtime.diff',
  title: 'Compare game states',
  description:
    'Compares a snapshot with another snapshot or with the game now (`to` "current", the default; taken with the same filter as `from`): the status and variables that differ, the entities that appeared or vanished, and, for every entity that changed, the values that are different. ' +
    'Lists at most 200 entities and 20 values each; `truncated` says when there are more.',
  scope: 'read',
  params: S.obj({ from: NAME_OF_SNAPSHOT }, { to: S.str({ min: 1, max: 40, description: 'A snapshot name or "current" (default).' }) }),
  result: S.obj(
    {
      from: S.obj({ name: S.str(), tick: S.int(0) }),
      to: S.obj({ name: S.str(), tick: S.int(0) }),
      identical: S.bool('True if nothing differs.'),
      status: S.arr(S.obj({ field: S.str() }, { from: S.any(), to: S.any() })),
      vars: S.arr(S.obj({ name: S.str() }, { from: S.any(), to: S.any() })),
      added: S.arr(S.obj({ id: S.int(0), name: S.str() })),
      removed: S.arr(S.obj({ id: S.int(0), name: S.str() })),
      changed: S.arr(S.obj({ id: S.int(0), name: S.str(), changes: S.arr(S.obj({ path: S.str() }, { from: S.any(), to: S.any() })) })),
      truncated: S.bool(),
    },
    {},
  ),
  handler: async (ctx, p) => {
    const rt = runtimeOf(ctx);
    const a = rt.snapshots.get(p.from);
    if (!a)
      throw new CommandError(
        'NOT_FOUND',
        `there is no snapshot "${p.from}"; the snapshots are: ${[...rt.snapshots.keys()].join(', ') || 'none'} (take one with runtime.snapshot)`,
      );
    let b = p.to === undefined || p.to === 'current' ? undefined : rt.snapshots.get(p.to);
    if (p.to !== undefined && p.to !== 'current' && !b) throw new CommandError('NOT_FOUND', `there is no snapshot "${p.to}"; use "current" for the game now`);
    if (!b) b = await rt.capture(rt.need(), 'current', a.filter);
    else if (JSON.stringify(a.filter) !== JSON.stringify(b.filter))
      throw new CommandError('INVALID_PARAMS', `"${a.name}" and "${b.name}" were taken with different filters, so they cannot be compared`);
    const d = diffSnapshots(a, b);
    const identical = d.status.length === 0 && d.vars.length === 0 && d.added.length === 0 && d.removed.length === 0 && d.changed.length === 0;
    return {
      from: { name: a.name, tick: a.tick },
      to: { name: b.name, tick: b.tick },
      identical,
      status: d.status as unknown as Json[],
      vars: d.vars as unknown as Json[],
      added: d.added as unknown as Json[],
      removed: d.removed as unknown as Json[],
      changed: d.changed as unknown as Json[],
      truncated: d.truncated,
    };
  },
});

export const runtimeAssert = defineCommand<{ conditions: unknown[] }>({
  name: 'runtime.assert',
  title: 'Check the game state',
  description: `Checks conditions about the running game and reports each one with what was found. A condition that does not hold is a result, not an error (\`passed\` is false). ${CONDITION_HELP}`,
  scope: 'read',
  params: S.obj({ conditions: S.arr(CONDITION, { min: 1, max: 50 }) }),
  result: S.obj({ passed: S.bool('True if every condition holds.'), tick: S.int(0), results: S.arr(CONDITION_RESULT) }),
  examples: [
    {
      title: 'The player collected three coins and stands near x = 48',
      params: {
        conditions: [
          { var: 'collected', gte: 3 },
          { entity: { name: 'Hero' }, component: 'Transform2D', path: '/position/0', approx: 48, tolerance: 1 },
        ],
      },
    },
  ],
  handler: async (ctx, p) => {
    const rt = runtimeOf(ctx);
    const run = rt.need();
    const conditions = conditionsOf(p.conditions, 'conditions');
    const view = rt.view(run);
    const results = [];
    for (const c of conditions) results.push(await evaluate(c, view));
    return { passed: results.every((r) => r.passed), tick: run.tick, results: results as unknown as Json[] };
  },
});

export type { Run };

export const runtimeCommands = [
  runtimeRun,
  runtimeStop,
  runtimeStep,
  runtimeStatus,
  runtimeState,
  runtimeSaved,
  runtimeLogs,
  runtimeScreenshot,
  runtimeSnapshot,
  runtimeDiff,
  runtimeAssert,
];
