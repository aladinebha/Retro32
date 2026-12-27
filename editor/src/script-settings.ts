/**
 * The settings of a script, for the inspector: what its class says it takes (`extends Behavior<{ speed?: number }>`), with the comments
 * as help and the numbers that the code falls back to as defaults. It reads the text only as far as that needs and never runs it; the
 * compiler is a large part of the page that loads when a script is opened, and is not needed to show a form.
 */
import { resolveScript } from '@retro32/scripting/script-imports';
import type { JSchema } from './schema-form.tsx';

const TOKEN = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|'(?:[^'\\\n]|\\.)*'?|"(?:[^"\\\n]|\\.)*"?|`(?:[^`\\]|\\[\s\S])*`?|[A-Za-z_$][\w$]*|-?\d[\w.]*|=>|\?\?|\n|\S/g;
const isComment = (t: string): boolean => t.startsWith('/*') || t.startsWith('//');
const isString = (t: string | undefined): t is string => t !== undefined && /^(?:'.*'|".*")$/.test(t);
const COLOR = '^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$';

/** Where the members of `Behavior<...>` begin, or those of another class that this one extends: behind the brace of the type that is written there, or of the one it names. */
function membersAt(tokens: readonly string[], base: string): number | undefined {
  const words = tokens.flatMap((t, i) => (isComment(t) || t === '\n' ? [] : [{ t, i }]));
  const at = words.findIndex(({ t }, k) => t === 'extends' && words[k + 1]?.t === base && words[k + 2]?.t === '<');
  const first = words[at + 3];
  if (at < 0 || !first) return undefined;
  if (first.t === '{') return first.i + 1;
  const named = words.findIndex(({ t }, k) => (t === 'type' || t === 'interface') && words[k + 1]?.t === first.t);
  const open = named < 0 ? undefined : words.slice(named).find(({ t }) => t === '{');
  return open && open.i + 1;
}

/** The text of a comment, and what its tags say. */
function readComment(text: string): JSchema {
  const words = text
    .replace(/^\/\*+|\*+\/$|^\/\/+/g, '')
    .replace(/^\s*\*+ ?/gm, '')
    .replace(/\s+/g, ' ');
  const limit = (name: string): number | undefined => {
    const n = Number(new RegExp(`@${name} (-?[\\d.]+)`).exec(words)?.[1] ?? Number.NaN);
    return Number.isFinite(n) ? n : undefined;
  };
  const [minimum, maximum] = [limit('min'), limit('max')];
  const description = words.replace(/@\w+( -?[\d.]+)?/g, '').trim();
  return { ...(description === '' ? {} : { description }), ...(minimum === undefined ? {} : { minimum }), ...(maximum === undefined ? {} : { maximum }) };
}

/** What a type allows, for the kinds of value that a setting can have. */
function readType(tokens: readonly string[]): JSchema | undefined {
  const t = tokens.filter((x) => x !== 'readonly' && x !== 'undefined' && x !== '|');
  if (t.length > 0 && t.every(isString)) return { type: 'string', enum: t.map((x) => x.slice(1, -1)) };
  const one = t[0];
  if (t.length === 1 && (one === 'number' || one === 'boolean' || one === 'string')) return { type: one };
  if (t.length === 3 && t[1] === '[' && t[2] === ']' && (one === 'number' || one === 'string' || one === 'boolean'))
    return { type: 'array', items: { type: one } };
  return undefined;
}

const literal = (text: string | undefined): number | boolean | string | undefined => {
  if (text === undefined) return undefined;
  if (text === 'true' || text === 'false') return text === 'true';
  if (isString(text)) return text.slice(1, -1);
  const n = Number(text);
  return text !== '' && Number.isFinite(n) ? n : undefined;
};

/** The class that a script extends, when it takes it from another script: `extends Foe`, with `Foe` from './foe'. */
function baseOf(file: string, source: string): { name: string; file: string } | undefined {
  const name = /^export default (?:abstract )?class\b[^{]{0,200}?\bextends (\w+)/m.exec(source)?.[1];
  if (name === undefined || name === 'Behavior') return undefined;
  for (const m of source.matchAll(/^import\b([^'"]{0,2000})(['"])([^'"\n]{1,200})\2/gm)) {
    const from = resolveScript(file, m[3] ?? '');
    if (from !== undefined && new RegExp(`\\b${name}\\b`).test(m[1] ?? '')) return { name, file: from };
  }
  return undefined;
}

/** The settings of a script, and before them those of the class that it extends, wherever that one is. */
export function settingsOf(file: string, read: (file: string) => string | undefined, seen: readonly string[] = []): { [name: string]: JSchema } {
  const source = read(file);
  if (source === undefined || seen.includes(file)) return {};
  const base = baseOf(file, source);
  return base ? { ...settingsOf(base.file, read, [...seen, file]), ...settingsIn(source, base.name) } : settingsIn(source);
}

/** The settings a script takes, by name. */
export function settingsIn(source: string, base = 'Behavior'): { [name: string]: JSchema } {
  const tokens = source.match(TOKEN) ?? [];
  const start = membersAt(tokens, base);
  if (start === undefined) return {};
  /** The first token at or behind each place that is not the end of a line. */
  const after = [...tokens];
  for (let k = after.length - 2; k >= 0; k--) if (after[k] === '\n') after[k] = after[k + 1] as string;
  const out: { [name: string]: JSchema } = {};
  let comment: string | undefined;
  let i = start;
  while (i < tokens.length && tokens[i] !== '}') {
    const name = tokens[i++] as string;
    if (isComment(name)) comment = name;
    if (name === 'readonly' || !/^[A-Za-z_$]/.test(name)) continue;
    // A member ends at a semicolon, a comma, or the end of a line whose type is complete.
    const member: string[] = [];
    for (let depth = 0; i < tokens.length; i++) {
      const t = tokens[i] as string;
      const isWhole = member.length > 0 && !/^[?:|]$/.test(member.at(-1) as string) && after[i] !== '|';
      if (depth <= 0 && (/^[;,}]$/.test(t) || (t === '\n' && isWhole))) break;
      if (/^[{[(<]$/.test(t)) depth++;
      else if (/^[}\])>]$/.test(t)) depth--;
      if (t !== '\n' && !isComment(t)) member.push(t);
    }
    const type = readType(member.slice(member.indexOf(':') + 1));
    if (type && Object.keys(out).length < 100) out[name] = { ...type, ...(comment ? readComment(comment) : {}) };
    comment = undefined;
  }
  // `this.props.speed ?? 120` says what is used when nothing is set.
  const code = tokens.filter((t) => t !== '\n' && !isComment(t));
  for (let k = 0; k + 4 < code.length; k++) {
    if (code[k] !== 'props' || code[k + 1] !== '.' || code[k + 3] !== '??') continue;
    const setting = Object.hasOwn(out, code[k + 2] as string) ? out[code[k + 2] as string] : undefined;
    const value = literal(code[k + 4]);
    if (setting && setting.default === undefined && typeof value === setting.type) setting.default = value;
  }
  return out;
}

/** The form for the settings of a script: those it takes, then what the entity has besides, by the kind of its value. */
export function settingsSchema(takes: { [name: string]: JSchema }, values: { [name: string]: unknown }): JSchema {
  const properties = structuredClone(takes);
  for (const [name, v] of Object.entries(values)) {
    if (Object.hasOwn(properties, name)) continue;
    if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') properties[name] = { type: typeof v };
    else if (Array.isArray(v))
      properties[name] = { type: 'array', items: { type: v.length > 0 && v.every((x) => typeof x === 'string') ? 'string' : 'number' } };
  }
  for (const [name, setting] of Object.entries(properties)) {
    const shown = values[name] ?? setting.default;
    if (setting.type === 'string' && typeof shown === 'string' && new RegExp(COLOR).test(shown)) setting.pattern = COLOR;
  }
  return { type: 'object', properties };
}
