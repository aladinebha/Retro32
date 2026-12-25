/** The chapters, quests and endings of a game: what there is, what is missing, and how they are changed. */

import { closest } from '@retro32/protocol/alike';
import { MAX_PROGRESS, MAX_REWARDS, PROGRESS_KINDS, type ProgressKind, type ProgressNode, type ProgressReward } from '@retro32/protocol/progress';
import { comparisonsIn, type StoryCondition } from '@retro32/protocol/story';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { textFiles } from '../files.ts';
import { deepEqual, type Json, type JsonObject, type RJson, type RObject } from '../json.ts';
import { beginningAt, conditionText, family, gapsIn, nameOf, progressOf, settersIn, usersOf } from '../progress.ts';
import { everyStoryStep } from '../story-check.ts';
import { conditionFrom } from '../story-text.ts';
import type { Context } from '../types.ts';
import { ID_PATTERN, needTx, SCENE_ID } from './util.ts';

const NODE = S.str({ pattern: ID_PATTERN, description: 'The id of a chapter, a quest or an ending: lower-case letters, digits, "-" and "_".' });
const KIND = S.enums(PROGRESS_KINDS, 'What it is, for people and for the map. The engine gives it no meaning.');
const CONDITION = (what: string) =>
  S.oneOf(S.str({ min: 1, max: 2000, description: `${what} In the words of the story: "has_key and coins >= 5", "the-gate is done".` }), { type: 'null' });
const START = S.obj({ scene: SCENE_ID }, { at: S.str({ min: 1, max: 128, description: 'The name of the thing at which the player comes in.' }) });
const REWARD = S.obj({ type: S.enums(['set', 'add'], 'Whether the value is put into the variable or added to it.'), var: S.str({ max: 32 }), value: S.any() });
const GAP = S.obj({ message: S.str() }, { node: S.str(), dialogue: S.str(), passage: S.str(), scene: S.str(), cinematic: S.str() });

function needed(project: RObject, id: string): { nodes: readonly ProgressNode[]; index: number; node: ProgressNode } {
  const nodes = progressOf(project);
  const index = nodes.findIndex((n) => n.id === id);
  const node = nodes[index];
  if (node) return { nodes, index, node };
  const meant = closest(
    id,
    nodes.map((n) => n.id),
  );
  throw new CommandError(
    'NOT_FOUND',
    `the project has no chapter, quest or ending "${id}"${meant === undefined ? '; progress.list shows what it has' : `: did you mean "${meant}"?`}`,
  );
}

export const progressList = defineCommand<{ in?: string }>({
  name: 'progress.list',
  title: 'List the chapters, quests and endings',
  description:
    'Lists the acts, chapters, quests and endings of the game in their order, with the conditions that they wait for in the words of the story. `setBy` names every place that changes a variable of those conditions. ' +
    '`gaps` says what is missing: an ending that nobody can reach and why, a dialogue that nothing plays, a passage that is still empty, a scene that nothing leads to.',
  scope: 'read',
  params: S.obj({}, { in: { ...NODE, description: 'Only this one and what is a part of it.' } }),
  result: S.obj({
    nodes: S.arr(
      S.obj(
        { id: S.str(), kind: KIND },
        {
          in: S.str(),
          label: S.str(),
          about: S.str(),
          optional: S.bool(),
          needs: S.str(),
          done: S.str(),
          failed: S.str(),
          start: START,
          gives: S.arr(REWARD),
        },
      ),
    ),
    setBy: S.free('For each variable that a condition asks for: the dialogues, scripts and quests that change it.'),
    gaps: S.arr(GAP),
  }),
  handler: (ctx, p) => {
    const all = progressOf(ctx.project);
    const nodes = p.in === undefined ? all : family(all, needed(ctx.project, p.in).index);
    const setters = settersIn(ctx.project, ctx.files);
    const asked = new Set(nodes.flatMap((n) => [n.needs, n.done, n.failed].flatMap((c) => (c ? [...comparisonsIn(c)].map((x) => x.name) : []))));
    const ids = new Set(nodes.map((n) => n.id));
    return {
      nodes: nodes.map((n) => {
        const { needs, done, failed, ...rest } = n;
        const words = Object.entries({ needs, done, failed }).flatMap(([key, c]) => (c ? [[key, conditionText(c)]] : []));
        return { ...rest, ...Object.fromEntries(words) } as unknown as JsonObject;
      }),
      setBy: Object.fromEntries([...asked].map((name) => [name, [...(setters.get(name) ?? [])]])),
      gaps: gapsIn(ctx.project, ctx.files, setters).filter((g) => p.in === undefined || (g.node !== undefined && ids.has(g.node))) as unknown as Json,
    } as unknown as JsonObject;
  },
});

interface SetParams {
  id: string;
  kind?: ProgressKind;
  label?: string | null;
  about?: string | null;
  in?: string | null;
  before?: string | null;
  optional?: boolean;
  needs?: string | null;
  done?: string | null;
  failed?: string | null;
  gives?: ProgressReward[] | null;
  start?: { scene: string; at?: string } | null;
}

export const progressSet = defineCommand<SetParams>({
  name: 'progress.set',
  title: 'Add or change a chapter, a quest or an ending',
  description:
    'Adds an act, a chapter, a quest or an ending, or changes one; what is left out stays, and null takes it away. Nobody switches them by hand: each is locked until it is part of something open and its `needs` hold, and done when `done` holds, or, without `done`, when all its parts are that are not optional. ' +
    'So a dialogue or a script only changes a variable, and the engine does the rest. States go forward only and are part of the saved game. Dialogues can ask for them ("[if the-gate is done]"), and scripts with progress.state("the-gate").',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: NODE },
    {
      kind: { ...KIND, description: `${KIND.description} Needed for a new one.` },
      label: S.oneOf(S.str({ min: 1, max: 128, description: 'Its name for people.' }), { type: 'null' }),
      about: S.oneOf(S.str({ min: 1, max: 1000, description: 'What happens in it, for the people who make the game.' }), { type: 'null' }),
      in: S.oneOf({ ...NODE, description: 'What it is a part of: a quest of a chapter, a chapter of an act.' }, { type: 'null' }),
      before: S.oneOf({ ...NODE, description: 'It stands in front of this one, which is part of the same. null puts it at the end.' }, { type: 'null' }),
      optional: S.bool('What it is a part of can be done without it.'),
      needs: CONDITION('It stays locked until this holds.'),
      done: CONDITION('It is done when this holds.'),
      failed: CONDITION('It has failed when this holds before it is done.'),
      gives: S.oneOf(S.arr(REWARD, { max: MAX_REWARDS, description: 'What happens to variables when it is done, once.' }), { type: 'null' }),
      start: S.oneOf(START, { type: 'null' }),
    },
  ),
  result: S.obj({ created: S.bool() }),
  examples: [
    { title: 'A first chapter', params: { id: 'the-gate', kind: 'chapter', label: 'The gate', start: { scene: 'garden' } } },
    { title: 'A quest in it that is done when a variable says so', params: { id: 'find-key', kind: 'quest', in: 'the-gate', done: 'has_key' } },
    {
      title: 'One that can be left out, and what it gives',
      params: { id: 'flowers', kind: 'quest', in: 'the-gate', optional: true, done: 'flowers >= 3', gives: [{ type: 'add', var: 'coins', value: 10 }] },
    },
    { title: 'A good end', params: { id: 'good-end', kind: 'ending', needs: 'the-gate is done', done: 'trust >= 3' } },
  ],
  handler: (ctx, { id, before, ...given }) => {
    const tx = needTx(ctx);
    const nodes = progressOf(ctx.project);
    const old = nodes.find((n) => n.id === id);
    const kind = given.kind ?? old?.kind;
    if (kind === undefined) throw new CommandError('INVALID_PARAMS', `there is no "${id}" yet: say what it is with "kind" (${PROGRESS_KINDS.join(', ')})`);
    if (!old && nodes.length >= MAX_PROGRESS) throw new CommandError('LIMIT_EXCEEDED', `a game has at most ${MAX_PROGRESS} chapters, quests and endings`);
    if (typeof given.in === 'string') {
      const { index } = needed(ctx.project, given.in);
      if (old && family(nodes, nodes.indexOf(old)).includes(nodes[index] as ProgressNode))
        throw new CommandError('INVALID_STATE', `${nameOf(old)} cannot be a part of itself, or of something in it`);
    }
    const next: Record<string, unknown> = { id, kind };
    const words = (key: 'needs' | 'done' | 'failed'): StoryCondition | null | undefined => {
      const text = given[key];
      return typeof text === 'string' ? conditionFrom(text, `"${key}"`) : text;
    };
    const values = { ...given, needs: words('needs'), done: words('done'), failed: words('failed') };
    for (const key of ['in', 'label', 'about', 'optional', 'needs', 'done', 'failed', 'start', 'gives'] as const) {
      const value = values[key] === undefined ? old?.[key] : values[key];
      // What holds without being said is not written down.
      if (value === undefined || value === null || value === false || (Array.isArray(value) && value.length === 0)) continue;
      next[key] = value;
    }
    const list = placed(nodes, next as unknown as ProgressNode, before);
    if (nodes.length === 0) tx.set('/progress', list as unknown as Json);
    else if (old && list.every((n, i) => n.id === nodes[i]?.id)) {
      if (!deepEqual(old as unknown as RJson, next as unknown as RJson)) tx.set(`/progress/${nodes.indexOf(old)}`, next as unknown as Json);
    } else if (!old) tx.insert(`/progress/${list.findIndex((n) => n.id === id)}`, next as unknown as Json);
    else tx.set('/progress', list as unknown as Json);
    ctx.describe(`${old ? 'change' : 'add'} ${nameOf(next as unknown as ProgressNode)}`);
    return { created: !old };
  },
});

/** The list with a node in its place, together with everything that is a part of it. */
function placed(nodes: readonly ProgressNode[], node: ProgressNode, before: string | null | undefined): ProgressNode[] {
  const at = nodes.findIndex((n) => n.id === node.id);
  const old = nodes[at];
  const own = old ? [node, ...family(nodes, at).slice(1)] : [node];
  const rest = nodes.filter((n) => n.id !== node.id && !own.includes(n));
  if (typeof before === 'string') {
    const to = rest.findIndex((n) => n.id === before);
    if (to < 0) throw new CommandError('NOT_FOUND', `there is no "${before}" that it could stand in front of`);
    if (rest[to]?.in !== node.in) throw new CommandError('INVALID_STATE', `"${before}" is not a part of the same: give "in" as well`);
    return [...rest.slice(0, to), ...own, ...rest.slice(to)];
  }
  if (old && old.in === node.in && before === undefined) return nodes.map((n) => (n.id === node.id ? node : n));
  if (node.in === undefined) return [...rest, ...own];
  const parent = rest.findIndex((n) => n.id === node.in);
  const last = family(rest, parent).at(-1) as ProgressNode;
  const end = rest.indexOf(last) + 1;
  return [...rest.slice(0, end), ...own, ...rest.slice(end)];
}

const CALL = /(\bprogress\s*(?:\?\.|\.)\s*(?:state|isDone)\s*\(\s*)(['"`])([a-z0-9][a-z0-9_-]{0,63})\2/g;

/** Every place that names a node in a condition. */
function* namesOf(value: RJson | undefined, id: string, pointer: string): Generator<string> {
  if (value === null || typeof value !== 'object') return;
  for (const [key, x] of Object.entries(value)) {
    if (key === 'node' && x === id) yield `${pointer}/node`;
    else yield* namesOf(x as RJson, id, `${pointer}/${key}`);
  }
}

export const progressRename = defineCommand<{ id: string; to: string }>({
  name: 'progress.rename',
  title: 'Give a chapter, a quest or an ending another id',
  description:
    'Changes the id, and with it every condition, dialogue and call of `progress` in a script that names it. Its name for people is the `label` (progress.set). A saved game that knows it by its old id begins that one anew.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: NODE, to: NODE }),
  result: S.obj({ updated: S.int(0, undefined, 'How many places were changed with it.') }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { nodes, index } = needed(ctx.project, p.id);
    if (p.to === p.id) return { updated: 0 };
    if (nodes.some((n) => n.id === p.to)) throw new CommandError('INVALID_STATE', `there is a "${p.to}" already`);
    const places = [...namesOf(ctx.project.progress, p.id, '/progress')];
    for (const { step, pointer } of everyStoryStep(ctx.project)) {
      if (step.type === 'if') places.push(...namesOf(step.when as unknown as RJson, p.id, `${pointer}/when`));
      if (step.type === 'choose')
        for (const [i, c] of step.choices.entries()) places.push(...namesOf(c.when as unknown as RJson, p.id, `${pointer}/choices/${i}/when`));
    }
    for (const [i, n] of nodes.entries()) if (n.in === p.id) places.push(`/progress/${i}/in`);
    tx.set(`/progress/${index}/id`, p.to);
    for (const at of places) tx.set(at, p.to);
    ctx.describe(`rename "${p.id}" to "${p.to}"`);
    return { updated: places.length + renameInScripts(ctx, p.id, p.to) };
  },
});

function renameInScripts(ctx: Context, from: string, to: string): number {
  let count = 0;
  for (const [path, text] of textFiles(ctx.files)) {
    if (!path.startsWith('scripts/')) continue;
    const next = text.replace(CALL, (all, call: string, quote: string, name: string) => {
      if (name !== from) return all;
      count++;
      return `${call}${quote}${to}${quote}`;
    });
    if (next !== text) needTx(ctx).writeFile(path, next);
  }
  return count;
}

export const progressDelete = defineCommand<{ id: string; parts?: boolean }>({
  name: 'progress.delete',
  title: 'Delete a chapter, a quest or an ending',
  description:
    'Removes it. Refused (and nothing changes) while another one, a dialogue or a script asks for it, and while something is a part of it, unless `parts` says that those go too. The message names them.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: NODE }, { parts: S.bool('Delete everything that is a part of it, too.') }),
  result: S.obj({ deleted: S.arr(S.str()) }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { nodes, index, node } = needed(ctx.project, p.id);
    const gone = family(nodes, index);
    if (gone.length > 1 && !p.parts)
      throw new CommandError(
        'INVALID_STATE',
        `${some(gone.slice(1).map(nameOf))} ${gone.length > 2 ? 'are' : 'is'} a part of ${nameOf(node)}: give "parts" to delete everything together`,
      );
    const names = new Set(gone.map(nameOf));
    const users = [...new Set(gone.flatMap((n) => usersOf(ctx.project, ctx.files, n.id)))].filter((u) => !names.has(u));
    if (users.length > 0) throw new CommandError('INVALID_STATE', `${nameOf(node)} is asked for by ${some(users)}: change that first`);
    if (gone.length === nodes.length) tx.remove('/progress');
    else for (const n of [...gone].reverse()) tx.remove(`/progress/${nodes.indexOf(n)}`);
    ctx.describe(`delete ${nameOf(node)}`);
    return { deleted: gone.map((n) => n.id) };
  },
});

const some = (names: readonly string[]): string => `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`;

export const progressBeginning = defineCommand<{ id: string }>({
  name: 'progress.beginning',
  title: 'How the game stands at a chapter',
  description:
    'Works out a saved game that stands where a chapter, a quest or an ending opens: everything that it needs is done, and the variables have the values that this asks for. `assumed` says which ones. ' +
    'runtime.run with `from` starts the game there in one step; the `save` can also go into a test, or be changed first.',
  scope: 'read',
  params: S.obj({ id: NODE }),
  result: S.obj({ save: S.free('What to give to runtime.run or to a test as `save`.'), assumed: S.arr(S.str()) }),
  handler: (ctx, p) => {
    needed(ctx.project, p.id);
    const { record, assumed } = beginningAt(ctx.project, p.id);
    return { save: record, assumed };
  },
});

export const progressCommands = [progressList, progressSet, progressRename, progressDelete, progressBeginning];
