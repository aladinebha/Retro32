/**
 * Stories: dialogues, which are written as plain text, the characters who speak in them, and the entity that shows them.
 */
import { lineIds, nameLines } from '@retro32/project';
import type { StoryCharacter, StoryDialogue, StoryPassage } from '@retro32/protocol/story';
import { VARIABLE_KINDS } from '@retro32/protocol/variables';
import { encodePng, frameCount, frameRect, LETTERS_FONT, LETTERS_GRID, type Sheet } from '@retro32/runtime';
import { usesInCinematics } from '../cinematics.ts';
import { defineCommand } from '../define.ts';
import { drawDialogueLook, LOOK_FRAMES, layOutDialogue } from '../dialogue-look.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { deepEqual, type Json, type JsonObject, type RJson, type RObject } from '../json.ts';
import { presetAsset, presetFor } from '../sound-presets.ts';
import { everyStep, everyStoryStep, playersOf, type ReadDialogue, readDialogue, storyOf, targetsOf } from '../story-check.ts';
import { drawMissing, missingPictures } from '../story-pictures.ts';
import { printDialogue, type TextProblem } from '../story-text.ts';
import type { Context } from '../types.ts';
import { placePicture } from './sprites.ts';
import { ASSET_ID, appendTo, ENTITY_ID, findAsset, findScene, ID_PATTERN, list, NAME, needTx, obj, SCENE_ID, scriptsNaming, str } from './util.ts';
import { declare } from './variables.ts';

const id = (description: string) => S.str({ pattern: ID_PATTERN, description });
const DIALOGUE = id('A dialogue id: lower-case letters, digits, "-" and "_".');
const CHARACTER = id('A character id: lower-case letters, digits, "-" and "_".');
const PASSAGE = id('A passage of the dialogue.');
const COLOR = { pattern: '^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$' };
/** The longest text of a dialogue. */
const MOST_TEXT = 400_000;

const TEXT_FORM =
  'One line is one step. `Mia: Hello!` says it, `Mia (happy): Hello!` with a face (a clip of the sheet), and a line without a name is told by nobody. ' +
  '`- Yes, please! -> tea` is a choice that goes to a passage; without an arrow the indented lines below it are done, and then it goes on. `- [if coins >= 3] Buy it` is only offered then. ' +
  '`== tea` starts a passage, `-> tea` goes there, `-> other-dialogue/tea` too. ' +
  '`[background garden]`, `[show mia happy left]`, `[hide mia]`, `[hide all]`, `[set has_key]`, `[set coins 5]`, `[set name "Zoe"]`, `[add coins -1]`, `[if has_key and coins < 3] -> gate` (or with indented lines below, and `[else]`), ' +
  '`[sound bell]` plays a sound of the project once, `[music calm]` changes the music (`[music calm 3]` within 3 seconds, `[music none]` ends it), `[event open-door]` (scripts get onDialogueEvent), `[wait 0.5]`, `[scene level-2]` (`[scene cave at Door]`: the player comes in at the thing of that name), `[save]` keeps the game, and whoever goes on with it goes on behind this line (`[save at Lantern]`: and stands there), `[end]`. `# ...` is a note. `{coins}` in words shows a game variable; scripts read and set the same ones with `vars`, and every one has to be declared (variable.set, or `fillIn` of dialogue.write). ' +
  'A backslash in front of a character takes its meaning away, for example `Warning\\: a storm`.';

const PROBLEMS = S.arr(
  S.obj(
    { line: S.int(0), message: S.str() },
    {
      about: {
        ...S.enums(['picture', 'sound']),
        description:
          'A picture is missing: `fillIn` of dialogue.write draws a plain one, unless there is a painted sheet that lacks a clip. Or a sound is missing that the engine has (sound.presets): `fillIn` brings it in.',
      },
      variable: S.obj(
        { id: S.str(), type: S.enums(VARIABLE_KINDS) },
        {},
        {
          description: 'A variable that nobody has declared, with the type that its use asks for: variable.set declares it, or `fillIn`.',
        },
      ),
    },
  ),
);

function findDialogue(project: RObject, dialogue: string): { index: number; found: StoryDialogue } {
  const all = storyOf(project).dialogues ?? [];
  const index = all.findIndex((d) => d.id === dialogue);
  const found = all[index];
  if (!found) {
    const names = all.map((d) => d.id);
    throw new CommandError(
      'NOT_FOUND',
      `there is no dialogue "${dialogue}"; ${names.length > 0 ? `the dialogues are: ${names.slice(0, 20).join(', ')}` : 'the project has none yet'}`,
    );
  }
  return { index, found };
}

function findCharacter(project: RObject, character: string): { index: number; found: StoryCharacter } {
  const all = storyOf(project).characters ?? [];
  const index = all.findIndex((c) => c.id === character);
  const found = all[index];
  if (!found) {
    const names = all.map((c) => c.id);
    throw new CommandError(
      'NOT_FOUND',
      `there is no character "${character}"; ${names.length > 0 ? `the characters are: ${names.join(', ')}` : 'the project has none yet'}`,
    );
  }
  return { index, found };
}

/** Makes room for `story.characters` or `story.dialogues` and adds to it. */
function addToStory(ctx: Context, key: 'characters' | 'dialogues', value: unknown): void {
  const tx = needTx(ctx);
  if (!obj(tx.project.story)) tx.set('/story', {});
  if (!Array.isArray(obj(tx.project.story)?.[key])) tx.set(`/story/${key}`, []);
  tx.insert(`/story/${key}/-`, value as Json);
}

const clipsOf = (project: RObject, atlas: string | undefined): string[] =>
  Object.keys(obj(obj(list(project.assets).find((a) => obj(a)?.id === atlas))?.clips) ?? {});

const some = (names: readonly string[], most = 3): string =>
  `${names.slice(0, most).join(', ')}${names.length > most ? ` and ${names.length - most} more` : ''}`;

export const dialogueList = defineCommand({
  name: 'dialogue.list',
  title: 'List the dialogues and characters',
  description:
    'Lists the dialogues of the project with their size and who plays them, and the characters who speak in them, with their sheets and faces. dialogue.read gives the text of one.',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({
    dialogues: S.arr(
      S.obj({
        id: S.str(),
        passages: S.int(1),
        start: S.str({ description: 'The passage where it starts.' }),
        lines: S.int(0, undefined, 'Lines that are said or told.'),
        choices: S.int(0),
        players: S.arr(S.str(), { description: 'The entities whose DialoguePlayer plays it, at most 20. Scripts may play it too.' }),
      }),
    ),
    characters: S.arr(
      S.obj(
        { id: S.str(), name: S.str(), lines: S.int(0), faces: S.arr(S.str(), { description: 'The clips of the sheet.' }) },
        { color: S.str(), atlas: S.str({ description: 'The sheet with the character.' }), voice: S.str({ description: 'The sound of their voice.' }) },
      ),
    ),
  }),
  handler: (ctx) => {
    const story = storyOf(ctx.project);
    const lines = new Map<string, number>();
    const dialogues = (story.dialogues ?? []).map((d) => {
      let [told, choices] = [0, 0];
      for (const p of d.passages)
        for (const { step } of everyStep(p.steps)) {
          if (step.type === 'choose') choices++;
          if (step.type !== 'say') continue;
          told++;
          if (step.who !== undefined) lines.set(step.who, (lines.get(step.who) ?? 0) + 1);
        }
      return {
        id: d.id,
        passages: d.passages.length,
        start: d.passages[0]?.id ?? '',
        lines: told,
        choices,
        players: [...playersOf(ctx.project, d.id)].slice(0, 20).map((u) => u.who),
      };
    });
    const characters = (story.characters ?? []).map((c) => ({ ...c, lines: lines.get(c.id) ?? 0, faces: clipsOf(ctx.project, c.atlas) }));
    return { dialogues, characters };
  },
});

export const dialogueRead = defineCommand<{ id: string; passage?: string }>({
  name: 'dialogue.read',
  title: 'Read a dialogue as text',
  description: `Returns a dialogue as plain text, or with \`passage\` only that part, in the form that dialogue.write takes. ${TEXT_FORM}`,
  scope: 'read',
  params: S.obj({ id: DIALOGUE }, { passage: PASSAGE }),
  result: S.obj({
    id: S.str(),
    text: S.str(),
    passages: S.arr(S.str(), { description: 'All passages of the dialogue, in order. The first is the start.' }),
    warnings: { ...PROBLEMS, description: 'What can be played but is hardly meant, by line of this text.' },
  }),
  handler: (ctx, p) => {
    const { found } = findDialogue(ctx.project, p.id);
    const passages = found.passages.map((x) => x.id);
    const part = p.passage === undefined ? found.passages : found.passages.filter((x) => x.id === p.passage);
    if (part.length === 0) throw new CommandError('NOT_FOUND', `"${p.id}" has no passage "${p.passage}"; its passages are: ${some(passages, 30)}`);
    const text = printDialogue(part, storyOf(ctx.project).characters ?? []);
    const { warnings } = readDialogue(ctx.project, ctx.files, p.id, text, p.passage === undefined ? {} : { kept: found.passages });
    return { id: p.id, text, passages, warnings: warnings as unknown as Json };
  },
});

const told = (problems: readonly TextProblem[]): string => problems.map((p) => (p.line > 0 ? `line ${p.line}: ${p.message}` : p.message)).join('\n');

export const dialogueWrite = defineCommand<{ id: string; text: string; keepOthers?: boolean; fillIn?: ('passages' | 'pictures' | 'sounds' | 'variables')[] }>({
  name: 'dialogue.write',
  title: 'Write a dialogue as text',
  description:
    `Creates a dialogue, or replaces it, from plain text. ${TEXT_FORM} ` +
    'A name that speaks for the first time becomes a character (`newCharacters`); it gets the sheet with the same id if there is one, otherwise dialogue.setCharacter gives it one. ' +
    'If a line is wrong nothing is changed and the message says which lines and what to write instead. dialogue.createPlayer makes the entity that shows the dialogue in a scene.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: DIALOGUE, text: S.str({ max: MOST_TEXT, description: 'The dialogue, with line breaks.' }) },
    {
      keepOthers: S.bool(
        'The passages in the text take the place of those with the same names, or are added at the end; all others stay. Default false: the text is the whole dialogue.',
      ),
      fillIn: S.arr(S.enums(['passages', 'pictures', 'sounds', 'variables']), {
        max: 4,
        description:
          'What the text names and is not there yet is made instead of being a mistake. "passages": empty ones, to be written later. ' +
          '"variables": the game variables that the text sets are declared, with the type that it uses them as. ' +
          '"pictures": plain drawings of the people who are shown, with every face that they make, and of the backgrounds. They are drawn from the names, so that a story can be played before it has any art: ' +
          'a place looks like a room, a town, a beach, a forest, mountains or a garden, and its clips like night, evening, rain or snow. ' +
          'Bring in a better one with sprite.import and `replace`. A plain picture that nobody changed gets the clips that it lacks. ' +
          '"sounds": those that the engine has under these names (sound.presets lists them, for example calm, mystery, bell and door).',
      }),
    },
  ),
  result: S.obj({
    created: S.bool(),
    passages: S.int(1),
    newCharacters: S.arr(S.obj({ id: S.str(), name: S.str() }, { atlas: S.str() })),
    newVariables: S.arr(S.obj({ id: S.str(), type: S.str() }), { description: 'The variables that `fillIn` declared.' }),
    drawn: S.arr(S.str(), { description: 'The sheets that `fillIn` drew.' }),
    newSounds: S.arr(S.str(), { description: 'The sounds of the engine that `fillIn` brought in.' }),
    warnings: { ...PROBLEMS, description: 'What can be played but is hardly meant. Line 0 is about the whole dialogue.' },
    players: S.arr(S.str(), { description: 'The entities that play it. Empty: dialogue.createPlayer makes one, or a script plays it.' }),
  }),
  examples: [
    {
      title: 'A short talk with a choice',
      params: {
        id: 'intro',
        text: '== start\nMia: You came! Tea?\n- Yes, please! -> tea\n- Only water.\n  Mia (sad): Oh. All right.\n\n== tea\n[set had_tea]\nMia (happy): Here you are.\n',
        fillIn: ['variables'],
      },
    },
    { title: 'Changes one passage of a long story', params: { id: 'intro', keepOthers: true, text: '== tea\nMia (happy): Careful, it is hot.\n' } },
    {
      title: 'A story that has no pictures yet, with plain ones',
      params: { id: 'storm', text: '[background harbour storm]\n[show captain]\nCaptain (worried): The ropes!\n', fillIn: ['pictures'] },
    },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const story = storyOf(ctx.project);
    const index = (story.dialogues ?? []).findIndex((d) => d.id === p.id);
    const old = story.dialogues?.[index];
    const options = {
      kept: p.keepOthers ? old?.passages : [],
      addPassages: p.fillIn?.includes('passages') ?? false,
      addVariables: p.fillIn?.includes('variables') ?? false,
    };
    const drawn = p.fillIn?.includes('pictures') ? drawPictures(ctx, readDialogue(ctx.project, ctx.files, p.id, p.text, options)) : [];
    const newSounds = p.fillIn?.includes('sounds') ? bringSounds(ctx, readDialogue(ctx.project, ctx.files, p.id, p.text, options).passages) : [];
    const { errors, warnings, newCharacters, newVariables, ...read } = readDialogue(ctx.project, ctx.files, p.id, p.text, options);
    if (errors.length > 0)
      throw new CommandError(
        'INVALID_PARAMS',
        `nothing was changed: the text has ${errors.length === 1 ? 'a mistake' : `${errors.length} mistakes`}\n${told(errors.slice(0, 20))}`,
        {
          problems: errors as unknown as Json,
        },
      );
    for (const c of newCharacters) addToStory(ctx, 'characters', c);
    declare(ctx, newVariables);
    const passages: StoryPassage[] = structuredClone(read.passages);
    const others = (story.dialogues ?? []).filter((d) => d !== old).flatMap((d) => lineIds(d.passages));
    nameLines(p.id, passages, old?.passages, new Set(others));
    if (!old) addToStory(ctx, 'dialogues', { id: p.id, passages });
    // The same words again are no change, and nothing to undo.
    else if (!deepEqual(old.passages as unknown as RJson, passages as unknown as RJson))
      tx.set(`/story/dialogues/${index}/passages`, passages as unknown as Json);
    ctx.describe(`${old ? 'change' : 'write'} dialogue "${p.id}"`);
    return {
      created: !old,
      passages: read.passages.length,
      newCharacters: newCharacters.map((c) => ({ id: c.id, name: c.name, ...(c.atlas === undefined ? {} : { atlas: c.atlas }) })),
      newVariables: newVariables as unknown as Json,
      drawn,
      newSounds,
      warnings: warnings as unknown as Json,
      players: [...playersOf(ctx.project, p.id)].slice(0, 20).map((u) => u.who),
    };
  },
});

/** Draws the pictures that a dialogue names and the project lacks, and gives people without a sheet the one of their name. Returns the sheets that were drawn. */
function drawPictures(ctx: Context, read: Pick<ReadDialogue, 'passages' | 'newCharacters'>): string[] {
  const tx = needTx(ctx);
  const missing = missingPictures(ctx.project, ctx.files, read.passages, read.newCharacters);
  for (const m of missing) {
    const { picture, grid, clips } = drawMissing(ctx.project, m);
    placePicture(ctx, { id: m.id, replace: m.exists }, encodePng(picture), picture, {
      grid,
      columns: grid.columns,
      rows: Math.ceil(grid.frames / grid.columns),
    });
    if (Object.keys(clips).length > 0) tx.set(`/assets/${findAsset(ctx.project, m.id).index}/clips`, clips as unknown as Json);
  }
  const sheets = new Set(list(ctx.project.assets).flatMap((a) => (obj(a)?.kind === 'atlas' ? [str(obj(a)?.id)] : [])));
  for (const [i, c] of (storyOf(ctx.project).characters ?? []).entries())
    if (c.atlas === undefined && sheets.has(c.id)) tx.set(`/story/characters/${i}/atlas`, c.id);
  return missing.map((m) => m.id);
}

/** Brings in the sounds of the engine that a dialogue names and the project lacks. Returns their ids. */
function bringSounds(ctx: Context, passages: readonly StoryPassage[]): string[] {
  const there = new Set(list(ctx.project.assets).map((a) => str(obj(a)?.id)));
  const named = passages.flatMap((p) => [...everyStep(p.steps)]).flatMap(({ step }) => (step.type === 'sound' || step.type === 'music' ? [step.sound] : []));
  return [...new Set(named)].flatMap((id) => {
    const preset = id === undefined || there.has(id) ? undefined : presetFor(id);
    if (!preset) return [];
    appendTo(needTx(ctx), 'assets', presetAsset(preset) as unknown as Json);
    return [preset.id];
  });
}

export const dialogueRename = defineCommand<{ id: string; to: string }>({
  name: 'dialogue.rename',
  title: 'Rename a dialogue',
  description:
    'Gives a dialogue another id and changes the players and the arrows of other dialogues that name it. Scripts are not changed; the result lists those that may name it.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: DIALOGUE, to: DIALOGUE }),
  result: S.obj({
    updated: S.int(0, undefined, 'How many players and arrows were changed with it.'),
    scripts: S.arr(S.str(), { description: 'Script files that have the id in quotes; they are not changed.' }),
  }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index } = findDialogue(ctx.project, p.id);
    if (p.to === p.id) return { updated: 0, scripts: [] };
    if (storyOf(ctx.project).dialogues?.some((d) => d.id === p.to)) throw new CommandError('INVALID_STATE', `there is a dialogue "${p.to}" already`);
    const changes: [string, string][] = [...playersOf(ctx.project, p.id)].map((u) => [`${u.pointer}/dialogue`, p.to]);
    for (const { step, pointer } of everyStoryStep(ctx.project))
      for (const t of targetsOf(step)) if (t.to.startsWith(`${p.id}/`)) changes.push([`${pointer}${t.pointer}`, `${p.to}${t.to.slice(p.id.length)}`]);
    tx.set(`/story/dialogues/${index}/id`, p.to);
    for (const [at, value] of changes) tx.set(at, value);
    ctx.describe(`rename dialogue "${p.id}" to "${p.to}"`);
    return { updated: changes.length, scripts: scriptsNaming(ctx, p.id) };
  },
});

export const dialogueDelete = defineCommand<{ id: string }>({
  name: 'dialogue.delete',
  title: 'Delete a dialogue',
  description:
    'Removes a dialogue. Refused (and nothing changes) while an entity plays it or another dialogue goes there: the message names them. Its characters stay (dialogue.deleteCharacter).',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: DIALOGUE }),
  result: S.obj({ scripts: S.arr(S.str(), { description: 'Script files that have the id in quotes and may play it.' }) }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index } = findDialogue(ctx.project, p.id);
    const users = [...playersOf(ctx.project, p.id)].map((u) => u.who);
    for (const { step, dialogue, passage } of everyStoryStep(ctx.project))
      if (dialogue !== p.id && targetsOf(step).some((t) => t.to.startsWith(`${p.id}/`))) users.push(`the passage "${passage}" of dialogue "${dialogue}"`);
    if (users.length > 0) throw new CommandError('INVALID_STATE', `dialogue "${p.id}" is used by ${some([...new Set(users)])}: change that first`);
    tx.remove(`/story/dialogues/${index}`);
    ctx.describe(`delete dialogue "${p.id}"`);
    return { scripts: scriptsNaming(ctx, p.id) };
  },
});

export const dialogueSetCharacter = defineCommand<{ id: string; name?: string; color?: string | null; atlas?: string | null; voice?: string | null }>({
  name: 'dialogue.setCharacter',
  title: 'Create or change a character',
  description:
    'Sets the name, the colour of the name, the sheet and the voice of a character of the story; what is left out stays, and null takes one of them away. A character that is not there yet is created. ' +
    "The clips of the sheet are the character's faces: `normal` (or else the first clip) is the usual one, and a clip `happy-talk` plays while the words of a happy line are written.",
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: CHARACTER },
    {
      name: S.str({
        min: 1,
        max: 64,
        description: 'What stands above the words. {name} in it shows a game variable. Default for a new character: the id with a capital letter.',
      }),
      color: S.oneOf(S.str({ ...COLOR, description: '"#rrggbb"' }), { type: 'null' }),
      atlas: S.oneOf(ASSET_ID, { type: 'null' }),
      voice: S.oneOf(
        {
          ...ASSET_ID,
          description:
            'A short sound that is heard again and again while their words are written (the presets talk-high and talk-low of sound.make are made for it).',
        },
        { type: 'null' },
      ),
    },
  ),
  result: S.obj({ created: S.bool(), name: S.str(), faces: S.arr(S.str(), { description: 'The clips of the sheet.' }) }),
  examples: [{ title: 'Gives Mia a sheet and a colour', params: { id: 'mia', atlas: 'mia', color: '#ffb3c7' } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    if (typeof p.atlas === 'string' && findAsset(ctx.project, p.atlas).asset.kind !== 'atlas')
      throw new CommandError('INVALID_PARAMS', `asset "${p.atlas}" is not a sprite sheet (kind "atlas")`);
    if (typeof p.voice === 'string' && findAsset(ctx.project, p.voice).asset.kind !== 'sound')
      throw new CommandError('INVALID_PARAMS', `asset "${p.voice}" is not a sound`);
    const all = storyOf(ctx.project).characters ?? [];
    const index = all.findIndex((c) => c.id === p.id);
    const old = all[index];
    const c: StoryCharacter = { ...(old ?? { id: p.id, name: p.id.replace(/[-_]+/g, ' ').replace(/^./, (x) => x.toUpperCase()) }) };
    if (p.name !== undefined) c.name = p.name;
    for (const key of ['color', 'atlas', 'voice'] as const) {
      const value = p[key];
      if (value === null) delete c[key];
      else if (value !== undefined) c[key] = value;
    }
    if (old) tx.set(`/story/characters/${index}`, c as unknown as Json);
    else addToStory(ctx, 'characters', c);
    ctx.describe(`${old ? 'change' : 'create'} character "${c.name}"`);
    return { created: !old, name: c.name, faces: clipsOf(ctx.project, c.atlas) };
  },
});

export const dialogueDeleteCharacter = defineCommand<{ id: string }>({
  name: 'dialogue.deleteCharacter',
  title: 'Delete a character',
  description: 'Removes a character of the story; the sheet stays. Refused (and nothing changes) while a dialogue or a cinematic has lines for the character.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: CHARACTER }),
  result: S.obj({}),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, found } = findCharacter(ctx.project, p.id);
    const users = new Set<string>();
    for (const { step, dialogue, passage } of everyStoryStep(ctx.project))
      if ((step.type === 'say' || step.type === 'show' || step.type === 'hide') && step.who === p.id) users.add(`"${passage}" of dialogue "${dialogue}"`);
    for (const use of usesInCinematics(ctx.project)) if (use.what === 'character' && use.name === p.id) users.add(use.who);
    if (users.size > 0) throw new CommandError('INVALID_STATE', `${found.name} is in ${some([...users])}: write these without the character first`);
    tx.remove(`/story/characters/${index}`);
    ctx.describe(`delete character "${found.name}"`);
    return {};
  },
});

/** The largest frame of the sheets of some characters. */
function largestFrame(project: RObject, characters: readonly StoryCharacter[]): [number, number] | undefined {
  let largest: [number, number] | undefined;
  for (const c of characters) {
    const asset = obj(list(project.assets).find((a) => obj(a)?.id === c.atlas));
    if (!asset || asset.kind !== 'atlas') continue;
    const sheet = asset as unknown as Sheet;
    for (let i = 0; i < Math.min(frameCount(sheet), 64); i++) {
      const [, , w, h] = frameRect(sheet, i);
      largest = [Math.max(largest?.[0] ?? 0, w), Math.max(largest?.[1] ?? 0, h)];
    }
  }
  return largest;
}

/** The sheet with letters that a text can use: the project's own, or the built-in ones, which are added. */
function lettersFor(ctx: Context): { id: string; lineHeight: number; added: boolean } {
  const tx = needTx(ctx);
  const own = list(ctx.project.assets)
    .map(obj)
    .find((a) => a?.font !== undefined);
  if (own) {
    const sheet = own as unknown as Sheet;
    return { id: str(own.id) ?? '', lineHeight: sheet.font?.lineHeight ?? frameRect(sheet, 0)[3], added: false };
  }
  const id = freeId(ctx, 'letters');
  appendTo(tx, 'assets', { id, kind: 'atlas', source: 'builtin:letters', grid: { ...LETTERS_GRID }, font: { ...LETTERS_FONT } } as unknown as Json);
  return { id, lineHeight: LETTERS_FONT.lineHeight ?? LETTERS_GRID.cell[1], added: true };
}

function freeId(ctx: Context, id: string): string {
  const taken = new Set(list(ctx.project.assets).map((a) => obj(a)?.id));
  for (let n = 1; ; n++) {
    const name = n === 1 ? id : `${id}-${n}`;
    if (!taken.has(name)) return name;
  }
}

export const dialogueCreatePlayer = defineCommand<{ scene: string; dialogue?: string; name?: string; layout?: 'stage' | 'box'; autoplay?: boolean }>({
  name: 'dialogue.createPlayer',
  title: 'Create what shows a dialogue',
  description:
    'Adds an entity with a DialoguePlayer to a scene, with everything that it shows as children, laid out for the size of the picture: `Box`, `Name`, `Line`, `Next` and `Choice 1` to `Choice 6`, ' +
    'and with the layout "stage" (the default, for visual novels) a `Background` and characters at `Left`, `Middle` and `Right`; with "box" there is only the box over the running game, with the `Face` of whoever speaks. ' +
    'They are ordinary entities: move, scale and tint them as you like; the names say what they are for. The box and the buttons are a new picture of the project that can be painted over. ' +
    'Confirm, interact, jump or a tap go on. The built-in letters are added if the project has no sheet with a font.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { scene: SCENE_ID },
    {
      dialogue: id('What it plays. Without one, a script says it: entity.dialogue.play("intro").'),
      name: { ...NAME, description: 'The name of the entity; default "Dialogue".' },
      layout: S.enums(['stage', 'box'], 'stage: backgrounds and characters fill the screen. box: a text box over the game.'),
      autoplay: S.bool('Whether it starts with the scene; default true. With false a script starts it.'),
    },
  ),
  result: S.obj(
    {
      id: ENTITY_ID,
      scene: SCENE_ID,
      children: S.free('The ids of the children by their names.'),
      addedAssets: S.arr(S.str(), { description: 'Assets that were added for it.' }),
    },
    {},
  ),
  examples: [
    { title: 'A visual novel', params: { scene: 'main', dialogue: 'intro' } },
    { title: 'A box for the talks of an adventure', params: { scene: 'village', layout: 'box', autoplay: false } },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index: scene } = findScene(ctx.project, p.scene);
    if (p.dialogue !== undefined) findDialogue(ctx.project, p.dialogue);
    const screen = obj(obj(ctx.project.settings)?.render2d);
    const [width, height] = [Number(screen?.virtualWidth ?? 320), Number(screen?.virtualHeight ?? 240)];
    const characters = storyOf(ctx.project).characters ?? [];
    const withSheet = characters.find((c) => c.atlas !== undefined)?.atlas;
    const letters = lettersFor(ctx);
    const isStage = p.layout !== 'box';
    const at = layOutDialogue({ width, height, lineHeight: letters.lineHeight, character: largestFrame(ctx.project, characters), face: !isStage });

    // Another player of the same size has the same box.
    const { picture, rects } = drawDialogueLook(at.box.size, at.choices.size);
    const same = list(ctx.project.assets)
      .map(obj)
      .find((a) => str(a?.id)?.startsWith('dialogue-look') && JSON.stringify(a?.rects) === JSON.stringify(rects));
    const look = str(same?.id) ?? freeId(ctx, 'dialogue-look');
    if (!same) placePicture(ctx, { id: look }, encodePng(picture), picture, { rects });

    const add = (name: string, components: JsonObject, parent?: number): number => {
      const entity = tx.allocEntityId(p.scene);
      tx.insert(`/scenes/${scene}/entities/-`, { id: entity, name, ...(parent === undefined ? {} : { parent }), components });
      return entity;
    };
    const root = add(p.name ?? 'Dialogue', {
      Transform2D: at.unit > 1 ? { scale: [at.unit, at.unit] } : {},
      DialoguePlayer: {
        ...(p.dialogue === undefined ? {} : { dialogue: p.dialogue }),
        ...(p.autoplay === undefined ? {} : { autoplay: p.autoplay }),
        ...(at.lines === 3 ? {} : { lines: at.lines }),
      },
    });
    const children: JsonObject = {};
    const child = (name: string, position: readonly number[], components: JsonObject, scale = 1): void => {
      children[name] = add(name, { Transform2D: { position: [...position], ...(scale === 1 ? {} : { scale: [scale, scale] }) }, ...components }, root);
    };
    const sprite = (atlas: string, layer: number, more: JsonObject = {}): JsonObject => ({ SpriteRenderer: { atlas, space: 'screen', layer, ...more } });
    const text = (layer: number, more: JsonObject = {}): JsonObject => ({
      Text2D: { atlas: letters.id, space: 'screen', layer, shadow: '#000000a0', ...more },
    });
    // Until there is a character with pictures, the places hold a frame that is not seen.
    const nobody: JsonObject = withSheet === undefined ? { frame: LOOK_FRAMES.mark, visible: false } : {};
    if (isStage) {
      const backdrop = [...everyStoryStep(ctx.project)].map(({ step }) => (step.type === 'background' ? step.atlas : undefined)).find((a) => a !== undefined);
      child(
        'Background',
        [Math.floor(width / at.unit / 2), Math.floor(height / at.unit / 2)],
        sprite(backdrop ?? look, 90, backdrop === undefined ? { frame: LOOK_FRAMES.mark, visible: false } : {}),
      );
      for (const [name, place] of Object.entries(at.stage.at)) child(name, place, sprite(withSheet ?? look, 91, nobody), at.stage.scale);
    }
    child('Box', at.box.at, sprite(look, 92, { frame: LOOK_FRAMES.box, pivot: [0, 0] }));
    if (at.face) child('Face', at.face.at, sprite(withSheet ?? look, 93, nobody), at.face.scale);
    child('Name', at.name.at, text(93));
    child('Line', at.line.at, text(93, { width: at.line.width, speed: 40 }));
    child('Next', at.mark.at, sprite(look, 93, { frame: LOOK_FRAMES.mark, pivot: [0, 0] }));
    const [choiceWidth, choiceHeight] = at.choices.size;
    for (const [i, place] of at.choices.at.entries())
      child(`Choice ${i + 1}`, place, {
        ...sprite(look, 94, { frame: LOOK_FRAMES.choice, pivot: [Math.floor(choiceWidth / 2), Math.floor(choiceHeight / 2)] }),
        ...text(94, { align: 'center', valign: 'middle', width: choiceWidth - 12 }),
      });
    ctx.describe(`create dialogue player ${root} in "${p.scene}"`);
    return { id: root, scene: p.scene, children, addedAssets: [...(letters.added ? [letters.id] : []), ...(same ? [] : [look])] };
  },
});

export const storyCommands = [
  dialogueList,
  dialogueRead,
  dialogueWrite,
  dialogueRename,
  dialogueDelete,
  dialogueSetCharacter,
  dialogueDeleteCharacter,
  dialogueCreatePlayer,
];
