/**
 * The two kinds of file a project keeps next to its scripts: replays
 * (`replays/<name>.json`, inputs and state hashes of a recorded run, played
 * again to prove the game still behaves the same) and tests
 * (`tests/<name>.test.json`, steps with assertions). Both are plain JSON that a
 * person can read and edit; both are checked when they are written.
 */
import { DEVICES } from '@retro32/runtime';
import { type Condition, parseCondition } from './conditions.ts';
import { S } from './dsl.ts';
import { CommandError } from './errors.ts';
import { formatJson } from './format.ts';
import { isObject, type Json, type JsonObject, scanJson } from './json.ts';
import { HASH_EVERY, type Held, heldOf, NO_POINTER, type PlayedWith, type StepItem } from './runtime.ts';
import { formatIssues, type Schema, validate } from './schema.ts';

/** The most ticks one call (or one test step) may run, and the most items in a sequence. */
export const MAX_TICKS = 5_000_000;
export const MAX_SEQUENCE = 500;
export const MAX_CONDITIONS = 50;
export const MAX_TEST_STEPS = 500;

const AXIS = S.tuple(2, S.int(-127, 127), 'Two whole numbers from -127 to 127: x and y (move: right and up are positive; look: the same).');
const BUTTONS = S.arr(S.str({ min: 1, max: 64 }), {
  max: 32,
  unique: true,
  description: 'Names of the button actions that are held down (settings.input.actions of the project; runtime.status lists them).',
});

const PIXEL = S.int(0, 4095);
const PRESS = S.tuple(
  2,
  PIXEL,
  'For games that use the mouse and fingers (settings.input.pointer) or have a DialoguePlayer: the pixel of the picture, x from the left and y from the top, where the mouse button or a finger is held down. A tap is an item with `press` for a tick or more, then an item without it.',
);
const POINTER_AT = S.tuple(2, PIXEL, 'The pixel of the picture where the mouse is without being pressed (use instead of `press`).');

const DEVICE = S.enums(DEVICES, 'What the player uses, for games that name the buttons (`input.device` in scripts). Default: keyboard.');

/** The inputs a step holds, as properties of a command's parameters. */
export const INPUT_PROPERTIES: Record<string, Schema> = { move: AXIS, look: AXIS, buttons: BUTTONS, press: PRESS, pointer: POINTER_AT, device: DEVICE };
const INPUT_NAMES = '"move", "look", "buttons", "press", "pointer" and "device"';

export const STEP_ITEM: Schema = S.obj({ ticks: S.int(1, MAX_TICKS, 'How many ticks to hold these inputs.') }, INPUT_PROPERTIES, {
  description: 'Inputs held for some ticks.',
});

export const SEQUENCE: Schema = S.arr(STEP_ITEM, {
  min: 1,
  max: MAX_SEQUENCE,
  description: 'Several items run one after the other (use instead of `ticks` and the inputs beside it).',
});

export const CONDITION: Schema = S.free(
  'A condition: an object with one subject and one comparison, such as {"var": "score", "gte": 3} (runtime.assert explains the forms).',
);

/** The condition forms, for the description of the commands that take conditions. */
export const CONDITION_HELP =
  'A condition is an object with one subject and, for most subjects, one comparison (equals, notEquals, gt, gte, lt, lte, or approx with tolerance). ' +
  'Subjects: {"var": "score", "gte": 3} (a game variable; "path": "/x" looks inside it); {"status": "won", "equals": true} (a field of the game status); {"node": "the-gate", "is": "done"} (a chapter, a quest or an ending: locked, open, done or failed); ' +
  '{"entity": {"name": "Hero"}, "component": "Transform2D", "path": "/position/0", "approx": 48, "tolerance": 0.5} (a value of one entity picked by id, name or tag); ' +
  '{"entity": {"tag": "boss"}, "exists": false}; {"count": {"tag": "coin"}, "equals": 0} (entities matching name, tag or has); {"tick": {"gte": 600}}; ' +
  '{"event": {"kind": "enter", "a": 2}, "since": 0, "atLeast": 1}; {"event": {"kind": "sound", "b": "slash"}} (a sound began); {"hash": "<16 hex digits>"} and {"worldHash": "…"}; {"failed": false}. A "message" is shown when the condition fails.';

export interface ItemParams extends Held {
  ticks?: number;
  sequence?: StepItem[];
}

/** The items a step asks for: one (`ticks` with inputs) or a `sequence`. Nothing at all is allowed only when `optional`. */
export function itemsOf(p: ItemParams, where: string, optional = false): StepItem[] {
  const single = p.ticks !== undefined;
  const inputs = Object.keys(INPUT_PROPERTIES).some((k) => p[k as keyof Held] !== undefined);
  if (single && p.sequence !== undefined) throw new CommandError('INVALID_PARAMS', `${where}: give "ticks" (with inputs) or "sequence", not both`);
  if (p.sequence !== undefined) {
    if (inputs) throw new CommandError('INVALID_PARAMS', `${where}: with "sequence", put ${INPUT_NAMES} inside its items`);
    let total = 0;
    for (const item of p.sequence) total += item.ticks;
    if (total > MAX_TICKS) throw new CommandError('LIMIT_EXCEEDED', `${where}: ${total} ticks is more than the ${MAX_TICKS} one call may run`);
    return p.sequence.map((i) => copyItem(i, where));
  }
  if (single) return [copyItem(p as StepItem, where)];
  if (inputs) throw new CommandError('INVALID_PARAMS', `${where}: ${INPUT_NAMES} need "ticks" (how long to hold them)`);
  if (!optional) throw new CommandError('INVALID_PARAMS', `${where}: give "ticks" (how many ticks to run) or a "sequence"`);
  return [];
}

function copyItem(i: StepItem, where: string): StepItem {
  if (i.press && i.pointer) throw new CommandError('INVALID_PARAMS', `${where}: give "press" (held down there) or "pointer" (only there), not both`);
  return { ticks: i.ticks, ...heldOf(i) };
}

/** Parses conditions given as JSON; each problem names `where` and the position. */
export function conditionsOf(raw: readonly unknown[] | undefined, where: string): Condition[] {
  return (raw ?? []).map((c, i) => parseCondition(c, `${where}[${i}]`));
}

/** The total ticks of some items. */
export const ticksOf = (items: readonly StepItem[]): number => items.reduce((n, i) => n + i.ticks, 0);

/** What a game has kept, in a file or as the parameter of a command. The core checks what is in it when a game begins from it. */
export const SAVE: Schema = S.free(
  'What a game has kept (the `record` of runtime.saved). The game begins where that one was saved, with its variables; if it was not saved, it begins from the start, with the variables that always stay.',
);

// ---------------------------------------------------------------------------------------------------------------------------------------
// Replays

export interface ReplayInput extends Held {
  steps: number;
}

export interface ReplayFile {
  description?: string;
  simulation: { fixedStepHz: number; seed: number };
  /** What the game began from; without it, it began from the start. */
  save?: JsonObject;
  inputs: ReplayInput[];
  /** The state hash every 60 steps and after the last step. */
  hashes: { step: number; hash: string }[];
}

export const HASH = S.str({ pattern: '^[0-9a-f]{16}$', description: 'A state hash: 16 lower-case hexadecimal digits.' });

export const REPLAY_SCHEMA: Schema = S.obj(
  {
    simulation: S.obj(
      { fixedStepHz: S.int(1, 1000), seed: S.int(0, 4294967295) },
      {},
      { description: 'The simulation settings the replay was recorded with.' },
    ),
    inputs: S.arr(S.obj({ steps: S.int(1, MAX_TICKS) }, INPUT_PROPERTIES), { max: 200_000, description: 'The inputs, in runs of equal steps.' }),
    hashes: S.arr(S.obj({ step: S.int(1, MAX_TICKS * 100), hash: HASH }), { max: 200_000 }),
  },
  { description: S.str({ max: 500 }), save: SAVE },
);

const REPLAY_MAX_STEPS = 50_000_000;

/** Reads and checks a replay file. `path` is only for messages. */
export function parseReplay(path: string, text: string): ReplayFile {
  const v = readJson(path, text);
  const issues = validate(REPLAY_SCHEMA, v);
  if (issues.length > 0) throw new CommandError('VALIDATION_FAILED', `${path} is not a valid replay: ${formatIssues(issues)}`);
  const file = v as unknown as ReplayFile;
  let total = 0;
  for (const i of file.inputs) total += i.steps;
  if (total > REPLAY_MAX_STEPS) throw new CommandError('LIMIT_EXCEEDED', `${path} replays ${total} steps; the limit is ${REPLAY_MAX_STEPS}`);
  let last = 0;
  for (const h of file.hashes) {
    if (h.step <= last) throw new CommandError('VALIDATION_FAILED', `${path}: the hashes must be in order of step (step ${h.step} after ${last})`);
    if (h.step > total) throw new CommandError('VALIDATION_FAILED', `${path}: a hash is given for step ${h.step} but the inputs cover ${total} steps`);
    if (h.step % HASH_EVERY !== 0 && h.step !== total)
      throw new CommandError(
        'VALIDATION_FAILED',
        `${path}: hashes are taken every ${HASH_EVERY} steps and after the last step (${total}), not at step ${h.step}`,
      );
    last = h.step;
  }
  return file;
}

export const formatReplay = (file: ReplayFile): string => formatJson(file as unknown as JsonObject);

// ---------------------------------------------------------------------------------------------------------------------------------------
// Tests

export interface TestStep {
  name?: string;
  items: StepItem[];
  until: Condition[];
  every?: number;
  assert: Condition[];
}

export interface TestFile {
  description?: string;
  seed?: number;
  save?: JsonObject;
  steps: TestStep[];
}

export const TEST_SCHEMA: Schema = S.obj(
  {
    steps: S.arr(
      S.obj(
        {},
        {
          name: S.str({ min: 1, max: 120, description: 'Says what the step is for; shown in the report.' }),
          ticks: S.int(1, MAX_TICKS, 'Run this many ticks holding the inputs beside it.'),
          ...INPUT_PROPERTIES,
          sequence: SEQUENCE,
          until: S.arr(CONDITION, {
            min: 1,
            max: MAX_CONDITIONS,
            description: 'The step must reach a state where all of these hold within its ticks; it stops there. Otherwise the test fails.',
          }),
          every: S.int(1, 600, 'With `until`: check every this many ticks (default 10).'),
          assert: S.arr(CONDITION, { min: 1, max: MAX_CONDITIONS, description: 'Conditions that must hold after the step ran (and `until` was met).' }),
        },
        { description: 'Runs inputs for some ticks, then checks conditions. A step without ticks only checks.' },
      ),
      { min: 1, max: MAX_TEST_STEPS },
    ),
  },
  {
    description: S.str({ max: 500 }),
    seed: S.int(0, 4294967295, 'Run the game with this seed instead of the project’s.'),
    save: SAVE,
  },
  { description: 'A test: a game started fresh from the project, then steps in order.' },
);

/** Reads and checks a test file: its shape, its conditions and what it holds down. `game` is what the project can be played with, when known. */
export function parseTest(path: string, text: string, game?: PlayedWith): TestFile {
  const v = readJson(path, text);
  const issues = validate(TEST_SCHEMA, v);
  if (issues.length > 0) throw new CommandError('VALIDATION_FAILED', `${path} is not a valid test: ${formatIssues(issues)}`);
  const raw = v as unknown as {
    description?: string;
    seed?: number;
    save?: JsonObject;
    steps: (ItemParams & { name?: string; until?: unknown[]; every?: number; assert?: unknown[] })[];
  };
  const steps = raw.steps.map((s, i): TestStep => {
    const where = `${path} step ${i + 1}${s.name ? ` ("${s.name}")` : ''}`;
    const items = itemsOf(s, where, true);
    if (s.until && items.length === 0) throw new CommandError('INVALID_PARAMS', `${where}: "until" needs "ticks" or a "sequence" to wait in`);
    if (items.length === 0 && !s.assert) throw new CommandError('INVALID_PARAMS', `${where}: a step with no ticks and no "assert" does nothing`);
    if (s.every !== undefined && !s.until) throw new CommandError('INVALID_PARAMS', `${where}: "every" goes with "until"`);
    for (const item of game ? items : []) {
      const { buttons, pointer } = game as PlayedWith;
      const unknown = item.buttons?.find((b) => !buttons.includes(b));
      if (unknown !== undefined)
        throw new CommandError('INVALID_PARAMS', `${where}: "${unknown}" is not a button action of this project (${buttons.join(', ') || 'it has none'})`);
      if ((item.press || item.pointer) && !pointer) throw new CommandError('INVALID_PARAMS', `${where}: ${NO_POINTER}`);
    }
    return {
      ...(s.name ? { name: s.name } : {}),
      items,
      until: conditionsOf(s.until, `${where} until`),
      ...(s.every !== undefined ? { every: s.every } : {}),
      assert: conditionsOf(s.assert, `${where} assert`),
    };
  });
  return {
    ...(raw.description ? { description: raw.description } : {}),
    ...(raw.seed !== undefined ? { seed: raw.seed } : {}),
    ...(raw.save ? { save: raw.save } : {}),
    steps,
  };
}

export const formatTest = (test: JsonObject): string => formatJson(test);

function readJson(path: string, text: string): Json {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    throw new CommandError('VALIDATION_FAILED', `${path} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  const problem = scanJson(v);
  if (problem) throw new CommandError('VALIDATION_FAILED', `${path}: ${problem}`);
  if (!isObject(v)) throw new CommandError('VALIDATION_FAILED', `${path} must hold a JSON object`);
  return v;
}
