/**
 * Before a game goes to others, the engine plays it: once without touching anything, once pressing whatever the game listens to by chance, and what the
 * author has recorded. This says what is to be played and what can be seen from it. The editor plays in its game frame and the command line in its
 * runner; both do what the list says and hand back what came out.
 *
 * It finds what breaks and what shows nothing. It does not find out whether a game is any good, or whether it can be won.
 */
import {
  buttonActions,
  type Device,
  expandInputs,
  type ImageData8,
  type ProjectFile,
  pictureSize,
  pointerUse,
  type ReplayFile,
  replayStart,
  type StepInput,
} from '@retro32/runtime';

/** A few steps in which the same is held. */
export interface Hold {
  steps: number;
  buttons: number;
  move: [number, number];
  look: [number, number];
  pointer?: [number, number, number];
  device?: Device;
}

export interface Play {
  /** `idle`, `random`, or the name of a recorded game. */
  name: string;
  /** What was saved before, when the play goes on from there. */
  save?: string;
  holds: Hold[];
  /** After these steps its state is asked for, and a picture taken. */
  marks: number[];
}

export interface Mark {
  step: number;
  hash: string;
  picture: ImageData8;
}

export interface Played {
  name: string;
  /** The steps that ran. */
  steps: number;
  marks: Mark[];
  /** What ended the game before its time. */
  failure?: { message: string; script?: string | undefined; line?: number | undefined } | undefined;
}

export type FindingLevel = 'stop' | 'look' | 'good';

/** Something that whoever publishes the game should know. `stop`: it is broken for everybody who plays it. */
export interface Finding {
  code: string;
  level: FindingLevel;
  text: string;
  /** The file it is about, or the script (`script:<id>`). */
  where?: string;
}

const SECONDS = { idle: 20, random: 60, recorded: 120 };
/** Steps without any input before each look at the state, so that what is held does not count as a difference. */
const REST = 4;
const PICTURES = 8;
const RECORDED = 3;

/** The names of the actions that something in the game listens to: the engine itself, or one of its scripts. */
export function usedActions(project: ProjectFile, codes: readonly string[]): string[] {
  const all = ['move', 'look', ...buttonActions(project.settings.input)];
  const owners = [...(project.scenes ?? []).flatMap((s) => s.entities ?? []), ...(project.prefabs ?? [])];
  const has = (component: string): boolean => owners.some((o) => o.components?.[component] !== undefined);
  const engine = new Set<string>();
  if (has('CharacterController2D') || has('CharacterController3D')) for (const name of ['move', 'jump']) engine.add(name);
  if (has('DialoguePlayer')) for (const name of ['move', 'confirm', 'interact', 'jump']) engine.add(name);
  return all.filter((name) => engine.has(name) || codes.some((c) => c.includes(`'${name}'`) || c.includes(`"${name}"`) || c.includes(`\`${name}\``)));
}

/** Numbers by chance that are the same every time, so that a second look at the same game finds the same. */
function chance(seed: number): (below: number) => number {
  let a = seed;
  return (below) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

const STILL: Omit<Hold, 'steps'> = { buttons: 0, move: [0, 0], look: [0, 0] };

/** Somebody who presses what comes to hand: holds a direction, taps a button, points somewhere, and lets go now and then. */
function byChance(project: ProjectFile, actions: readonly string[], marks: readonly number[], hz: number): Hold[] {
  const random = chance(32);
  const names = buttonActions(project.settings.input);
  // These two end or stop a game, and nobody presses them all the time.
  const buttons = actions.filter((n) => names.includes(n) && n !== 'pause' && n !== 'cancel').map((n) => 1 << names.indexOf(n));
  const [width, height] = pictureSize(project);
  const points = pointerUse(project) !== false;
  const side = (): number => [-127, 0, 127][random(3)] as number;
  const holds: Hold[] = [];
  let step = 0;
  let move: [number, number] = [0, 0];
  for (const mark of marks) {
    const end = mark - REST;
    while (step < end) {
      const steps = Math.min(end - step, 2 + random(Math.ceil(hz / 2)));
      if (random(2) === 0) move = actions.includes('move') ? [side(), side()] : [0, 0];
      const look: [number, number] = actions.includes('look') && random(3) === 0 ? [side(), side()] : [0, 0];
      const button = buttons.length > 0 && random(3) > 0 ? (buttons[random(buttons.length)] as number) >>> 0 : 0;
      const hold: Hold = { steps, buttons: button, move: [...move], look };
      if (points) hold.pointer = [random(width), random(height), 1 + random(2)];
      holds.push(hold);
      step += steps;
    }
    holds.push({ ...STILL, steps: mark - step });
    step = mark;
  }
  return holds;
}

function holdsOf(inputs: readonly StepInput[]): Hold[] {
  const out: Hold[] = [];
  let last: StepInput | undefined;
  for (const i of inputs) {
    const hold = out.at(-1);
    // The steps of one part of a recorded game are one object.
    if (hold && i === last) hold.steps++;
    else
      out.push({
        steps: 1,
        buttons: i.buttons,
        move: [...i.move],
        look: [...i.look],
        ...(i.pointer ? { pointer: [...i.pointer] as [number, number, number] } : {}),
        ...(i.device ? { device: i.device } : {}),
      });
    last = i;
  }
  return out;
}

/** What is to be played. `recorded` are the recorded games of the project, by name; one that does not fit the project any more is left out. */
export function planPlays(project: ProjectFile, actions: readonly string[], recorded: ReadonlyMap<string, ReplayFile> = new Map()): Play[] {
  const hz = project.settings.simulation.fixedStepHz;
  const at = (...seconds: number[]): number[] => seconds.map((s) => Math.max(REST + 1, Math.round(s * hz)));
  const early = [0.5, 2, 5, 10, SECONDS.idle];
  const later = at(...early, 30, 45, SECONDS.random);
  const plays: Play[] = [
    { name: 'idle', holds: [{ ...STILL, steps: SECONDS.idle * hz }], marks: at(...early) },
    { name: 'random', holds: byChance(project, actions, later, hz), marks: later },
  ];
  for (const [name, replay] of [...recorded].slice(0, RECORDED)) {
    let inputs: StepInput[];
    try {
      inputs = expandInputs(replay, buttonActions(project.settings.input)).slice(0, SECONDS.recorded * hz);
    } catch {
      continue;
    }
    if (inputs.length < PICTURES) continue;
    const marks = Array.from({ length: PICTURES }, (_, i) => Math.round(((i + 1) * inputs.length) / PICTURES));
    const { record } = replayStart(replay);
    plays.push({ name, holds: holdsOf(inputs), marks, ...(record === undefined ? {} : { save: record }) });
  }
  return plays;
}

/** How much there is in a picture: the largest part of it that has one colour, and how evenly its colours are spread (in bits). */
export function lookOf({ data }: ImageData8): { oneColour: number; bits: number } {
  const count = new Map<number, number>();
  const pixels = data.length / 4;
  for (let i = 0; i < data.length; i += 4) {
    const colour = (((data[i] as number) >> 3) << 10) | (((data[i + 1] as number) >> 3) << 5) | ((data[i + 2] as number) >> 3);
    count.set(colour, (count.get(colour) ?? 0) + 1);
  }
  let bits = 0;
  let most = 0;
  for (const n of count.values()) {
    bits -= (n / pixels) * Math.log2(n / pixels);
    most = Math.max(most, n);
  }
  return { oneColour: most / pixels, bits };
}

const EMPTY = 0.995;

export interface CoverChoice {
  play: string;
  step: number;
  picture: ImageData8;
}

const SIDE = 12;
/** A picture in a few numbers: its brightness in the squares of a coarse grid. */
function sketch({ width, height, data }: ImageData8): number[] {
  const sum = new Array<number>(SIDE * SIDE).fill(0);
  const count = new Array<number>(SIDE * SIDE).fill(0);
  for (let y = 0; y < height; y += 2)
    for (let x = 0; x < width; x += 2) {
      const cell = Math.floor((y * SIDE) / height) * SIDE + Math.floor((x * SIDE) / width);
      const i = (y * width + x) * 4;
      sum[cell] = (sum[cell] as number) + (data[i] as number) + (data[i + 1] as number) + (data[i + 2] as number);
      count[cell] = (count[cell] as number) + 3;
    }
  return sum.map((s, i) => s / Math.max(1, count[i] as number));
}
/** Pictures that differ by less (of 255) look the same when they are small. */
const ALIKE = 4;

/** The pictures that may be on the title page, the one with the most to see first; not those that show nothing, and none that looks like another. */
export function coverChoices(played: readonly Played[]): CoverChoice[] {
  const seen: number[][] = [];
  return played
    .flatMap((p) => p.marks.map(({ step, picture }) => ({ play: p.name, step, picture, look: lookOf(picture) })))
    .filter(({ look }) => look.oneColour < EMPTY)
    .sort((a, b) => b.look.bits - a.look.bits)
    .filter(({ picture }) => {
      const now = sketch(picture);
      if (seen.some((old) => old.reduce((sum, v, i) => sum + Math.abs(v - (now[i] as number)), 0) / old.length < ALIKE)) return false;
      seen.push(now);
      return true;
    })
    .map(({ play, step, picture }) => ({ play, step, picture }));
}

const nameOf = (play: string): string =>
  play === 'idle' ? 'when nobody touches anything' : play === 'random' ? 'when somebody presses things by chance' : `in the recorded game "${play}"`;

/** What can be said about a game after it was played as `planPlays` says. `hz` is the number of steps in a second. */
export function judge(played: readonly Played[], hz: number): Finding[] {
  const out: Finding[] = [];
  const broken = new Map<string, Played[]>();
  for (const p of played) if (p.failure) broken.set(p.failure.message, [...(broken.get(p.failure.message) ?? []), p]);
  for (const [message, plays] of broken) {
    const first = plays[0] as Played;
    const { script, line } = first.failure ?? {};
    out.push({
      code: 'BREAKS',
      level: 'stop',
      text: `The game breaks after ${(first.steps / hz).toFixed(1)} seconds, ${plays.map((p) => nameOf(p.name)).join(', and ')}: ${message}${line === undefined ? '' : ` (line ${line})`}`,
      ...(script ? { where: `script:${script}` } : {}),
    });
  }
  const marks = played.flatMap((p) => p.marks);
  if (marks.length > 0 && marks.every((m) => lookOf(m.picture).oneColour >= EMPTY))
    out.push({
      code: 'NOTHING_TO_SEE',
      level: 'stop',
      text: 'There is nothing to see: every picture of the game is all one colour. Is there a camera, and is something in front of it?',
    });
  else if (
    played
      .find((p) => p.name === 'idle')
      ?.marks.slice(0, 2)
      .every((m) => lookOf(m.picture).oneColour >= EMPTY)
  )
    out.push({
      code: 'BEGINS_EMPTY',
      level: 'look',
      text: 'For the first two seconds there is nothing to see. A player may think that the game does not work.',
    });
  const [idle, random] = ['idle', 'random'].map((name) => played.find((p) => p.name === name));
  if (idle && random && !idle.failure && !random.failure) {
    const common = idle.marks.flatMap((m) => random.marks.filter((o) => o.step === m.step).map((o) => o.hash === m.hash));
    if (common.length > 0 && common.every((same) => same))
      out.push({ code: 'NO_ANSWER', level: 'look', text: 'The game does the same whether somebody presses something or not. Does it listen to the keys?' });
  }
  if (broken.size === 0) {
    const total = played.reduce((sum, p) => sum + p.steps, 0) / hz;
    const kinds = played.length > 2 ? `, and ${played.length - 2} recorded ${played.length === 3 ? 'game' : 'games'}` : '';
    out.push({
      code: 'PLAYED',
      level: 'good',
      text: `The engine played ${Math.round(total)} seconds of the game, without touching anything, pressing by chance${kinds}. Nothing broke.`,
    });
  }
  return out;
}
