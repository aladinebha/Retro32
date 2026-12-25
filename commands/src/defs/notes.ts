/** Notes of the people who make the game: its world, its characters, what is still to be decided. They stay in the project and never go into a game (ADR 0048). */
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { fileKind, isPlainName, textFiles, textOf } from '../files.ts';
import type { Context } from '../types.ts';
import { needTx } from './util.ts';

const MAX_NOTES = 200;
const MAX_NOTE_CHARS = 200_000;

const NAME = S.str({
  pattern: '^[a-z0-9][a-z0-9_-]{0,63}$',
  description: 'The name of a note: lower-case letters, digits, "-" and "_". Its file is plan/<name>.md.',
});

const pathOf = (name: string): string => {
  if (!isPlainName(name)) throw new CommandError('INVALID_PARAMS', `"${name}" is a name that Windows keeps for itself; choose another one`);
  return `plan/${name}.md`;
};

const namesIn = (ctx: Context): string[] =>
  [...textFiles(ctx.files)].flatMap(([path]) => (fileKind(path) === 'note' ? [path.slice('plan/'.length, -'.md'.length)] : [])).sort();

function needed(ctx: Context, name: string): string {
  const text = textOf(ctx.files, pathOf(name));
  if (text === undefined) throw new CommandError('NOT_FOUND', `there is no note "${name}"; the notes are: ${namesIn(ctx).join(', ') || 'none'}`);
  return text;
}

export const noteList = defineCommand({
  name: 'note.list',
  title: 'List the notes',
  description:
    'Lists what the makers of the game wrote for themselves: the world, the characters, ideas, what is still open. Read them before you write for the game. No note ever goes to the engine or into a published game.',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({ notes: S.arr(S.obj({ name: S.str(), chars: S.int(0), begins: S.str({ description: 'The first line that is not empty.' }) })) }),
  handler: (ctx) => ({
    notes: namesIn(ctx).map((name) => {
      const text = needed(ctx, name);
      const first = text.split('\n').find((l) => l.trim() !== '') ?? '';
      return { name, chars: text.length, begins: first.trim().slice(0, 120) };
    }),
  }),
});

export const noteRead = defineCommand<{ name: string }>({
  name: 'note.read',
  title: 'Read a note',
  description: 'Returns the text of a note. note.list shows which there are.',
  scope: 'read',
  params: S.obj({ name: NAME }),
  result: S.obj({ text: S.str() }),
  handler: (ctx, p) => ({ text: needed(ctx, p.name) }),
});

export const noteWrite = defineCommand<{ name: string; text: string }>({
  name: 'note.write',
  title: 'Write a note',
  description: 'Writes a note, or replaces the text of one. It is plain text; Markdown is fine.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ name: NAME, text: S.str({ max: MAX_NOTE_CHARS }) }),
  result: S.obj({ created: S.bool() }),
  examples: [{ title: 'What is known about a place', params: { name: 'the-hill', text: '# The hill\n\nNobody has been inside since the bell was lost.\n' } }],
  handler: (ctx, p) => {
    const path = pathOf(p.name);
    const created = !ctx.files.has(path);
    if (created && namesIn(ctx).length >= MAX_NOTES) throw new CommandError('LIMIT_EXCEEDED', `a project has at most ${MAX_NOTES} notes`);
    needTx(ctx).writeFile(path, p.text);
    ctx.describe(`${created ? 'create' : 'change'} the note "${p.name}"`);
    return { created };
  },
});

export const noteRename = defineCommand<{ name: string; to: string }>({
  name: 'note.rename',
  title: 'Give a note another name',
  description: 'Changes the name of a note. Its text stays as it is.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ name: NAME, to: NAME }),
  result: S.obj({}),
  handler: (ctx, p) => {
    const text = needed(ctx, p.name);
    if (p.to === p.name) return {};
    if (ctx.files.has(pathOf(p.to))) throw new CommandError('INVALID_STATE', `there is a note "${p.to}" already`);
    const tx = needTx(ctx);
    tx.writeFile(pathOf(p.to), text);
    tx.deleteFile(pathOf(p.name));
    ctx.describe(`rename the note "${p.name}" to "${p.to}"`);
    return {};
  },
});

export const noteDelete = defineCommand<{ name: string }>({
  name: 'note.delete',
  title: 'Delete a note',
  description: 'Removes a note from the project. Nothing else changes, because nothing in a game depends on a note.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ name: NAME }),
  result: S.obj({}),
  handler: (ctx, p) => {
    needed(ctx, p.name);
    needTx(ctx).deleteFile(pathOf(p.name));
    ctx.describe(`delete the note "${p.name}"`);
    return {};
  },
});

export const noteCommands = [noteList, noteRead, noteWrite, noteRename, noteDelete];
