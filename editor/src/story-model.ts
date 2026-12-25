/**
 * The story editor's plain logic, apart from the screen: which dialogues and characters there are, what a new dialogue starts as, which
 * parts of a line mean what, what can be written next, and the project from which a game starts in the middle of a story.
 */
import { Cast, everyStoryStep, idOf, placeOf, progressOf, type RObject, soundsOf, speakerOf, storyOf, targetsOf, thingText } from '@retro32/commands';
import { PROGRESS_STATES } from '@retro32/protocol/progress';
import { loops } from '@retro32/protocol/sound';
import type { StoryCharacter } from '@retro32/protocol/story';
import type { Variable } from '@retro32/protocol/variables';
import { assetsOf, type SceneView, scenesOf } from './project-view.ts';
import { stageBefore } from './story-still.ts';

export interface DialogueEntry {
  id: string;
  passages: number;
  /** Things that are said. */
  lines: number;
  /** The entities that play it. */
  players: string[];
  /** The dialogues that go there. */
  before: string[];
}

export function dialogueEntries(project: RObject): DialogueEntry[] {
  const lines = new Map<string, number>();
  const before = new Map<string, Set<string>>();
  for (const { step, dialogue } of everyStoryStep(project)) {
    if (step.type === 'say') lines.set(dialogue, (lines.get(dialogue) ?? 0) + 1);
    for (const { to } of targetsOf(step)) {
      const other = placeOf(to, dialogue).dialogue;
      if (other !== dialogue) before.set(other, (before.get(other) ?? new Set()).add(dialogue));
    }
  }
  return (storyOf(project).dialogues ?? []).map((d) => ({
    id: d.id,
    before: [...(before.get(d.id) ?? [])],
    passages: d.passages.length,
    lines: lines.get(d.id) ?? 0,
    players: playersIn(project).flatMap((p) => (p.dialogue === d.id ? [p.name] : [])),
  }));
}

interface Player {
  /** The scene and the entity; undefined for a prefab. */
  scene?: SceneView;
  entity?: number;
  name: string;
  dialogue: string | undefined;
}

/** Everything that shows dialogues. */
function playersIn(project: RObject): Player[] {
  const dialogueOf = (components: { [name: string]: unknown } | undefined) => components?.DialoguePlayer as { dialogue?: string } | undefined;
  const inScenes = scenesOf(project).flatMap((scene) =>
    scene.entities.flatMap((e): Player[] => {
      const p = dialogueOf(e.components);
      return p ? [{ scene, entity: e.id, name: e.name, dialogue: p.dialogue }] : [];
    }),
  );
  const prefabs = (project.prefabs ?? []) as unknown as { name: string; components?: { [name: string]: unknown } }[];
  return [
    ...inScenes,
    ...prefabs.flatMap((f): Player[] => {
      const p = dialogueOf(f.components);
      return p ? [{ name: `prefab ${f.name}`, dialogue: p.dialogue }] : [];
    }),
  ];
}

export interface CharacterEntry extends StoryCharacter {
  /** How many lines they say. */
  lines: number;
}

export function characterEntries(project: RObject): CharacterEntry[] {
  const lines = new Map<string, number>();
  for (const { step } of everyStoryStep(project)) if (step.type === 'say' && step.who !== undefined) lines.set(step.who, (lines.get(step.who) ?? 0) + 1);
  return (storyOf(project).characters ?? []).map((c) => ({ ...c, lines: lines.get(c.id) ?? 0 }));
}

/** The id and the first words of a new dialogue: they show how one is written. */
export function newDialogue(name: string, project: RObject): { id: string; text: string } {
  const { characters = [], dialogues = [] } = storyOf(project);
  const taken = new Set(dialogues.map((d) => d.id));
  const base = idOf(name, 'dialogue').slice(0, 58);
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  const who = characters[0] ? new Cast(characters).label(characters[0].id) : 'Mia';
  return {
    id,
    text: `# Every line is one step. A name and a colon: somebody says it.
${who}: Hello! What would you like to do?
- Go on -> next
- Stop here

== next
And this line is told by nobody.
`,
  };
}

/** The passages of a text, with the lines (counted from 1) where they begin. What stands before the first heading is the passage `start`. */
export function passagesIn(text: string): { id: string; line: number }[] {
  const lines = text.split('\n');
  const out = lines.flatMap((l, i) => (/^\s*==/.test(l) ? [{ id: idOf(l.replace(/^\s*=+\s*|\s*=*\s*$/g, ''), 'passage'), line: i + 1 }] : []));
  const first = lines.findIndex((l) => l.trim() !== '' && !l.trimStart().startsWith('#'));
  return first >= 0 && first + 1 < (out[0]?.line ?? Number.POSITIVE_INFINITY) ? [{ id: 'start', line: 1 }, ...out] : out;
}

/** The passage that a line of the text belongs to. */
export function passageAt(text: string, line: number): string | undefined {
  return passagesIn(text)
    .filter((p) => p.line <= line)
    .at(-1)?.id;
}

/** Who talks at a line of the text: the last one who said something, else the first character there is. */
export function speakerNear(text: string, line: number, words: StoryWords): { id: string; label: string } {
  const above = text.split('\n').slice(0, line).reverse();
  for (const l of above) {
    const found = speakerOf(l, words.cast)?.character;
    if (found) return { id: found.id, label: words.cast.label(found.id) };
  }
  return words.characters[0] ?? { id: 'mia', label: 'Mia' };
}

/**
 * The project as a game that begins in the middle of a story: in the scene that has a player, which plays this dialogue at once and from
 * this passage, with the place and the people that the text above it leaves; the other players of the scene wait. Undefined when no scene has
 * a player.
 */
export function playFrom(project: RObject, dialogue: string, passage: string | undefined): RObject | undefined {
  const players = playersIn(project).filter((p) => p.scene !== undefined);
  const player = players.find((p) => p.dialogue === dialogue) ?? players[0];
  if (!player?.scene) return undefined;
  const scenes = scenesOf(project).map((scene) =>
    scene !== player.scene
      ? scene
      : {
          ...scene,
          entities: scene.entities.map((e) => {
            const own = e.components.DialoguePlayer as object | undefined;
            if (!own) return e;
            const { passage: _, ...rest } = own as { passage?: string };
            const next =
              e.id === player.entity ? { ...rest, dialogue, autoplay: true, ...(passage === undefined ? {} : { passage }) } : { ...own, autoplay: false };
            return { ...e, components: { ...e.components, DialoguePlayer: next } };
          }),
        },
  );
  const story = storyOf(project);
  const before = passage === undefined ? [] : stageBefore(project, dialogue, passage);
  const dialogues = story.dialogues?.map((d) =>
    d.id !== dialogue ? d : { ...d, passages: d.passages.map((p) => (p.id === passage ? { ...p, steps: [...before, ...p.steps] } : p)) },
  );
  // A cinematic that opens the scene would come first, and it is the story that is asked for.
  const films = (project.cinematics ?? []) as unknown as { scene: string; opens?: boolean }[];
  const cinematics = films.map(({ opens, ...film }) => (opens === undefined || film.scene === player.scene?.id ? film : { ...film, opens }));
  return {
    ...project,
    entryScene: player.scene.id,
    scenes,
    ...(films.length > 0 ? { cinematics } : {}),
    ...(before.length > 0 ? { story: { ...story, dialogues } } : {}),
  } as unknown as RObject;
}

// -- what a line means ---------------------------------------------------------------------------------

export type Part = 'note' | 'heading' | 'name' | 'face' | 'choice' | 'command' | 'value' | 'target' | 'variable';
export interface Piece {
  from: number;
  to: number;
  part: Part;
  /** The colour of the character. */
  color?: string | undefined;
}

/** The parts of a line that are more than words, in order. */
export function piecesOf(line: string, cast: Cast): Piece[] {
  const start = line.length - line.trimStart().length;
  const body = line.slice(start);
  if (body.startsWith('#')) return [{ from: start, to: line.length, part: 'note' }];
  if (body.startsWith('==')) return [{ from: start, to: line.length, part: 'heading' }];
  const out: Piece[] = [];
  let at = start;
  const choice = /^[-*](?=\s|$)/.exec(body);
  if (choice) {
    out.push({ from: at, to: at + 1, part: 'choice' });
    at += 1 + (/^\s*/.exec(line.slice(at + 1))?.[0].length ?? 0);
  }
  const command = /^\[(?:[^\]"]|"(?:[^"\\]|\\.)*"?)*\]?/.exec(line.slice(at));
  if (command) {
    const end = at + command[0].length;
    let from = at;
    for (const m of command[0].matchAll(/"(?:[^"\\]|\\.)*"?|(?<![\w-])-?\d+(?:\.\d+)?(?![\w-])/g)) {
      if (at + m.index > from) out.push({ from, to: at + m.index, part: 'command' });
      from = at + m.index + m[0].length;
      out.push({ from: at + m.index, to: from, part: 'value' });
    }
    if (end > from) out.push({ from, to: end, part: 'command' });
    at = end;
  } else if (!choice) {
    const speaker = speakerOf(line, cast);
    const colon = speaker ? line.search(/[:：]/) : -1;
    if (speaker && colon > 0) {
      const face = line.slice(0, colon).indexOf('(');
      const color = speaker.character?.color;
      out.push({ from: start, to: face > 0 ? face : colon, part: 'name', color });
      if (face > 0) out.push({ from: face, to: colon, part: 'face' });
      at = colon + 1;
    }
  }
  // An arrow at the start of a line or at the end of a choice goes somewhere; in what somebody says it is an arrow.
  const words = line.slice(at);
  const arrow = choice || command || at === start ? /(?:^|\s)((?:->|→)\s*[^\s]*)\s*$/.exec(words) : null;
  const goes = arrow ? at + arrow.index + arrow[0].indexOf(arrow[1] as string) : line.length;
  for (const m of line.slice(at, goes).matchAll(/\\.|\{[A-Za-z_]\w*(?::\d+)?\}/g))
    if (m[0].startsWith('{')) out.push({ from: at + m.index, to: at + m.index + m[0].length, part: 'variable' });
  if (arrow) out.push({ from: goes, to: goes + (arrow[1] as string).length, part: 'target' });
  return out;
}

// -- what can be written next --------------------------------------------------------------------------

/** What a dialogue can name. */
export interface StoryWords {
  cast: Cast;
  characters: readonly { id: string; label: string; faces: readonly string[] }[];
  /** The sheets that can be a background, with their clips. */
  pictures: readonly { id: string; clips: readonly string[] }[];
  dialogues: readonly { id: string; first: string }[];
  /** The scenes with the names of what is in them. */
  scenes: readonly { id: string; things: readonly string[] }[];
  /** The sounds, and whether each goes on by itself, as music does. */
  sounds: readonly { id: string; music: boolean }[];
  films: readonly { id: string; name: string }[];
  variables: readonly string[];
  /** The chapters, quests and endings, which a condition can ask for. */
  parts: readonly { id: string; label: string }[];
}

export function storyWords(project: RObject, dialogue?: string): StoryWords {
  const { characters = [], dialogues = [] } = storyOf(project);
  const cast = new Cast(characters);
  const sheets = new Map(assetsOf(project, 'atlas').map((a) => [a.id, a]));
  const clips = (id: string | undefined): string[] =>
    Object.keys((sheets.get(id ?? '') as { clips?: object } | undefined)?.clips ?? {}).filter((c) => !c.endsWith('-talk'));
  const people = new Set(characters.map((c) => c.atlas));
  const variables = new Set<string>(((project.variables ?? []) as unknown as Variable[]).flatMap((v) => v.id ?? []));
  for (const { step } of everyStoryStep(project)) if (step.type === 'set' || step.type === 'add') variables.add(step.var);
  return {
    cast,
    characters: characters.map((c) => ({ id: c.id, label: cast.label(c.id), faces: clips(c.atlas) })),
    pictures: [...sheets.values()]
      .filter((a) => a.font === undefined && !people.has(a.id) && !a.id.startsWith('dialogue-look'))
      .map((a) => ({ id: a.id, clips: clips(a.id) })),
    dialogues: dialogues.filter((d) => d.id !== dialogue).map((d) => ({ id: d.id, first: d.passages[0]?.id ?? 'start' })),
    scenes: scenesOf(project).map((s) => ({ id: s.id, things: [...new Set(s.entities.map((e) => e.name))] })),
    sounds: soundsOf(project).map((a) => ({ id: a.id, music: loops(a) })),
    films: ((project.cinematics ?? []) as unknown as { id: string; name?: string }[]).map((c) => ({ id: c.id, name: c.name ?? c.id })),
    variables: [...variables].sort(),
    parts: progressOf(project).map((n) => ({ id: n.id, label: `${n.kind}${n.label === undefined ? '' : ` ${n.label}`}` })),
  };
}

/** `storyWords` for what is open now, worked out again only when the project has changed. */
export function wordsNow(read: () => { project: RObject; dialogue: string | undefined }): () => StoryWords {
  let last: { project: RObject; dialogue: string | undefined; words: StoryWords } | undefined;
  return () => {
    const { project, dialogue } = read();
    if (last?.project !== project || last.dialogue !== dialogue) last = { project, dialogue, words: storyWords(project, dialogue) };
    return last.words;
  };
}

export interface Suggestion {
  label: string;
  /** What is written, when it is more than the label. */
  insert?: string;
  detail?: string;
}

const COMMANDS: readonly Suggestion[] = [
  { label: 'background', insert: 'background ', detail: 'changes the picture behind everything' },
  { label: 'show', insert: 'show ', detail: 'somebody comes: [show mia happy left]' },
  { label: 'hide', insert: 'hide ', detail: 'somebody goes' },
  { label: 'sound', insert: 'sound ', detail: 'is heard once: [sound bell]' },
  { label: 'music', insert: 'music ', detail: 'other music: [music calm], [music none]' },
  { label: 'set', insert: 'set ', detail: 'remembers something: [set has_key]' },
  { label: 'add', insert: 'add ', detail: 'counts: [add coins 1]' },
  { label: 'if', insert: 'if ', detail: 'only when: [if has_key] -> gate' },
  { label: 'else', insert: 'else]', detail: 'and otherwise' },
  { label: 'wait', insert: 'wait 0.5]', detail: 'a pause, in seconds' },
  { label: 'event', insert: 'event ', detail: 'tells the scripts' },
  { label: 'cinematic', insert: 'cinematic ', detail: 'plays one, and goes on when it ends' },
  { label: 'scene', insert: 'scene ', detail: 'goes to another scene: [scene cave at Door]' },
  { label: 'save', insert: 'save]', detail: 'keeps the game: whoever comes back goes on here' },
  { label: 'end', insert: 'end]', detail: 'the dialogue is over' },
];

/** What fits at the end of `before`, the part of a line that is left of the cursor; `from` is where the word begins that is being written. */
export function suggestionsFor(before: string, text: string, words: StoryWords): { from: number; options: Suggestion[] } | undefined {
  const say = (word: string, options: Suggestion[]): { from: number; options: Suggestion[] } | undefined =>
    options.length > 0 ? { from: before.length - word.length, options } : undefined;
  const plain = (list: readonly string[], detail: string): Suggestion[] => list.map((label) => ({ label, detail }));

  const arrow = /(?:^|\s)(?:->|→)\s*([\w/-]*)$/.exec(before);
  if (arrow && !speakerOf(before, words.cast)) {
    const here = [...new Set(passagesIn(text).map((p) => p.id))];
    return say(arrow[1] ?? '', [...plain(here, 'passage'), ...words.dialogues.map((d) => ({ label: `${d.id}/${d.first}`, detail: 'another dialogue' }))]);
  }
  const variable = /\{(\w*)$/.exec(before);
  if (variable)
    return say(
      variable[1] ?? '',
      words.variables.map((v) => ({ label: v, insert: `${v}}`, detail: 'its value' })),
    );

  const bracket = /\[([^\]]*)$/.exec(before);
  if (bracket) {
    const parts = (bracket[1] ?? '').split(/\s+/);
    const word = parts.at(-1) ?? '';
    const [name, first] = parts;
    if (parts.length === 1) return say(word, [...COMMANDS]);
    if (name === 'background')
      return parts.length === 2
        ? say(word, [
            ...plain(
              words.pictures.map((p) => p.id),
              'picture',
            ),
            { label: 'none', detail: 'no picture' },
          ])
        : say(word, plain(words.pictures.find((p) => p.id === first)?.clips ?? [], `clip of ${first}`));
    if (name === 'show') {
      const who = words.characters.find((c) => c.id === first);
      return parts.length === 2
        ? say(
            word,
            words.characters.map((c) => ({ label: c.id, detail: c.label })),
          )
        : say(word, [...plain(who?.faces ?? [], 'face'), ...plain(['left', 'middle', 'right'], 'place')]);
    }
    if (name === 'hide') return say(word, [...words.characters.map((c) => ({ label: c.id, detail: c.label })), { label: 'all', detail: 'everybody' }]);
    if (name === 'if' || name === 'else') {
      const asked = words.parts.some((p) => p.id === parts.at(-3) || (p.id === parts.at(-4) && parts.at(-2) === 'not'));
      if (asked && (parts.at(-2) === 'is' || parts.at(-2) === 'not')) return say(word, plain(PROGRESS_STATES, 'state'));
      if (!/^[\w-]*$/.test(word)) return undefined;
      return say(word, [...plain(words.variables, 'variable'), ...words.parts.map((p) => ({ label: p.id, insert: `${p.id} is done`, detail: p.label }))]);
    }
    if (name === 'set' || name === 'add') return /^\w*$/.test(word) ? say(word, plain(words.variables, 'variable')) : undefined;
    if (name === 'sound' || name === 'music') {
      if (parts.length > 2) return undefined;
      const fits = words.sounds.filter((s) => s.music === (name === 'music')).map((s) => s.id);
      return say(word, [...plain(fits, name), ...(name === 'music' ? [{ label: 'none', detail: 'silence' }] : [])]);
    }
    if (name === 'cinematic' && parts.length === 2)
      return say(
        word,
        words.films.map((c) => ({ label: c.id, detail: c.name })),
      );
    if (name === 'scene' && parts.length === 2)
      return say(
        word,
        plain(
          words.scenes.map((s) => s.id),
          'scene',
        ),
      );
    // The name of a thing can have several words, so everything behind "at" counts.
    const at = /^(?:scene\s+(\S+)|save)\s+at\s+(.*)$/.exec(bracket[1] ?? '');
    if (at) {
      const things = words.scenes.filter((s) => at[1] === undefined || s.id === at[1]).flatMap((s) => s.things);
      return say(
        at[2] ?? '',
        [...new Set(things)].map((label) => ({ label, insert: thingText(label), detail: 'the player comes in there' })),
      );
    }
    return undefined;
  }
  const face = /^\s*([^()[\]:]+?)\s*\((\w*)$/.exec(before);
  if (face) {
    const who = words.cast.find((face[1] ?? '').trim());
    return (
      who &&
      say(
        face[2] ?? '',
        (words.characters.find((c) => c.id === who.id)?.faces ?? []).map((f) => ({ label: f, insert: `${f}): `, detail: 'face' })),
      )
    );
  }
  const name = /^\s*(\p{L}[\p{L}\p{N}]*)$/u.exec(before);
  return name
    ? say(
        name[1] ?? '',
        words.characters.map((c) => ({ label: c.label, insert: `${c.label}: `, detail: 'says' })),
      )
    : undefined;
}
