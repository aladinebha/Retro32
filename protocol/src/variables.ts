/**
 * The variables that a project declares (schema version 2), and the rules around their names. The engine holds the same ones
 * (`core/crates/engine/src/vars.rs`, `project/variables.rs`).
 */

/** What a variable holds: anything, a whole number, a number, true or false, a text, or a list of up to 16 numbers. */
export const VARIABLE_KINDS = ['any', 'int', 'number', 'bool', 'text', 'list'] as const;
export type VariableKind = (typeof VARIABLE_KINDS)[number];
export type VariableValue = number | boolean | string | number[];

/**
 * What becomes of a variable when the game ends: it is a part of the saved game, it stays also when a new game begins (a best score), or
 * nothing keeps it.
 */
export const KEEPS = ['saved', 'always', 'never'] as const;
export type Keep = (typeof KEEPS)[number];

/** One variable, by its name, or a family of them: every name that scripts make up beginning with `begins`. */
export interface Variable {
  id?: string;
  begins?: string;
  type: VariableKind;
  /** What it holds before anything is put into it. Without it the variable is not there until then, and counts as 0, as false and as no text. */
  start?: VariableValue;
  min?: number;
  max?: number;
  /** Without it, `saved`. */
  keep?: Keep;
  /** For people: under which heading it is shown, and what it is called. */
  group?: string;
  label?: string;
}

export const MAX_DECLARED = 4096;

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
const RESERVED: readonly string[] = ['tick', 'scene', '__proto__', 'constructor', 'prototype'];

/** Whether a variable can have this name. */
export const isVariableName = (name: string): boolean => NAME.test(name) && !RESERVED.includes(name);

/** Whether a value is of a kind. */
export function kindHolds(kind: VariableKind, value: unknown): boolean {
  if (kind === 'any') return true;
  if (kind === 'int') return Number.isInteger(value);
  if (kind === 'list') return Array.isArray(value);
  return typeof value === (kind === 'bool' ? 'boolean' : kind === 'text' ? 'string' : 'number');
}

/** Whether a comparison with a value can ever be true. A yes or no can be asked of everything, and counts as 1 or 0. Words are only equal to words, and a list to nothing. */
export function canEqual(kind: VariableKind, value: unknown): boolean {
  if (kind === 'any') return true;
  return typeof value === 'string' ? kind === 'text' : typeof value !== 'number' || (kind !== 'text' && kind !== 'list');
}

/** The names of the variables that a text shows: `{coins}`, or `{coins:5}` with zeros in front. What stands in braces and is no name is only text. */
export function namesInText(text: string): string[] {
  if (!text.includes('{')) return [];
  const names: string[] = [];
  for (const part of text.split('{').slice(1)) {
    const end = part.indexOf('}');
    if (end < 0) continue;
    const name = (part.slice(0, end).split(':')[0] ?? '') as string;
    if (isVariableName(name)) names.push(name);
  }
  return names;
}

const FITS = 'does not fit the type of the variable';

/** The declarations by themselves: every name once, and a start that fits. */
export function checkVariables(list: readonly Variable[], errors: string[]): void {
  const seen = { id: new Set<string>(), begins: new Set<string>() };
  list.forEach((v, i) => {
    const path = `/variables/${i}`;
    const key = v.begins === undefined ? 'id' : 'begins';
    const name = (v[key] ?? '') as string;
    if (seen[key].has(name)) errors.push(`${path}/${key} ${key === 'id' ? 'variable' : 'family of variables'} "${name}" is declared twice`);
    seen[key].add(name);
    const isNumber = v.type === 'int' || v.type === 'number';
    for (const limit of ['min', 'max'] as const) {
      if (v[limit] === undefined) continue;
      if (!isNumber) errors.push(`${path}/${limit} is only for a number ("int" or "number")`);
      else if (!kindHolds(v.type, v[limit])) errors.push(`${path}/${limit} must be a whole number`);
    }
    const { min = -Infinity, max = Infinity, start } = v;
    if (min > max) errors.push(`${path}/min must not be greater than "max"`);
    if (start === undefined) return;
    if (!kindHolds(v.type, start)) errors.push(`${path}/start ${FITS}`);
    else if (typeof start === 'number' && (start < min || start > max)) errors.push(`${path}/start must be between "min" and "max"`);
  });
}

/** The names that a project's scripts may use. */
export interface DeclaredNames {
  names: readonly string[];
  /** Families: every name that begins like one of these. */
  begins: readonly string[];
}

/** Nothing for a project of version 1, which declares nothing. */
export function declaredNames(project: { readonly schemaVersion?: unknown; readonly variables?: unknown }): DeclaredNames | undefined {
  if (project.schemaVersion === 1) return undefined;
  const list = (Array.isArray(project.variables) ? project.variables : []) as Variable[];
  return { names: list.flatMap((v) => v.id ?? []), begins: list.flatMap((v) => v.begins ?? []) };
}
