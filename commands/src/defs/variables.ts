/** Game variables: what a project declares, where they are used, and how they are changed without leaving a use behind. */

import { declarationsFor, usesInProject, usesInScript, type VariableUse } from '@retro32/project';
import { closest } from '@retro32/protocol/alike';
import {
  isVariableName,
  KEEPS,
  type Keep,
  MAX_DECLARED,
  VARIABLE_KINDS,
  type Variable,
  type VariableKind,
  type VariableValue,
} from '@retro32/protocol/variables';
import { cinematicsOf } from '../cinematics.ts';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { type Files, textFiles } from '../files.ts';
import { deepEqual, isRObject, type Json, type JsonObject, type RJson, type RObject } from '../json.ts';
import type { Context } from '../types.ts';
import { appendTo, everyComponents, isInQuotes, list, needTx } from './util.ts';

const VARIABLE = { pattern: '^[A-Za-z_][A-Za-z0-9_]{0,31}$' };
const NAME = S.str({ ...VARIABLE, description: 'The name: letters, digits and "_", at most 32, not beginning with a digit.' });
const BEGINS = S.str({
  pattern: '^([A-Za-z_][A-Za-z0-9_]{0,30})?$',
  description: 'Instead of `id`: a family, for names that scripts make up, such as "door_" for `door_1`, `door_2`. An empty text allows every name.',
});
const KIND = S.enums(
  VARIABLE_KINDS,
  '"int" is a whole number, "number" any number, "bool" true or false, "text" words, "list" up to 16 numbers, and "any" takes all of them.',
);
const KEEP = S.enums(
  KEEPS,
  'What becomes of it when the game ends: "saved" is a part of the saved game (this is so when nothing is said), "always" stays also when a new game begins, like a best score, and "never" is kept by nothing.',
);
const VALUE = S.oneOf({ type: 'number' }, { type: 'boolean' }, S.str({ max: 256 }), S.arr(S.num(), { max: 16 }));
const orNothing = (schema: ReturnType<typeof S.num> | typeof VALUE | typeof KEEP) => S.oneOf(schema, { type: 'null' });

const variablesOf = (project: RObject): Variable[] => list(project.variables) as unknown as Variable[];
const called = (v: { id?: string; begins?: string }): string => (v.id === undefined ? `every name that begins with "${v.begins}"` : `"${v.id}"`);

/** Everything in the project that names a variable. */
function everyUse(project: RObject, files: Files): VariableUse[] {
  const uses = [...usesInProject(project)];
  for (const [path, text] of textFiles(files)) if (path.startsWith('scripts/')) uses.push(...usesInScript(text, path).uses);
  return uses;
}

function find(project: RObject, { id, begins }: { id?: string; begins?: string }): number {
  if ((id === undefined) === (begins === undefined)) throw new CommandError('INVALID_PARAMS', 'give either `id` or `begins`');
  return variablesOf(project).findIndex((v) => (id === undefined ? v.begins === begins : v.id === id));
}

function needed(project: RObject, which: { id?: string; begins?: string }): { index: number; found: Variable } {
  const index = find(project, which);
  const found = variablesOf(project)[index];
  if (found) return { index, found };
  const names = variablesOf(project).flatMap((v) => v.id ?? []);
  const meant = which.id === undefined ? undefined : closest(which.id, names);
  throw new CommandError(
    'NOT_FOUND',
    `the project does not declare ${called(which)}${meant === undefined ? '; variable.list shows what it does' : `: did you mean "${meant}"?`}`,
  );
}

const PLACES = 5;

export const variableList = defineCommand<{ find?: string; limit?: number; after?: string }>({
  name: 'variable.list',
  title: 'List the game variables',
  description:
    'Lists the game variables that the project declares, with their types and how often and where they are used. Stories and scripts share them, and may only use names that are declared (variable.set). ' +
    'At most `limit` per call (default 200); when `next` is given, call again with `after` set to it.',
  scope: 'read',
  params: S.obj(
    {},
    { find: S.str({ max: 64, description: 'Part of the name, the label or the group (case-insensitive).' }), limit: S.int(1, 500), after: NAME },
  ),
  result: S.obj(
    {
      variables: S.arr(
        S.obj(
          { type: KIND, uses: S.int(0), places: S.arr(S.str(), { description: `Where it is used, at most ${PLACES}.` }) },
          { id: S.str(), begins: S.str(), start: S.any(), min: S.num(), max: S.num(), keep: KEEP, group: S.str(), label: S.str() },
        ),
      ),
      total: S.int(0, undefined, 'How many variables match.'),
    },
    { next: S.str() },
  ),
  handler: (ctx, p) => {
    const places = new Map<string, { uses: number; where: Set<string> }>();
    for (const u of everyUse(ctx.project, ctx.files)) {
      const of = places.get(u.name) ?? { uses: 0, where: new Set() };
      of.uses++;
      of.where.add(u.where);
      places.set(u.name, of);
    }
    const wanted = p.find?.toLowerCase();
    const matches = variablesOf(ctx.project).filter(
      (v) => wanted === undefined || [v.id, v.begins, v.label, v.group].some((text) => text?.toLowerCase().includes(wanted)),
    );
    const from = p.after === undefined ? 0 : matches.findIndex((v) => v.id === p.after) + 1;
    const page = matches.slice(from, from + (p.limit ?? 200));
    const last = page.at(-1)?.id;
    return {
      variables: page.map((v) => {
        const of = v.id === undefined ? undefined : places.get(v.id);
        return { ...v, uses: of?.uses ?? 0, places: [...(of?.where ?? [])].slice(0, PLACES) } as unknown as JsonObject;
      }),
      total: matches.length,
      ...(from + page.length < matches.length && last !== undefined ? { next: last } : {}),
    };
  },
});

interface SetParams {
  id?: string;
  begins?: string;
  type?: VariableKind;
  start?: VariableValue | null;
  min?: number | null;
  max?: number | null;
  keep?: Keep | null;
  group?: string | null;
  label?: string | null;
}

export const variableSet = defineCommand<SetParams>({
  name: 'variable.set',
  title: 'Declare or change a game variable',
  description:
    'Declares a game variable, or changes the declaration of one; what is left out stays, and null takes it away. Stories (`[set coins 5]`, `{coins}`) and scripts (`vars.get("coins")`) may only use declared names, so that a name with a typing mistake is found. ' +
    'Without `start` a variable is not there until something is put into it, and counts as 0, as false and as no text. A number is kept between `min` and `max`.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    {},
    {
      id: NAME,
      begins: BEGINS,
      type: { ...KIND, description: `${KIND.description} Left out for a new variable: what its uses and \`start\` say.` },
      start: { ...orNothing(VALUE), description: 'What it holds when the game begins.' },
      min: orNothing(S.num()),
      max: orNothing(S.num()),
      keep: orNothing(KEEP),
      group: S.oneOf(S.str({ min: 1, max: 64, description: 'A heading for people, such as "Village".' }), { type: 'null' }),
      label: S.oneOf(S.str({ min: 1, max: 128, description: 'What people call it.' }), { type: 'null' }),
    },
  ),
  result: S.obj({ created: S.bool(), type: KIND }),
  examples: [
    { title: 'Coins that begin at 3 and never go below 0', params: { id: 'coins', type: 'int', start: 3, min: 0 } },
    { title: 'One for each door that a script names', params: { begins: 'door_', type: 'bool' } },
    { title: 'A best score, which stays when a new game begins', params: { id: 'best', type: 'int', start: 0, keep: 'always' } },
  ],
  handler: (ctx, { id, begins, ...given }) => {
    const tx = needTx(ctx);
    const index = find(ctx.project, { id, begins });
    if (id !== undefined && !isVariableName(id))
      throw new CommandError('INVALID_PARAMS', `a variable cannot be called "${id}": the engine uses that name itself`);
    const old = variablesOf(ctx.project)[index];
    if (!old && variablesOf(ctx.project).length >= MAX_DECLARED)
      throw new CommandError(
        'LIMIT_EXCEEDED',
        `a project can declare at most ${MAX_DECLARED} variables: scripts can keep a list in one, or use a family (\`begins\`)`,
      );
    const named = id === undefined ? { begins } : { id };
    const next: JsonObject = { ...named, type: given.type ?? old?.type ?? guess(ctx, id, given.start) } as unknown as JsonObject;
    for (const key of ['start', 'min', 'max', 'keep', 'group', 'label'] as const) {
      const value = given[key] === undefined ? old?.[key] : given[key];
      // What holds without being said is not written down.
      if (value !== undefined && value !== null && !(key === 'keep' && value === 'saved')) next[key] = value as Json;
    }
    if (!old) declare(ctx, [next as unknown as Variable]);
    else if (!deepEqual(old as unknown as RJson, next)) tx.set(`/variables/${index}`, next);
    ctx.describe(`${old ? 'change' : 'declare'} the variable ${called(named)}`);
    return { created: !old, type: next.type as string };
  },
});

/** The type of a new variable: what its start is and what is done with it. */
function guess(ctx: Context, id: string | undefined, start: VariableValue | null | undefined): VariableKind {
  if (id === undefined) return 'any';
  const uses = everyUse(ctx.project, ctx.files).filter((u) => u.name === id);
  const own = start === undefined || start === null ? [] : [{ name: id, where: '', puts: Array.isArray(start) ? ('list' as const) : kindOfValue(start) }];
  return declarationsFor([...uses, ...own])[0]?.type ?? 'any';
}

const kindOfValue = (v: number | boolean | string): VariableKind =>
  typeof v === 'boolean' ? 'bool' : typeof v === 'string' ? 'text' : Number.isInteger(v) ? 'int' : 'number';

/** Adds declarations to the project. The list stands before the assets, where a reader looks for it. */
export function declare(ctx: Context, variables: readonly Variable[]): void {
  const tx = needTx(ctx);
  if (variables.length === 0) return;
  if (!Array.isArray(ctx.project.variables)) tx.set('/variables', variables as unknown as Json);
  else for (const v of variables) appendTo(tx, 'variables', v as unknown as Json);
}

/** Renames a variable in a text that shows it: `{coins}` and `{coins:3}`. */
const inText = (text: string, from: string, to: string): string => text.replace(new RegExp(`\\{${from}(?=[:}])`, 'g'), `{${to}`);

/** Every place of the story and of the texts in scenes that names a variable, with what stands there after it got another name. */
function* renamed(project: RObject, from: string, to: string): Generator<[pointer: string, value: string]> {
  function* walk(value: RJson | undefined, pointer: string): Generator<[string, string]> {
    if (Array.isArray(value)) for (const [i, x] of value.entries()) yield* walk(x, `${pointer}/${i}`);
    if (!isRObject(value)) return;
    for (const [key, x] of Object.entries(value)) {
      if (typeof x !== 'string') yield* walk(x, `${pointer}/${key}`);
      else if (key === 'var' && x === from) yield [`${pointer}/${key}`, to];
      else if ((key === 'text' || (key === 'name' && !pointer.startsWith('/cinematics'))) && inText(x, from, to) !== x)
        yield [`${pointer}/${key}`, inText(x, from, to)];
    }
  }
  yield* walk(project.story, '/story');
  // Only what stands under "var": the label of a quest is no text of the game.
  for (const [at, value] of walk(project.progress, '/progress')) if (at.endsWith('/var')) yield [at, value];
  yield* walk(project.cinematics, '/cinematics');
  for (const [i, c] of cinematicsOf(project).entries()) if (c.once === from) yield [`/cinematics/${i}/once`, to];
  yield* walk(project.translations, '/translations');
  for (const { components, pointer } of everyComponents(project, 'Text2D')) yield* walk(components.Text2D, `${pointer}/Text2D`);
}

const VARS_CALL = /(\bvars\s*(?:\?\.|\.)\s*(?:get|set|delete)\s*\(\s*)(['"`])([A-Za-z_][A-Za-z0-9_]{0,31})\2/g;

export const variableRename = defineCommand<{ id: string; to: string }>({
  name: 'variable.rename',
  title: 'Rename a game variable',
  description:
    'Gives a variable another name, in the declaration, in all dialogues and texts, and in scripts where the name stands in vars.get, vars.set or vars.delete. `scripts` lists the files that still have the old name in quotes somewhere else.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: NAME, to: NAME }),
  result: S.obj({
    updated: S.int(0, undefined, 'How many places were changed with it.'),
    scripts: S.arr(S.str(), { description: 'Script files that have the old name in quotes in another place; look at them.' }),
  }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index } = needed(ctx.project, { id: p.id });
    if (p.to === p.id) return { updated: 0, scripts: [] };
    if (find(ctx.project, { id: p.to }) >= 0) throw new CommandError('INVALID_STATE', `there is a variable "${p.to}" already`);
    if (!isVariableName(p.to)) throw new CommandError('INVALID_PARAMS', `a variable cannot be called "${p.to}": the engine uses that name itself`);
    const changes = [...renamed(ctx.project, p.id, p.to)];
    tx.set(`/variables/${index}/id`, p.to);
    for (const [at, value] of changes) tx.set(at, value);
    let inScripts = 0;
    const scripts: string[] = [];
    for (const [path, text] of textFiles(ctx.files)) {
      if (!path.startsWith('scripts/')) continue;
      const next = text.replace(VARS_CALL, (all, call: string, quote: string, name: string) => {
        if (name !== p.id) return all;
        inScripts++;
        return `${call}${quote}${p.to}${quote}`;
      });
      if (next !== text) tx.writeFile(path, next);
      if (isInQuotes(next, p.id)) scripts.push(path);
    }
    ctx.describe(`rename the variable "${p.id}" to "${p.to}"`);
    return { updated: changes.length + inScripts, scripts: scripts.sort() };
  },
});

export const variableDelete = defineCommand<{ id?: string; begins?: string }>({
  name: 'variable.delete',
  title: 'Delete a game variable',
  description:
    'Removes the declaration of a variable, or of a family (`begins`). Refused (and nothing changes) while a dialogue, a text or a script uses the variable: the message names them.',
  scope: 'edit',
  transactional: true,
  params: S.obj({}, { id: NAME, begins: BEGINS }),
  result: S.obj({}),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index } = needed(ctx.project, p);
    const users = p.id === undefined ? [] : [...new Set(everyUse(ctx.project, ctx.files).flatMap((u) => (u.name === p.id ? [u.where] : [])))];
    if (users.length > 0)
      throw new CommandError(
        'INVALID_STATE',
        `the variable "${p.id}" is used by ${users.slice(0, 3).join(', ')}${users.length > 3 ? ` and ${users.length - 3} more` : ''}: change that first`,
      );
    if (variablesOf(ctx.project).length === 1) tx.remove('/variables');
    else tx.remove(`/variables/${index}`);
    ctx.describe(`delete the variable ${called(p)}`);
    return {};
  },
});

export const variableCommands = [variableList, variableSet, variableRename, variableDelete];
