/**
 * The published description of the command API, generated from the command
 * definitions so it cannot disagree with what the code does:
 *
 *   protocol/commands/<command>.json   one file per command, with the JSON Schemas of its parameters and result
 *   protocol/commands/index.json       the list of commands
 *   docs/commands.md                   the reference for people
 *
 * `pnpm gen:commands` writes them; a test fails if they are out of date.
 */
import { CONVENTIONS, type CommandDef, formatJson, type Json, type JsonObject, PROTOCOL, RPC_CODES, type Schema } from '@retro32/commands';

const isObj = (v: unknown): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `integer 1–500`, `"a" | "b"`, `string (max 128)`, … */
export function typeText(s: Schema): string {
  if (Array.isArray(s.oneOf)) return (s.oneOf as Schema[]).map(typeText).join(' or ');
  if (Array.isArray(s.enum)) return (s.enum as Json[]).map((v) => JSON.stringify(v)).join(' | ');
  const range = (lo: unknown, hi: unknown, unit = ''): string =>
    lo !== undefined && hi !== undefined ? ` ${lo}–${hi}${unit}` : lo !== undefined ? ` ≥ ${lo}${unit}` : hi !== undefined ? ` ≤ ${hi}${unit}` : '';
  switch (s.type) {
    case 'integer':
    case 'number':
      return `${s.type}${range(s.minimum, s.maximum)}`;
    case 'string':
      return `string${s.pattern !== undefined ? ' (pattern)' : ''}${s.maxLength !== undefined ? ` (at most ${s.maxLength} characters)` : ''}`;
    case 'boolean':
      return 'boolean';
    case 'null':
      return 'null';
    case 'array': {
      const item = isObj(s.items) ? typeText(s.items as Schema) : 'any';
      const n = s.minItems !== undefined && s.minItems === s.maxItems ? ` of exactly ${s.minItems}` : '';
      return `list${n} of ${item}`;
    }
    case 'object':
      return isObj(s.properties) && Object.keys(s.properties).length > 0 ? 'object' : 'object (any content)';
    default:
      return 'any value';
  }
}

function propertyRows(schema: Schema): string[] {
  const props = isObj(schema.properties) ? schema.properties : {};
  const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
  const keys = Object.keys(props);
  if (keys.length === 0) return ['_none_'];
  const rows = ['| name | type | | description |', '|---|---|---|---|'];
  for (const k of keys) {
    const p = props[k] as Schema;
    const desc = typeof p.description === 'string' ? p.description.replaceAll('|', '\\|').replaceAll('\n', ' ') : '';
    rows.push(`| \`${k}\` | ${typeText(p).replaceAll('|', '\\|')} | ${required.has(k) ? 'required' : ''} | ${desc} |`);
  }
  return rows;
}

function flags(d: CommandDef): string {
  const f = [`scope \`${d.scope}\``];
  if (d.mutates) f.push('changes the project (or its files)');
  if (d.transactional) f.push('all or nothing, supports `dryRun`, allowed in `commands.batch`');
  if (d.confirms) f.push('may need a person to approve');
  if (d.noProject) f.push('works without an open project');
  return f.join('; ');
}

export function commandDocument(d: CommandDef): JsonObject {
  return {
    name: d.name,
    title: d.title,
    description: d.description,
    scope: d.scope,
    mutates: d.mutates,
    transactional: d.transactional,
    needsApproval: d.confirms,
    worksWithoutProject: d.noProject,
    params: d.params as unknown as Json,
    result: d.result as unknown as Json,
    examples: d.examples as unknown as Json[],
  };
}

export function renderMarkdown(commands: readonly CommandDef[]): string {
  const sorted = [...commands].sort((a, b) => a.name.localeCompare(b.name));
  const groups = new Map<string, CommandDef[]>();
  for (const d of sorted) groups.set(d.name.split('.')[0] as string, [...(groups.get(d.name.split('.')[0] as string) ?? []), d]);
  const out: string[] = [
    '# Command reference',
    '',
    `Protocol \`${PROTOCOL}\`. This file is generated from the command definitions by \`pnpm gen:commands\`; do not edit it. The same information, as JSON with the JSON Schemas of the parameters and results, is in \`protocol/commands/\`.`,
    '',
    '## How commands work',
    '',
    ...CONVENTIONS.map((c) => `- ${c}`),
    '',
    '### Errors',
    '',
    '| code | JSON-RPC number |',
    '|---|---|',
    ...Object.entries(RPC_CODES).map(([k, v]) => `| \`${k}\` | ${v} |`),
    '',
    '## Commands',
    '',
    ...[...groups].map(([g, list]) => `- **${g}**: ${list.map((d) => `[\`${d.name}\`](#${d.name.replaceAll('.', '').toLowerCase()})`).join(', ')}`),
    '',
  ];
  for (const [group, list] of groups) {
    out.push(`## ${group}`, '');
    for (const d of list) {
      out.push(
        `### ${d.name}`,
        '',
        `**${d.title}.** ${d.description}`,
        '',
        `_${flags(d)}._`,
        '',
        'Parameters:',
        '',
        ...propertyRows(d.params),
        '',
        'Result:',
        '',
        ...propertyRows(d.result),
        '',
      );
      for (const ex of d.examples)
        out.push(
          `Example, ${ex.title.charAt(0).toLowerCase()}${ex.title.slice(1)}:`,
          '',
          '```json',
          JSON.stringify({ jsonrpc: '2.0', id: 1, method: d.name, params: ex.params }, null, 2),
          '```',
          '',
        );
    }
  }
  return `${out.join('\n').trimEnd()}\n`;
}

/** The table the relay checks sessions against: command name, scope, whether it changes the project. */
export function renderMethods(commands: readonly CommandDef[]): string {
  const sorted = [...commands].sort((a, b) => a.name.localeCompare(b.name));
  return [
    '/** Generated by `pnpm gen:commands` from the command definitions; do not edit. What each command needs (see `scopes.ts`). */',
    "import type { MethodInfo } from './scopes.ts';",
    '',
    'export const METHODS = {',
    ...sorted.map((d) => `  '${d.name}': { scope: '${d.scope}', mutates: ${d.mutates} },`),
    '} as const satisfies Record<string, MethodInfo>;',
    '',
  ].join('\n');
}

/** Every generated file, by path relative to the repository root. */
export function generatedFiles(commands: readonly CommandDef[]): Map<string, string> {
  const files = new Map<string, string>();
  const sorted = [...commands].sort((a, b) => a.name.localeCompare(b.name));
  for (const d of sorted) files.set(`protocol/commands/${d.name}.json`, formatJson(commandDocument(d) as Json));
  files.set(
    'protocol/commands/index.json',
    formatJson({
      protocol: PROTOCOL,
      commands: sorted.map((d) => ({ name: d.name, title: d.title, scope: d.scope, mutates: d.mutates, file: `${d.name}.json` })),
    }),
  );
  files.set('docs/commands.md', renderMarkdown(commands));
  files.set('relay/src/methods.generated.ts', renderMethods(commands));
  return files;
}
