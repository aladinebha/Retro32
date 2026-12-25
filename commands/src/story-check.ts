/**
 * A dialogue held against the rest of the project. The mistakes are what the project would be refused for, told by line instead of
 * by a path in the file; the warnings are what can be played, but is hardly meant.
 */

import { kindFor, usesInSteps, type VariableUse } from '@retro32/project';
import { closest } from '@retro32/protocol/alike';
import type { ProgressNode } from '@retro32/protocol/progress';
import { loops, type SoundAsset } from '@retro32/protocol/sound';
import {
  comparisonsIn,
  everyStep,
  nodesIn,
  type Story,
  type StoryCharacter,
  type StoryCondition,
  type StoryPassage,
  type StoryStep,
} from '@retro32/protocol/story';
import { canEqual, kindHolds, namesInText, type Variable, type VariableKind } from '@retro32/protocol/variables';
import { cinematicsOf, setInCinematics, sheetClipsInCinematics } from './cinematics.ts';
import { everyComponents, isInQuotes, list, obj } from './defs/util.ts';
import { type Files, textFiles } from './files.ts';
import type { RObject } from './json.ts';
import { presetFor } from './sound-presets.ts';
import { type ParsedDialogue, parseDialogue, type TextProblem } from './story-text.ts';

export { everyStep };

export const storyOf = (project: RObject): Story => (project.story ?? {}) as unknown as Story;

/** Every step of every dialogue. */
export function* everyStoryStep(project: RObject): Generator<{ step: StoryStep; pointer: string; dialogue: string; passage: string }> {
  for (const [i, d] of (storyOf(project).dialogues ?? []).entries())
    for (const [j, p] of d.passages.entries())
      for (const s of everyStep(p.steps, `/story/dialogues/${i}/passages/${j}/steps`)) yield { ...s, dialogue: d.id, passage: p.id };
}

/** Where a step can go on: what it says itself, or its choices. `at` is what the line belongs to, `key` the member of it that names the target. */
export function targetsOf(step: StoryStep): { to: string; at: object; pointer: string }[] {
  if (step.type === 'go') return [{ to: step.to, at: step, pointer: '/to' }];
  if (step.type !== 'choose') return [];
  return step.choices.flatMap((c, i) => (c.go === undefined ? [] : [{ to: c.go, at: c, pointer: `/choices/${i}/go` }]));
}

/** The dialogue and the passage that a target means, seen from `dialogue`. */
export function placeOf(target: string, dialogue: string): { dialogue: string; passage: string } {
  const slash = target.indexOf('/');
  return slash < 0 ? { dialogue, passage: target } : { dialogue: target.slice(0, slash), passage: target.slice(slash + 1) };
}

/** The players of a dialogue, or of all of them. */
export function* playersOf(project: RObject, dialogue?: string): Generator<{ who: string; pointer: string; passage: string | undefined }> {
  for (const { components, who, pointer } of everyComponents(project, 'DialoguePlayer')) {
    const player = obj(components.DialoguePlayer);
    if (!player || (dialogue !== undefined && player.dialogue !== dialogue)) continue;
    yield { who, pointer: `${pointer}/DialoguePlayer`, passage: typeof player.passage === 'string' ? player.passage : undefined };
  }
}

/** Where the story uses a sheet: for a character, or as a background. */
export function* sheetUses(project: RObject, sheet: string): Generator<{ who: string; pointer: string }> {
  for (const [i, c] of (storyOf(project).characters ?? []).entries())
    if (c.atlas === sheet) yield { who: `character "${c.name}"`, pointer: `/story/characters/${i}/atlas` };
  for (const { step, pointer, dialogue, passage } of everyStoryStep(project))
    if (step.type === 'background' && step.atlas === sheet) yield { who: `"${passage}" of dialogue "${dialogue}"`, pointer: `${pointer}/atlas` };
}

/** Where the story names a clip of a sheet: as the face of a character, for a background, or in a cinematic. */
export function* clipUses(project: RObject, sheet: string, clip: string): Generator<{ who: string; pointer: string }> {
  const faces = new Set((storyOf(project).characters ?? []).filter((c) => c.atlas === sheet).map((c) => c.id));
  for (const { step, pointer, dialogue, passage } of everyStoryStep(project)) {
    const who = `"${passage}" of dialogue "${dialogue}"`;
    if (step.type === 'background' && step.atlas === sheet && step.clip === clip) yield { who, pointer: `${pointer}/clip` };
    if ((step.type === 'say' || step.type === 'show') && step.face === clip && step.who !== undefined && faces.has(step.who))
      yield { who, pointer: `${pointer}/face` };
  }
  yield* sheetClipsInCinematics(project, sheet, clip);
}

/** What a dialogue can name outside itself, and who names something in it. */
export interface StoryWorld {
  characters: readonly StoryCharacter[];
  /** The other dialogues with their passages. */
  dialogues: ReadonlyMap<string, ReadonlySet<string>>;
  /** The sheets with their clips. */
  sheets: ReadonlyMap<string, readonly string[]>;
  /** The sounds, and whether each starts again at its end. */
  sounds: ReadonlyMap<string, boolean>;
  /** The scenes, and the names of the things that each has when it begins: the player can come in at them. */
  scenes: ReadonlyMap<string, ReadonlySet<string>>;
  cinematics: ReadonlySet<string>;
  /** Passages that are entered from outside, and from where. */
  entered: ReadonlyMap<string, string>;
  /** Variables that the other dialogues set, and those that hold something from the start. */
  sets: ReadonlySet<string>;
  /** The variables that the project declares, by name; nothing for a project of version 1, where every name can be used. */
  variables?: ReadonlyMap<string, VariableKind> | undefined;
  /** The chapters, quests and endings, by their ids. */
  nodes: ReadonlySet<string>;
  scripts: readonly string[];
}

export function storyWorld(project: RObject, files: Files, dialogue: string): StoryWorld {
  const story = storyOf(project);
  const entered = new Map<string, string>();
  const variables = project.schemaVersion === 1 ? undefined : (list(project.variables) as unknown as Variable[]);
  const sets = new Set<string>(variables?.flatMap((v) => (v.id !== undefined && v.start !== undefined ? [v.id] : [])));
  for (const n of list(project.progress) as unknown as ProgressNode[]) for (const r of n.gives ?? []) sets.add(r.var);
  for (const name of setInCinematics(project)) sets.add(name);
  for (const { step, dialogue: from } of everyStoryStep(project)) {
    if (from === dialogue) continue;
    if (step.type === 'set' || step.type === 'add') sets.add(step.var);
    for (const { to } of targetsOf(step)) {
      const place = placeOf(to, from);
      if (place.dialogue === dialogue) entered.set(place.passage, `dialogue "${from}"`);
    }
  }
  for (const { who, passage } of playersOf(project, dialogue)) if (passage !== undefined) entered.set(passage, who);
  return {
    characters: story.characters ?? [],
    dialogues: new Map((story.dialogues ?? []).filter((d) => d.id !== dialogue).map((d) => [d.id, new Set(d.passages.map((p) => p.id))])),
    sheets: new Map(list(project.assets).flatMap((a) => (obj(a)?.kind === 'atlas' ? [[String(obj(a)?.id), Object.keys(obj(obj(a)?.clips) ?? {})]] : []))),
    sounds: new Map(list(project.assets).flatMap((a) => (obj(a)?.kind === 'sound' ? [[String(obj(a)?.id), loops(a as unknown as SoundAsset)] as const] : []))),
    scenes: new Map(list(project.scenes).map((s) => [String(obj(s)?.id), new Set(list(obj(s)?.entities).map((e) => String(obj(e)?.name)))] as const)),
    cinematics: new Set(cinematicsOf(project).map((c) => c.id)),
    entered,
    sets,
    variables: variables && new Map(variables.flatMap((v) => (v.id === undefined ? [] : [[v.id, v.type]]))),
    nodes: new Set(list(project.progress).map((n) => String(obj(n)?.id))),
    scripts: [...textFiles(files)].flatMap(([path, text]) => (path.startsWith('scripts/') ? [text] : [])),
  };
}

/** What must be put right before a dialogue can be used, and what can be played but is hardly meant. */
export interface CheckedDialogue {
  errors: TextProblem[];
  warnings: TextProblem[];
}

export interface ReadDialogue extends CheckedDialogue {
  /** The passages that the dialogue would have. */
  passages: StoryPassage[];
  /** Who speaks and was not known before. Somebody whose sheet is there already is seen with it. */
  newCharacters: StoryCharacter[];
  /** The declarations for what it sets and nobody has declared. */
  newVariables: Variable[];
}

export interface ReadOptions {
  /** The passages that stay when the text has only some of the dialogue: those in the text take the places of the old ones. */
  kept?: readonly StoryPassage[] | undefined;
  /** Passages that something goes to and that are not written yet are added, empty, instead of being a mistake. */
  addPassages?: boolean;
  /** The same for variables that it sets and that are not declared. */
  addVariables?: boolean;
}

/** Reads the text of a dialogue and holds it against the project. */
export function readDialogue(
  project: RObject,
  files: Files,
  dialogue: string,
  text: string,
  { kept = [], addPassages = false, addVariables = false }: ReadOptions = {},
): ReadDialogue {
  const read = parseDialogue(text, storyOf(project).characters ?? []);
  const world = storyWorld(project, files, dialogue);
  for (const c of read.newCharacters) if (world.sheets.has(c.id)) c.atlas = c.id;
  const written = new Map(read.passages.map((p) => [p.id, p]));
  const had = new Set(kept.map((p) => p.id));
  const passages = [...kept.map((p) => written.get(p.id) ?? p), ...read.passages.filter((p) => !had.has(p.id))];
  if (addPassages) {
    const there = new Set(passages.map((p) => p.id));
    const wanted = passages.flatMap((p) => [...everyStep(p.steps)]).flatMap(({ step }) => targetsOf(step).map(({ to }) => placeOf(to, dialogue)));
    for (const id of [...wanted.filter((w) => w.dialogue === dialogue && !world.dialogues.has(w.passage)).map((w) => w.passage), ...world.entered.keys()]) {
      if (there.has(id)) continue;
      there.add(id);
      passages.push({ id, steps: [{ type: 'note', text: 'to be written' }] });
    }
  }
  const newVariables = addVariables && world.variables ? undeclared(passages, world.variables) : [];
  if (newVariables.length > 0) world.variables = new Map([...(world.variables ?? []), ...newVariables.map((v) => [v.id as string, v.type] as const)]);
  const { errors, warnings } = checkDialogue(dialogue, { ...read, passages }, world);
  return { passages, newCharacters: read.newCharacters, newVariables, errors: [...read.errors, ...errors].sort((x, y) => x.line - y.line), warnings };
}

/** Declarations for the variables that are set and that nobody has declared, with the type that all of their uses here agree on. */
function undeclared(passages: readonly StoryPassage[], known: ReadonlyMap<string, unknown>): Variable[] {
  const uses = usesOf(passages);
  return [...uses].flatMap(([id, of]) => (known.has(id) || !of.some((u) => u.puts) ? [] : [{ id, type: kindFor(of) }]));
}

function usesOf(passages: readonly StoryPassage[]): Map<string, VariableUse[]> {
  const uses = new Map<string, VariableUse[]>();
  for (const p of passages) for (const u of usesInSteps(p.steps, '')) uses.set(u.name, [...(uses.get(u.name) ?? []), u]);
  return uses;
}

/** What a variable of a type holds, for messages. */
const HOLDS: Readonly<Record<VariableKind, string>> = {
  any: 'anything',
  int: 'whole numbers',
  number: 'numbers',
  bool: 'true or false',
  text: 'words',
  list: 'a list',
};

const did = (word: string, options: Iterable<string>): string => {
  const meant = closest(word, options);
  return meant === undefined ? '' : `: did you mean "${meant}"?`;
};

/** Checks a text that was read against the project. `dialogue` is the id that it has or will have. */
export function checkDialogue(dialogue: string, text: ParsedDialogue, world: StoryWorld): CheckedDialogue {
  const errors: TextProblem[] = [];
  const warnings: TextProblem[] = [];
  const line = (o: object): number => text.lineOf.get(o) ?? 1;
  const cast = new Map([...world.characters, ...text.newCharacters].map((c) => [c.id, c]));
  const here = new Map(text.passages.map((p) => [p.id, p]));
  const steps = text.passages.map((p) => [...everyStep(p.steps)].map((s) => s.step));
  const all = steps.flat();
  const shown = new Set(all.flatMap((s) => (s.type === 'show' ? [s.who] : [])));
  const hasStage = all.some((s) => s.type === 'show' || (s.type === 'background' && s.atlas !== undefined));
  const sets = new Set([...world.sets, ...all.flatMap((s) => (s.type === 'set' || s.type === 'add' ? [s.var] : []))]);
  const inScripts = (name: string): boolean => world.scripts.some((s) => isInQuotes(s, name));
  const told = new Set<string>();
  /** Says something once, however often it is the case. */
  const warn = (at: object, message: string, once = message): void => {
    if (told.has(once)) return;
    told.add(once);
    warnings.push({ line: line(at), message });
  };
  /** The same about a picture that is missing. */
  const warnPicture = (at: object, message: string): void => {
    const before = warnings.length;
    warn(at, message);
    for (const w of warnings.slice(before)) w.about = 'picture';
  };

  const target = (to: string, at: object): void => {
    const place = placeOf(to, dialogue);
    const passages = place.dialogue === dialogue ? here : world.dialogues.get(place.dialogue);
    if (passages?.has(place.passage)) return;
    if (!passages) errors.push({ line: line(at), message: `there is no dialogue "${place.dialogue}"${did(place.dialogue, world.dialogues.keys())}` });
    else if (!to.includes('/') && world.dialogues.has(to)) {
      const first = [...(world.dialogues.get(to) ?? [])][0] ?? 'start';
      errors.push({ line: line(at), message: `"${to}" is another dialogue: write -> ${to}/${first}` });
    } else {
      const near = did(place.passage, passages.keys());
      const where = place.dialogue === dialogue ? '' : ` in the dialogue "${place.dialogue}"`;
      errors.push({ line: line(at), message: `there is no passage "${place.passage}"${where}${near || `: start one with == ${place.passage}`}` });
    }
  };
  const uses = usesOf(text.passages);
  /** The type of a variable; one that is not declared is a mistake, told where it stands first. */
  const typeOf = (id: string, at: object): VariableKind | undefined => {
    if (!world.variables) return 'any';
    const type = world.variables.get(id);
    if (type === undefined && !told.has(`undeclared ${id}`)) {
      told.add(`undeclared ${id}`);
      errors.push({
        line: line(at),
        message: `the project declares no variable "${id}"${did(id, world.variables.keys())}`,
        variable: { id, type: kindFor(uses.get(id) ?? []) },
      });
    }
    return type;
  };
  const compared = (when: StoryCondition, at: object): void => {
    for (const id of nodesIn(when))
      if (!world.nodes.has(id)) errors.push({ line: line(at), message: `there is no chapter, quest or ending "${id}"${did(id, world.nodes)}` });
    for (const { name, value } of comparisonsIn(when)) {
      const type = typeOf(name, at);
      if (type !== undefined && !canEqual(type, value))
        errors.push({ line: line(at), message: `this is never true: "${name}" holds ${HOLDS[type]}, and never ${JSON.stringify(value)}` });
      if (type !== undefined) needs(name, at, 'it counts as 0 and as false');
    }
  };
  const needs = (name: string, at: object, what: string): void => {
    if (sets.has(name) || inScripts(name)) return;
    warn(at, `nothing sets "${name}"${did(name, sets) || `, so ${what}`}`, `var ${name}`);
  };
  const face = (who: string, name: string | undefined, at: object): void => {
    const c = cast.get(who);
    const clips = c?.atlas === undefined ? undefined : world.sheets.get(c.atlas);
    if (!c || name === undefined || !clips || clips.includes(name)) return;
    warnPicture(at, `the sheet "${c.atlas}" has no clip "${name}"${did(name, clips) || `, so ${c.name} looks as usual`}`);
  };

  for (const step of all) {
    for (const { to, at } of targetsOf(step)) target(to, at);
    switch (step.type) {
      case 'say': {
        for (const name of namesInText(step.text)) if (typeOf(name, step) !== undefined) needs(name, step, 'nothing is written there');
        if (/(?:->|→)\s*[a-z0-9_/-]+$/.test(step.text)) warn(step, 'an arrow behind words that are said does nothing: put it into the next line');
        if (step.who === undefined) break;
        face(step.who, step.face, step);
        const c = cast.get(step.who);
        if (hasStage && c?.atlas !== undefined && !shown.has(c.id)) warn(step, `${c.name} speaks and is never seen: write [show ${c.id}] above this line`);
        break;
      }
      case 'show': {
        face(step.who, step.face, step);
        const c = cast.get(step.who);
        if (c && c.atlas === undefined) warnPicture(step, `${c.name} has no pictures yet, so nothing is seen: give the character a sheet`);
        break;
      }
      case 'choose':
        for (const c of step.choices) {
          for (const name of namesInText(c.text)) if (typeOf(name, c) !== undefined) needs(name, c, 'nothing is written there');
          if (c.when) compared(c.when, c);
        }
        break;
      case 'if':
        compared(step.when, step);
        break;
      case 'set':
      case 'add': {
        const type = typeOf(step.var, step);
        if (type !== undefined && !kindHolds(type, step.value))
          errors.push({ line: line(step), message: `"${step.var}" holds ${HOLDS[type]}, and ${JSON.stringify(step.value)} is something else` });
        break;
      }
      case 'background': {
        if (step.atlas === undefined) break;
        const clips = world.sheets.get(step.atlas);
        if (!clips)
          errors.push({
            line: line(step),
            message: `there is no picture "${step.atlas}"${did(step.atlas, world.sheets.keys()) || ': bring it in first'}`,
            about: 'picture',
          });
        else if (step.clip !== undefined && !clips.includes(step.clip))
          errors.push({ line: line(step), message: `the picture "${step.atlas}" has no clip "${step.clip}"${did(step.clip, clips)}`, about: 'picture' });
        break;
      }
      case 'sound':
      case 'music': {
        if (step.sound === undefined) break;
        const again = world.sounds.get(step.sound);
        if (again === undefined) {
          const ready = presetFor(step.sound) !== undefined;
          const help = ready ? ', but the engine has one of that name' : did(step.sound, world.sounds.keys()) || ': bring it in or make it first';
          errors.push({ line: line(step), message: `there is no sound "${step.sound}"${help}`, ...(ready ? { about: 'sound' } : {}) });
        } else if (step.type === 'sound' && again) warn(step, `"${step.sound}" starts again at its end, so it never stops: write [music ${step.sound}]`);
        break;
      }
      case 'cinematic':
        if (!world.cinematics.has(step.cinematic))
          errors.push({ line: line(step), message: `there is no cinematic "${step.cinematic}"${did(step.cinematic, world.cinematics)}` });
        break;
      case 'scene': {
        const things = world.scenes.get(step.to);
        if (!things) errors.push({ line: line(step), message: `there is no scene "${step.to}"${did(step.to, world.scenes.keys())}` });
        else if (step.at !== undefined && !things.has(step.at))
          warn(step, `the scene "${step.to}" has nothing called "${step.at}"${did(step.at, things) || ', so the player comes in where the scene has them'}`);
        break;
      }
      case 'save': {
        const everything = [...world.scenes.values()];
        if (step.at !== undefined && !everything.some((things) => things.has(step.at as string)))
          warn(
            step,
            `no scene has anything called "${step.at}"${did(step.at, new Set(everything.flatMap((t) => [...t]))) || ', so whoever goes on stands where they came in'}`,
          );
        break;
      }
    }
  }

  for (const p of text.passages)
    for (const block of blocksOf(p.steps)) {
      const leaves = block.findIndex((s) => s.type === 'go' || s.type === 'end' || s.type === 'scene');
      const after = leaves < 0 ? undefined : block.slice(leaves + 1).find((s) => s.type !== 'note');
      if (after) warn(after, 'this line is never reached: the one above it goes somewhere else', `after ${line(after)}`);
      // What was said before a save is not said again to somebody who goes on with it.
      const seen = block.filter((s) => s.type !== 'note');
      for (const [i, s] of seen.entries())
        if (s.type === 'save' && seen[i + 1]?.type === 'choose' && seen[i - 1]?.type === 'say')
          warn(s, 'whoever goes on here sees the answers and not the question: put [save] above the line that asks', `save ${line(s)}`);
    }

  for (const p of endless(text.passages, dialogue))
    warn(p, `from "${p.id}" the story goes round in a circle for ever: nothing is said, chosen or waited for on the way, so the game stands still`);

  // From the first passage and from those that something outside enters, along all arrows.
  const reached = new Set([text.passages[0]?.id ?? '', ...world.entered.keys(), ...[...here.keys()].filter(inScripts)]);
  for (const id of reached)
    for (const step of steps[text.passages.findIndex((p) => p.id === id)] ?? [])
      for (const { to } of targetsOf(step)) {
        const place = placeOf(to, dialogue);
        if (place.dialogue === dialogue) reached.add(place.passage);
      }
  for (const p of text.passages) {
    if (!reached.has(p.id)) warn(p, `nothing leads to the passage "${p.id}": write -> ${p.id} somewhere`);
    if (p.steps.some((s) => s.type !== 'note')) continue;
    if (text.lineOf.has(p)) warn(p, `there is nothing in the passage "${p.id}" yet`);
    else {
      // It was added because something goes there.
      const from = all.flatMap(targetsOf).find(({ to }) => placeOf(to, dialogue).dialogue === dialogue && placeOf(to, dialogue).passage === p.id);
      const others = text.passages.filter((o) => o !== p && text.lineOf.has(o)).map((o) => o.id);
      warn(from?.at ?? p, `the passage "${p.id}" is not written yet${did(p.id, others) || `: start it with == ${p.id}`}`);
    }
  }
  for (const [passage, who] of world.entered)
    if (!here.has(passage)) errors.push({ line: 1, message: `the passage "${passage}" is gone, and ${who} goes there` });

  for (const c of text.newCharacters) {
    const near = closest(
      c.name,
      [...cast.values()].filter((o) => o !== c).map((o) => o.name),
    );
    if (near !== undefined && c.name.length > 3) warn(c, `${c.name} is new here: did you mean ${near}?`);
  }
  const inOrder = (list: TextProblem[]): TextProblem[] => list.sort((a, b) => a.line - b.line);
  return { errors: inOrder(errors), warnings: inOrder(warnings) };
}

/**
 * The passages from which every way leads round in a circle without anything to see, to choose or to wait for. A circle with a way out is not one of
 * them, because a story may count to three or wait for a script like that. Ways through other dialogues are not followed.
 */
function endless(passages: readonly StoryPassage[], dialogue: string): StoryPassage[] {
  let found = [...passages];
  const lost = (steps: readonly StoryStep[], among: ReadonlySet<string>): 'lost' | 'fine' | 'goes on' => {
    for (const step of steps) {
      if (['say', 'choose', 'wait', 'end', 'scene'].includes(step.type)) return 'fine';
      if (step.type === 'go') {
        const to = placeOf(step.to, dialogue);
        return to.dialogue === dialogue && among.has(to.passage) ? 'lost' : 'fine';
      }
      if (step.type === 'if') {
        const ways = [lost(step.then, among), lost(step.else ?? [], among)];
        if (ways.includes('fine')) return 'fine';
        if (!ways.includes('goes on')) return 'lost';
      }
    }
    return 'goes on';
  };
  // Whoever has a way out is taken off the list, and then those that lead to them, until nobody else has one.
  for (;;) {
    const among = new Set(found.map((p) => p.id));
    const left = found.filter((p) => lost(p.steps, among) === 'lost');
    if (left.length === found.length) return found;
    found = left;
  }
}

/** The list itself and every list of steps inside it. */
function* blocksOf(steps: readonly StoryStep[]): Generator<readonly StoryStep[]> {
  yield steps;
  for (const { step } of everyStep(steps)) {
    if (step.type === 'choose') for (const c of step.choices) yield c.steps ?? [];
    if (step.type === 'if') yield* [step.then, step.else ?? []];
  }
}
