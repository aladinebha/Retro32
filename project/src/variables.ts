/**
 * Where a project uses its variables, and what they would be declared as. A project of version 1 has no declarations: a variable is there when
 * something is put into it. The conversion reads every place that names one, and declares it with the kind that all of them agree on. Where that is
 * not certain, the kind is "any", which holds whatever it held before; and no start is given, so that the game plays as it did.
 */

import type { Cinematic } from '@retro32/protocol/cinematic';
import type { ProgressNode } from '@retro32/protocol/progress';
import { comparisonsIn, everyStep, type Story, type StoryCondition, type StoryStep } from '@retro32/protocol/story';
import { translationsOf } from '@retro32/protocol/texts';
import { canEqual, declaredNames, isVariableName, namesInText, type Variable, type VariableKind } from '@retro32/protocol/variables';

export interface VariableUse {
  name: string;
  /** For people: where it is, such as `dialogue "intro", passage "start"`, or the path of a script. */
  where: string;
  /** What is put into it, as a kind; "any" when it is worked out while the game runs. Left out where it is only read. */
  puts?: VariableKind;
  /** What it is compared with. */
  compares?: unknown;
}

/** What a project is, as far as this needs to know. */
export interface ProjectParts {
  readonly story?: unknown;
  readonly scenes?: unknown;
  readonly prefabs?: unknown;
  readonly [key: string]: unknown;
}

const kindOf = (v: unknown): VariableKind =>
  typeof v === 'boolean' ? 'bool' : typeof v === 'string' ? 'text' : Number.isInteger(v) ? 'int' : typeof v === 'number' ? 'number' : 'any';

function* inStep(step: StoryStep, where: string): Generator<VariableUse> {
  const shown = (text: string): VariableUse[] => namesInText(text).map((name) => ({ name, where }));
  const asked = (when: StoryCondition): VariableUse[] => [...comparisonsIn(when)].map(({ name, value }) => ({ name, where, compares: value }));
  if (step.type === 'set' || step.type === 'add') yield { name: step.var, where, puts: kindOf(step.value) };
  if (step.type === 'say') yield* shown(step.text);
  if (step.type === 'if') yield* asked(step.when);
  if (step.type === 'choose')
    for (const c of step.choices) {
      yield* shown(c.text);
      if (c.when) yield* asked(c.when);
    }
}

/** The uses in a list of steps and everything inside them. */
export function* usesInSteps(steps: readonly StoryStep[], where: string): Generator<VariableUse> {
  for (const { step } of everyStep(steps)) yield* inStep(step, where);
}

/** The uses in the story, in cinematics, and in the texts of scenes and prefabs. */
export function* usesInProject(project: ProjectParts): Generator<VariableUse> {
  const story = (project.story ?? {}) as Story;
  for (const c of story.characters ?? []) for (const name of namesInText(c.name)) yield { name, where: `the name of the character "${c.id}"` };
  for (const d of story.dialogues ?? []) for (const p of d.passages) yield* usesInSteps(p.steps, `"${p.id}" of dialogue "${d.id}"`);
  for (const n of (project.progress ?? []) as ProgressNode[]) {
    const where = `the ${n.kind} "${n.id}"`;
    for (const when of [n.needs, n.done, n.failed]) if (when) for (const { name, value } of comparisonsIn(when)) yield { name, where, compares: value };
    for (const r of n.gives ?? []) yield { name: r.var, where, puts: kindOf(r.value) };
  }
  for (const c of (project.cinematics ?? []) as Cinematic[]) {
    const where = `the cinematic "${c.name ?? c.id}"`;
    if (c.once !== undefined) yield { name: c.once, where, puts: 'bool' };
    for (const t of c.tracks) {
      if (t.type === 'text') for (const line of t.items) for (const name of namesInText(line.text)) yield { name, where };
      if (t.type === 'event') for (const x of t.items) if (x.type !== 'event') yield { name: x.var, where, puts: kindOf(x.value) };
    }
  }
  // What is in brackets in a text of a script may also be a value that the script gives.
  const { names, begins } = declaredNames(project as { variables?: unknown }) ?? { names: [], begins: [] };
  const isDeclared = (name: string): boolean => names.includes(name) || begins.some((b) => name.startsWith(b));
  for (const t of translationsOf(project))
    for (const [key, line] of Object.entries(t.lines))
      for (const name of namesInText(line.text ?? ''))
        if (!key.startsWith('@text/') || isDeclared(name)) yield { name, where: `the translation of "${key}" into "${t.id}"` };
  for (const [id, text] of Object.entries((project.texts ?? {}) as Record<string, string>))
    for (const name of namesInText(text)) if (isDeclared(name)) yield { name, where: `the text "${id}"` };
  type Things = { id: string; entities?: Thing[] }[];
  type Thing = { id: string | number; name?: string; components: { Text2D?: { text?: string } } };
  const inThing = (t: Thing, where: string): VariableUse[] => namesInText(t.components.Text2D?.text ?? '').map((name) => ({ name, where }));
  for (const s of (project.scenes ?? []) as Things) for (const e of s.entities ?? []) yield* inThing(e, `"${e.name ?? e.id}" in the scene "${s.id}"`);
  for (const f of (project.prefabs ?? []) as Thing[]) yield* inThing(f, `the prefab "${f.id}"`);
}

/** What a script does with variables, read from its text without running it. */
export interface ScriptUses {
  uses: VariableUse[];
  /** How the names begin that the script makes up: `door_` for vars.get(`door_${n}`), and '' where nothing is known. */
  madeUp: string[];
}

const CALL = /\bvars\s*(?:\?\.|\.)\s*(get|set|delete)\s*\(\s*/g;
/** `import { vars } from 'retro32'` and similar names are no use of it. */
const IMPORT = /\bimport\b[^;]*?\bfrom\s*(['"])retro32\1/g;
const LITERAL = /^(?:'([^'\\\n]*)'|"([^"\\\n]*)"|`([^`\\$]*)`)\s*/;

export function usesInScript(text: string, where: string): ScriptUses {
  const uses: VariableUse[] = [];
  const madeUp = new Set<string>();
  const code = text.replace(IMPORT, (m) => (/\bvars\s+as\b/.test(m) ? m : ' '.repeat(m.length)));
  let calls = 0;
  for (const m of code.matchAll(CALL)) {
    calls++;
    const rest = code.slice(m.index + m[0].length, m.index + m[0].length + 400);
    const literal = LITERAL.exec(rest);
    const after = literal ? rest.slice(literal[0].length) : '';
    const name = literal?.[1] ?? literal?.[2] ?? literal?.[3];
    if (literal && name !== undefined && /^[,)]/.test(after)) {
      if (!isVariableName(name)) continue;
      uses.push(m[1] === 'set' ? { name, where, puts: kindInCode(after.slice(1)) } : { name, where });
    } else {
      // 'door_' + n, `door_${n}`: the name begins like this.
      const begins = (literal && after.startsWith('+') ? name : /^`([A-Za-z0-9_]*)\$\{/.exec(rest)?.[1]) ?? '';
      madeUp.add(begins === '' || !/^[A-Za-z_][A-Za-z0-9_]{0,30}$/.test(begins) ? '' : begins);
    }
  }
  // Handed on, renamed or taken apart: then the names could be any. A word in a comment counts as well, which declares too much and breaks nothing.
  if ((code.match(/\bvars\b/g)?.length ?? 0) > calls) madeUp.add('');
  return { uses, madeUp: madeUp.has('') ? [''] : [...madeUp] };
}

/** The kind of a value that is written out in a call; "any" for everything that has to be worked out. */
function kindInCode(code: string): VariableKind {
  const value = /^\s*(true|false|-?\d+(?:\.\d+)?|'[^'\\\n]*'|"[^"\\\n]*")\s*,?\s*\)/.exec(code)?.[1];
  if (value === undefined) return 'any';
  if (value === 'true' || value === 'false') return 'bool';
  return /^['"]/.test(value) ? 'text' : kindOf(Number(value));
}

/** The kind that fits everything that is put into a variable and compared with it. */
export function kindFor(uses: readonly VariableUse[]): VariableKind {
  const puts = new Set(uses.flatMap((u) => u.puts ?? []));
  const kind = puts.size === 1 ? ([...puts][0] as VariableKind) : puts.size === 2 && puts.has('int') && puts.has('number') ? 'number' : 'any';
  return uses.every((u) => u.compares === undefined || canEqual(kind, u.compares)) ? kind : 'any';
}

/** Declarations for everything that is used, by name. */
export function declarationsFor(uses: Iterable<VariableUse>, madeUp: Iterable<string> = []): Variable[] {
  const byName = new Map<string, VariableUse[]>();
  for (const u of uses) byName.set(u.name, [...(byName.get(u.name) ?? []), u]);
  const names = [...byName.keys()].sort();
  const families = [...new Set(madeUp)].sort();
  return [
    ...names.map((id): Variable => ({ id, type: kindFor(byName.get(id) ?? []) })),
    ...(families.includes('') ? [''] : families).map((begins): Variable => ({ begins, type: 'any', label: 'Names that scripts make up' })),
  ];
}
